import { describe, expect, test } from "bun:test"

import {
  patchInputFiles,
  isQuestionTool,
  carriesFileDiffs,
  executeOutputTruncation,
  executeScript,
  executeToolCalls,
  executeHasBackgroundableWork,
  isExecuteTool,
  isExplorationTool,
  isFileChangeTool,
  isShellTool,
  isSubagentTool,
  isWebTool,
  normalizeToolName,
  pialoToolCall,
  soleNamedCall,
  soleDirectCall,
  directToolName,
  executeNamespace,
  renderedPage,
  piSubagentMetadata,
  subagentDescription,
  subagentAgent,
  subagentSessionId,
  todoWriteItems,
  toolDescription,
  toolListingChanges,
  isTodoWriteTool,
  toolFileDiffs,
  toolInputPath, isShownInPlace, subsessionProposalId,
  stripLeadingCdCommand,
  readToolLineRange } from "./tools"
import type { Metadata, ToolInput, ToolState } from "./model"

describe("tool identity", () => {
  test("recognizes Pialo's v2 names and Pi's native bash tool", () => {
    expect(isShellTool("shell")).toBe(true)
    expect(isShellTool("bash")).toBe(true)
    expect(isSubagentTool("subagent")).toBe(true)
    expect(isSubagentTool("Agent")).toBe(true)
    expect(isSubagentTool("subagent_send")).toBe(true)
    expect(isSubagentTool("start_session")).toBe(true)
    expect(isSubagentTool("hand_off_to_session")).toBe(true)
    expect(isSubagentTool("session_list")).toBe(false)
    expect(isSubagentTool("session_read")).toBe(false)
    expect(isSubagentTool("session_send")).toBe(false)
    expect(isSubagentTool("dismiss_task")).toBe(false)
    expect(isSubagentTool("task")).toBe(false)
    expect(isFileChangeTool("patch")).toBe(true)
    expect(isFileChangeTool("apply_patch")).toBe(false)
    expect(isExplorationTool("list")).toBe(false)
    expect(isExplorationTool("grep")).toBe(true)
    expect(isWebTool("webfetch")).toBe(true)
    expect(isQuestionTool("question")).toBe(true)
  })

  test("renders a start_session card and a historical subsession card the same way", () => {
    expect(piSubagentMetadata({ childSessionId: "child-1", kind: "subsession" })).toEqual({
      childSessionId: "child-1",
      kind: "subsession",
    })
    expect(subagentSessionId({ childSessionId: "child-1" })).toBe("child-1")
    expect(subagentDescription({ title: "Plan the change" })).toBe("Plan the change")
  })

  test("normalizes namespaced and deduplicated names", () => {
    expect(normalizeToolName("pialo.session_rename")).toBe("session_rename")
    expect(normalizeToolName(" Shell:2 ")).toBe("shell")
    expect(isShellTool("runtime.shell:3")).toBe(true)
    expect(isShellTool("Bash:2")).toBe(true)
    expect(normalizeToolName(undefined)).toBe("")
  })

  test("edit, patch, and write results carry per-file diffs", () => {
    expect(carriesFileDiffs("edit")).toBe(true)
    expect(carriesFileDiffs("patch")).toBe(true)
    expect(carriesFileDiffs("write")).toBe(true)
  })
})

describe("tool input and metadata", () => {
  test("reads the v2 path key and the legacy ones MCP tools use", () => {
    expect(toolInputPath({ path: "src/a.ts" })).toBe("src/a.ts")
    expect(toolInputPath({ filePath: "src/b.ts" })).toBe("src/b.ts")
    expect(toolInputPath({ file_path: "src/c.ts" })).toBe("src/c.ts")
    expect(toolInputPath({})).toBe(undefined)
  })

  test("parses FileDiff.Info entries and drops malformed ones", () => {
    const files = toolFileDiffs({
      files: [
        { file: "a.ts", patch: "@@", additions: 2, deletions: 1, status: "modified" },
        { patch: "@@" },
        null,
      ],
    })

    expect(files).toEqual([{ file: "a.ts", patch: "@@", additions: 2, deletions: 1, status: "modified" }])
  })

  test("reads the subagent child session from metadata", () => {
    expect(subagentSessionId({ sessionID: "ses_child", status: "running" })).toBe("ses_child")
    expect(subagentSessionId({ childSessionId: "pi-child-1", status: "completed" })).toBe("pi-child-1")
    expect(piSubagentMetadata({ childSessionId: "pi-child-1", background: true })).toEqual({
      childSessionId: "pi-child-1",
      background: true,
    })
    expect(piSubagentMetadata({ kind: "subsession", childSessionId: "pi-child-1" })).toMatchObject({
      kind: "subsession",
      childSessionId: "pi-child-1",
    })
    expect(piSubagentMetadata({})).toBeNull()
    expect(subagentAgent({ role: "reviewer" })).toBe("reviewer")
    expect(subagentSessionId({})).toBe(undefined)
  })
})

