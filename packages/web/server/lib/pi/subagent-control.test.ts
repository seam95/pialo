import { describe, expect, test } from 'vitest';

import type { ResolvedDelegationConfig } from '@pialo/contracts';
import type { AgentSession, SessionManager } from '@earendil-works/pi-coding-agent';

import { createSubagentControl, type SubagentRecord } from './subagent-control.js';
import { createSubagentActivity } from './subagent-activity.js';

// SAFETY: deliver reads only execution identity, status and the child steer/follow-up methods.
const recordOf = (steer: AgentSession['steer'], followUp: AgentSession['followUp']): SubagentRecord => ({
  summary: {
    childSessionId: 'child-1',
    executionId: 'run-1',
    role: 'worker',
    description: 'fixture',
    status: 'running',
    startedAt: 1,
  },
  executionId: 'run-1',
  childSessionId: 'child-1',
  task: 'fixture',
  directory: '/tmp',
  background: true,
  config: {} as ResolvedDelegationConfig,
  manager: {} as SessionManager,
  child: { steer, followUp } as AgentSession,
  abort: new AbortController(),
  entries: [],
  waitForSettle: null,
  completed: null,
  delegationGeneration: 0,
  executionSettled: false,
  claimRelease: null,
  prompted: true,
  toolUses: 0,
  stoppedBy: undefined,
  activeTools: new Map(),
  recentSteps: [],
  activity: createSubagentActivity(1),
  pendingMessages: [],
  parentDirectory: '/tmp',
});

const controlWith = (record: SubagentRecord) => {
  const records = new Map([[record.childSessionId, record]]);
  return createSubagentControl({
    recordsOf: () => records,
    root: () => '/does-not-exist',
    blocked: () => false,
    resume: async () => { throw new Error('unexpected resume'); },
    publish: () => {},
    dataDir: '',
    agentDir: '',
  });
};

describe('foreground subagent waiting', () => {
  test('an input accepted before dispatch releases the later foreground wait', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.background = false;
    const control = controlWith(record);
    control.beginForegroundTurn('parent-1');
    control.backgroundForeground('parent-1');
    record.background = false;
    const ticket = control.expectForeground('parent-1');
    await expect(control.holdForeground('parent-1', 'child-1', 'run-1', ticket)).resolves.toBe('backgrounded');
    control.releaseForeground('run-1', ticket);
  });

  test('the initial message does not clear input queued during run preparation', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    const control = controlWith(record);
    control.beginForegroundTurn('parent-1');
    control.backgroundForeground('parent-1');
    control.userMessageStarted('parent-1');
    record.background = false;
    const ticket = control.expectForeground('parent-1');
    await expect(control.holdForeground('parent-1', 'child-1', 'run-1', ticket)).resolves.toBe('backgrounded');
    control.releaseForeground('run-1', ticket);
  });

  test('consuming a user message clears the signal in a host-started run', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    const control = controlWith(record);
    control.beginForegroundTurn('parent-1', false);
    control.backgroundForeground('parent-1');
    control.userMessageStarted('parent-1');
    record.background = false;
    const ticket = control.expectForeground('parent-1');
    const pending = control.holdForeground('parent-1', 'child-1', 'run-1', ticket);
    control.settleForeground('run-1');
    await expect(pending).resolves.toBe('settled');
    control.releaseForeground('run-1', ticket);
  });

  test('consuming one input keeps the signal while another input is queued', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    const control = controlWith(record);
    control.beginForegroundTurn('parent-1');
    control.userMessageStarted('parent-1', false);
    control.backgroundForeground('parent-1');
    control.userMessageStarted('parent-1', true);
    record.background = false;
    const ticket = control.expectForeground('parent-1');
    await expect(control.holdForeground('parent-1', 'child-1', 'run-1', ticket)).resolves.toBe('backgrounded');
    control.releaseForeground('run-1', ticket);
  });

  test('a new parent run clears the previous input signal', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.background = false;
    const control = controlWith(record);
    control.backgroundForeground('parent-1');
    control.beginForegroundTurn('parent-1');
    record.background = false;
    const ticket = control.expectForeground('parent-1');
    const pending = control.holdForeground('parent-1', 'child-1', 'run-1', ticket);
    control.settleForeground('run-1');
    await expect(pending).resolves.toBe('settled');
    control.releaseForeground('run-1', ticket);
  });
});

