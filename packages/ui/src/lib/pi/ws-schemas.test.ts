import { expect, test } from "bun:test"
import { WS_METHODS } from "@pialo/contracts"

import { parseMethodResult, parseServerFrame, parseSessionSummary } from "./ws-schemas"

test("accepts a shared default model change and rejects invalid thinking levels", () => {
  const push = {
    channel: "host.defaultsChanged",
    data: { configured: true, model: { provider: "magpie-pialo", id: "vendor/model" }, thinkingLevel: "high" },
  }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  const unreadable = { ...push, data: null }
  expect(parseServerFrame(JSON.stringify(unreadable))).toEqual({ kind: "push", push: unreadable })
  expect(parseServerFrame(JSON.stringify({ ...push, data: { ...push.data, thinkingLevel: "unknown" } }))).toBeNull()
})

test("keeps a subagent's model and thinking level in list and transcript results", () => {
  const summary = {
    childSessionId: "child-1",
    role: "reviewer",
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "high",
    description: "Review the diff",
    status: "running",
    startedAt: 1,
  }
  expect(parseMethodResult(WS_METHODS.subagentList, { subagents: [summary] })).toEqual({ subagents: [summary] })
  expect(parseMethodResult(WS_METHODS.subagentTranscript, { summary, messages: [] })).toEqual({ summary, messages: [] })
})

test("decodes backgroundCommand.output with and without pagination metadata", () => {
  const command = {
    id: "bg-11111111-1111-4111-8111-111111111111",
    command: "bun test",
    status: "failed" as const,
    startedAt: 1,
    endedAt: 2,
    exitCode: 1,
    truncated: true,
    directory: "/repo",
  }
  expect(parseMethodResult(WS_METHODS.backgroundCommandOutput, { command, output: "tail" })).toEqual({ command, output: "tail" })
  const page = {
    startLine: 201,
    endLine: 400,
    totalLines: 400,
    totalBytes: 12000,
    hasMoreBefore: true,
    hasMoreAfter: false,
    truncated: true,
    unchanged: false,
    issue: "command_limit" as const,
    retainedEndLine: 300,
  }
  expect(parseMethodResult(WS_METHODS.backgroundCommandOutput, { command, output: "tail", page })).toEqual({ command, output: "tail", page })
  expect(() => parseMethodResult(WS_METHODS.backgroundCommandOutput, {
    command,
    output: "tail",
    page: { ...page, issue: "unknown_issue" },
  })).toThrow()
})

test("decodes host Pi settings results and pushes", () => {
  const settings = {
    transport: "websocket",
    steeringMode: "all",
    followUpMode: "one-at-a-time",
    compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
    retry: { enabled: true, maxRetries: 3 },
    modelThinkingLevels: { "openai/gpt-5": "high" },
    shellPath: null,
    npmCommand: ["pnpm", "--silent"],
    codemodeEnabled: true,
  }
  expect(parseMethodResult(WS_METHODS.hostPiSettingsGet, settings)).toEqual(settings)
  expect(parseMethodResult(WS_METHODS.hostPiSettingsSet, settings)).toEqual(settings)

  const push = { channel: "host.piSettingsChanged", data: settings }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  const unreadable = { ...push, data: null }
  expect(parseServerFrame(JSON.stringify(unreadable))).toEqual({ kind: "push", push: unreadable })
  expect(parseServerFrame(JSON.stringify({
    ...push,
    data: { ...settings, transport: "carrier-pigeon" },
  }))).toBeNull()
  expect(parseServerFrame(JSON.stringify({
    ...push,
    data: { ...settings, compaction: { ...settings.compaction, reserveTokens: -1 } },
  }))).toBeNull()
})

