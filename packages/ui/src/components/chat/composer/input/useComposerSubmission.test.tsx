import React, { act } from 'react';
import { Window } from 'happy-dom';
import { describe, expect, test } from 'bun:test';
import { createRoot } from 'react-dom/client';

import type { MessageQueueTarget, QueuedMessage } from '@/stores/messageQueueStore';
import type { AttachedFile } from '@/stores/types/sessionTypes';
import { useAuthSessionStore } from '@/lib/runtime-auth-expiry';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { BtwPanelState } from '../../btw/useBtwPanelState';
import type { ProjectActionsRunner } from '@/components/layout/useProjectActionsRunner';

import { useComposerSending } from './useComposerSending';
import { useComposerSendAvailability } from './useComposerSendAvailability';

type SendingDeps = Parameters<typeof useComposerSending>[0];
type AvailabilityDeps = Parameters<typeof useComposerSendAvailability>[0];

const emptyBtwPanel: BtwPanelState = {
  parentPromoted: false,
  btwSessionId: null,
  btwDirectory: null,
  boundaryMessageID: null,
  collapsed: true,
  creating: false,
  destroying: false,
  destroyFailed: false,
  promoting: false,
  pending: false,
  parentKnown: true,
};

const emptyProjectActions: ProjectActionsRunner = {
  available: false,
  actions: [],
  shown: null,
  isLoading: false,
  observe: () => () => {},
  runOf: () => null,
  select: () => {},
  run: () => {},
  stop: () => {},
  toggle: () => {},
  openSettings: () => {},
};

const createComposerText = (text: string) => ({
  get: () => text,
  set: () => {},
  subscribe: () => () => {},
});

const emptyMessageHistory = {
  isBrowsing: false,
  older: () => null,
  newer: () => null,
  jumpTo: () => null,
  reset: () => {},
};

