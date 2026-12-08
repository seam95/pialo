import { describe, expect, test } from 'vitest';

import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

import { SESSION_WAIT_TOOL, createSessionWaitsExtension, type SessionWaitsExtensionApi, type SessionWaitArguments } from './waits.js';
import type { ToolGateContext, ToolGateEvent } from './tool-setting-gate.js';

interface RuntimeCalls {
  start: Array<{ sessionId: string; directory: string; source: string; args: Record<string, import('@pialo/contracts').WireJson>; label?: string | undefined }>;
  stop: Array<{ sessionId: string; waitId?: string | undefined }>;
}

const createHarness = (options: { enabled?: boolean; waits?: import('@pialo/contracts').SessionWaitItem[] } = {}) => {
  const calls: RuntimeCalls = { start: [], stop: [] };
  let tool: ToolDefinition | undefined;
  let beforeAgentStart: ((event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>) | undefined;
  let loadout = ['read', SESSION_WAIT_TOOL, 'write'];
  const branch: Array<{ type: string; customType: string; data?: unknown }> = [];
  const enabled = options.enabled ?? true;
  const pi: SessionWaitsExtensionApi = {
    registerTool: (definition: ToolDefinition) => { tool = definition; },
    on: (event, handler) => {
      if (event === 'before_agent_start') beforeAgentStart = handler;
    },
    getActiveTools: () => [...loadout],
    getAllTools: () => [{ name: SESSION_WAIT_TOOL }],
    setActiveTools: (names) => { loadout = names; },
    // SAFETY: Pi appends the entry to the session branch, which is what a reopened session reads back.
    appendEntry: (customType, data) => { branch.push({ type: 'custom', customType, data }); },
  };
  createSessionWaitsExtension({
    sessionId: 's1',
    directory: '/tmp/proj',
    isEnabled: async () => enabled,
    runtime: {
      startWait: async (input) => {
        calls.start.push(input);
        return { id: `wait-${calls.start.length}`, state: 'waiting' };
      },
      listWaits: async () => ({
        revision: 1,
        sessionId: 's1',
        wakePausedReason: null,
        waits: options.waits ?? [],
      }),
      stopWait: async (sessionId, waitId) => {
        calls.stop.push({ sessionId, waitId });
        return { revision: 2, sessionId, wakePausedReason: null, waits: [] };
      },
    },
  })(pi);
  const execute = async (args: SessionWaitArguments | (Record<string, import('@pialo/contracts').WireJson> & { action?: string })) => {
    if (!tool) throw new Error('tool was not registered');
    // SAFETY: the tests supply the arguments that the tool schema validates and no execution context is read.
    return tool.execute('call-1', args as never, undefined, undefined, undefined as never);
  };
  const runGate = async () => {
    if (!beforeAgentStart) throw new Error('before_agent_start was not registered');
    // SAFETY: the gate reads only systemPromptOptions from the event.
    const gateEvent = { systemPromptOptions: { selectedTools: [...loadout] } } as ToolGateEvent;
    // SAFETY: the gate reads only the session branch from the context.
    const gateCtx = { sessionManager: { getBranch: () => branch } } as ToolGateContext;
    await beforeAgentStart(gateEvent, gateCtx);
  };
  return { calls, execute, runGate, loadout: () => [...loadout], entries: () => branch.map((entry) => entry.data) };
};

const textOf = (result: { content: Array<{ type: string; text?: string }> }): string => (
  result.content[0]?.type === 'text' ? result.content[0].text ?? '' : ''
);

describe('session_wait tool', () => {
  test('gates the tool via the setting and validates action=start/list/stop strictly', async () => {
    const off = createHarness({ enabled: false });
    await off.runGate();
    expect(off.loadout()).toEqual(['read', 'write']);
    expect(off.entries()[0]).toEqual({ suppressed: [SESSION_WAIT_TOOL] });

    const on = createHarness({ enabled: true });
    await on.runGate();
    expect(on.loadout()).toContain(SESSION_WAIT_TOOL);
    expect(on.entries()).toHaveLength(0);

    const missingSource = await on.execute({ action: 'start' });
    expect(missingSource.isError).toBe(true);
    expect(textOf(missingSource)).toContain('source');

    const badTimer = await on.execute({ action: 'start', source: 'timer', args: { minutes: 0 } });
    expect(badTimer.isError).toBe(true);
    expect(textOf(badTimer)).toContain('minutes');

    const badScript = await on.execute({ action: 'start', source: 'script', args: { code: '', minutes: 5 } });
    expect(badScript.isError).toBe(true);

    const extraField = await on.execute({ action: 'list', wait_id: 'x' });
    expect(extraField.isError).toBe(true);

    const started = await on.execute({ action: 'start', source: 'timer', args: { minutes: 5 }, label: 'cool down' });
    expect(started.isError).toBeUndefined();
    expect(on.calls.start[0]).toEqual({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 5 }, label: 'cool down' });
    expect(textOf(started)).toContain('wait-1');

    const listed = await on.execute({ action: 'list' });
    expect(listed.isError).toBeUndefined();
    expect(textOf(listed)).toContain('No active waits.');
    expect(textOf(listed)).toContain('source "timer"');

    const stoppedOne = await on.execute({ action: 'stop', wait_id: 'wait-9' });
    expect(stoppedOne.isError).toBeUndefined();
    expect(on.calls.stop[0]).toEqual({ sessionId: 's1', waitId: 'wait-9' });

    const stoppedAll = await on.execute({ action: 'stop' });
    expect(stoppedAll.isError).toBeUndefined();
    expect(on.calls.stop[1]).toEqual({ sessionId: 's1', waitId: undefined });
  });
});