test("decodes managed catalog results and catalog.changed pushes", () => {
  const managed = {
    id: "user:skills/review/SKILL.md",
    name: "review",
    description: "Review changes",
    path: "/agent/skills/review/SKILL.md",
    scope: "user" as const,
    enabled: true,
    readOnly: false,
    shadowed: false,
    effective: true,
    admitted: true,
    globalEnabled: true,
    projectOverride: null,
    disableModelInvocation: false,
  }
  const snapshot = { directory: null, skills: [managed] }
  expect(parseMethodResult(WS_METHODS.skillsListManaged, snapshot)).toEqual(snapshot)

  const document = {
    id: managed.id,
    content: "---\nname: review\n---\n\nBody.\n",
    metadata: {
      name: managed.name,
      description: managed.description,
      scope: managed.scope,
      path: managed.path,
      readOnly: false,
      mtimeMs: 12,
      disableModelInvocation: false,
    },
  }
  const saveResult = {
    document,
    snapshot,
    refresh: { completed: [managed.path], deferred: [], failed: [] },
  }
  expect(parseMethodResult(WS_METHODS.skillsSave, saveResult)).toEqual(saveResult)
  expect(parseMethodResult(WS_METHODS.promptsList, {
    directory: null,
    prompts: [{
      id: "user:prompts/review.md",
      name: "review",
      description: "Review",
      path: "/agent/prompts/review.md",
      scope: "user",
      readOnly: false,
    }],
  })).toMatchObject({ prompts: [{ id: "user:prompts/review.md" }] })

  const push = { channel: "catalog.changed", data: { scope: "project", directory: "/project" } }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  expect(parseServerFrame(JSON.stringify({ ...push, data: { scope: "elsewhere", directory: null } }))).toBeNull()
})

test("decodes session context breakdown and rejects invalid kinds or negative tokens", () => {
  const valid = {
    model: "anthropic/claude-sonnet-4-6",
    contextWindow: 200_000,
    usedTokens: 12_000,
    compacted: false,
    measured: true,
    categories: [
      { id: "messages", kind: "used", tokens: 9_000 },
      { id: "system_prompt", kind: "used", tokens: 3_000 },
      { id: "free_space", kind: "free", tokens: 188_000 },
      { id: "mcp_tools_deferred", kind: "deferred", tokens: 4_500 },
    ],
    memoryFiles: [{ path: "/repo/AGENTS.md", scope: "project", tokens: 200 }],
    mcpTools: [{
      name: "mcp__github__get_pr",
      serverName: "github",
      toolName: "get_pr",
      exposure: "codemode",
      loaded: false,
      tokens: 350,
    }],
    mcpInstructions: [{ serverName: "github", tokens: 40 }],
    skills: [{ name: "review", path: "/repo/.agents/skills/review/SKILL.md", scope: "project", tokens: 120 }],
  }
  expect(parseMethodResult(WS_METHODS.sessionContextBreakdown, valid)).toEqual(valid)
  expect(() => parseMethodResult(WS_METHODS.sessionContextBreakdown, {
    ...valid,
    categories: [{ id: "messages", kind: "unknown", tokens: 10 }],
  })).toThrow()
  expect(() => parseMethodResult(WS_METHODS.sessionContextBreakdown, {
    ...valid,
    categories: [{ id: "messages", kind: "used", tokens: -1 }],
  })).toThrow()
})

test("keeps the hot reload state and the package origin of extension entries", () => {
  const catalog = {
    packages: [{ source: "npm:fixture-plugin", scope: "user" as const, enabled: true, installedPath: "/agent/extensions/fixture-plugin" }],
    extensions: [
      { path: "/agent/extensions/fixture-plugin/index.ts", tools: ["fixture_tool"], commands: ["/fixture"], scope: "user" as const, packageSource: "npm:fixture-plugin" },
      { path: "/agent/extensions/local.ts", id: "extension:/agent/extensions/local.ts", tools: [], commands: [], enabled: true, activationState: "applying" as const },
      { path: "builtin:subsessions", id: "builtin:subsessions", tools: ["start_session"], commands: [], enabled: false, activationState: "failed" as const },
    ],
    skills: [],
    prompts: [],
    themes: [],
    installFailures: [],
  }
  expect(parseMethodResult(WS_METHODS.packagesList, catalog)).toEqual(catalog)
})

test("decodes agent definition results and keeps the fields the role editor does not show", () => {
  const definition = {
    source: "user:agents/worker.md",
    scope: "user",
    file: "agents/worker.md",
    name: "worker",
    description: "Fixes the fixture",
    prompt: "FIXER PROMPT",
    model: "fixture/child",
    thinking: "medium",
    tools: ["read", "edit"],
    maxTurns: 12,
    version: "v1",
    effective: true,
  }
  const snapshot = {
    directory: null,
    projectTrusted: false,
    definitions: [definition],
    diagnostics: [{ source: "user:agents/broken.md", file: "agents/broken.md", name: "broken", reason: "the file has no prompt" }],
  }

  expect(parseMethodResult(WS_METHODS.agentsList, snapshot)).toEqual(snapshot)
  expect(parseMethodResult(WS_METHODS.agentsSave, { definition, snapshot })).toEqual({ definition, snapshot })
  expect(() => parseMethodResult(WS_METHODS.agentsSave, { definition: { ...definition, scope: "team" }, snapshot })).toThrow()
  expect(() => parseMethodResult(WS_METHODS.agentsSave, { definition: { ...definition, thinking: "deep" }, snapshot })).toThrow()
})

