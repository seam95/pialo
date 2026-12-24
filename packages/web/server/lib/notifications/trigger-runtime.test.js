import { describe, expect, it, vi } from 'vitest';

import { createNotificationTriggerRuntime } from './runtime.js';

const createRuntime = (overrides = {}) => {
  const emitDesktopNotification = vi.fn(() => true);
  const broadcastUiNotification = vi.fn();
  const sendPushToAllUiSessions = vi.fn(async () => {});
  const runtime = createNotificationTriggerRuntime({
    readSettingsFromDisk: async () => ({ notificationMode: 'always', nativeNotificationsEnabled: true }),
    prepareNotificationLastMessage: async ({ message }) => message ?? '',
    emitDesktopNotification,
    broadcastUiNotification,
    sendPushToAllUiSessions,
    readSessionSummary: async () => ({ title: 'Fix login', modelLabel: 'GPT-5' }),
    readLastAssistantText: async () => 'All set',
    ...overrides,
  });
  return { runtime, emitDesktopNotification, broadcastUiNotification, sendPushToAllUiSessions };
};

const record = (overrides = {}) => ({
  sessionId: 'ses_1',
  directory: '/work',
  lastActivityAt: 1,
  state: {
    execution: 'idle',
    runId: 'run_1',
    needsInput: null,
    completion: { completionId: 'completion:run_1', outcome: 'succeeded' },
    completionUnread: true,
    queuedCount: 0,
    backgroundWork: false,
    ...overrides,
  },
});

