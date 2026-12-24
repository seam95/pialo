import { describe, expect, test } from 'vitest';

import type { PromptDisplay, QueueLane } from '@pialo/contracts';

import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import { applyQueueUpdate, createSessionQueue, queueStateOf } from './session-queue.js';

type SessionCall = 'prompt' | 'steer' | 'followUp';

// SAFETY: createSessionQueue reads only the session members the stub below defines.
const asEntry = <Value extends object>(value: Value): PiSessionEntry => value as PiSessionEntry;

// SAFETY: the queue only calls mustGet and get, which this stub always answers.
const asLifecycle = <Value extends object>(value: Value): SessionLifecycle => value as SessionLifecycle;

const createQueue = (
  isStreaming: boolean,
  claimFirstInputTitle: (text: string, display?: PromptDisplay) => Promise<void> = async () => {},
  options: { onUserInputQueued?: (sessionId: string, lane: QueueLane) => void; onUserSteeringDrained?: () => void; steerDisposition?: 'queued' | 'handled'; followUpDisposition?: 'queued' | 'handled'; promptDisposition?: 'started' | 'handled' } = {},
) => {
  const calls: SessionCall[] = [];
  let branch: Array<{ id: string; type: string }> = [];
  const lanes = { steering: new Array<string>(), followUp: new Array<string>() };
  const entry = asEntry({
    session: {
      sessionId: 'ses_1',
      isStreaming,
      sessionManager: { getBranch: () => branch, getEntries: () => branch, appendMessage() {}, appendCustomEntry() {} },
      extensionRunner: { emitInput: async () => ({ action: 'continue' }) },
      agent: { prompt: async () => {}, steer: () => {}, followUp: () => {} },
      getSteeringMessages: () => lanes.steering,
      getFollowUpMessages: () => lanes.followUp,
      clearQueue: () => {
        lanes.steering.length = 0;
        lanes.followUp.length = 0;
        applyQueueUpdate(entry, lanes.steering, lanes.followUp);
      },
      prompt: async (_text: string, promptOptions?: { preflightResult?: (status: 'started' | 'queued' | 'handled') => void }) => {
        calls.push('prompt');
        promptOptions?.preflightResult?.(options.promptDisposition ?? 'started');
      },
      steer: async (text: string) => {
        calls.push('steer');
        lanes.steering.push(text);
        applyQueueUpdate(entry, lanes.steering, lanes.followUp);
        return options.steerDisposition ?? 'queued' as const;
      },
      followUp: async (text: string) => {
        calls.push('followUp');
        lanes.followUp.push(text);
        applyQueueUpdate(entry, lanes.steering, lanes.followUp);
        return options.followUpDisposition ?? 'queued' as const;
      },
    },
    unavailableSavedModel: undefined,
    queuedMessages: { steering: [], followUp: [] },
    nextQueuedMessageId: 0,
    queueRevision: 0,
    webUi: { cancelAll() {} },
    toolResponses: { supersede() {} },
  });
  const lifecycle = asLifecycle({ mustGet: () => entry, get: () => entry });
  const startedTurns: string[] = [];
  const queue = createSessionQueue({
    lifecycle,
    publishState: () => {},
    claimFirstInputTitle: async (_session, text, display) => claimFirstInputTitle(text, display),
    startFirstTurnTitle: async (_session, text) => { startedTurns.push(text); },
    onUserInputQueued: options.onUserInputQueued,
    onUserSteeringDrained: options.onUserSteeringDrained,
  });
  return { queue, calls, entry, startedTurns, setBranch: (value: typeof branch) => { branch = value; } };
};

describe('first input title', () => {
  test('carries the message text and the display it was sent with', async () => {
    const prompts: Array<{ text: string; display: PromptDisplay | undefined }> = [];
    const { queue, startedTurns } = createQueue(false, async (text, display) => { prompts.push({ text, display }); });
    const text = 'File: pasted-context-1.txt\n\nhello\n\n[pasted-context-1.txt]';
    const display = { text: '[pasted-context-1.txt]', textAttachmentNames: ['pasted-context-1.txt'] };

    await queue.prompt('ses_1', text, undefined, display);

    expect(prompts).toEqual([{ text, display }]);
    expect(startedTurns).toEqual([text]);
  });
});