test("reads a flat session todo snapshot and rejects invalid items", () => {
  const snapshot = {
    revision: 2,
    todos: [
      { content: "Write tests", status: "in_progress", activeForm: "Writing tests" },
      { content: "Ship it", status: "completed", activeForm: "Shipping it" },
    ],
  }

  expect(parseMethodResult(WS_METHODS.sessionTodosGet, snapshot)).toEqual(snapshot)

  const push = { channel: "session.todosChanged", data: { directory: "/project", sessionId: "ses_a", ...snapshot } }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })

  for (const revision of [undefined, -1, 1.5, Number.MAX_SAFE_INTEGER + 2]) {
    expect(() => parseMethodResult(WS_METHODS.sessionTodosGet, { ...snapshot, revision })).toThrow()
  }
  expect(() => parseMethodResult(WS_METHODS.sessionTodosGet, { revision: 2 })).toThrow()
  expect(() => parseMethodResult(WS_METHODS.sessionTodosGet, { revision: 2, todos: [{ content: "Task", status: "done", activeForm: "Doing" }] })).toThrow()
  expect(() => parseMethodResult(WS_METHODS.sessionTodosGet, { revision: 2, todos: [{ content: "Task", status: "pending", activeForm: "" }] })).toThrow()
  // SAFETY: these removed method names are passed on purpose, to prove the result map no longer holds them.
  const removedMethods = ["session.todosAdd", "session.todosRemove"] as never[]
  for (const method of removedMethods) expect(() => parseMethodResult(method, snapshot)).toThrow()
  expect(parseServerFrame(JSON.stringify({ ...push, data: { ...push.data, revision: -1 } }))).toBeNull()
  expect(parseServerFrame(JSON.stringify({ ...push, data: { ...push.data, sessionId: "" } }))).toBeNull()
})

test("session.fork reports a cancelled fork without a session and rejects a null session on its own", () => {
  expect(parseMethodResult(WS_METHODS.sessionFork, { session: null, cancelled: true })).toEqual({ session: null, cancelled: true })
  expect(() => parseMethodResult(WS_METHODS.sessionFork, { session: null })).toThrow()
})

test("keeps extended subsession lineage fields and briefOwed on session summaries", () => {
  const summary = {
    sessionId: "child",
    directory: "/tmp/project",
    title: "Child",
    model: null,
    thinkingLevel: "medium",
    isStreaming: false,
    messageCount: 0,
    updatedAt: 1,
    live: true,
    lineage: {
      kind: "subsession",
      parentSessionId: "parent",
      name: "review-bot",
      sharedCheckout: true,
      startedBy: "offer",
      worktreeBranch: "pialo/subagent-x",
    },
    briefOwed: true,
  }
  expect(parseSessionSummary(summary)).toEqual(summary)
})