const createSendingDeps = (overrides: {
  text: string;
  hasContent: boolean;
  waitForPendingAttachments: () => Promise<boolean>;
  messageQueueTarget: MessageQueueTarget | null;
  addToQueue?: (target: MessageQueueTarget, msg: { content: string }) => Promise<void>;
  takeForSend?: (target: MessageQueueTarget, id?: string) => Promise<QueuedMessage[]>;
  composerQueuedMessages?: QueuedMessage[];
  hasQueuedMessages?: boolean;
  attachedFiles?: AttachedFile[];
  sendAvailability?: SendingDeps['sendAvailability'];
}): SendingDeps => {
  const sendAvailability: SendingDeps['sendAvailability'] = overrides.sendAvailability ?? {
    getCurrentInputSnapshot: () => ({ message: overrides.text, hasContent: overrides.hasContent }),
    pendingFirstSend: null,
    composerQueuedMessages: overrides.composerQueuedMessages ?? [],
    hasQueuedMessages: overrides.hasQueuedMessages ?? false,
  };
  return {
    inlineContext: { isMobileCommentOpen: () => false, hasDrafts: false, attachmentsToSend: () => [], inlineDraftTarget: null, consumeDrafts: () => [] },
    attachmentWork: { waitForPendingAttachments: overrides.waitForPendingAttachments },
    i18n: { t: (key: string) => key },
    draftText: { setMessage: () => {}, confirmedMentionsRef: { current: new Set<string>() }, composerText: createComposerText(overrides.text), currentChatDraftIdentityRef: { current: null } },
    editorState: { composerRef: { current: null } },
    sendAvailability,
    sessionScope: {
      currentSessionId: 'ses_1',
      inputMode: 'normal',
      sendHeldByMissingFolderRef: { current: () => false },
      sendHeldByMissingFolder: () => false,
      consumePendingSyntheticParts: () => null,
      projectActionsRef: { current: emptyProjectActions },
      clearAttachedFiles: () => {},
      chatDraftIdentity: { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_1' },
      isBtwActive: false,
      btwPanel: emptyBtwPanel,
      btwPanelSessionId: null,
      btwTakesComposer: false,
      newSessionDraftOpen: false,
      newSessionDraft: useSessionUIStore.getState().newSessionDraft,
      btwDirectory: null,
      currentSessionDirectoryForSync: '/repo',
      currentDirectory: '/repo',
      attachedFiles: overrides.attachedFiles ?? [],
      btwSessionId: null,
      activeRuntimeKey: 'local',
      immediateBtwSubmitRef: { current: null },
      setReviewDialogOpen: () => {},
      isPromotedBtwSession: false,
      btwComposerSessionId: null,
      sessionFolder: { tracked: false, missing: false, confirmed: false, recheck: () => {}, markMissing: () => {}, clearSendMark: () => {} },
    },
    queueState: {
      messageQueueTarget: overrides.messageQueueTarget,
      addToQueue: overrides.addToQueue ?? (async () => {}),
      popQueuedToInput: async () => null,
      withdrawSteeringMessage: async () => ({ status: 'missing' }),
      deferSteeringToFollowUp: async () => ({ status: 'missing' }),
      takeForSend: overrides.takeForSend ?? (async () => []),
    },
    language: { readSessionMentionsBeforeSend: async () => true, availableSkills: [], sessionMentionsIn: () => [], rememberSessionMentions: () => {} },
    selection: { currentProviderId: 'p', currentModelId: 'm', mailboxTarget: null, currentVariant: null, effectiveBtwSelection: { model: null, variant: null } },
    mentionAttachments: {
      sanitizeAttachmentsForSend: (files: readonly AttachedFile[] | undefined) => (files ? [...files] : []),
      prepareReadOnSendMentions: async () => ({ status: 'ready', prepared: new Map() }),
      extractInlineFileMentions: (text: string) => ({ sanitizedText: text, attachments: [] }),
    },
    props: {},
    preferences: { isMobile: false },
    historySearchState: { setPromptHistorySearch: () => {} },
    column: { openTimelineDialog: () => {} },
    expansion: { setExpandedInput: () => {} },
    permissionSettings: { pendingBtwPermissionMode: undefined },
    draftHistory: { handoffDraft: () => {}, restoreDraft: () => {}, persistDraftImmediately: () => {}, clearDraft: () => {}, messageHistory: emptyMessageHistory, migrateDraft: () => {} },
    mobileShell: { mobileShell: { holdSend: () => {} } },
  };
};

const installDom = () => {
  const win = new Window({ url: 'http://localhost' });
  const values = {
    window: win,
    document: win.document,
    navigator: win.navigator,
    localStorage: win.localStorage,
    Element: win.Element,
    Event: win.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  return async () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  };
};

describe('useComposerSending concurrency and empty attachment send state', () => {
  test('sends once when submit is triggered twice or races queue during attachment intake', async () => {
    const restoreDom = installDom();
    useAuthSessionStore.setState({ state: 'ok' });
    const target: MessageQueueTarget = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_1' };
    const sentTexts: string[] = [];
    const queuedTexts: string[] = [];
    const waitResolvers: Array<() => void> = [];
    let pending = true;
    const origSend = useSessionUIStore.getState().sendMessage;
    useSessionUIStore.setState({
      sendMessage: async (text: string) => {
        sentTexts.push(text);
        return undefined;
      },
    });
    const deps = createSendingDeps({
      text: 'hello',
      hasContent: true,
      messageQueueTarget: target,
      waitForPendingAttachments: async () => {
        if (!pending) return false;
        await new Promise<void>((resolve) => {
          waitResolvers.push(resolve);
        });
        pending = false;
        return true;
      },
      addToQueue: async (_target, msg) => { queuedTexts.push(msg.content); },
    });

    const container = document.createElement('div');
    const root = createRoot(container);
    let api: ReturnType<typeof useComposerSending> | undefined;
    const Host = () => {
      api = useComposerSending(deps);
      return null;
    };

    try {
      await act(async () => root.render(<Host />));
      await act(async () => {
        const first = api!.handleSubmit();
        const second = api!.handleSubmit();
        const queued = api!.handleQueueMessage();
        await Promise.resolve();
        await Promise.resolve();
        for (const resolve of waitResolvers) resolve();
        await Promise.all([first, second, queued]);
      });

      expect(sentTexts).toEqual(['hello']);
      expect(queuedTexts).toEqual([]);
      expect(api!.preparationsRef.current.size).toBe(0);
    } finally {
      useSessionUIStore.setState({ sendMessage: origSend });
      await act(async () => root.unmount());
      await restoreDom();
    }
  });

  test('does not block concurrent queuedOnly sends for different queuedMessageIds', async () => {
    const restoreDom = installDom();
    useAuthSessionStore.setState({ state: 'ok' });
    const target: MessageQueueTarget = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_1' };
    const sentTexts: string[] = [];
    const waitResolvers: Array<() => void> = [];
    const rows = new Map<string, QueuedMessage>([
      ['q1', { id: 'q1', content: 'first', text: 'first', createdAt: 1 }],
      ['q2', { id: 'q2', content: 'second', text: 'second', createdAt: 2 }],
    ]);
    const origSend = useSessionUIStore.getState().sendMessage;
    useSessionUIStore.setState({
      sendMessage: async (text: string) => {
        sentTexts.push(text);
        return undefined;
      },
    });
    const deps = createSendingDeps({
      text: '',
      hasContent: false,
      messageQueueTarget: target,
      composerQueuedMessages: [...rows.values()],
      hasQueuedMessages: true,
      waitForPendingAttachments: async () => {
        await new Promise<void>((resolve) => {
          waitResolvers.push(resolve);
        });
        return false;
      },
      takeForSend: async (_target, id) => (id && rows.get(id) ? [rows.get(id)!] : []),
    });

    const container = document.createElement('div');
    const root = createRoot(container);
    let api: ReturnType<typeof useComposerSending> | undefined;
    const Host = () => {
      api = useComposerSending(deps);
      return null;
    };

    try {
      await act(async () => root.render(<Host />));
      await act(async () => {
        const first = api!.handleSubmit({ queuedOnly: true, queuedMessageId: 'q1' });
        const second = api!.handleSubmit({ queuedOnly: true, queuedMessageId: 'q2' });
        await Promise.resolve();
        await Promise.resolve();
        expect(api!.preparationsRef.current.size).toBe(2);
        for (const resolve of waitResolvers) resolve();
        await Promise.all([first, second]);
      });

      expect(sentTexts).toEqual(['first', 'second']);
      expect(api!.preparationsRef.current.size).toBe(0);
    } finally {
      useSessionUIStore.setState({ sendMessage: origSend });
      await act(async () => root.unmount());
      await restoreDom();
    }
  });

  test('treats empty text and no inline drafts as unsendable even if stale attachedFiles remain', async () => {
    const restoreDom = installDom();
    const staleAttachment: AttachedFile = {
      id: 'att-1',
      filename: 'shot.png',
      file: new File([], 'shot.png'),
      mimeType: 'image/png',
      size: 0,
      dataUrl: 'data:image/png;base64,AA==',
      source: 'local',
    };
    let availability: ReturnType<typeof useComposerSendAvailability> | undefined;
    let sending: ReturnType<typeof useComposerSending> | undefined;
    const sentTexts: string[] = [];
    const origSend = useSessionUIStore.getState().sendMessage;
    useSessionUIStore.setState({
      sendMessage: async (text: string) => {
        sentTexts.push(text);
        return undefined;
      },
    });
    const availabilityDeps: AvailabilityDeps = {
      draftText: { hasText: false, composerText: createComposerText('') },
      editorState: { composerRef: { current: null } },
      sessionScope: {
        isBtwActive: false,
        currentSessionId: 'ses_1',
        btwPanel: emptyBtwPanel,
        btwPanelSessionId: null,
      },
      inlineContext: { hasDrafts: false },
      queueState: { queuedMessages: [] },
      sessionLifecycle: { sessionPhase: 'idle' },
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    const Host = () => {
      availability = useComposerSendAvailability(availabilityDeps);
      sending = useComposerSending(createSendingDeps({
        text: '',
        hasContent: false,
        messageQueueTarget: null,
        waitForPendingAttachments: async () => false,
        attachedFiles: [staleAttachment],
        sendAvailability: availability,
      }));
      return null;
    };

    try {
      await act(async () => root.render(<Host />));
      expect(availability!.canSend).toBe(false);
      expect(availability!.getCurrentInputSnapshot().hasContent).toBe(false);
      await act(async () => {
        await sending!.handleSubmit({ presetText: '   ' });
      });
      expect(sentTexts).toEqual([]);
    } finally {
      useSessionUIStore.setState({ sendMessage: origSend });
      await act(async () => root.unmount());
      await restoreDom();
    }
  });
});