describe('blocking subagent waits', () => {
  const flush = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
  };

  test('a backgrounded execution can be awaited until settlement', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.background = true;
    const control = controlWith(record);
    const ticket = control.expectForeground('parent-1');
    const pending = control.waitForExecution('parent-1', 'child-1', 'run-1', ticket);
    let resolved = false;
    void pending.then(() => {
      resolved = true;
    });
    await flush();
    expect(resolved).toBe(false);
    control.settleForeground('run-1');
    await expect(pending).resolves.toBe('settled');
  });

  test('a finished status with pending worktree settlement keeps the wait pending', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.summary.status = 'completed';
    record.executionSettled = false;
    const control = controlWith(record);
    const ticket = control.expectForeground('parent-1');
    const pending = control.waitForExecution('parent-1', 'child-1', 'run-1', ticket);
    let resolved = false;
    void pending.then(() => {
      resolved = true;
    });
    await flush();
    expect(resolved).toBe(false);
    control.settleForeground('run-1');
    await expect(pending).resolves.toBe('settled');
  });

  test('a settled execution resolves immediately', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.executionSettled = true;
    const control = controlWith(record);
    const ticket = control.expectForeground('parent-1');
    await expect(control.waitForExecution('parent-1', 'child-1', 'run-1', ticket)).resolves.toBe('settled');
  });

  test('releasing the foreground during a wait resolves backgrounded', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.background = true;
    const control = controlWith(record);
    const ticket = control.expectForeground('parent-1');
    const pending = control.waitForExecution('parent-1', 'child-1', 'run-1', ticket);
    control.backgroundForeground('parent-1');
    await expect(pending).resolves.toBe('backgrounded');
    expect(record.background).toBe(true);
  });

  test('withdrawing the last steer allows another wait in the same turn without undoing the interruption', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    const control = controlWith(record);
    control.beginForegroundTurn('parent-1');
    const first = control.expectForeground('parent-1');
    const waiting = control.waitForExecution('parent-1', 'child-1', 'run-1', first);
    control.backgroundForeground('parent-1');
    control.clearPendingSteering('parent-1');
    await expect(waiting).resolves.toBe('backgrounded');
    control.releaseForeground('run-1', first);
    const next = control.expectForeground('parent-1');
    const resumed = control.waitForExecution('parent-1', 'child-1', 'run-1', next);
    control.settleForeground('run-1');
    await expect(resumed).resolves.toBe('settled');
    control.releaseForeground('run-1', next);
  });

  test('an aborted wait resolves aborted and detaches its waiter', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.background = true;
    const control = controlWith(record);
    const ticket = control.expectForeground('parent-1');
    const controller = new AbortController();
    const pending = control.waitForExecution('parent-1', 'child-1', 'run-1', ticket, controller.signal);
    controller.abort();
    await expect(pending).resolves.toBe('aborted');
    control.settleForeground('run-1');
  });

  test('releasing one foreground ticket leaves a concurrent waiter untouched', async () => {
    const record = recordOf(async () => 'queued', async () => 'queued');
    record.background = false;
    const control = controlWith(record);
    control.beginForegroundTurn('parent-1');
    const ticketA = control.expectForeground('parent-1');
    const ticketB = control.expectForeground('parent-1');
    const holdA = control.holdForeground('parent-1', 'child-1', 'run-1', ticketA);
    const waitB = control.waitForExecution('parent-1', 'child-1', 'run-1', ticketB);
    control.releaseForeground('run-1', ticketA);
    await expect(holdA).resolves.toBe('backgrounded');
    let settledB = false;
    void waitB.then(() => {
      settledB = true;
    });
    await flush();
    expect(settledB).toBe(false);
    control.settleForeground('run-1');
    await expect(waitB).resolves.toBe('settled');
  });
});

describe('subagent message delivery', () => {
  test('does not report a message that the host handled', async () => {
    const record = recordOf(async () => 'handled', async () => 'handled');
    await expect(controlWith(record).send({
      parentSessionId: 'parent-1',
      target: 'child-1',
      message: 'check the fixture again',
    })).rejects.toThrow(/did not accept/);
  });

  test('does not report a message after the execution changed', async () => {
    const record: SubagentRecord = recordOf(async () => {
      record.executionId = 'run-2';
      return 'queued';
    }, async () => 'queued');
    await expect(controlWith(record).send({
      parentSessionId: 'parent-1',
      target: 'child-1',
      message: 'check the fixture again',
    })).rejects.toThrow(/execution changed/);
  });
});