test("decodes session stats and the extended context breakdown", () => {
  const stats = {
    sessionId: "session-1",
    totalMessages: 12,
    tokens: { input: 100, output: 40, cacheRead: 900, cacheWrite: 20, reasoning: 15, total: 1060 },
    cost: 0.42,
    contextUsage: { tokens: 1060, contextWindow: 200000, percent: 0.53 },
  }
  expect(parseMethodResult(WS_METHODS.sessionGetStats, { stats })).toEqual({ stats })
  expect(() => parseMethodResult(WS_METHODS.sessionGetStats, {
    stats: { ...stats, tokens: { ...stats.tokens, input: -1 } },
  })).toThrow()
  expect(() => parseMethodResult(WS_METHODS.sessionGetStats, {
    stats: { ...stats, contextUsage: { tokens: null, contextWindow: -1, percent: null } },
  })).toThrow()
  expect(parseMethodResult(WS_METHODS.sessionGetStats, {
    stats: { ...stats, contextUsage: { tokens: 250_000, contextWindow: 200_000, percent: 125 } },
  })).toMatchObject({ stats: { contextUsage: { percent: 125 } } })

  const breakdown = {
    model: "anthropic/claude-opus-4-1",
    contextWindow: 200000,
    usedTokens: 1000,
    compacted: false,
    measured: true,
    categories: [{ id: "messages", kind: "used", tokens: 1000 }],
    memoryFiles: [],
    mcpTools: [],
    mcpInstructions: [],
    skills: [],
    messageBreakdown: {
      toolResults: 600,
      assistantTextAndCalls: 200,
      reasoning: 100,
      userAndAttachments: 100,
      topTools: [{ name: "bash", calls: 3, tokens: 400 }],
    },
    events: [
      { id: "e1", kind: "compaction", timestamp: 1, summary: "trimmed", tokensBefore: 5000, tokensAfter: 1000 },
      { id: "e2", kind: "model_switch", timestamp: 2, fromModel: "a/b", toModel: "c/d" },
    ],
  }
  expect(parseMethodResult(WS_METHODS.sessionContextBreakdown, breakdown)).toEqual(breakdown)
  expect(() => parseMethodResult(WS_METHODS.sessionContextBreakdown, {
    ...breakdown,
    messageBreakdown: { ...breakdown.messageBreakdown, toolResults: -1 },
  })).toThrow()
})

test("decodes the extended context breakdown details and cache-miss events", () => {
  const breakdown = {
    model: "anthropic/claude-opus-4-1",
    contextWindow: 200_000,
    usedTokens: 1_000,
    compacted: false,
    measured: true,
    categories: [{ id: "messages", kind: "used", tokens: 1_000 }],
    memoryFiles: [],
    mcpTools: [],
    mcpInstructions: [],
    skills: [],
    systemPromptSections: [
      { name: "base", tokens: 900 },
      { name: "pialo-todos", tokens: 120 },
    ],
    systemTools: [{ name: "bash", exposure: "direct", loaded: true, tokens: 320 }],
    cacheWaste: { missedTokens: 4_096, missedCost: 0.012, missCount: 2 },
    trendSteps: [{
      entryId: "entry-1",
      index: 0,
      turn: 0,
      role: "assistant",
      label: "Step 1",
      timestamp: 1,
      windowTokens: 12_000,
      delta: 800,
      prefixTokens: 3_000,
      assistantTokens: 500,
      toolResultTokens: 8_500,
      cacheReadTokens: 9_000,
      cacheWriteTokens: 1_000,
      uncachedInputTokens: 2_000,
      cacheHitPercent: 75,
      durationMs: 4_200,
      outputTokens: 480,
      cost: 0.03,
      flag: "cache_miss",
      missedTokens: 4_096,
      missedCost: 0.012,
    }],
    events: [
      { id: "e1", kind: "compaction", timestamp: 1, tokensBefore: 5_000, tokensAfter: 1_000, entryId: "c1" },
      {
        id: "e2",
        kind: "cache_miss",
        timestamp: 2,
        entryId: "a2",
        missedTokens: 4_096,
        missedCost: 0.012,
        idleMs: 360_000,
        modelChanged: false,
      },
    ],
  }
  expect(parseMethodResult(WS_METHODS.sessionContextBreakdown, breakdown)).toEqual(breakdown)
  expect(() => parseMethodResult(WS_METHODS.sessionContextBreakdown, {
    ...breakdown,
    events: [{ id: "e3", kind: "cache_miss", timestamp: 1, missedTokens: -1 }],
  })).toThrow()
})

test("decodes a context request snapshot and rejects invalid items", () => {
  const snapshot = {
    model: "anthropic/claude-opus-4-1",
    contextWindow: 200_000,
    selectedStepId: "current",
    totalTokens: 12_000,
    compacted: false,
    truncated: false,
    steps: [{
      id: "entry-1",
      index: 0,
      turn: 0,
      role: "assistant" as const,
      label: "Step 1",
      timestamp: 1,
      windowTokens: 12_000,
      delta: 800,
      cacheReadTokens: 9_000,
      cacheWriteTokens: 1_000,
      uncachedInputTokens: 2_000,
      cacheHitPercent: 75,
      durationMs: 4_200,
      flag: null,
    }],
    toolSchemas: {
      bash: { name: "bash", description: "Run a command", parameters: { type: "object" } },
    },
    items: [{
      id: "item-1",
      entryId: "entry-1",
      toolCallId: "call-1",
      category: "tool_result" as const,
      kind: "tool_result" as const,
      title: "bash",
      tokens: 320,
      isNew: true,
      step: 0,
      turn: 0,
      timestamp: 1,
      meta: { tool: "bash" },
      toolName: "bash",
      toolArgs: { command: "ls" },
      toolResult: "file.txt",
      raw: { role: "toolResult" },
      truncated: false,
    }],
  }
  expect(parseMethodResult(WS_METHODS.sessionContextRequest, snapshot)).toEqual(snapshot)
  expect(() => parseMethodResult(WS_METHODS.sessionContextRequest, {
    ...snapshot,
    items: [{ ...snapshot.items[0], category: "browser" }],
  })).toThrow()
  expect(() => parseMethodResult(WS_METHODS.sessionContextRequest, {
    ...snapshot,
    items: [{ ...snapshot.items[0], tokens: -1 }],
  })).toThrow()
})