describe("tool row description", () => {
  test("Pialo tools show their action and the detail that tells calls apart", () => {
    expect(toolDescription("pialo_schedule", {
      action: "create",
      parameters: { name: "Nightly sweep", schedule: { kind: "daily" } },
    }, undefined)).toEqual({ kind: "text", value: "schedule.create · Nightly sweep" })
    expect(toolDescription("pialo_schedule", { action: "list", parameters: {} }, undefined))
      .toEqual({ kind: "text", value: "schedule.list" })
    expect(toolDescription("pialo_render", { title: "Login options", html: "<p>x</p>" }, undefined))
      .toEqual({ kind: "text", value: "Login options" })
  })

  test("shell and bash show the first line of the command, strip leading cd, and prefer description", () => {
    expect(toolDescription("shell", { command: "git status\ngit log" }, undefined)).toEqual({
      kind: "text",
      value: "git status",
    })
    expect(toolDescription("bash", { command: "git status\ngit log" }, undefined)).toEqual({
      kind: "text",
      value: "git status",
    })
    expect(toolDescription("bash", { command: "cd /Users/me/repo && npm test", description: "Run unit tests" }, undefined)).toEqual({
      kind: "text",
      value: "Run unit tests",
    })
    expect(toolDescription("bash", { command: "cd /Users/me/repo && npm test" }, undefined)).toEqual({
      kind: "text",
      value: "npm test",
    })
    expect(stripLeadingCdCommand("cd /tmp/work && ls -la")).toBe("ls -la")
    expect(stripLeadingCdCommand("cd /tmp/work")).toBe("cd /tmp/work")
  })

  test("subagent_result and get_subagent_result describe their target and status", () => {
    expect(toolDescription("subagent_result", { target: "reviewer" }, { status: "running", live: true })).toEqual({
      kind: "subagentResult",
      target: "reviewer",
      status: "running",
    })
    expect(toolDescription("subagent_result", { target: "ses_1" }, { name: "audit", status: "completed" })).toEqual({
      kind: "subagentResult",
      target: "audit",
      status: "completed",
    })
    expect(toolDescription("get_subagent_result", { childSessionId: "ses_2" }, undefined)).toEqual({
      kind: "subagentResult",
      target: "ses_2",
      status: undefined,
    })
  })

  test("readToolLineRange formats offset/limit and start/end line ranges", () => {
    expect(readToolLineRange({ path: "a.ts", offset: 1, limit: 120 })).toBe("#L1-120")
    expect(readToolLineRange({ path: "a.ts", offset: 50 })).toBe("#L50+")
    expect(readToolLineRange({ path: "a.ts", startLine: 10, endLine: 45 })).toBe("#L10-45")
    expect(readToolLineRange({ path: "a.ts" })).toBeNull()
  })

  test("subagent shows the 3-5 word label the model wrote", () => {
    expect(toolDescription("subagent", { agent: "Explore", description: "Find the tool renderers" }, undefined))
      .toEqual({ kind: "text", value: "Find the tool renderers" })
    expect(toolDescription("Agent", { role: "reviewer", description: "Review settings UI" }, undefined))
      .toEqual({ kind: "text", value: "Review settings UI" })
    expect(toolDescription("Agent", { role: "reviewer" }, undefined))
      .toEqual({ kind: "text", value: "reviewer" })
  })

  test("file tools show their path, patch shows its files", () => {
    expect(toolDescription("edit", { path: "src/a.ts" }, undefined)).toEqual({ kind: "path", value: "src/a.ts" })
    expect(toolDescription("read", { path: "src/a.ts" }, undefined)).toEqual({ kind: "path", value: "src/a.ts" })
    expect(toolDescription("patch", { patchText: "*** Begin" }, { files: [{ file: "src/a.ts" }] }))
      .toEqual({ kind: "path", value: "src/a.ts" })
    expect(toolDescription("patch", {}, { files: [{ file: "a.ts" }, { file: "b.ts" }] }))
      .toEqual({ kind: "files", count: 2, files: ["a.ts", "b.ts"] })
  })

  test("a patch describes itself from its own text until the tool reports its diffs", () => {
    const patchText = [
      "*** Begin Patch",
      "*** Update File: src/a.ts",
      "@@",
      "-old",
      "+new",
      "*** Add File: src/b.ts",
      "+hello",
      "*** Delete File: src/c.ts",
      "*** End Patch",
    ].join("\n")
    expect(patchInputFiles({ patchText })).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"])
    expect(toolDescription("patch", { patchText }, undefined))
      .toEqual({ kind: "files", count: 3, files: ["src/a.ts", "src/b.ts", "src/c.ts"] })
    expect(toolDescription("patch", { patchText: "*** Begin Patch\n*** Update File: only.ts\n*** End Patch" }, {}))
      .toEqual({ kind: "path", value: "only.ts" })
    // Reported diffs win over the text once the tool ran.
    expect(toolDescription("patch", { patchText }, { files: [{ file: "src/a.ts" }] }))
      .toEqual({ kind: "path", value: "src/a.ts" })
  })

  test("the skill tool names the skill it used", () => {
    expect(toolDescription("skill", { id: "writing-for-agents" }, undefined))
      .toEqual({ kind: "text", value: "writing-for-agents" })
  })

  test("search and web tools show what they looked for", () => {
    expect(toolDescription("grep", { pattern: "getRuntime", path: "packages/ui" }, { matches: 100 }))
      .toEqual({ kind: "text", value: "getRuntime" })
    expect(toolDescription("glob", { pattern: "*" }, undefined)).toEqual({ kind: "text", value: "*" })
    expect(toolDescription("webfetch", { url: "https://example.com" }, undefined))
      .toEqual({ kind: "text", value: "https://example.com" })
    expect(toolDescription("websearch", { query: "effect schema" }, undefined))
      .toEqual({ kind: "text", value: "effect schema" })
  })

  test("question counts what it asked", () => {
    expect(toolDescription("question", { questions: [{ question: "a" }, { question: "b" }] }, undefined))
      .toEqual({ kind: "questions", count: 2 })
    expect(toolDescription("question", { questions: [{ question: "a" }] }, undefined))
      .toEqual({ kind: "questions", count: 1 })
  })

  test("todowrite counts done items and names the one in progress", () => {
    const todos = [
      { content: "Metrics format", status: "completed" },
      { content: "Fixture repo", status: "in_progress", activeForm: "Running the fixture repo" },
      { content: "Dropped idea", status: "cancelled" },
      { content: "", status: "pending" },
      { content: "Configs", status: "later" },
    ]
    expect(toolDescription("TodoWrite", { todos }, undefined)).toEqual({ kind: "text", value: "1/3 · Running the fixture repo" })
    expect(toolDescription("todowrite", { todos }, undefined)).toEqual({ kind: "text", value: "1/3 · Running the fixture repo" })
    expect(toolDescription("TodoWrite", { todos: [{ content: "Run tests", status: "in_progress" }] }, undefined)).toEqual({ kind: "text", value: "0/1 · Run tests" })
    expect(toolDescription("TodoWrite", { todos: [{ content: "Only", status: "pending" }] }, undefined)).toEqual({ kind: "text", value: "0/1" })
    expect(toolDescription("TodoWrite", { todos: [] }, undefined)).toBe(null)
    expect(todoWriteItems({ todos })).toEqual([
      { content: "Metrics format", status: "completed" },
      { content: "Fixture repo", status: "in_progress", activeForm: "Running the fixture repo" },
      { content: "Dropped idea", status: "cancelled" },
      { content: "Configs", status: "pending" },
    ])
    expect(todoWriteItems({})).toBe(null)
  })

  test("todowrite recognizes the tool name in either case and no other todo tool", () => {
    expect(isTodoWriteTool("TodoWrite")).toBe(true)
    expect(isTodoWriteTool("todowrite")).toBe(true)
    expect(isTodoWriteTool("TodoRead")).toBe(false)
    expect(isTodoWriteTool("todo_list")).toBe(false)
  })

  test("execute names the tools the script called, deduplicated and counted", () => {
    expect(toolDescription("execute", { code: "await linear.list_issues()" }, {
      toolCalls: [
        { tool: "linear.list_issues", status: "completed", input: { teamId: "OPE" } },
        { tool: "linear.list_issues", status: "error", input: {} },
        { tool: "linear.list_issues", status: "completed", input: {} },
        { tool: "linear.get_workspace", status: "completed" },
      ],
    })).toEqual({
      kind: "tools",
      calls: [{ name: "linear.list_issues", count: 3, completed: false, actions: [] }, { name: "linear.get_workspace", count: 1, completed: true, actions: [] }],
      overflow: 0,
    })
  })

  test("execute keeps the actions Pialo calls ran, counted per tool", () => {
    const schedule = (action: string) => ({ tool: "pialo_schedule", status: "completed", input: { action, parameters: {} } })
    expect(toolDescription("execute", {}, { toolCalls: [schedule("list"), schedule("run"), schedule("run")] })).toEqual({
      kind: "tools",
      calls: [{ name: "pialo_schedule", count: 3, completed: true, actions: [{ action: "schedule.list", count: 1 }, { action: "schedule.run", count: 2 }] }],
      overflow: 0,
    })
  })

  test("execute caps the named tools and counts the rest", () => {
    const toolCalls = ["a", "b", "c", "d", "e", "f"].map((tool) => ({ tool, status: "completed" }))
    expect(toolDescription("execute", {}, { toolCalls })).toEqual({
      kind: "tools",
      calls: [
        { name: "a", count: 1, completed: true, actions: [] },
        { name: "b", count: 1, completed: true, actions: [] },
        { name: "c", count: 1, completed: true, actions: [] },
        { name: "d", count: 1, completed: true, actions: [] },
      ],
      overflow: 2,
    })
  })

  test("execute falls back to the first line of the script while it has called nothing", () => {
    expect(toolDescription("execute", { code: "const issues = await linear.list_issues()\nreturn issues" }, {}))
      .toEqual({ kind: "text", value: "const issues = await linear.list_issues()" })
    expect(toolDescription("execute", { code: "x".repeat(140) }, undefined))
      .toEqual({ kind: "text", value: "x".repeat(100) })
    expect(toolDescription("execute", {}, undefined)).toBe(null)
  })

  test("MCP tools fall back to their own description, then a path", () => {
    expect(toolDescription("linear_get_issue", { description: "Fetch OPE-199" }, undefined))
      .toEqual({ kind: "text", value: "Fetch OPE-199" })
    expect(toolDescription("custom_tool", { path: "notes.md" }, undefined))
      .toEqual({ kind: "path", value: "notes.md" })
    expect(toolDescription("custom_tool", {}, undefined)).toBe(null)
  })
})