describe('editing a previous message', () => {
  test('rejects a prompt when another client changes the active branch', async () => {
    const { queue, calls, setBranch } = createQueue(false);
    setBranch([{ id: 'other', type: 'message' }]);
    await expect(queue.prompt('ses_1', 'edited', undefined, undefined, { expectedLeafId: 'old' })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test('rejects a branch change while preparing the prompt', async () => {
    let release: () => void = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const { queue, calls, setBranch } = createQueue(false, () => waiting);
    setBranch([{ id: 'old', type: 'message' }]);
    const sending = queue.prompt('ses_1', 'edited', undefined, undefined, { expectedLeafId: 'old' });
    setBranch([{ id: 'other', type: 'message' }]);
    release();
    await expect(sending).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test('accepts model settings appended after the intended branch point', async () => {
    const { queue, calls, setBranch } = createQueue(false);
    setBranch([{ id: 'old', type: 'message' }, { id: 'model', type: 'model_change' }, { id: 'title', type: 'session_info' }]);
    await queue.prompt('ses_1', 'edited', undefined, undefined, { expectedLeafId: 'old' });
    expect(calls).toEqual(['prompt']);
  });
});

describe('steer', () => {
  // A steer can reach a host that settled while the request was in flight. Queueing
  // it would park the message until the user's next turn, so it starts its own run.
  test('starts a turn when the host already settled', async () => {
    const { queue, calls } = createQueue(false);

    const result = await queue.steer('ses_1', 'steer me');

    expect(calls).toEqual(['prompt']);
    expect(result).toEqual({ accepted: true, disposition: 'queued' });
  });

  test('queues into the running turn', async () => {
    const { queue, calls } = createQueue(true);

    const result = await queue.steer('ses_1', 'steer me');

    expect(calls).toEqual(['steer']);
    expect(result).toEqual({ accepted: true, disposition: 'queued' });
  });

  // A btw steer reaches the model with the boundary instruction in front of the question.
  // The client's row holds the question alone, so that is the text the host must report.
  test('reports the shown text of a queued row', async () => {
    const { queue, entry } = createQueue(true);

    await queue.steer('ses_1', 'boundary\n\nquestion', undefined, { text: 'question' });

    expect(queueStateOf(entry).steering).toEqual(['question']);
  });

  // The client may reorder its rows, so its index can name another row; the text it sends still names the row.
  test('finds a row by its text when the index is stale', async () => {
    const { queue, entry } = createQueue(true);
    await queue.steer('ses_1', 'second');
    await queue.steer('ses_1', 'first');

    const result = await queue.remove('ses_1', 'steering', 1, { expectedText: 'first' });

    expect(result.removed?.text).toBe('first');
    expect(queueStateOf(entry).steering).toEqual(['second']);
  });

  test('refuses a removal whose text names no queued row', async () => {
    const { queue } = createQueue(true);
    await queue.steer('ses_1', 'only');

    await expect(queue.remove('ses_1', 'steering', 0, { expectedText: 'gone' })).rejects.toThrow('The queued message changed');
  });
});

describe('user input admission', () => {
  test('reports queued input but does not report input that starts a turn', async () => {
    const accepted: string[] = [];
    const streaming = createQueue(true, async () => {}, { onUserInputQueued: (_, lane) => accepted.push(lane) });
    await streaming.queue.prompt('ses_1', 'a new message');
    await streaming.queue.steer('ses_1', 'correct it');
    await streaming.queue.followUp('ses_1', 'then check');
    expect(accepted).toEqual(['steering', 'followUp']);

    const idle = createQueue(false, async () => {}, { onUserInputQueued: () => accepted.push('idle') });
    await idle.queue.steer('ses_1', 'start a turn');
    await idle.queue.followUp('ses_1', 'next turn');
    expect(accepted).toHaveLength(2);
  });

  test('withdrawal only drains the last user steer, even with follow-ups and agent input', async () => {
    const signals: string[] = [];
    const { queue } = createQueue(true, async () => {}, {
      onUserInputQueued: (_, lane) => signals.push(lane),
      onUserSteeringDrained: () => signals.push('drained'),
    });
    await queue.steer('ses_1', 'one');
    await queue.steer('ses_1', 'two');
    await queue.followUp('ses_1', 'later');
    await queue.steer('ses_1', 'agent input', undefined, undefined, undefined, 'agent');
    await queue.remove('ses_1', 'steering', 0);
    expect(signals).toEqual(['steering', 'steering', 'followUp']);
    const result = await queue.remove('ses_1', 'steering', 0);
    expect(result.queue).toMatchObject({ steering: ['agent input'], followUp: ['later'] });
    expect(signals).toEqual(['steering', 'steering', 'followUp', 'drained']);
  });

  test('a failed replay while removing a follow-up cannot leave a phantom steer', async () => {
    let drained = false;
    const { queue, entry } = createQueue(true, async () => {}, {
      onUserSteeringDrained: () => { drained = true; },
    });
    await queue.steer('ses_1', 'retry');
    await queue.followUp('ses_1', 'remove');
    entry.session.steer = async () => { throw new Error('replay failed'); };
    await expect(queue.remove('ses_1', 'followUp', 0)).rejects.toThrow('replay failed');
    expect(queueStateOf(entry).steering).toEqual([]);
    expect(drained).toBe(true);
  });

  test('clearing the live queue and withdrawing held steering both release the interruption', async () => {
    const drained: string[] = [];
    const { queue, entry } = createQueue(true, async () => {}, {
      onUserSteeringDrained: () => drained.push('drained'),
    });
    await queue.steer('ses_1', 'clear');
    queue.clear('ses_1');
    expect(drained).toHaveLength(1);
    entry.heldInputs = { steering: [], followUp: [] };
    await queue.steer('ses_1', 'submitted', undefined, undefined, true);
    await queue.followUp('ses_1', 'later');
    await queue.remove('ses_1', 'steering', 0, { submitted: true });
    expect(drained).toHaveLength(2);
  });

  test('does not report rejected, dropped or replayed input', async () => {
    let accepted = 0;
    const onUserInputQueued = () => { accepted += 1; };
    const dropped = createQueue(true, async () => {}, { onUserInputQueued, steerDisposition: 'handled' });
    await expect(dropped.queue.prompt('ses_1', '   ')).rejects.toThrow();
    const steer = await dropped.queue.steer('ses_1', 'drop this');
    expect(steer.disposition).toBe('dropped');

    const replayed = createQueue(false, async () => {}, { onUserInputQueued });
    replayed.setBranch([{ id: 'old', type: 'message' }]);
    await replayed.queue.prompt('ses_1', 'edited message', undefined, undefined, { expectedLeafId: 'old' });
    expect(accepted).toBe(0);
  });

  test('does not report a submitted steer that the prompt handled', async () => {
    let accepted = 0;
    const handled = createQueue(true, async () => {}, {
      onUserInputQueued: () => { accepted += 1; },
      promptDisposition: 'handled',
    });
    await handled.queue.steer('ses_1', 'submitted but handled', undefined, undefined, true);
    expect(accepted).toBe(0);
  });

  test('does not report a follow-up that the host handled', async () => {
    let accepted = 0;
    const handled = createQueue(true, async () => {}, {
      onUserInputQueued: () => { accepted += 1; },
      followUpDisposition: 'handled',
    });
    const result = await handled.queue.followUp('ses_1', 'handled by an extension');
    expect(result.disposition).toBe('handled');
    expect(accepted).toBe(0);
  });

  test('reports a held input only when it is parked', async () => {
    let accepted = 0;
    const { queue, entry } = createQueue(true, async () => {}, { onUserInputQueued: () => { accepted += 1; } });
    Object.assign(entry, { heldInputs: { steering: [], followUp: [] } });
    await queue.followUp('ses_1', 'park this');
    expect(accepted).toBe(1);
  });
});
