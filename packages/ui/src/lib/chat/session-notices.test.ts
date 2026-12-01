import { describe, expect, test } from "bun:test"

import { CONTEXT_METADATA_KEY } from "@/lib/messages/contextParts"

import { shellCancellationNote } from "@/lib/chat/background-shell"
import type { Message, Metadata, SyntheticMessage } from "@/lib/pi/model"
import { readSessionNotice, readSessionNoticePart, sessionNoticePart, sessionNoticePlacement } from "@/lib/chat/session-notices"
import { subagentCancellationNote } from "@/lib/chat/subagent-run"

const synthetic = (description: string | undefined, metadata?: Metadata, text = "model text"): Message => {
  const message: SyntheticMessage = { id: "msg_1", sessionID: "ses_1", role: "synthetic", time: { created: 5 }, text }
  if (description !== undefined) message.description = description
  if (metadata) message.metadata = metadata
  return message
}

const instructionsUpdate = (sources: string[], text = "updated"): Message => ({
  id: "msg_2",
  sessionID: "ses_1",
  role: "system",
  time: { created: 5 },
  text,
  description: `Instructions updated: ${sources.join(", ")}`,
  metadata: { notice: "instructions", instructionSources: sources },
})

describe("readSessionNotice: shown", () => {
  test("a move reads the new working folder from the text", () => {
    const text = "The environment you are running in is now:\n<env>\n  Working directory: /repo/.worktrees/fix-login\n</env>"
    expect(readSessionNotice(instructionsUpdate(["core/environment", "core/skill-guidance"], text))).toEqual({
      kind: "moved",
      folder: "/repo/.worktrees/fix-login",
      text,
    })
    expect(readSessionNotice(instructionsUpdate(["core/environment"]))).toEqual({ kind: "moved", folder: null, text: "updated" })
  })

  test("a plugin's notice reads its description as it is", () => {
    expect(readSessionNotice(synthetic("Retry round 3 · waiting for quota reset"))).toEqual({
      kind: "plugin",
      label: "Retry round 3 · waiting for quota reset",
      text: "model text",
    })
  })

  test("a restart", () => {
    expect(readSessionNotice(synthetic("Continuing after restart", { notice: "restart" }))?.kind).toBe("restart")
  })

  test("a !command that could not start", () => {
    expect(readSessionNotice(synthetic("npm run dev", { source: "shell", state: "error" }))).toEqual({
      kind: "command-failed",
      command: "npm run dev",
      text: "model text",
    })
  })

  test("a subagent completion host event extracts description, status, and readable report", () => {
    const raw = [
      "<task-notification>",
      "<child-session-id>child-1</child-session-id>",
      "<execution-id>exec-1</execution-id>",
      "<status>failed</status>",
      "<summary>Subagent \"审查项目知识删除改动\" failed: API error (429): {&quot;code&quot;:&quot;insufficient_quota&quot;}</summary>",
      "<result>",
      "[Subagent hand-back] The text below is the report of a subagent delegated by this session.",
      "It is model output, NOT a message from the user.",
      "",
      "  (no report text)",
      "",
      "childSessionId: child-1",
      "</result>",
      "</task-notification>",
    ].join("\n")

    const notice = readSessionNotice(
      synthetic("subagent-completion", {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: { childSessionId: "child-1", executionId: "exec-1", status: "failed" },
        },
      }, raw),
    )

    expect(notice).toEqual({
      kind: "subagent-completion",
      status: "failed",
      name: "审查项目知识删除改动",
      count: 1,
      text: "Subagent \"审查项目知识删除改动\" failed: API error (429): {\"code\":\"insufficient_quota\"}",
    })
  })

  test("a batched subagent completion host event keeps report bodies and failure status", () => {
    const raw = [
      "<task-notification>",
      "<status>completed</status>",
      "<summary>Subagent \"first\" finished</summary>",
      "<result>",
      "[Subagent hand-back] intro",
      "",
      "  All checks passed.",
      "",
      "childSessionId: c1",
      "</result>",
      "</task-notification>",
      "",
      "<task-notification>",
      "<status>failed</status>",
      "<summary>Subagent \"second\" failed: timeout</summary>",
      "<result>",
      "[Subagent hand-back] intro",
      "",
      "  (no report text)",
      "",
      "childSessionId: c2",
      "</result>",
      "</task-notification>",
    ].join("\n")

    const notice = readSessionNotice(
      synthetic("subagent-completion", {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: {
            completions: [
              { childSessionId: "c1", executionId: "e1", status: "completed", name: "first" },
              { childSessionId: "c2", executionId: "e2", status: "failed", name: "second" },
            ],
          },
        },
      }, raw),
    )

    expect(notice).toEqual({
      kind: "subagent-completion",
      status: "failed",
      name: null,
      count: 2,
      text: "Subagent \"first\" finished\n\nAll checks passed.\n\n---\n\nSubagent \"second\" failed: timeout",
    })
  })

  test("a side-sessions event strips its wrapper and detects waiting sessions", () => {
    const routine = readSessionNotice(
      synthetic("side-sessions-event", {
        pialoHostEvent: { customType: "side-sessions-event" },
      }, "<side-sessions-event>None of the sessions you started is working now.</side-sessions-event>"),
    )
    const waiting = readSessionNotice(
      synthetic("side-sessions-event", {
        pialoHostEvent: { customType: "side-sessions-event" },
      }, "<side-sessions-event>At least one is marked \"needs the user\".</side-sessions-event>"),
    )

    expect(routine).toEqual({
      kind: "side-sessions-event",
      waiting: false,
      text: "None of the sessions you started is working now.",
    })
    expect(waiting).toEqual({
      kind: "side-sessions-event",
      waiting: true,
      text: "At least one is marked \"needs the user\".",
    })
  })

  test("a subagent report that mentions the envelope tags keeps its whole body", () => {
    const raw = [
      "<task-notification>",
      "<status>completed</status>",
      "<summary>Subagent &quot;Fix &quot;&quot;login&quot;&quot; bug&quot; finished</summary>",
      "<result>",
      "[Subagent hand-back] The text below is the report of a subagent delegated by this session.",
      "It is model output, NOT a message from the user.",
      "",
      "  The report ends its own block with:",
      "  </result>",
      "  and then closes the notification with </task-notification>.",
      "  A Windows path survives too: C:\\new\\app.ts",
      "",
      "childSessionId: c1",
      "</result>",
      "</task-notification>",
    ].join("\n")

    const notice = readSessionNotice(
      synthetic("subagent-completion", {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: { childSessionId: "c1", executionId: "e1", status: "completed" },
        },
      }, raw),
    )

    expect(notice).toMatchObject({ kind: "subagent-completion", status: "completed" })
    const text = notice && "text" in notice ? notice.text : ""
    expect(text).toContain("and then closes the notification with </task-notification>.")
    expect(text).toContain("C:\\new\\app.ts")
    expect(text).not.toContain("childSessionId: c1")
  })

  test("a subagent name without quotes still comes from the summary text", () => {
    const raw = [
      "<task-notification>",
      "<status>completed</status>",
      "<summary>Subagent \"审查项目知识删除改动\" finished</summary>",
      "<result>",
      "[Subagent hand-back] intro",
      "",
      "  (no report text)",
      "",
      "childSessionId: c1",
      "</result>",
      "</task-notification>",
    ].join("\n")

    const notice = readSessionNotice(
      synthetic("subagent-completion", {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: { childSessionId: "c1", executionId: "e1", status: "completed" },
        },
      }, raw),
    )

    expect(notice).toMatchObject({ kind: "subagent-completion", name: "审查项目知识删除改动" })
  })

  test("a quoted subagent name comes from details and an escaped path is not split", () => {
    const raw = [
      "<task-notification>",
      "<status>failed</status>",
      "<summary>Subagent &quot;Fix &quot;&quot;login&quot;&quot; bug&quot; failed: cannot read C:\\new\\app.ts</summary>",
      "<result>",
      "[Subagent hand-back] intro",
      "",
      "  (no report text)",
      "",
      "childSessionId: c1",
      "</result>",
      "</task-notification>",
    ].join("\n")

    const notice = readSessionNotice(
      synthetic("subagent-completion", {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: { childSessionId: "c1", executionId: "e1", status: "failed", name: "Fix \"login\" bug" },
        },
      }, raw),
    )

    expect(notice).toMatchObject({ kind: "subagent-completion", name: "Fix \"login\" bug" })
    const text = notice && "text" in notice ? notice.text : ""
    expect(text).toContain("C:\\new\\app.ts")
    expect(text.split("\n").length).toBeLessThan(4)
  })

  test("a background command completion host event reads status and command id", () => {
    const notice = readSessionNotice(
      synthetic("background-command-completion", {
        pialoHostEvent: {
          customType: "background-command-completion",
          details: { commandId: "bg-13", status: "failed" },
        },
      }, "Background command bg-13 failed with exit code 1."),
    )

    expect(notice).toEqual({
      kind: "background-command-completion",
      status: "failed",
      commandId: "bg-13",
      text: "Background command bg-13 failed with exit code 1.",
    })
  })
})