describe("execute call details", () => {
  test("recognizes blocking child progress and ignores invalid job markers", () => {
    expect(executeHasBackgroundableWork({ shellID: "sh_1" })).toBe(true)
    expect(executeHasBackgroundableWork({ sessionID: "ses_child", status: "running" })).toBe(true)
    expect(executeHasBackgroundableWork({ sessionID: "ses_child", status: "completed" })).toBe(false)
    expect(executeHasBackgroundableWork({ shellID: 1, sessionID: false, status: "running" })).toBe(false)
    expect(executeHasBackgroundableWork({ shellID: "  ", toolCalls: [null, { tool: "runtime.shell:3", status: "running" }] })).toBe(true)
    expect(executeHasBackgroundableWork(undefined)).toBe(false)
  })
  test("keeps order and status, serializes the input on one line, drops nameless calls", () => {
    expect(executeToolCalls({
      toolCalls: [
        { tool: "search", status: "completed", input: { query: "a\nb" } },
        { status: "error", input: {} },
        { tool: "pialo_memory", status: "error" },
        { tool: "noop", status: "completed", input: {} },
      ],
    })).toEqual([
      { tool: "search", status: "completed", input: '{"query":"a\\nb"}' },
      { tool: "pialo_memory", status: "error" },
      { tool: "noop", status: "completed" },
    ])
    expect(executeToolCalls({})).toEqual([])
  })

  test("reports truncation only when the tool said so", () => {
    expect(executeOutputTruncation({ truncated: true, outputPath: "/tmp/out.json" }))
      .toEqual({ outputPath: "/tmp/out.json" })
    expect(executeOutputTruncation({ truncated: true })).toEqual({})
    expect(executeOutputTruncation({ outputPath: "/tmp/out.json" })).toBe(null)
    expect(executeOutputTruncation(undefined)).toBe(null)
  })

  test("reads the script off the input", () => {
    expect(executeScript({ code: "return 1" })).toBe("return 1")
    expect(executeScript({})).toBe(undefined)
  })

  test("treats the built-in codemode tool like execute", () => {
    expect(isExecuteTool("codemode")).toBe(true)
    expect(isExecuteTool("execute")).toBe(true)
    expect(isExecuteTool("bash")).toBe(false)
    expect(executeScript({ code: "return 1" })).toBe("return 1")
  })
})