test("decodes subsession proposal pushes and RPC results", () => {
  const proposal = {
    proposalId: "task_0123456789ab",
    parentSessionId: "parent",
    title: "Follow up",
    prompt: "Fix the flaky test",
    background: "Context",
    context: "fresh",
    status: "pending",
    createdAt: 1,
    expiresAt: 2,
  }
  const push = { channel: "subsession.proposalsChanged", data: { parentSessionId: "parent", proposals: [proposal] } }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  expect(parseMethodResult(WS_METHODS.subsessionListProposals, { proposals: [proposal] })).toEqual({ proposals: [proposal] })
  expect(parseMethodResult(WS_METHODS.subsessionDismissProposal, { dismissed: true })).toEqual({ dismissed: true })
  expect(parseMethodResult(WS_METHODS.subsessionStartProposal, {
    session: {
      sessionId: "child",
      directory: "/tmp/project",
      title: "Child",
      model: null,
      thinkingLevel: "medium",
      isStreaming: false,
      messageCount: 1,
      updatedAt: 1,
      live: true,
    },
  })).toMatchObject({ session: { sessionId: "child" } })
})

test("decodes subsession queued notes pushes and RPC results", () => {
  const snapshot = {
    parentSessionId: "parent",
    wakePausedReason: "wake_cap" as const,
    notes: [{
      noteId: "note-1",
      parentSessionId: "parent",
      childSessionId: "child-1",
      title: "Phase 2",
      ending: "finished" as const,
      turnOrigin: "agent" as const,
      excerpt: "Task 14 done",
      totalChars: 12,
      createdAt: 100,
      name: "phase-2",
      worktreeBranch: "upstream-security-sync",
      contextUsage: {
        tokens: 925_000,
        contextWindow: 1_000_000,
        percent: 92.5,
        compactAtTokens: 800_000,
      },
    }],
  }
  const push = { channel: "subsession.queuedNotesChanged", data: snapshot }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  expect(parseMethodResult(WS_METHODS.subsessionListQueuedNotes, snapshot)).toEqual(snapshot)
  expect(parseServerFrame(JSON.stringify({
    channel: "subsession.queuedNotesChanged",
    data: { parentSessionId: "parent", notes: [], wakePausedReason: "unknown_reason" },
  }))).toBeNull()
})

test("decodes session waits RPC results and pushes", () => {
  const snapshot = {
    revision: 3,
    sessionId: "session-1",
    waits: [{
      waitId: "wait-1",
      sessionId: "session-1",
      source: "timer" as const,
      label: "poll build",
      status: "waiting" as const,
      startedAt: 100,
      nextCheckAt: 300,
      expiresAt: 9_000,
    }],
    wakePausedReason: null,
  }
  const push = { channel: "session.waitsChanged", data: snapshot }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  expect(parseMethodResult(WS_METHODS.sessionListWaits, snapshot)).toEqual(snapshot)
  expect(parseMethodResult(WS_METHODS.sessionStopWait, snapshot)).toEqual(snapshot)
  expect(parseServerFrame(JSON.stringify({
    channel: "session.waitsChanged",
    data: { revision: 1, sessionId: "s", waits: [{ bad: true }], wakePausedReason: null },
  }))).toBeNull()
  expect(parseServerFrame(JSON.stringify({
    channel: "session.waitsChanged",
    data: { revision: 1, sessionId: "s", waits: [], wakePausedReason: "not_a_reason" },
  }))).toBeNull()
})

