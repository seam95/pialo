import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type {
  BeforeAgentStartEvent,
  ContextEvent,
  ContextEventResult,
  ExtensionAPI,
  ExtensionContext,
  ExtensionFactory,
  InlineExtension,
  SessionEntry,
  ToolCallEvent,
  ToolCallEventResult,
  ToolResultEvent,
} from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'vitest';

import { createPlanModeExtension, PLAN_CONTEXT_CUSTOM_TYPE, PLAN_MODE_EXTENSION_NAME } from './extension.js';
import { PLAN_MODE_GUIDANCE, PLAN_MODE_SECTION, parsePlanReviewOutput } from './guidance.js';
import { PLAN_MODE_ENTRY_TYPE, PLAN_SUPPRESSED_ENTRY_TYPE } from './state.js';

const tempDirs: string[] = [];
const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'pialo-plan-ext-')));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

type ObjectInlineExtension = Extract<InlineExtension, { factory: ExtensionFactory }>;
const isObjectExtension = (value: InlineExtension): value is ObjectInlineExtension => 'factory' in value;

type TestBeforeAgentStartEvent = Omit<BeforeAgentStartEvent, 'type' | 'prompt' | 'systemPrompt' | 'systemPromptOptions'> & {
  systemPromptOptions: { selectedTools: string[]; sections: Record<string, string> };
};
type BeforeAgentStartHandler = (event: BeforeAgentStartEvent, ctx: ExtensionContext) => Promise<void> | void;
type ToolCallHandler = (event: ToolCallEvent, ctx: ExtensionContext) => Promise<ToolCallEventResult | undefined> | ToolCallEventResult | undefined;
type ToolResultHandler = (event: ToolResultEvent, ctx: ExtensionContext) => Promise<void> | void;
type ContextHandler = (event: ContextEvent, ctx: ExtensionContext) => Promise<ContextEventResult | undefined> | ContextEventResult | undefined;
type LifecycleEvent = { type: 'turn_end' } | { type: 'agent_end' };
type LifecycleHandler = (event: LifecycleEvent, ctx: ExtensionContext) => Promise<void> | void;
type ContextMessage = ContextEvent['messages'][number];
interface PlanCustomEntryData {
  status?: string;
  branchEntryId?: string | null;
  planPath?: string | null;
  planRevision?: number;
  updatedAt?: number;
  suppressed?: string[];
}