describe("renderedPage", () => {
  const accepted = { pialo: { ok: true } }
  const completed = (input: ToolInput, metadata?: Metadata): ToolState => ({ status: "completed", input, output: "", metadata, time: { start: 1, end: 2 } })
  const running = (input: ToolInput): ToolState => ({ status: "running", input, time: { start: 1 } })

  test("reads the page from parameters, or beside the action, once Pialo accepted it", () => {
    expect(renderedPage("pialo_render", completed({ action: "render.page", parameters: { html: "<p>a</p>", title: "Chart" } }, accepted)))
      .toEqual({ html: "<p>a</p>", title: "Chart", ask: { kind: "show" } })
    expect(renderedPage("pialo_render", completed({ action: "render.page", html: "<p>b</p>", title: "Flat" }, accepted)))
      .toEqual({ html: "<p>b</p>", title: "Flat", ask: { kind: "show" } })
    // An explicit parameters object wins, as it does in the plugin.
    expect(renderedPage("pialo_render", completed({ html: "<p>flat</p>", parameters: { html: "<p>nested</p>", title: "T" } }, accepted)))
      .toEqual({ html: "<p>nested</p>", title: "T", ask: { kind: "show" } })
  })

  test("reads a shared page's recipients and summary, and draws it only once the server accepted the share", () => {
    const input = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", share: { recipients: ["Yulia", "Denis"], summary: "Pick a layout" } } }
    expect(renderedPage("pialo_render", completed(input, accepted)))
      .toEqual({ html: "<p>a</p>", title: "Pick", ask: { kind: "show" }, share: { recipients: ["Yulia", "Denis"], summary: "Pick a layout" } })
    // A refused share (enterprise mode without a relay) keeps its ordinary row, and so does a running one.
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: false } }))).toBeNull()
    expect(renderedPage("pialo_render", running(input))).toBeNull()
    // The server reads a share sent as JSON text, so the chat draws its card too.
    const asText = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", share: JSON.stringify({ recipients: ["Yulia"] }) } }
    expect(renderedPage("pialo_render", completed(asText, accepted))?.share).toEqual({ recipients: ["Yulia"] })
  })

  test("shows a page that waits while its call runs, and its answer once it completes", () => {
    const input = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: true } }
    expect(renderedPage("pialo_render", running(input))?.ask).toEqual({ kind: "waiting" })
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: true, answer: { answered: true, summary: "Layout B", data: { layout: "b" } } } }))?.ask)
      .toEqual({ kind: "answered", summary: "Layout B", data: { layout: "b" } })
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: true, answer: { answered: false, reason: "chat" } } }))?.ask)
      .toEqual({ kind: "answered-in-chat" })
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: true, answer: { answered: false, reason: "chat-sent-earlier" } } }))?.ask)
      .toEqual({ kind: "chat-sent-earlier" })
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: true, answer: { answered: false, reason: "declined" } } }))?.ask)
      .toEqual({ kind: "declined" })
    const stopped: ToolState = { status: "error", input, error: "aborted", time: { start: 1, end: 2 } }
    expect(renderedPage("pialo_render", stopped)?.ask).toEqual({ kind: "unanswered" })
  })

  test("marks a page shown with answerLater once its call completed, whatever the call stored", () => {
    const input = { action: "render.page", parameters: { ui: "root = Stack([])", title: "Pick", answerLater: "true" } }
    // Its call ends when the page appears, so the page is not drawn before.
    expect(renderedPage("pialo_render", running(input))).toBe(null)
    expect(renderedPage("pialo_render", completed(input, accepted))?.ask).toEqual({ kind: "later" })
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: false } }))).toBe(null)
  })

  test("reads a ui page, which waits and is answered like an html page", () => {
    const input = { action: "render.page", parameters: { ui: "root = Stack([])", title: "Pick", awaitAnswer: true } }
    expect(renderedPage("pialo_render", running(input))).toEqual({ html: "", ui: "root = Stack([])", title: "Pick", ask: { kind: "waiting" } })
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: true, answer: { answered: false, reason: "ui-not-drawn" } } }))?.ask)
      .toEqual({ kind: "not-drawn" })
  })

  test("waits on an awaitAnswer a harness stringified, as the plugin normalizes it", () => {
    // The plugin sends the server "true"/"false" normalized to a real boolean
    // and waits there; the host stores the input as it arrived. A string read
    // as false sent the chat's page away while the call waited on an answer
    // only that page could give (2026-10-25).
    const nested = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: "true" } }
    expect(renderedPage("pialo_render", running(nested))?.ask).toEqual({ kind: "waiting" })
    const flat = { action: "render.page", html: "<p>a</p>", title: "Pick", awaitAnswer: "true" }
    expect(renderedPage("pialo_render", running(flat))?.ask).toEqual({ kind: "waiting" })
    expect(renderedPage("pialo_render", { status: "error", input: nested, error: "aborted", time: { start: 1, end: 2 } })?.ask)
      .toEqual({ kind: "unanswered" })
    // "false" is false: the page shows and asks nothing.
    const shown = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: "false" } }
    expect(renderedPage("pialo_render", running(shown))).toBeNull()
    expect(renderedPage("pialo_render", completed(shown, accepted))?.ask).toEqual({ kind: "show" })
    // Any other value reads as absent, as the server's strict check judges it.
    const odd = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: "yes" } }
    expect(renderedPage("pialo_render", running(odd))).toBeNull()
    // An explicit parameters object wins on a conflict, as it does in the plugin.
    const conflict = { action: "render.page", awaitAnswer: "true", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: "false" } }
    expect(renderedPage("pialo_render", running(conflict))).toBeNull()
  })

  test("reads a call a harness spilled into a JSON-string action, as the plugin revives it", () => {
    // A harness serialized the whole call into `action`. The plugin revives those
    // fields and the server waits for an answer on that page, so the chat has to
    // read the same shape: reading only the top level left a waiting page
    // undrawn, and its wait ended as "the user wrote in the chat" (#6709).
    const spilled = { action: '{"awaitAnswer": true, "ui": "root = Stack([q1])"}' }
    expect(renderedPage("pialo_render", running(spilled)))
      .toEqual({ html: "", ui: "root = Stack([q1])", title: "", ask: { kind: "waiting" } })
    // The call's own `parameters` object inside the spilled action is read too.
    const nested = { action: '{"parameters": {"html": "<p>a</p>", "title": "Chart"}}' }
    expect(renderedPage("pialo_render", completed(nested, accepted)))
      .toEqual({ html: "<p>a</p>", title: "Chart", ask: { kind: "show" } })
    // A field the call carried itself wins over the revived one, as in the plugin.
    const carried = { action: '{"ui": "root = Stack([])", "awaitAnswer": true}', ui: "root = Stack([q1])" }
    expect(renderedPage("pialo_render", running(carried))?.ui).toBe("root = Stack([q1])")
    // The call counts as waiting for the user, so the turn says so while it waits.
    expect(pialoToolCall("pialo_render", spilled)?.awaitsAnswer).toBe(true)
    // Anything that is not a spilled call adds nothing.
    expect(renderedPage("pialo_render", completed({ action: "render.page" }, accepted))).toBeNull()
    expect(renderedPage("pialo_render", completed({ action: "{not json" }, accepted))).toBeNull()
    expect(renderedPage("pialo_render", completed({ action: "[1, 2]" }, accepted))).toBeNull()
  })

  test("keeps the sibling fields of a spilled action whose parameters is not an object, as the plugin does", () => {
    for (const parameters of [null, [1, 2], "x", 5]) {
      const input = { action: JSON.stringify({ awaitAnswer: true, ui: "root = Stack([q1])", parameters }) }
      expect(renderedPage("pialo_render", running(input)))
        .toEqual({ html: "", ui: "root = Stack([q1])", title: "", ask: { kind: "waiting" } })
      expect(pialoToolCall("pialo_render", input)?.awaitsAnswer).toBe(true)
    }
  })

  test("reads a spilled action with the plugin's precedence", () => {
    // The spilled object's own parameters win over its siblings.
    const nested = { action: JSON.stringify({ html: "<p>sibling</p>", title: "Sibling", parameters: { html: "<p>nested</p>" } }) }
    expect(renderedPage("pialo_render", completed(nested, accepted)))
      .toEqual({ html: "<p>nested</p>", title: "Sibling", ask: { kind: "show" } })
    // A field the call carried itself, at the top level or in its parameters, wins over the spilled one.
    const spilled = JSON.stringify({ html: "<p>spilled</p>", title: "Spilled", awaitAnswer: true })
    expect(renderedPage("pialo_render", running({ action: spilled, html: "<p>own</p>" })))
      .toEqual({ html: "<p>own</p>", title: "Spilled", ask: { kind: "waiting" } })
    expect(renderedPage("pialo_render", completed({ action: spilled, parameters: { title: "Own", awaitAnswer: false } }, accepted)))
      .toEqual({ html: "<p>spilled</p>", title: "Own", ask: { kind: "show" } })
  })

  test("counts a spilled waiting call as waiting only on the render tool, which revives it", () => {
    const spilled = { action: JSON.stringify({ awaitAnswer: true, ui: "root = Stack([q1])" }) }
    expect(pialoToolCall("pialo_render", spilled)?.awaitsAnswer).toBe(true)
    expect(pialoToolCall("pialo_schedule", spilled)?.awaitsAnswer).toBe(false)
  })

  test("leaves a refused, unfinished, empty or foreign call to its tool row", () => {
    const input = { action: "render.page", parameters: { html: "<p>a</p>", title: "Chart" } }
    expect(renderedPage("pialo_render", completed(input, { pialo: { ok: false } }))).toBeNull()
    expect(renderedPage("pialo_render", completed(input))).toBeNull()
    expect(renderedPage("pialo_render", running(input))).toBeNull()
    expect(renderedPage("pialo_render", { status: "error", input, error: "refused", time: { start: 1, end: 2 } })).toBeNull()
    expect(renderedPage("pialo_render", completed({ parameters: { html: "  ", title: "Chart" } }, accepted))).toBeNull()
    expect(renderedPage("pialo", completed(input, accepted))).toBeNull()
  })

  test("names a page sent without a title after its own title or first heading, as the server does", () => {
    const titled = (html: string) => renderedPage("pialo_render", completed({ parameters: { html } }, accepted))?.title
    expect(titled("<title> Q3 &amp; Q4 </title><h1>Other</h1>")).toBe("Q3 & Q4")
    expect(titled("<title></title><h2>Release <b>2.4</b></h2>")).toBe("Release 2.4")
    expect(titled(`<h1>${"x".repeat(200)}</h1>`)).toBe("x".repeat(120))
    // Nothing names it: the chat shows its own word.
    expect(titled("<p>a</p>")).toBe("")
  })
})