test("keeps an MCP server's display label apart from its grant fingerprint", () => {
  const server = {
    name: "tavily",
    scope: "user",
    source: "/home/me/.pi/agent/mcp.json",
    transport: "stdio",
    state: "connected",
    enabled: true,
    fingerprint: "entry-fingerprint",
    target: "grant-fingerprint",
    targetLabel: "npx -y tavily-mcp",
  }
  expect(parseMethodResult(WS_METHODS.mcpStatus, {
    directory: null,
    servers: [server],
    projectTrusted: false,
  })).toEqual({
    directory: null,
    servers: [server],
    projectTrusted: false,
  })
})

test("decodes a session move and a directory change carrying worktree metadata", () => {
  expect(parseMethodResult(WS_METHODS.sessionMove, { sessionId: "ses_1", from: "/repo", to: "/repo-wt" }))
    .toEqual({ sessionId: "ses_1", from: "/repo", to: "/repo-wt" })
  const push = {
    channel: "session.directoryChanged",
    data: {
      sessionId: "ses_1",
      from: "/repo",
      to: "/repo-wt",
      worktree: {
        path: "/repo-wt",
        branch: "feature",
        name: "feature",
        head: "abc123",
        projectDirectory: "/repo",
      },
    },
  }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: "push", push })
  const legacy = { channel: "session.directoryChanged", data: { sessionId: "ses_1", from: "/repo", to: "/repo" } }
  expect(parseServerFrame(JSON.stringify(legacy))).toEqual({ kind: "push", push: legacy })
})

test('keeps the message of a plain extension select dialog', () => {
  const push = {
    channel: 'pi.extensionUi',
    data: {
      id: 'dialog-1',
      sessionId: 'ses_1',
      kind: 'select',
      title: 'Uncommitted changes in current workspace',
      message: '2 file(s) have uncommitted changes:\n  one.ts\n  two.ts',
      options: ['Move session only', 'Cancel'],
    },
  }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: 'push', push })
})

test('validates session.planChanged pushes and plan RPC responses', () => {
  const sampleState = {
    sessionId: 'ses_plan',
    directory: '/repo',
    enabled: true,
    status: 'planning',
    branchEntryId: 'e1',
    leafId: 'e2',
    planDirectory: 'docs/plans',
    planPath: 'docs/plans/auth.md',
    planRevision: 2,
    planHash: 'abc123',
    planError: null,
    updatedAt: 1700000000000,
    approvalId: null,
    approvedAt: null,
    approvedPlanPath: null,
    approvedPlanHash: null,
    targetSessionId: null,
    targetDirectory: null,
    review: {
      reviewId: 'r1',
      branchEntryId: 'e1',
      status: 'completed',
      startedAt: 1700000000001,
      finishedAt: 1700000000009,
      planPath: 'docs/plans/auth.md',
      planHash: 'abc123',
      summary: 'One issue found.',
      findings: [
        { id: 'F-1', severity: 'high', title: 'Check expiry', detail: 'Enforce TTL.' },
      ],
    },
    reviewStale: false,
    revision: 3,
  }
  const push = { channel: 'session.planChanged', data: sampleState }
  expect(parseServerFrame(JSON.stringify(push))).toEqual({ kind: 'push', push })
  expect(parseMethodResult(WS_METHODS.sessionPlanGet, sampleState)).toEqual(sampleState)
  expect(parseMethodResult(WS_METHODS.sessionPlanSetMode, sampleState)).toEqual(sampleState)
  expect(parseMethodResult(WS_METHODS.sessionPlanReview, sampleState)).toEqual(sampleState)
  expect(parseMethodResult(WS_METHODS.sessionPlanReviewStop, sampleState)).toEqual(sampleState)
  const dirtyDecision = {
    ok: false,
    requiresDirtyDecision: true,
    dirtyFiles: ['src/index.ts'],
    totalDirtyFiles: 1,
  }
  expect(parseMethodResult(WS_METHODS.sessionPlanApprove, dirtyDecision)).toEqual(dirtyDecision)
  expect(parseMethodResult(WS_METHODS.sessionPlanApprove, {
    ok: true,
    state: sampleState,
    targetSessionId: 'ses_exec',
    targetDirectory: '/repo-wt',
  })).toEqual({
    ok: true,
    state: sampleState,
    targetSessionId: 'ses_exec',
    targetDirectory: '/repo-wt',
  })
})