const createHarness = (options: {
  directory: string;
  initialTools: string[];
  allTools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>;
  initialEntries?: SessionEntry[];
  planDirectory?: string;
  pluginEnabled?: boolean;
  allowedRestore?: (name: string) => boolean;
  consumeExecution?: () => boolean;
}) => {
  let entrySeq = 1;
  let activeTools = [...options.initialTools];
  const allTools = options.allTools ?? options.initialTools.map((name) => ({ name }));
  const branch: SessionEntry[] = [...(options.initialEntries ?? [])];
  const beforeAgentStartHandlers: BeforeAgentStartHandler[] = [];
  const toolCallHandlers: ToolCallHandler[] = [];
  const toolResultHandlers: ToolResultHandler[] = [];
  const contextHandlers: ContextHandler[] = [];
  const turnEndHandlers: LifecycleHandler[] = [];
  const agentEndHandlers: LifecycleHandler[] = [];
  const setActiveToolsCalls: string[][] = [];
  const stateChanges: Array<{ sessionId: string; leafId: string | null }> = [];

  const on: ExtensionAPI['on'] = (eventName, handler) => {
    switch (eventName) {
      case 'before_agent_start':
        // SAFETY: narrowed by switch on eventName matching ExtensionAPI.on overloads.
        beforeAgentStartHandlers.push(handler as BeforeAgentStartHandler);
        break;
      case 'tool_call':
        // SAFETY: narrowed by switch on eventName matching ExtensionAPI.on overloads.
        toolCallHandlers.push(handler as ToolCallHandler);
        break;
      case 'tool_result':
        // SAFETY: narrowed by switch on eventName matching ExtensionAPI.on overloads.
        toolResultHandlers.push(handler as ToolResultHandler);
        break;
      case 'context':
        // SAFETY: narrowed by switch on eventName matching ExtensionAPI.on overloads.
        contextHandlers.push(handler as ContextHandler);
        break;
      case 'turn_end':
        // SAFETY: narrowed by switch on eventName matching ExtensionAPI.on overloads.
        turnEndHandlers.push(handler as LifecycleHandler);
        break;
      case 'agent_end':
        // SAFETY: narrowed by switch on eventName matching ExtensionAPI.on overloads.
        agentEndHandlers.push(handler as LifecycleHandler);
        break;
      default:
        break;
    }
    return () => {};
  };

  // SAFETY: fake implements the ExtensionAPI members consumed by createPlanModeExtension.
  const pi = Object.assign({} as ExtensionAPI, {
    getActiveTools: () => [...activeTools],
    getAllTools: () => allTools,
    setActiveTools: (next: string[]) => {
      setActiveToolsCalls.push([...next]);
      activeTools = [...next];
    },
    appendEntry: (customType: string, data?: PlanCustomEntryData) => {
      const id = `e-${entrySeq++}`;
      branch.push({
        type: 'custom',
        id,
        parentId: branch.length > 0 ? branch[branch.length - 1]?.id ?? null : null,
        timestamp: new Date(1000 + entrySeq).toISOString(),
        customType,
        data,
      });
      return id;
    },
    on,
  });

  // SAFETY: fake implements the ExtensionContext members consumed by createPlanModeExtension.
  const ctx = Object.assign({} as ExtensionContext, {
    sessionManager: {
      getBranch: () => [...branch],
      getEntries: () => [...branch],
    },
  });

  const extDeps: Parameters<typeof createPlanModeExtension>[0] = {
    sessionId: 'ses-1',
    getDirectory: () => options.directory,
    getPlanDirectory: async () => options.planDirectory ?? 'docs/plans',
    isPluginEnabled: async () => options.pluginEnabled ?? true,
    isToolAllowedToRestore: async (name) => options.allowedRestore ? options.allowedRestore(name) : true,
    onStateChanged: (sessionId, updated) => {
      stateChanges.push({ sessionId, leafId: updated[updated.length - 1]?.id ?? null });
    },
  };
  if (options.consumeExecution) {
    extDeps.consumePendingExecutionTurn = options.consumeExecution;
  }
  const ext = createPlanModeExtension(extDeps);

  if (!isObjectExtension(ext)) {
    throw new Error('plan mode extension must be an object inline extension');
  }
  ext.factory(pi);

  return {
    name: ext.name,
    branch,
    getActiveTools: () => [...activeTools],
    setActiveToolsCalls,
    stateChanges,
    emitBeforeAgentStart: async (event: TestBeforeAgentStartEvent): Promise<void> => {
      for (const handler of beforeAgentStartHandlers) {
        // SAFETY: test event supplies the systemPromptOptions fields inspected by the plan-mode handler.
        await handler(event as BeforeAgentStartEvent, ctx);
      }
    },
    emitToolCall: async (event: ToolCallEvent): Promise<ToolCallEventResult | undefined> => {
      let last: ToolCallEventResult | undefined = undefined;
      for (const handler of toolCallHandlers) {
        last = await handler(event, ctx);
      }
      return last;
    },
    emitToolResult: async (event: ToolResultEvent): Promise<void> => {
      for (const handler of toolResultHandlers) {
        await handler(event, ctx);
      }
    },
    emitContext: async (event: ContextEvent): Promise<ContextEventResult | undefined> => {
      let last: ContextEventResult | undefined = undefined;
      for (const handler of contextHandlers) {
        last = await handler(event, ctx);
      }
      return last;
    },
    emitTurnEnd: async (): Promise<void> => {
      for (const handler of turnEndHandlers) {
        await handler({ type: 'turn_end' }, ctx);
      }
    },
    emitAgentEnd: async (): Promise<void> => {
      for (const handler of agentEndHandlers) {
        await handler({ type: 'agent_end' }, ctx);
      }
    },
  };
};

const makeBeforeAgentEvent = (selectedTools: string[], sections: Record<string, string> = {}): TestBeforeAgentStartEvent => ({
  messageType: 'custom',
  systemPromptOptions: { selectedTools, sections },
});

const makeContextEvent = (): ContextEvent => ({ type: 'context', messages: [] });

const readMessageContent = (message: ContextMessage | undefined): string => {
  if (!message || !('content' in message)) return '';
  const value = message.content;
  return Array.isArray(value) ? '' : String(value);
};

const readMessageCustomType = (message: ContextMessage | undefined): string => {
  if (!message || !('customType' in message)) return '';
  return String(message.customType);
};