describe("isShownInPlace", () => {
  const running = (input: ToolInput): ToolState => ({ status: "running", input, time: { start: 1 } })

  test("hoists a waiting page even when a harness stringified its awaitAnswer", () => {
    const waiting = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: "true" } }
    expect(isShownInPlace("pialo_render", running(waiting))).toBe(true)
    expect(isShownInPlace("pialo_render", { status: "error", input: waiting, error: "aborted", time: { start: 1, end: 2 } })).toBe(true)
    const notWaiting = { action: "render.page", parameters: { html: "<p>a</p>", title: "Pick", awaitAnswer: "false" } }
    expect(isShownInPlace("pialo_render", running(notWaiting))).toBe(false)
    expect(isShownInPlace("pialo_render", running({ ...notWaiting, parameters: { ...notWaiting.parameters, awaitAnswer: "yes" } }))).toBe(false)
  })
})

describe("pialoToolCall", () => {
  test("names a schedule action the way the status line does, and leaves an already-prefixed one alone", () => {
    expect(pialoToolCall("pialo_schedule", { action: "run", taskId: "t1" })).toEqual({ tool: "pialo_schedule", action: "schedule.run", awaitsAnswer: false })
    expect(pialoToolCall("pialo_schedule", { action: "schedule.list" })?.action).toBe("schedule.list")
  })

  test("summarizes a schedule call by action and the first line of its detail", () => {
    expect(toolDescription("pialo_schedule", { action: "update", parameters: { name: "Nightly sweep" } }, undefined))
      .toMatchObject({ kind: "text", value: "schedule.update · Nightly sweep" })
    expect(toolDescription("pialo_schedule", { action: "create", parameters: { body: "First line\nSecond line" } }, undefined))
      .toMatchObject({ kind: "text", value: "schedule.create · First line" })
  })

  test("reads a stringified awaitAnswer the way the plugin normalizes it", () => {
    expect(pialoToolCall("pialo_render", { action: "render.page", awaitAnswer: "true" })?.awaitsAnswer).toBe(true)
    expect(pialoToolCall("pialo_render", { action: "render.page", parameters: { awaitAnswer: "true" } })?.awaitsAnswer).toBe(true)
    expect(pialoToolCall("pialo_render", { action: "render.page", awaitAnswer: "false" })?.awaitsAnswer).toBe(false)
    expect(pialoToolCall("pialo_render", { action: "render.page", awaitAnswer: "yes" })?.awaitsAnswer).toBe(false)
    expect(pialoToolCall("pialo_render", { action: "render.page", awaitAnswer: "true" })?.action).toBe("render.page")
    // An explicit parameters object wins on a conflict, as it does in the plugin.
    expect(pialoToolCall("pialo_render", { action: "render.page", awaitAnswer: "true", parameters: { awaitAnswer: "false" } })?.awaitsAnswer).toBe(false)
  })
})