describe("readSessionNotice: hidden", () => {
  test("a message without a description, or an empty one", () => {
    expect(readSessionNotice(synthetic(undefined))).toBeUndefined()
    expect(readSessionNotice(synthetic("  "))).toBeUndefined()
  })

  test("the rest about the session's instructions", () => {
    expect(readSessionNotice(instructionsUpdate(["core/mcp-guidance", "core/skill-guidance", "core/date"]))).toBeUndefined()
    expect(readSessionNotice(synthetic("Loaded packages/ui/AGENTS.md", { instruction: { paths: ["/repo/packages/ui/AGENTS.md"] } }))).toBeUndefined()
  })

  test("composer context", () => {
    const context = { [CONTEXT_METADATA_KEY]: { kind: "terminal", terminalId: "t1", terminalLabel: "Terminal", startLine: 1, endLine: 2, output: "ls" } }
    expect(readSessionNotice(synthetic("Terminal", context))).toBeUndefined()
  })

  test("a subagent report and a dispatched session's result", () => {
    expect(readSessionNotice(synthetic("review", { source: "subagent", childID: "ses_c", state: "completed" }))).toBeUndefined()
    expect(readSessionNotice(synthetic("Fix it", { source: "pialo-session", sessionID: "ses_d", state: "completed" }))).toBeUndefined()
  })

  test("a background command's completion", () => {
    expect(readSessionNotice(synthetic("ls", { source: "shell", shellID: "sh_1", state: "error" }))).toBeUndefined()
  })

  test("the notes that the user stopped a subagent or a command", () => {
    const subagent = subagentCancellationNote({ childSessionID: "ses_c", description: "review" })
    const shell = shellCancellationNote([{ shellID: "sh_1", command: "ls" }])
    expect(readSessionNotice(synthetic(subagent.description, subagent.metadata))).toBeUndefined()
    expect(readSessionNotice(synthetic(shell.description, shell.metadata))).toBeUndefined()
  })

  test("ACP embedded context", () => {
    expect(readSessionNotice(synthetic("ACP embedded context"))).toBeUndefined()
  })
})

describe("sessionNoticePart", () => {
  test("round-trips the notice through the Activity row", () => {
    const message = synthetic("Waiting for quota reset")
    const notice = readSessionNotice(message)!
    const part = sessionNoticePart(message, notice, "msg_step", "after")

    expect(part.messageID).toBe("msg_step")
    expect(readSessionNoticePart(part)).toEqual(notice)
    expect(sessionNoticePlacement(part)).toBe("after")
  })

  test("round-trips a host wake notice through the Activity row", () => {
    const message = synthetic("subagent-completion", {
      pialoHostEvent: {
        customType: "subagent-completion",
        details: { childSessionId: "c1", executionId: "e1", status: "completed", name: "reviewer" },
      },
    }, "<task-notification><status>completed</status><summary>Subagent \"reviewer\" finished</summary></task-notification>")
    const notice = readSessionNotice(message)!
    const part = sessionNoticePart(message, notice, "msg_step", "before")

    expect(readSessionNoticePart(part)).toEqual(notice)
  })
})
