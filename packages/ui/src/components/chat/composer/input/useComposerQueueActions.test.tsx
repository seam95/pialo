import React, { act } from 'react';
import { Window } from 'happy-dom';
import { describe, expect, test } from 'bun:test';
import { createRoot } from 'react-dom/client';

import { getMessageQueueKey, useMessageQueueStore, type MessageQueueTarget, type QueuedMessage } from '@/stores/messageQueueStore';
import type { AttachedFile } from '@/stores/types/sessionTypes';
import { useHeldQueuedSendStore } from '@/stores/useHeldQueuedSendStore';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { getChatDraftIdentityKey } from '@/lib/chatDraftPersistence';
import { useInputStore } from '@/sync/input-store';

import { useComposerQueueActions } from './useComposerQueueActions';

type Dependencies = Parameters<typeof useComposerQueueActions>[0];

// SAFETY: the hook only reads these dependency fields; the doubles stand in for the hooks that own them.
const asDependencies = (value: unknown): Dependencies => value as Dependencies;

const target: MessageQueueTarget = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_1' };

const renderSendQueued = async () => {
  const win = new Window({ url: 'http://localhost' });
  const values = { window: win, document: win.document, navigator: win.navigator, localStorage: win.localStorage, Element: win.Element, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const submitCalls: unknown[] = [];
  const handleSubmit = async (options?: unknown) => {
    submitCalls.push(options);
  };
  const sendHandlers = { preparationsRef: { current: new Map() }, handleQueueMessageRef: { current: async () => {} }, handleSubmitRef: { current: handleSubmit } };
  const dependencies = asDependencies({
    inlineContext: { isMobileCommentOpen: () => false },
    attachmentWork: { waitForPendingAttachments: async () => false },
    i18n: { t: (key: string) => key },
    draftText: { setMessage: () => {}, confirmedMentionsRef: { current: new Set<string>() }, composerText: { get: () => '' } },
    editorState: { composerRef: { current: null } },
    sendHandlers,
    sendAvailability: { getCurrentInputSnapshot: () => ({ message: '', hasContent: false }) },
    sessionScope: {
      currentSessionId: 'ses_1', inputMode: 'normal', sendHeldByMissingFolderRef: { current: () => false },
      consumePendingSyntheticParts: () => null, projectActionsRef: { current: {} },
      clearAttachedFiles: () => {}, chatDraftIdentity: null,
    },
    queueState: {
      messageQueueTarget: target,
      addToQueue: async () => {},
      popQueuedToInput: async () => null,
      withdrawSteeringMessage: async () => ({ status: 'missing' }),
      deferSteeringToFollowUp: async () => ({ status: 'missing' }),
    },
    language: {
      readSessionMentionsBeforeSend: async () => true, availableSkills: [],
      sessionMentionsIn: () => [], rememberSessionMentions: () => {},
    },
    selection: { currentProviderId: 'provider', currentModelId: 'model', mailboxTarget: null, currentVariant: null },
    mentionAttachments: {
      sanitizeAttachmentsForSend: (files: unknown) => files,
      prepareReadOnSendMentions: async () => ({ status: 'ok', prepared: [] }),
      extractInlineFileMentions: (text: string) => ({ sanitizedText: text, attachments: [] }),
    },
    draftHistory: { restoreDraft: () => {}, clearDraft: () => {} },
    preferences: { isMobile: false },
    mobileShell: { mobileShell: { holdSend: () => {} } },
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  const Host = () => {
    const actions = useComposerQueueActions(dependencies);
    return <button type="button" onClick={() => actions.handleQueuedMessageSend('queued-1')}>send queued</button>;
  };
  try {
    await act(async () => root.render(<Host />));
    await act(async () => container.querySelector('button')?.click());
    return submitCalls;
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
};

type QueueDependencies = Parameters<typeof useComposerQueueActions>[0];

const mountQueueActions = async (overrides: {
  sessionScope?: Partial<QueueDependencies['sessionScope']>;
  selection?: Partial<QueueDependencies['selection']>;
  queueState?: Partial<QueueDependencies['queueState']>;
  language?: Partial<QueueDependencies['language']>;
  mentionAttachments?: Partial<QueueDependencies['mentionAttachments']>;
  draftHistory?: Partial<QueueDependencies['draftHistory']>;
  attachmentWork?: Partial<QueueDependencies['attachmentWork']>;
  inlineContext?: Partial<QueueDependencies['inlineContext']>;
  sendHandlers?: Partial<QueueDependencies['sendHandlers']>;
  sendAvailability?: Partial<QueueDependencies['sendAvailability']>;
  draftText?: Partial<QueueDependencies['draftText']>;
} = {}) => {
  const win = new Window({ url: 'http://localhost' });
  const values = { window: win, document: win.document, navigator: win.navigator, localStorage: win.localStorage, Element: win.Element, Event: win.Event, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const forkTarget: MessageQueueTarget = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_fork' };
  const queued: unknown[] = [];
  const input = useInputStore.getState();
  const forkSessionScope = {
    inputMode: 'normal', sendHeldByMissingFolderRef: { current: () => false },
    consumePendingSyntheticParts: input.consumePendingSyntheticParts, projectActionsRef: { current: {} },
    clearAttachedFiles: input.clearAttachedFiles, chatDraftIdentity: null, isBtwActive: true, isPromotedBtwSession: false,
  };
  const forkSelection = {
    currentProviderId: 'main-provider', currentModelId: 'main-model', mailboxTarget: null, currentVariant: null,
    effectiveBtwSelection: { model: { providerId: 'btw-provider', modelId: 'btw-model' }, variant: null },
  };
  const forkQueueState = {
    messageQueueTarget: forkTarget,
    addToQueue: async (target: MessageQueueTarget, message: { sendConfig?: unknown; context?: unknown }) => { queued.push({ target, sendConfig: message.sendConfig, context: message.context }); },
    popQueuedToInput: async () => null,
    withdrawSteeringMessage: async () => ({ status: 'missing' }),
    deferSteeringToFollowUp: async () => ({ status: 'missing' }),
  };
  const forkLanguage = {
    readSessionMentionsBeforeSend: async () => true, availableSkills: [],
    sessionMentionsIn: () => [{ kind: 'session', sessionId: 'ses_other', title: 'Other', contextText: 'other' }], rememberSessionMentions: () => {},
  };
  const forkMentionAttachments = {
    sanitizeAttachmentsForSend: (files: unknown) => files,
    prepareReadOnSendMentions: async (texts: string[]) => ({ status: 'ok', prepared: [], asked: texts.length }),
    extractInlineFileMentions: () => ({ sanitizedText: 'btw follow-up', attachments: [{ filename: 'main-note.txt' }] }),
  };
  const dependencies = asDependencies({
    inlineContext: { isMobileCommentOpen: () => false, hasDrafts: false, attachmentsToSend: () => [], inlineDraftTarget: null, consumeDrafts: () => [], ...overrides.inlineContext },
    attachmentWork: { waitForPendingAttachments: async () => false, ...overrides.attachmentWork },
    i18n: { t: (key: string) => key },
    draftText: { setMessage: () => {}, composerText: { get: () => 'btw follow-up' }, ...overrides.draftText },
    editorState: { composerRef: { current: null } },
    sendHandlers: { preparationsRef: { current: new Map() }, handleQueueMessageRef: { current: async () => {} }, handleSubmitRef: { current: async () => {} }, ...overrides.sendHandlers },
    sendAvailability: { getCurrentInputSnapshot: () => ({ message: 'btw follow-up', hasContent: true }), ...overrides.sendAvailability },
    sessionScope: { ...forkSessionScope, ...overrides.sessionScope },
    queueState: { ...forkQueueState, ...overrides.queueState },
    language: { ...forkLanguage, ...overrides.language },
    selection: { ...forkSelection, ...overrides.selection },
    mentionAttachments: { ...forkMentionAttachments, ...overrides.mentionAttachments },
    draftHistory: { restoreDraft: () => {}, clearDraft: () => {}, ...overrides.draftHistory },
    preferences: { isMobile: true },
    mobileShell: { mobileShell: { holdSend: () => {} } },
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  let actions: ReturnType<typeof useComposerQueueActions> | undefined;
  const Host = () => {
    actions = useComposerQueueActions(dependencies);
    return null;
  };
  const dispose = async () => {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  };
  await act(async () => root.render(<Host />));
  return { actions: actions!, queued, dispose };
};

describe('queueing while btw is active', () => {
  // On mobile the composer stays bound to the parent session. A queued follow-up
  // must go to the fork, with the fork's model, or it lands in the main thread.
  // It follows the same context rules as a direct btw send: the boundary instruction,
  // and none of the parent's pending context, session references or file mentions.
  test('queues onto the fork with the btw model and only btw context', async () => {
    const pendingParentContext = { text: 'parent-conflict-instructions', synthetic: true };
    useInputStore.getState().setPendingSyntheticParts([pendingParentContext]);
    const { actions, queued, dispose } = await mountQueueActions();

    await act(async () => actions.handleQueueMessage());

    const [entry] = queued as Array<{ target: MessageQueueTarget; sendConfig: { providerID: string }; context: Array<{ kind: string; text?: string }> }>;
    expect(entry.target.sessionId).toBe('ses_fork');
    expect(entry.sendConfig.providerID).toBe('btw-provider');
    expect(entry.context.map((part) => part.kind === 'synthetic' ? part.text?.slice(0, 21) : part.kind)).toEqual(['You are in a btw sess']);
    expect(useInputStore.getState().getPendingSyntheticParts()).toEqual([pendingParentContext]);
    await dispose();
  });

  // The user may leave the btw draft before the host answers an edit; the row's text and
  // files belong to the draft that showed the row, not to whichever draft is shown by then.
  test('an edit restores into the draft that owned the row', async () => {
    const forkDraft = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_fork' } as const;
    const attachment: AttachedFile = { id: 'picture', filename: 'shot.png', file: new File([], 'shot.png'), mimeType: 'image/png', size: 0, dataUrl: 'data:image/png;base64,AA==', source: 'local' };
    const row: QueuedMessage = { id: 'queued-1', content: 'shot.png look here', text: 'shot.png look here', attachments: [attachment], createdAt: 1 };
    let release: (row: QueuedMessage | null) => void = () => {};
    const released = new Promise<QueuedMessage | null>((resolve) => { release = resolve; });
    const restored: Array<{ owner: unknown; text: string }> = [];
    const { actions, dispose } = await mountQueueActions({
      sessionScope: { chatDraftIdentity: forkDraft },
      queueState: { popQueuedToInput: () => released },
      draftHistory: { restoreDraft: (owner: unknown, text: string) => { restored.push({ owner, text }); } },
    });

    let editing: Promise<void> | undefined;
    await act(async () => { editing = Promise.resolve(actions.handleQueuedMessageEdit('queued-1')); });
    useInputStore.getState().selectAttachmentDraft({ runtimeKey: 'local', directory: '/repo', sessionId: 'ses_parent' });
    await act(async () => { release(row); await editing; });

    expect(restored).toEqual([{ owner: forkDraft, text: 'shot.png look here [shot.png]' }]);
    expect(useInputStore.getState().getAttachedFiles(forkDraft)).toEqual([attachment]);
    expect(useInputStore.getState().getAttachedFiles({ runtimeKey: 'local', directory: '/repo', sessionId: 'ses_parent' })).toEqual([]);
    await dispose();
  });
});

describe('queued message send', () => {
  // A running session rejects a plain prompt. The queued row must steer so the
  // message reaches the turn the user is watching instead of failing.
  test('steers instead of prompting so a running session accepts it', async () => {
    const submitCalls = await renderSendQueued();

    expect(submitCalls).toEqual([
      { queuedOnly: true, queuedMessageId: 'queued-1', delivery: 'steer' },
    ]);
  });

  test('drops a resumed queue call when another draft is open', async () => {
    const draftA = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_a' } as const;
    const draftB = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_b' } as const;
    const { actions, queued, dispose } = await mountQueueActions({
      sessionScope: { chatDraftIdentity: draftB, isBtwActive: false },
    });

    await act(async () => actions.handleQueueMessage(getChatDraftIdentityKey(draftA)));
    expect(queued).toEqual([]);
    await dispose();
  });

  test('restoreQueuedToDraft restores text, attachments, comments under owner runtime, and holds synthetic context per draft', async () => {
    const draftOwner = { runtimeKey: 'runtime-old', directory: '/repo', sessionId: 'ses_fail' } as const;
    const draftKey = getChatDraftIdentityKey(draftOwner);
    const restored: Array<{ owner: unknown; text: string }> = [];
    const { actions, dispose } = await mountQueueActions({
      sessionScope: { chatDraftIdentity: draftOwner, isBtwActive: false },
      inlineContext: { inlineDraftTarget: { directory: '/repo', sessionKey: 'ses_fail' } },
      draftHistory: { restoreDraft: (owner: unknown, text: string) => { restored.push({ owner, text }); } },
    });

    actions.restoreQueuedToDraft([
      {
        id: 'queued-fail',
        content: 'retry me',
        text: 'retry me',
        createdAt: 1,
        context: [
          { kind: 'synthetic', id: 'msg_ctx_1', text: 'hidden conflict context' },
          { kind: 'synthetic', text: 'queued action note without id' },
        ],
      },
    ], 'runtime-old');

    expect(restored).toEqual([{ owner: draftOwner, text: 'retry me' }]);
    const held = useHeldQueuedSendStore.getState().take(draftKey);
    expect(held?.synthetic).toHaveLength(2);
    expect(held?.synthetic[0]).toEqual({ id: 'msg_ctx_1', text: 'hidden conflict context', synthetic: true });
    expect(held?.synthetic[1]).toMatchObject({ text: 'queued action note without id', synthetic: true });
    expect(typeof held?.synthetic[1]?.id).toBe('string');
    useInlineCommentDraftStore.getState().clearSessionDrafts('runtime-old', '/repo', 'ses_fail');
    await dispose();
  });

  test('queues once when triggered twice while pending attachments wait', async () => {
    let releaseAttachments: () => void = () => {};
    let waiting = true;
    const preparationsRef = { current: new Map() };
    const { actions, queued, dispose } = await mountQueueActions({
      sendHandlers: { preparationsRef },
      attachmentWork: {
        waitForPendingAttachments: async () => {
          if (!waiting) return false;
          await new Promise<void>((resolve) => { releaseAttachments = resolve; });
          waiting = false;
          return true;
        },
      },
    });

    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    await act(async () => {
      first = actions.handleQueueMessage();
      second = actions.handleQueueMessage();
      await Promise.resolve();
      await Promise.resolve();
      releaseAttachments();
      await Promise.all([first, second]);
    });

    expect(queued).toHaveLength(1);
    expect(preparationsRef.current.size).toBe(0);
    await dispose();
  });

  test('queues /compact locally while retaining drafts and delegates other local commands to submit', async () => {
    const submitted: unknown[] = [];
    let consumedDrafts = 0;
    let clearedAttachments = 0;
    let clearedDraft = '';
    const queuedEntries: unknown[] = [];
    const { actions, dispose } = await mountQueueActions({
      sessionScope: {
        isBtwActive: false,
        clearAttachedFiles: () => { clearedAttachments += 1; },
      },
      inlineContext: {
        hasDrafts: true,
        inlineDraftTarget: { directory: '/repo', sessionKey: 'ses_1' },
        consumeDrafts: () => { consumedDrafts += 1; return []; },
      },
      draftText: { composerText: { get: () => '/compact keep auth notes', set: () => {}, subscribe: () => () => {} } },
      sendAvailability: { getCurrentInputSnapshot: () => ({ message: '/compact keep auth notes', hasContent: true }) },
      draftHistory: { clearDraft: (_identity: unknown, text: string) => { clearedDraft = text; } },
      sendHandlers: { handleSubmitRef: { current: async (options?: unknown) => { submitted.push(options); } } },
      queueState: { addToQueue: async (queueTarget, message) => { queuedEntries.push({ queueTarget, message }); } },
    });

    await act(async () => actions.handleQueueMessage());

    expect(submitted).toEqual([]);
    expect(consumedDrafts).toBe(0);
    expect(clearedAttachments).toBe(0);
    expect(clearedDraft).toBe('/compact keep auth notes');
    expect(queuedEntries).toHaveLength(1);
    expect(queuedEntries[0]).toMatchObject({
      message: {
        action: 'compact',
        content: '/compact keep auth notes',
        text: 'keep auth notes',
        sendConfig: { providerID: 'main-provider', modelID: 'main-model' },
      },
    });
    await dispose();

    const undoSubmitted: unknown[] = [];
    const undo = await mountQueueActions({
      sessionScope: { isBtwActive: false },
      draftText: { composerText: { get: () => '/undo', set: () => {}, subscribe: () => () => {} } },
      sendAvailability: { getCurrentInputSnapshot: () => ({ message: '/undo', hasContent: true }) },
      sendHandlers: { handleSubmitRef: { current: async (options?: unknown) => { undoSubmitted.push(options); } } },
    });
    await act(async () => undo.actions.handleQueueMessage());
    expect(undoSubmitted).toEqual([{ startedInDraft: null }]);
    await undo.dispose();
  });

  test('edits and defers pending steering messages through the dedicated steering actions', async () => {
    const forkTarget: MessageQueueTarget = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_fork' };
    const steeringRow: QueuedMessage = { id: 'steer-1', content: 'Wait a moment', text: 'Wait a moment', lane: 'steering', submitted: true, createdAt: 1 };
    useMessageQueueStore.setState({ queuedMessages: { [getMessageQueueKey(forkTarget)]: [steeringRow] } });
    const restored: Array<{ owner: unknown; text: string }> = [];
    const withdrawCalls: string[] = [];
    const deferCalls: Array<{ id: string; providerID?: string }> = [];
    let deferResult: { status: 'deferred' } | { status: 'restore'; message: QueuedMessage } = { status: 'restore', message: steeringRow };
    let withdrawResult: { status: 'withdrawn'; message: QueuedMessage } | { status: 'delivered' } = { status: 'withdrawn', message: steeringRow };
    const { actions, dispose } = await mountQueueActions({
      sessionScope: { chatDraftIdentity: forkTarget },
      queueState: {
        withdrawSteeringMessage: async (_t, id) => {
          withdrawCalls.push(id);
          return withdrawResult;
        },
        deferSteeringToFollowUp: async (_t, id, fallback) => {
          deferCalls.push({ id, providerID: fallback?.providerID });
          return deferResult;
        },
      },
      draftHistory: { restoreDraft: (owner: unknown, text: string) => { restored.push({ owner, text }); } },
    });

    try {
      await act(async () => {
        actions.handleQueuedMessageEdit('steer-1');
        await Promise.resolve();
      });
      expect(withdrawCalls).toEqual(['steer-1']);
      expect(restored).toEqual([{ owner: forkTarget, text: 'Wait a moment' }]);

      withdrawResult = { status: 'delivered' };
      await act(async () => {
        actions.handleQueuedMessageEdit('steer-1');
        await Promise.resolve();
      });
      expect(restored).toHaveLength(1);

      await act(async () => {
        actions.handleQueuedMessageDefer('steer-1');
        await Promise.resolve();
      });
      expect(deferCalls).toEqual([{ id: 'steer-1', providerID: 'btw-provider' }]);
      expect(restored).toEqual([
        { owner: forkTarget, text: 'Wait a moment' },
        { owner: forkTarget, text: 'Wait a moment' },
      ]);
      deferResult = { status: 'deferred' };
    } finally {
      useMessageQueueStore.setState({ queuedMessages: {} });
      await dispose();
    }
  });
});