describe("executeNamespace", () => {
  const calls = (...tools: string[]) => ({ toolCalls: tools.map((tool) => ({ tool, status: "completed" })) })

  test("is the one namespace every call went to", () => {
    expect(executeNamespace(calls("linear.list_issues", "linear.get_workspace"))).toBe("linear")
    expect(executeNamespace(calls("pialo_schedule", "pialo_schedule"))).toBe("pialo_schedule")
  })

  test("is nothing for mixed namespaces, bare names, or no calls", () => {
    expect(executeNamespace(calls("linear.list_issues", "pialo_schedule"))).toBeUndefined()
    expect(executeNamespace(calls("pialo_schedule", "pialo_render"))).toBeUndefined()
    expect(executeNamespace(calls("custom_tool"))).toBeUndefined()
    expect(executeNamespace({})).toBeUndefined()
  })
})

describe("soleNamedCall", () => {
  test("is the one Pialo call of a script, and nothing for any other script", () => {
    const call = (tool: string) => ({ tool, status: "completed", input: { action: "list" } })
    expect(soleNamedCall({ toolCalls: [call("pialo_schedule")] })).toEqual({ tool: "pialo_schedule", input: { action: "list" }, status: "completed" })
    expect(soleNamedCall({ toolCalls: [{ tool: "pialo_render", status: "completed" }] })).toEqual({ tool: "pialo_render", input: {}, status: "completed" })
    expect(soleNamedCall({ toolCalls: [call("pialo_schedule"), call("pialo_render")] })).toBeUndefined()
    expect(soleNamedCall({ toolCalls: [call("cloud_dns_record_list")] })).toBeUndefined()
    expect(soleNamedCall({ toolCalls: [] })).toBeUndefined()
    expect(soleNamedCall(undefined)).toBeUndefined()
  })
})

