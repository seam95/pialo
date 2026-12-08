import { describe, expect, it, vi } from 'vitest';

import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

import type { ToolCallEvent } from '@earendil-works/pi-coding-agent';

import type { ToolGateContext, ToolGateEvent } from './tool-setting-gate.js';
import {
  createWorktreeExtension,
  type EnterWorktreeInspection,
  type EnterWorktreeOutcome,
  type IntegrateWorktreeOutcome,
  type IntegrateWorktreePlan,
  type WorktreeExtensionApi,
  type WorktreeExtensionDependencies,
} from './worktree.js';

interface ToolArguments {
  name?: string;
  from?: string;
  target_branch?: string;
  delete_worktree?: boolean;
}

type ToolHandler = (toolCallId: string, args: ToolArguments) => Promise<{
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
  terminate?: boolean;
  details?: unknown;
}>;

type GateHandler = (event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>;
type ToolCallHandler = (event: ToolCallEvent, ctx: ToolGateContext) => Promise<ToolCallBlockResult | undefined>;
interface ToolCallBlockResult {
  block?: boolean;
  terminate?: boolean;
  reason?: string;
}
type HandledEvent = 'before_agent_start' | 'tool_call';
type AnyHandler = GateHandler | ToolCallHandler;

const createPi = () => {
  const tools = new Map<string, ToolDefinition>();
  const handlers = new Map<HandledEvent, AnyHandler>();
  let active: string[] = [];
  const pi: WorktreeExtensionApi & { tools: typeof tools; handlers: typeof handlers } = {
    tools,
    handlers,
    registerTool: (tool: ToolDefinition) => {
      tools.set(tool.name, tool);
      active.push(tool.name);
    },
    on: (event: HandledEvent, handler: AnyHandler) => {
      handlers.set(event, handler);
    },
    getActiveTools: () => [...active],
    getAllTools: () => [...tools.values()].map((tool) => ({ name: tool.name })),
    setActiveTools: (names: string[]) => {
      active = [...names];
    },
    appendEntry: () => undefined,
  };
  return pi;
};

const inspect = (overrides: Partial<EnterWorktreeInspection> = {}): EnterWorktreeInspection => {
  const files = overrides.files ?? [];
  return {
    dirty: files.length > 0,
    files: [...files],
    totalFiles: files.length,
    dirtySubmodules: false,
    ...overrides,
  };
};

const plan: IntegrateWorktreePlan = {
  sourceBranch: 'feature',
  targetBranch: 'main',
  worktreePath: '/repo-feature',
  commits: ['abc123'],
  summaries: ['Add a feature'],
};

const harness = (overrides: Partial<WorktreeExtensionDependencies> = {}) => {
  const enter = vi.fn(async (): Promise<EnterWorktreeOutcome> => (
    { ok: true, path: '/repo-feature', branch: 'feature', carriedChanges: false }
  ));
  const integrate = vi.fn(async (): Promise<IntegrateWorktreeOutcome> => (
    { kind: 'success', moved: 1, deleteWorktree: true }
  ));
  const select = vi.fn(async () => 'Move session and carry all changes');
  const confirm = vi.fn(async () => true);
  const dependencies: WorktreeExtensionDependencies = {
    isEnabled: async () => true,
    hasPendingTransition: () => false,
    isAutomatedTurn: () => false,
    hasActiveClient: () => true,
    ui: { select, confirm },
    inspect: async () => inspect(),
    enter,
    planIntegrate: async () => ({ kind: 'ready', plan }),
    integrate,
    ...overrides,
  };
  const pi = createPi();
  createWorktreeExtension(dependencies)(pi);
  return { pi, enter, integrate, select, confirm, dependencies };
};

const asToolHandler = (execute: ToolDefinition['execute']): ToolHandler => (
  async (toolCallId, args) => {
    // SAFETY: the worktree tools never read the extension tool context.
    const ctx = undefined as never;
    return execute(toolCallId, args, undefined, undefined, ctx);
  }
);

const toolOf = (pi: ReturnType<typeof createPi>, name: string): ToolHandler => {
  const tool = pi.tools.get(name);
  if (!tool) throw new Error(`missing tool ${name}`);
  return asToolHandler(tool.execute);
};

describe('worktree tools', () => {
  it('registers both tools with prompt snippets and guidelines', () => {
    const { pi } = harness();
    expect([...pi.tools.keys()]).toEqual(['enter_worktree', 'integrate_worktree']);
    for (const tool of pi.tools.values()) {
      expect(tool.promptSnippet).toBeTruthy();
      expect(tool.promptGuidelines?.length).toBeGreaterThan(0);
      expect(tool.parameters).toBeDefined();
    }
  });

  it('enters a clean worktree without asking anything and ends the turn', async () => {
    const { pi, enter, select } = harness();
    const result = await toolOf(pi, 'enter_worktree')('call-1', { name: 'feature' });

    expect(select).not.toHaveBeenCalled();
    expect(enter).toHaveBeenCalledWith({ name: 'feature', carryChanges: false });
    expect(result.terminate).toBe(true);
    expect(result.isError).toBeUndefined();
  });

  it('offers the three-way choice with the changed files when the workspace is dirty', async () => {
    const { pi, enter, select } = harness({
      inspect: async () => inspect({ dirty: true, files: ['a.ts', 'b.ts'] }),
    });
    const result = await toolOf(pi, 'enter_worktree')('call-1', {});

    expect(select).toHaveBeenCalledWith(
      'Uncommitted changes in current workspace',
      '2 file(s) have uncommitted changes:\n  a.ts\n  b.ts',
      ['Move session only', 'Move session and carry all changes', 'Cancel'],
    );
    expect(enter).toHaveBeenCalledWith({ carryChanges: true });
    expect(result.terminate).toBe(true);
  });

  it('moves only the session when the user picks the first choice', async () => {
    const { pi, enter } = harness({
      inspect: async () => inspect({ dirty: true, files: ['a.ts'] }),
      ui: { select: async () => 'Move session only', confirm: vi.fn(async () => true) },
    });
    await toolOf(pi, 'enter_worktree')('call-1', {});
    expect(enter).toHaveBeenCalledWith({ carryChanges: false });
  });

  it('creates no worktree when the user cancels', async () => {
    const { pi, enter } = harness({
      inspect: async () => inspect({ dirty: true, files: ['a.ts'] }),
      ui: { select: async () => 'Cancel', confirm: vi.fn(async () => true) },
    });
    const result = await toolOf(pi, 'enter_worktree')('call-1', {});
    expect(enter).not.toHaveBeenCalled();
    expect(result.content[0]?.text).toContain('cancelled');
  });

  it('refuses the dirty choice on an automated turn, without a client or for submodules alone', async () => {
    const automated = harness({
      inspect: async () => inspect({ dirty: true, files: ['a.ts'] }),
      isAutomatedTurn: () => true,
    });
    await expect(toolOf(automated.pi, 'enter_worktree')('call-1', {}))
      .resolves.toMatchObject({ isError: true });
    expect(automated.enter).not.toHaveBeenCalled();

    const headless = harness({
      inspect: async () => inspect({ dirty: true, files: ['a.ts'] }),
      hasActiveClient: () => false,
    });
    await expect(toolOf(headless.pi, 'enter_worktree')('call-1', {}))
      .resolves.toMatchObject({ isError: true });
    expect(headless.enter).not.toHaveBeenCalled();

    const submodule = harness({
      inspect: async () => inspect({ dirty: true, files: [], dirtySubmodules: true }),
      ui: { select: async () => 'Move session only', confirm: vi.fn(async () => true) },
    });
    const submoduleResult = await toolOf(submodule.pi, 'enter_worktree')('call-1', {});
    expect(submoduleResult.isError).toBeUndefined();
    expect(submodule.enter).toHaveBeenCalledWith({ carryChanges: false });
  });

  it('confirms the integration with the branch and commit summary before merging', async () => {
    const { pi, integrate, confirm } = harness();
    const result = await toolOf(pi, 'integrate_worktree')('call-1', {});

    expect(confirm).toHaveBeenCalledWith(
      'Integrate feature into main?',
      expect.stringContaining('Add a feature'),
    );
    expect(integrate).toHaveBeenCalledWith(plan, { deleteWorktree: true });
    expect(result.isError).toBeUndefined();
  });

  it('keeps the worktree when the caller passes delete_worktree false', async () => {
    const { pi, integrate } = harness();
    await toolOf(pi, 'integrate_worktree')('call-1', { delete_worktree: false, target_branch: 'main' });
    expect(integrate).toHaveBeenCalledWith(plan, { deleteWorktree: false });
  });

  it('never merges without an interactive confirmation', async () => {
    const declined = harness({ ui: { confirm: async () => false, select: undefined } });
    await toolOf(declined.pi, 'integrate_worktree')('call-1', {});
    expect(declined.integrate).not.toHaveBeenCalled();

    const automated = harness({ isAutomatedTurn: () => true });
    await expect(toolOf(automated.pi, 'integrate_worktree')('call-1', {}))
      .resolves.toMatchObject({ isError: true });
    expect(automated.integrate).not.toHaveBeenCalled();

    const headless = harness({ hasActiveClient: () => false });
    await expect(toolOf(headless.pi, 'integrate_worktree')('call-1', {}))
      .resolves.toMatchObject({ isError: true });
    expect(headless.integrate).not.toHaveBeenCalled();
  });

  it('reports a conflict as an error and leaves the worktree in place', async () => {
    const { pi } = harness({
      integrate: async () => ({ kind: 'conflict', files: ['a.ts'], message: 'Conflicts in 1 file.' }),
    });
    const result = await toolOf(pi, 'integrate_worktree')('call-1', {});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('worktree is kept');
  });

  it('surfaces a planning error as an error result instead of a quiet noop', async () => {
    const { pi, integrate } = harness({
      planIntegrate: async () => ({ kind: 'error', message: 'This session is not inside a linked worktree' }),
    });
    const result = await toolOf(pi, 'integrate_worktree')('call-1', {});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('not inside a linked worktree');
    expect(integrate).not.toHaveBeenCalled();
  });

  it('refuses both tools when the plugin is turned off', async () => {
    const { pi, enter, integrate } = harness({ isEnabled: async () => false });
    await expect(toolOf(pi, 'enter_worktree')('call-1', {}))
      .resolves.toMatchObject({ isError: true });
    await expect(toolOf(pi, 'integrate_worktree')('call-1', {}))
      .resolves.toMatchObject({ isError: true });
    expect(enter).not.toHaveBeenCalled();
    expect(integrate).not.toHaveBeenCalled();
  });

  it('blocks later tools once a worktree transition is pending', async () => {
    let pending = false;
    const { pi } = harness({ hasPendingTransition: () => pending });
    // SAFETY: the extension registers this event with this exact handler type.
    const block = pi.handlers.get('tool_call') as ToolCallHandler | undefined;
    expect(block).toBeDefined();
    const event = { type: 'tool_call' as const, toolCallId: 'call-2', toolName: 'read', input: {} };
    await expect(block?.(event, { sessionManager: { getBranch: () => [] } })).resolves.toBeUndefined();

    pending = true;
    await expect(block?.({ ...event, toolCallId: 'call-3' }, {
      sessionManager: { getBranch: () => [] },
    })).resolves.toMatchObject({ block: true, terminate: true });
  });

  it('removes both tools and their prompt listing when the switch is off', async () => {
    const { pi } = harness({ isEnabled: async () => false });
    // SAFETY: the extension registers this event with this exact handler type.
    const gate = pi.handlers.get('before_agent_start') as GateHandler | undefined;
    if (!gate) throw new Error('missing before_agent_start handler');
    pi.setActiveTools(['enter_worktree', 'integrate_worktree', 'read']);
    const event = {
      systemPromptOptions: {
        selectedTools: ['enter_worktree', 'integrate_worktree', 'read'],
      },
    };
    await gate(event, { sessionManager: { getBranch: () => [] } });

    expect(pi.getActiveTools()).toEqual(['read']);
    expect(event.systemPromptOptions.selectedTools).toEqual(['read']);
  });

  it('returns a noop message when there is nothing to integrate', async () => {
    const { pi, integrate } = harness({
      planIntegrate: async () => ({ kind: 'noop', message: 'No commits to integrate' }),
    });
    const result = await toolOf(pi, 'integrate_worktree')('call-1', {});
    expect(result.content[0]?.text).toBe('No commits to integrate');
    expect(integrate).not.toHaveBeenCalled();
  });
});
