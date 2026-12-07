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