describe('clearing descendant pushes when a parent session is viewed', () => {
  const entryOf = (tag, sessionId, nid, native = true) => [tag, { sessionId, cause: 'i1', native, nid }];
  const openEntry = (sessionId, nid, native = true) => entryOf(`input-${sessionId}-i1`, sessionId, nid, native);

  it('clears the parent and every descendant at view time and keeps unrelated sessions', async () => {
    const write = vi.fn(async () => {});
    const openPushTagsStore = {
      read: async () => ({
        open: [
          openEntry('ses_parent', '11'),
          openEntry('ses_child', '12'),
          openEntry('ses_grand', '13', false),
          openEntry('ses_other', '14'),
        ],
      }),
      write,
    };
    const clearApnsNotifications = vi.fn(async () => {});
    const listSessionDescendants = vi.fn(async (sessionId) => (sessionId === 'ses_parent' ? ['ses_child', 'ses_grand'] : []));
    const { runtime } = createRuntime({ openPushTagsStore, clearApnsNotifications, listSessionDescendants });

    await runtime.clearSessionPushNotifications('ses_parent', { viewed: true });

    await vi.waitFor(() => expect(clearApnsNotifications.mock.calls.flatMap(([request]) => request.tags))
      .toEqual(['input-ses_parent-i1@11', 'input-ses_child-i1@12']));
    await vi.waitFor(() => expect(write.mock.calls.at(-1)?.[0].open).toEqual([
      ['input-ses_other-i1', expect.objectContaining({ sessionId: 'ses_other', nid: '14' })],
    ]));
  });

  it('keeps a newer descendant push delivered while descendants are resolved and remembers the phone clear', async () => {
    const write = vi.fn(async () => {});
    const openPushTagsStore = {
      read: async () => ({ open: [entryOf('ready-ses_child', 'ses_child', '11')] }),
      write,
    };
    const clearApnsNotifications = vi.fn(async () => {});
    const onTagsCleared = vi.fn();
    const descendants = Promise.withResolvers();
    const listSessionDescendants = vi.fn(() => descendants.promise);
    const { runtime, sendPushToAllUiSessions } = createRuntime({
      openPushTagsStore, clearApnsNotifications, onTagsCleared, listSessionDescendants,
    });

    const viewing = runtime.clearSessionPushNotifications('ses_parent', { viewed: true });
    await vi.waitFor(() => expect(listSessionDescendants).toHaveBeenCalled());

    await runtime.handleSessionState({
      sessionId: 'ses_child',
      directory: '/work',
      lastActivityAt: 1,
      state: {
        execution: 'idle', runId: 'run_child', completion: { completionId: 'ready_child', outcome: 'succeeded' },
        completionUnread: true, needsInput: null, queuedCount: 0, backgroundWork: false,
      },
    });
    const newId = sendPushToAllUiSessions.mock.calls[0][0].data.nid;
    expect(Number(newId)).toBeGreaterThan(11);

    descendants.resolve(['ses_child']);
    await viewing;

    await vi.waitFor(() => expect(clearApnsNotifications.mock.calls.flatMap(([request]) => request.tags))
      .toEqual(['ready-ses_child@11']));
    await vi.waitFor(() => {
      const saved = write.mock.calls.at(-1)?.[0];
      expect(saved.cleared).toContainEqual(['ready-ses_child', 'ready-ses_child@11']);
      expect(saved.open).toContainEqual(['ready-ses_child', expect.objectContaining({ sessionId: 'ses_child', nid: newId })]);
    });
    expect(onTagsCleared).not.toHaveBeenCalled();
  });

  it('treats a failed descendant lookup as no descendants instead of failing the view', async () => {
    const write = vi.fn(async () => {});
    const { runtime } = createRuntime({
      openPushTagsStore: { read: async () => ({ open: [openEntry('ses_child', '11')] }), write },
      listSessionDescendants: async () => { throw new Error('host unavailable'); },
    });

    await expect(runtime.clearSessionPushNotifications('ses_parent', { viewed: true })).resolves.toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('Pi session state notifications', () => {
  it('sends one ready notification for a succeeded completion', async () => {
    const { runtime, emitDesktopNotification, broadcastUiNotification, sendPushToAllUiSessions } = createRuntime();
    await runtime.handleSessionState(record());

    expect(emitDesktopNotification).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'ready',
      sessionId: 'ses_1',
    }));
    expect(broadcastUiNotification).toHaveBeenCalledTimes(1);
    const [payload, options] = sendPushToAllUiSessions.mock.calls[0];
    expect(payload.data).toMatchObject({ sessionId: 'ses_1', sessionName: 'Fix login', type: 'ready' });
    expect(options.requireNoSse).toBe(true);
    expect(options.isCurrent()).toBe(true);
  });

  it('deduplicates the same (sessionId, completionId) terminal state', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime();
    await runtime.handleSessionState(record());
    await runtime.handleSessionState(record());
    expect(sendPushToAllUiSessions).toHaveBeenCalledTimes(1);
  });

  it('does not notify a cancelled, interrupted or already-read completion', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime();
    await runtime.handleSessionState(record({
      completion: { completionId: 'cancelled:run_1', outcome: 'cancelled' },
    }));
    await runtime.handleSessionState(record({
      completion: { completionId: 'completion:run_1', outcome: 'interrupted' },
    }));
    await runtime.handleSessionState(record({ completionUnread: false }));
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('honors completion and error preferences', async () => {
    const ready = createRuntime({ readSettingsFromDisk: async () => ({ notifyOnCompletion: false }) });
    await ready.runtime.handleSessionState(record());
    expect(ready.sendPushToAllUiSessions).not.toHaveBeenCalled();

    const failed = createRuntime({ readSettingsFromDisk: async () => ({ notifyOnError: false }) });
    await failed.runtime.handleSessionState(record({
      completion: { completionId: 'completion:run_1', outcome: 'failed', failure: 'error' },
    }));
    expect(failed.sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('sends an error notification for a failed completion', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime();
    await runtime.handleSessionState(record({
      completion: { completionId: 'completion:run_1', outcome: 'failed', failure: 'error' },
    }));
    expect(sendPushToAllUiSessions.mock.calls[0][0]).toMatchObject({
      data: { type: 'error', sessionId: 'ses_1' },
    });
  });

  it('suppresses notifications in a focused window even with the retired always setting', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime({
      readSettingsFromDisk: async () => ({ notificationMode: 'always' }),
      getIsWindowFocused: () => true,
    });
    await runtime.handleSessionState(record());
    await runtime.handleSessionState({ ...record({
      completion: { completionId: 'completion:failed', outcome: 'failed', failure: 'error' },
    }), sessionId: 'failed' });
    await runtime.handleSessionState({ ...record({
      execution: 'running', completion: null, completionUnread: false,
      needsInput: { interactionId: 'question', kind: 'tool-response', toolCallId: 'call-1' },
    }), sessionId: 'question' });
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('ignores the retired subtask and template preferences', async () => {
    const child = createRuntime({
      readSettingsFromDisk: async () => ({ notifyOnSubtasks: true }),
      readSessionMetadata: async () => ({ pialo: { kind: 'operator-child', parentID: 'ses_parent' } }),
    });
    await child.runtime.handleSessionState(record());
    expect(child.sendPushToAllUiSessions).not.toHaveBeenCalled();

    const root = createRuntime({
      readSettingsFromDisk: async () => ({ notificationTemplates: { completion: { title: 'custom title', message: 'custom body' } } }),
    });
    await root.runtime.handleSessionState(record());
    expect(root.sendPushToAllUiSessions.mock.calls[0][0]).toMatchObject({ title: 'Assistant is ready', body: 'GPT-5 completed the task' });
  });

  it('skips a subtask completion when subtask notifications are off', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime({
      readSettingsFromDisk: async () => ({ notifyOnSubtasks: false }),
      readSessionMetadata: async () => ({ pialo: { kind: 'operator-child', parentID: 'ses_parent' } }),
    });
    await runtime.handleSessionState(record());
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('mutes subagent error notifications by default unless notifyOnSubagentErrors and notifyOnError are on', async () => {
    const failed = () => record({ completion: { completionId: 'completion:err_1', outcome: 'failed', failure: 'error' } });
    const childMeta = async () => ({ pialo: { kind: 'operator-child', parentID: 'ses_parent' } });

    const defaultChild = createRuntime({ readSessionMetadata: childMeta });
    await defaultChild.runtime.handleSessionState(failed());
    expect(defaultChild.sendPushToAllUiSessions).not.toHaveBeenCalled();

    const mutedChild = createRuntime({
      readSettingsFromDisk: async () => ({ notifyOnError: true, notifyOnSubagentErrors: false }),
      readSessionMetadata: childMeta,
    });
    await mutedChild.runtime.handleSessionState(failed());
    expect(mutedChild.sendPushToAllUiSessions).not.toHaveBeenCalled();

    const optedInChild = createRuntime({
      readSettingsFromDisk: async () => ({ notifyOnError: true, notifyOnSubagentErrors: true }),
      readSessionMetadata: childMeta,
    });
    await optedInChild.runtime.handleSessionState(failed());
    expect(optedInChild.sendPushToAllUiSessions.mock.calls[0][0]).toMatchObject({
      data: { type: 'error', sessionId: 'ses_1' },
    });

    const masterOffChild = createRuntime({
      readSettingsFromDisk: async () => ({ notifyOnError: false, notifyOnSubagentErrors: true }),
      readSessionMetadata: childMeta,
    });
    await masterOffChild.runtime.handleSessionState(failed());
    expect(masterOffChild.sendPushToAllUiSessions).not.toHaveBeenCalled();

    const root = createRuntime({
      readSettingsFromDisk: async () => ({ notifyOnError: true, notifyOnSubagentErrors: false }),
      readSessionMetadata: async () => ({}),
    });
    await root.runtime.handleSessionState(failed());
    expect(root.sendPushToAllUiSessions.mock.calls[0][0]).toMatchObject({
      data: { type: 'error', sessionId: 'ses_1' },
    });
  });

  it('reads the whole reply without attaching the session so fenced code can be dropped before cutting', async () => {
    const readLastAssistantText = vi.fn(async () => 'All set');
    const { runtime } = createRuntime({ readLastAssistantText });
    await runtime.handleSessionState(record());
    expect(readLastAssistantText).toHaveBeenCalledWith('/work', 'ses_1', 0);
  });

  it('names the reply it announces so web push, desktop, and APNs open at that message', async () => {
    const sendApnsToAllUiSessions = vi.fn(async () => {});
    const { runtime, emitDesktopNotification, sendPushToAllUiSessions } = createRuntime({
      sendApnsToAllUiSessions,
      readSessionMetadata: async () => ({}),
      readLastAssistantReply: async () => ({ text: 'All set', messageId: 'pi:ses_1:100:assistant' }),
    });

    await runtime.handleSessionState(record());

    expect(emitDesktopNotification).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'ses_1',
      messageId: 'pi:ses_1:100:assistant',
    }));
    const web = sendPushToAllUiSessions.mock.calls[0][0];
    expect(web.data).toMatchObject({
      sessionId: 'ses_1',
      messageId: 'pi:ses_1:100:assistant',
      url: '/?session=ses_1&message=pi%3Ases_1%3A100%3Aassistant',
    });
    expect(sendApnsToAllUiSessions.mock.calls[0][0].data).toMatchObject({
      sessionId: 'ses_1',
      messageId: 'pi:ses_1:100:assistant',
    });
  });

  it('omits reply messageId for /btw sessions and when metadata cannot be read', async () => {
    const sendApnsToAllUiSessions = vi.fn(async () => {});
    const btw = createRuntime({
      sendApnsToAllUiSessions,
      readSessionMetadata: async () => ({ pialo: { kind: 'btw', originalSessionID: 'ses_parent' } }),
      readLastAssistantReply: async () => ({ text: 'Aside answer', messageId: 'pi:ses_1:100:assistant' }),
    });
    await btw.runtime.handleSessionState(record());
    expect(btw.sendPushToAllUiSessions.mock.calls[0][0].data.messageId).toBeUndefined();
    expect(btw.sendPushToAllUiSessions.mock.calls[0][0].data.url).toBe('/?session=ses_1');
    expect(sendApnsToAllUiSessions.mock.calls[0][0].data.messageId).toBeUndefined();

    const unreadable = createRuntime({
      readSessionMetadata: async () => { throw new Error('offline'); },
      readLastAssistantReply: async () => ({ text: 'Done', messageId: 'pi:ses_1:100:assistant' }),
    });
    await unreadable.runtime.handleSessionState(record());
    expect(unreadable.sendPushToAllUiSessions.mock.calls[0][0].data.messageId).toBeUndefined();
    expect(unreadable.sendPushToAllUiSessions.mock.calls[0][0].data.url).toBe('/?session=ses_1');
  });

  it('honors the question notification preference', async () => {
    const suppressed = createRuntime({
      readSettingsFromDisk: async () => ({ notificationMode: 'always', notifyOnQuestion: false }),
    });
    await suppressed.runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: { interactionId: 't1', kind: 'tool-response', toolCallId: 'call-1' },
    }));
    expect(suppressed.sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('keeps the needs-input tag through the running state that carries it', async () => {
    const clearApnsNotifications = vi.fn(async () => {});
    const { runtime, sendPushToAllUiSessions } = createRuntime({ clearApnsNotifications });
    await runtime.handleSessionState(record({ execution: 'idle', completion: null, completionUnread: false }));
    await runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: { interactionId: 't1', kind: 'tool-response', toolCallId: 'call-1' },
    }));
    expect(sendPushToAllUiSessions).toHaveBeenCalledTimes(1);
    expect(clearApnsNotifications).not.toHaveBeenCalled();
  });

  it('clears pushed notifications when a run starts', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime();
    await runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
    }));
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('notifies an MCP approval as a permission and an ordinary select as a question', async () => {
    const approval = createRuntime();
    await approval.runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: {
        interactionId: 'd1',
        kind: 'dialog',
        request: { id: 'd1', sessionId: 'ses_1', kind: 'select', title: 'Allow the write?', options: ['Deny'], purpose: 'approval' },
      },
    }));
    expect(approval.sendPushToAllUiSessions.mock.calls[0][0]).toMatchObject({
      tag: 'input-ses_1-d1',
      data: { type: 'permission', sessionId: 'ses_1' },
    });

    const question = createRuntime();
    await question.runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: {
        interactionId: 'd2',
        kind: 'dialog',
        request: { id: 'd2', sessionId: 'ses_1', kind: 'select', title: 'Pick one', options: ['One'], anchor: { toolCallId: 'call-1' } },
      },
    }));
    expect(question.sendPushToAllUiSessions.mock.calls[0][0]).toMatchObject({
      data: { type: 'question', sessionId: 'ses_1' },
    });
  });

  it('notifies a tool response question and deduplicates the same interaction', async () => {
    const { runtime, sendPushToAllUiSessions } = createRuntime();
    const waiting = record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: { interactionId: 't1', kind: 'tool-response', toolCallId: 'call-1' },
    });
    await runtime.handleSessionState(waiting);
    await runtime.handleSessionState(waiting);
    expect(sendPushToAllUiSessions).toHaveBeenCalledTimes(1);
    expect(sendPushToAllUiSessions.mock.calls[0][0].data.type).toBe('question');
  });

  it('drops a needs-input notification answered while settings are read', async () => {
    let releaseSettings;
    const settings = new Promise((resolve) => { releaseSettings = resolve; });
    const { runtime, sendPushToAllUiSessions } = createRuntime({ readSettingsFromDisk: () => settings });
    const pending = runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: { interactionId: 't1', kind: 'tool-response', toolCallId: 'call-1' },
    }));
    await runtime.handleSessionState(record({
      execution: 'idle',
      completion: null,
      completionUnread: false,
      needsInput: null,
    }));
    releaseSettings({ notificationMode: 'always', nativeNotificationsEnabled: true });
    await pending;
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('does not send ready for a completion after a new turn starts', async () => {
    let releaseSettings;
    const settings = new Promise((resolve) => { releaseSettings = resolve; });
    let calls = 0;
    const { runtime, sendPushToAllUiSessions } = createRuntime({
      readSettingsFromDisk: () => {
        calls += 1;
        return calls === 1 ? settings : Promise.resolve({ notificationMode: 'always' });
      },
    });
    const pending = runtime.handleSessionState(record());
    await runtime.handleSessionState(record({
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: { kind: 'tool-response', interactionId: 'tool:call-2', toolCallId: 'call-2' },
    }));
    releaseSettings({ notificationMode: 'always', nativeNotificationsEnabled: true });
    await pending;
    expect(sendPushToAllUiSessions.mock.calls.map(([payload]) => payload.data.type)).toEqual(['question']);
  });

  it('drops a completion acknowledged while its settings are loading', async () => {
    const settings = Promise.withResolvers();
    const { runtime, sendPushToAllUiSessions } = createRuntime({ readSettingsFromDisk: () => settings.promise });
    const pending = runtime.handleSessionState(record());
    await runtime.handleSessionState(record({ completionUnread: false }));
    settings.resolve({ notificationMode: 'always', nativeNotificationsEnabled: true });
    await pending;
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('drops an in-flight completion after the Pi host is replaced', async () => {
    const settings = Promise.withResolvers();
    let generation = 1;
    const { runtime, sendPushToAllUiSessions } = createRuntime({
      getHostGeneration: () => generation,
      readSettingsFromDisk: () => settings.promise,
    });
    const pending = runtime.handleSessionState(record());
    generation += 1;
    settings.resolve({ notificationMode: 'always', nativeNotificationsEnabled: true });
    await pending;
    expect(sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('clears a delivered completion when its receipt is acknowledged', async () => {
    const onTagsCleared = vi.fn();
    const { runtime } = createRuntime({ onTagsCleared });
    await runtime.handleSessionState(record());
    await runtime.handleSessionState(record({ completionUnread: false }));
    expect(onTagsCleared).toHaveBeenCalledWith(['ready-ses_1']);
  });
});