describe("directToolName", () => {
  // Pairs read off the host protocol: the name in `metadata.toolCalls` of a Code
  // Mode script, and the name of the same tool's direct call. The MCP servers
  // were named `example`, `dash-srv`, `under_srv`, `dot.srv` and `space srv`.
  test("is the name a direct call of the same tool has", () => {
    expect(directToolName("example.findings")).toBe("example_findings")
    expect(directToolName("dash-srv.findings")).toBe("dash-srv_findings")
    expect(directToolName("under_srv.findings")).toBe("under_srv_findings")
    expect(directToolName("dot_srv.findings")).toBe("dot_srv_findings")
    expect(directToolName("space_srv.findings")).toBe("space_srv_findings")
  })

  test("joins every level of a nested namespace and leaves a bare name alone", () => {
    expect(directToolName("acme.billing.list_invoices")).toBe("acme_billing_list_invoices")
    expect(directToolName("custom_tool")).toBe("custom_tool")
  })
})

describe("soleDirectCall", () => {
  test("is the one call of a script under its direct name, with the call's arguments", () => {
    expect(soleDirectCall({ toolCalls: [{ tool: "example.findings", status: "completed", input: { scope: "Billing" } }] }))
      .toEqual({ tool: "example_findings", input: { scope: "Billing" }, status: "completed" })
    // A tool a host plugin adds has no namespace.
    expect(soleDirectCall({ toolCalls: [{ tool: "custom_tool", status: "completed" }] }))
      .toEqual({ tool: "custom_tool", input: {}, status: "completed" })
  })

  test("is nothing when the call did not complete or the script failed after it", () => {
    const call = { tool: "example.findings", input: { scope: "Billing" } }
    expect(soleDirectCall({ toolCalls: [{ ...call, status: "error" }] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [{ ...call, status: "running" }] })).toBeUndefined()
    // The host on a script that threw after its call returned.
    expect(soleDirectCall({ toolCalls: [{ ...call, status: "completed" }], error: true })).toBeUndefined()
  })

  test("is nothing for Code Mode's own search and fetch", () => {
    expect(soleDirectCall({ toolCalls: [{ tool: "fetch", status: "completed", input: { method: "GET", url: "https://example.com" } }] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [{ tool: "search", status: "completed", input: { query: "issues" } }] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [{ tool: "fetch.get", status: "completed" }] })?.tool).toBe("fetch_get")
  })

  test("is nothing for a name a built-in tool has", () => {
    expect(soleDirectCall({ toolCalls: [{ tool: "shell", status: "completed", input: { command: "ls" } }] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [{ tool: "Subagent", status: "completed" }] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [{ tool: "acme.shell", status: "completed" }] })?.tool).toBe("acme_shell")
  })

  test("counts arguments that are not an object as none", () => {
    expect(soleDirectCall({ toolCalls: [{ tool: "example.findings", status: "completed", input: ["Billing"] }] })?.input).toEqual({})
    expect(soleDirectCall({ toolCalls: [{ tool: "example.findings", status: "completed", input: "Billing" }] })?.input).toEqual({})
  })

  test("is nothing for a script that made several calls or none", () => {
    const call = { tool: "example.findings", status: "completed" }
    expect(soleDirectCall({ toolCalls: [call, call] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [call, { tool: "example.checks", status: "completed" }] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [] })).toBeUndefined()
    expect(soleDirectCall({ toolCalls: [{ status: "completed" }] })).toBeUndefined()
    expect(soleDirectCall({})).toBeUndefined()
    expect(soleDirectCall(undefined)).toBeUndefined()
  })
})