describe('createPlanModeExtension', () => {
  it('tightens tools without repeating setActiveTools and respects restore predicates on exit', async () => {
    const dir = makeTempDir();
    const initialTools = ['read', 'grep', 'write', 'edit', 'bash', 'TodoWrite', 'enter_worktree', 'mcp_custom_ro'];
    const h = createHarness({
      directory: dir,
      initialTools,
      allTools: initialTools.map((name) => (
        name === 'mcp_custom_ro' ? { name, annotations: { readOnlyHint: true } } : { name }
      )),
      initialEntries: [{
        type: 'custom',
        id: 'm1',
        parentId: null,
        timestamp: new Date(1000).toISOString(),
        customType: PLAN_MODE_ENTRY_TYPE,
        data: { status: 'planning', branchEntryId: 'm1', planPath: null, planRevision: 0, updatedAt: 1000 },
      }],
      allowedRestore: (name) => name !== 'TodoWrite',
    });

    expect(h.name).toBe(PLAN_MODE_EXTENSION_NAME);
    const event1 = makeBeforeAgentEvent(h.getActiveTools());
    await h.emitBeforeAgentStart(event1);
    expect(h.getActiveTools()).toEqual(['read', 'grep', 'write', 'edit', 'bash']);
    expect(event1.systemPromptOptions.sections[PLAN_MODE_SECTION]).toBe(PLAN_MODE_GUIDANCE);
    expect(h.setActiveToolsCalls.length).toBe(1);

    const event2 = makeBeforeAgentEvent(h.getActiveTools());
    await h.emitBeforeAgentStart(event2);
    expect(h.setActiveToolsCalls.length).toBe(1);
    expect(event2.systemPromptOptions.sections[PLAN_MODE_SECTION]).toBe(PLAN_MODE_GUIDANCE);

    h.branch.push({
      type: 'custom',
      id: 'm2',
      parentId: 'm1',
      timestamp: new Date(2000).toISOString(),
      customType: PLAN_MODE_ENTRY_TYPE,
      data: { status: 'off', branchEntryId: 'm1', planPath: null, planRevision: 0, updatedAt: 2000 },
    });
    const exitEvent = makeBeforeAgentEvent(h.getActiveTools(), { [PLAN_MODE_SECTION]: PLAN_MODE_GUIDANCE });
    await h.emitBeforeAgentStart(exitEvent);
    expect(exitEvent.systemPromptOptions.sections[PLAN_MODE_SECTION]).toBeUndefined();
    expect(h.getActiveTools()).toContain('enter_worktree');
    expect(h.getActiveTools()).not.toContain('TodoWrite');
    expect(h.getActiveTools()).toContain('mcp_custom_ro');
    const lastSuppressed = [...h.branch].reverse().find((e) => e.type === 'custom' && e.customType === PLAN_SUPPRESSED_ENTRY_TYPE);
    expect(lastSuppressed?.type === 'custom' ? lastSuppressed.data : null).toEqual({ suppressed: [] });
  });

  it('guards write, edit, bash, and forbidden tools while keeping planning on turn end', async () => {
    const dir = makeTempDir();
    const h = createHarness({
      directory: dir,
      initialTools: ['read', 'write', 'edit', 'bash', 'TodoWrite', 'enter_worktree'],
      initialEntries: [{
        type: 'custom',
        id: 'm1',
        parentId: null,
        timestamp: new Date(1000).toISOString(),
        customType: PLAN_MODE_ENTRY_TYPE,
        data: { status: 'planning', branchEntryId: 'm1', planPath: null, planRevision: 0, updatedAt: 1000 },
      }],
    });

    const srcWrite = await h.emitToolCall({ type: 'tool_call', toolName: 'write', toolCallId: 'c1', input: { path: 'src/a.ts', content: 'x' } });
    expect(srcWrite).toMatchObject({ block: true });
    expect(existsSync(path.join(dir, 'src'))).toBe(false);

    const rmBash = await h.emitToolCall({ type: 'tool_call', toolName: 'bash', toolCallId: 'c2', input: { command: 'rm -rf /' } });
    expect(rmBash).toMatchObject({ block: true });

    const commitBash = await h.emitToolCall({ type: 'tool_call', toolName: 'bash', toolCallId: 'c3', input: { command: 'git commit -m x' } });
    expect(commitBash).toMatchObject({ block: true });

    const rgBash = await h.emitToolCall({ type: 'tool_call', toolName: 'bash', toolCallId: 'c4', input: { command: 'rg foo' } });
    expect(rgBash).toBeUndefined();

    expect(await h.emitToolCall({ type: 'tool_call', toolName: 'TodoWrite', toolCallId: 'c5', input: {} })).toMatchObject({ block: true });
    expect(await h.emitToolCall({ type: 'tool_call', toolName: 'enter_worktree', toolCallId: 'c6', input: {} })).toMatchObject({ block: true });

    const planA = await h.emitToolCall({ type: 'tool_call', toolName: 'write', toolCallId: 'c7', input: { path: 'docs/plans/a.md', content: '# A' } });
    expect(planA).toBeUndefined();
    const planBParallel = await h.emitToolCall({ type: 'tool_call', toolName: 'write', toolCallId: 'c8', input: { path: 'docs/plans/b.md', content: '# B' } });
    expect(planBParallel).toMatchObject({ block: true });

    await h.emitToolResult({ type: 'tool_result', toolName: 'write', toolCallId: 'c7', input: { path: 'docs/plans/a.md', content: '# A' }, content: [], details: undefined, isError: true });
    expect(await h.emitToolCall({ type: 'tool_call', toolName: 'write', toolCallId: 'c9', input: { path: 'docs/plans/b.md', content: '# B' } })).toBeUndefined();
    await h.emitToolResult({ type: 'tool_result', toolName: 'write', toolCallId: 'c9', input: { path: 'docs/plans/b.md', content: '# B' }, content: [], details: undefined, isError: false });

    const boundEntries = h.branch.filter((e) => e.type === 'custom' && e.customType === PLAN_MODE_ENTRY_TYPE);
    const lastBound = boundEntries[boundEntries.length - 1];
    expect(lastBound?.type === 'custom' ? lastBound.data : null)
      .toMatchObject({ status: 'planning', planPath: 'docs/plans/b.md', planRevision: 1 });

    expect(await h.emitToolCall({ type: 'tool_call', toolName: 'edit', toolCallId: 'c10', input: { path: 'docs/plans/a.md', edits: [] } })).toMatchObject({ block: true });
    expect(await h.emitToolCall({ type: 'tool_call', toolName: 'edit', toolCallId: 'c11', input: { path: 'docs/plans/b.md', edits: [] } })).toBeUndefined();
    await h.emitToolResult({ type: 'tool_result', toolName: 'edit', toolCallId: 'c11', input: { path: 'docs/plans/b.md', edits: [] }, content: [], details: undefined, isError: false });
    const lastEntry = h.branch[h.branch.length - 1];
    expect(lastEntry?.type === 'custom' ? lastEntry.data : null)
      .toMatchObject({ status: 'planning', planPath: 'docs/plans/b.md', planRevision: 2 });

    await h.emitTurnEnd();
    await h.emitAgentEnd();
    const latest = h.branch.filter((e) => e.type === 'custom' && e.customType === PLAN_MODE_ENTRY_TYPE).pop();
    expect(latest?.type === 'custom' ? latest.data : null).toMatchObject({ status: 'planning' });

    const ctxResult = await h.emitContext(makeContextEvent());
    const messages = ctxResult?.messages ?? [];
    expect(messages.some((m) => readMessageCustomType(m) === PLAN_CONTEXT_CUSTOM_TYPE && readMessageContent(m).includes('docs/plans/b.md'))).toBe(true);
    expect(PLAN_MODE_GUIDANCE).not.toContain('docs/plans/b.md');
  });

  it('keeps planning restrictions active even when plugin setting is disabled', async () => {
    const dir = makeTempDir();
    mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
    const h = createHarness({
      directory: dir,
      initialTools: ['read', 'write', 'edit', 'bash'],
      pluginEnabled: false,
      initialEntries: [{
        type: 'custom',
        id: 'm1',
        parentId: null,
        timestamp: new Date(1000).toISOString(),
        customType: PLAN_MODE_ENTRY_TYPE,
        data: { status: 'planning', branchEntryId: 'm1', planPath: null, planRevision: 0, updatedAt: 1000 },
      }],
    });
    expect(await h.emitToolCall({ type: 'tool_call', toolName: 'write', toolCallId: 'c1', input: { path: 'src/a.ts', content: 'x' } })).toMatchObject({ block: true });
    const ctxResult = await h.emitContext(makeContextEvent());
    expect(readMessageContent(ctxResult?.messages?.[0])).toContain('disabled');
  });
});