describe("subsession card states", () => {
  test("shows a proposal card only for own_initiative results and an offer card only while waiting", () => {
    const base = { status: "completed" as const, input: {}, output: "", time: { start: 1, end: 2 } }
    const proposal = { ...base, metadata: { details: { kind: "subsession", proposalId: "task_0123456789ab" } } }
    expect(subsessionProposalId("start_session", proposal)).toBe("task_0123456789ab")
    expect(isShownInPlace("start_session", proposal)).toBe(true)
    const answeredOffer = {
      ...base,
      metadata: { details: { kind: "subsession", proposalId: "task_0123456789ab", offer: "new_session" } },
    }
    expect(subsessionProposalId("start_session", answeredOffer)).toBeUndefined()
    expect(isShownInPlace("start_session", answeredOffer)).toBe(false)
    const startedProposal = {
      ...base,
      metadata: { details: { kind: "subsession", childSessionId: "child-1", proposalId: "task_0123456789ab" } },
    }
    expect(subsessionProposalId("start_session", startedProposal)).toBeUndefined()
    expect(isShownInPlace("start_session", startedProposal)).toBe(false)
    const waiting = { status: "running" as const, input: { initiation: "offer", title: "X" }, time: { start: 1 } }
    expect(isShownInPlace("start_session", waiting)).toBe(true)
    const brief = { ...waiting, input: { proposal_id: "task_0123456789ab", prompt: "Y" } }
    expect(isShownInPlace("start_session", brief)).toBe(false)
  })

  test("describes subsession tools and treats them as listing-neutral", () => {
    expect(toolDescription("start_session", { title: "Audit cache" }, undefined)).toEqual({ kind: "text", value: "Audit cache" })
    expect(toolDescription("hand_off_to_session", { title: "Finish migration" }, undefined)).toEqual({ kind: "text", value: "Finish migration" })
    expect(toolDescription("session_read", { target: "worker-1" }, undefined)).toEqual({ kind: "text", value: "worker-1" })
    expect(toolDescription("session_send", { target: "parent" }, undefined)).toEqual({ kind: "text", value: "parent" })

    for (const tool of ["start_session", "hand_off_to_session", "dismiss_task", "session_list", "session_read", "session_send"]) {
      expect(toolListingChanges(tool, {}, undefined)).toEqual([])
    }
  })
})