describe('parsePlanReviewOutput', () => {
  it('parses fenced JSON even after a prefix larger than 16 KiB', () => {
    const prefix = 'a'.repeat(20 * 1024);
    const raw = `${prefix}\n\`\`\`pialo-plan-review-json\n${JSON.stringify({
      summary: 'Two issues found.',
      findings: [
        { severity: 'high', title: 'Missing check', detail: 'Add symlink check.' },
        { severity: 'low', title: 'Minor copy', detail: 'Clarify wording.', section: 'Task 2' },
      ],
    })}\n\`\`\``;
    const parsed = parsePlanReviewOutput(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.summary).toBe('Two issues found.');
      expect(parsed.findings).toHaveLength(2);
      expect(parsed.findings[0]?.id).toBe('F-1');
      expect(parsed.findings[1]?.section).toBe('Task 2');
    }
  });

  it('rejects empty text and falls back to bounded raw text on non-JSON replies', () => {
    expect(parsePlanReviewOutput('   ').ok).toBe(false);
    const fallback = parsePlanReviewOutput('Unstructured review ' + 'z'.repeat(20 * 1024));
    expect(fallback.ok).toBe(true);
    if (fallback.ok) {
      expect(fallback.findings).toEqual([]);
      expect(fallback.rawFallback).toContain('truncated at 16 KiB');
      expect(Buffer.byteLength(fallback.rawFallback ?? '', 'utf8')).toBeLessThan(17 * 1024);
    }
  });
});
