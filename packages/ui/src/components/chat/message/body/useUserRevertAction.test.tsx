import React, { act } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';

import { toast } from '@/components/ui';
import { ChatTranscriptDirectoryContext } from '@/components/chat/chatColumnSession';
import { createChatDraftIdentity, clearChatDraft, writeChatDraft } from '@/lib/chatDraftPersistence';
import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { ChildStoreManager } from '@/sync/child-store';
import { useInputStore } from '@/sync/input-store';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { useUserRevertAction } from './useUserRevertAction';

const dom = new Window({ url: 'http://localhost' });
const globals = new Map<string, PropertyDescriptor | undefined>();
const globalValues = {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  localStorage: dom.localStorage,
  sessionStorage: dom.sessionStorage,
  Node: dom.Node,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Event: dom.Event,
  requestAnimationFrame: (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  },
  cancelAnimationFrame: () => undefined,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globalValues)) {
  globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const directory = '/repo';
const sessionId = 'ses-revert';
const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);

let latestAction: ReturnType<typeof useUserRevertAction> | null = null;
let focusCount = 0;
let replaceCalls: Array<{ target: { directory: string; sessionID: string }; limit: number }> = [];
let loaderStatus: 'idle' | 'error' = 'idle';

const childStores = new ChildStoreManager();
const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
const runtime: SyncRuntime = {
  childStores,
  messageLoader,
  runtimeKey: 'test',
  sdk,
  currentDirectory: { get: () => directory, subscribe: () => () => undefined },
};

const Probe = ({ entryId, enabled = true, pinned = false, isMobile = false }: {
  entryId: string | undefined;
  enabled?: boolean;
  pinned?: boolean;
  isMobile?: boolean;
}) => {
  latestAction = useUserRevertAction({
    sessionId,
    messageId: 'msg-1',
    entryId,
    enabled,
    pinned,
    isMobile,
    focusInput: () => { focusCount += 1; },
  });
  return null;
};

const renderProbe = async (props: { entryId: string | undefined; enabled?: boolean; pinned?: boolean; isMobile?: boolean }) => {
  await act(async () => {
    root.render(
      <I18nProvider>
        <SyncRuntimeContext.Provider value={runtime}>
          <ChatTranscriptDirectoryContext.Provider value={directory}>
            <Probe {...props} />
          </ChatTranscriptDirectoryContext.Provider>
        </SyncRuntimeContext.Provider>
      </I18nProvider>,
    );
  });
};

let replaceSpy: ReturnType<typeof spyOn<SessionMessageLoader, 'replaceBranchHistory'>>;
let snapshotSpy: ReturnType<typeof spyOn<SessionMessageLoader, 'getSnapshot'>>;

beforeEach(() => {
  latestAction = null;
  focusCount = 0;
  replaceCalls = [];
  loaderStatus = 'idle';
  useInputStore.setState({ pendingInputText: '', pendingInputMode: 'append', pendingInputTarget: null, pendingSessionRestores: new Map() });
  useSessionUIStore.setState({ currentSessionId: sessionId });
  const identity = createChatDraftIdentity(getRuntimeKey(), directory, sessionId);
  if (identity) clearChatDraft(identity);
  replaceSpy = spyOn(messageLoader, 'replaceBranchHistory').mockImplementation(async (target, limit = 500) => {
    replaceCalls.push({ target, limit });
  });
  snapshotSpy = spyOn(messageLoader, 'getSnapshot').mockImplementation(() => ({
    status: loaderStatus,
    loadingKind: null,
    error: loaderStatus === 'error' ? new Error('branch reload failed') : null,
    resolved: loaderStatus === 'error',
    limit: 500,
    cursor: undefined,
    complete: true,
    generation: 0,
    updatedAt: undefined,
    olderCompletedReplyIds: new Set<string>(),
  }));
});

afterEach(async () => {
  replaceSpy.mockRestore();
  snapshotSpy.mockRestore();
  await act(async () => root.render(null));
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  await dom.happyDOM.close();
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('useUserRevertAction', () => {
  test('navigates tree, restores editorText into empty draft, refreshes branch, and closes dialog', async () => {
    const navigateSpy = spyOn(piClient, 'navigateSessionTree').mockResolvedValue({ cancelled: false, editorText: 'Restored prompt' });
    try {
      await renderProbe({ entryId: 'entry-1' });
      await act(async () => latestAction?.handleOpenRevertDialog());
      expect(latestAction?.isRevertDialogMounted).toBe(true);
      expect(latestAction?.isRevertDialogOpen).toBe(true);

      await act(async () => {
        await latestAction?.handleConfirmRevert();
      });

      expect(navigateSpy.mock.calls).toEqual([[{ sessionId, targetId: 'entry-1' }]]);
      expect(useInputStore.getState().pendingSessionRestores.get(sessionId)).toBe('Restored prompt');
      expect(useInputStore.getState().consumePendingSessionRestore('ses-other')).toBeNull();
      expect(useInputStore.getState().consumePendingSessionRestore(sessionId)).toBe('Restored prompt');
      expect(replaceCalls).toEqual([{ target: { directory, sessionID: sessionId }, limit: 500 }]);
      expect(latestAction?.isRevertDialogOpen).toBe(false);
      expect(focusCount).toBe(1);
    } finally {
      navigateSpy.mockRestore();
    }
  });

  test('scopes restored draft to sessionId and skips stealing focus after switching sessions', async () => {
    const navigateSpy = spyOn(piClient, 'navigateSessionTree').mockResolvedValue({ cancelled: false, editorText: 'Restored prompt' });
    try {
      await renderProbe({ entryId: 'entry-1', pinned: false });
      await act(async () => {
        useSessionUIStore.setState({ currentSessionId: 'ses-other' });
      });
      await act(async () => latestAction?.handleOpenRevertDialog());
      await act(async () => {
        await latestAction?.handleConfirmRevert();
      });

      expect(useInputStore.getState().pendingSessionRestores.get(sessionId)).toBe('Restored prompt');
      expect(useInputStore.getState().consumePendingSessionRestore('ses-other')).toBeNull();
      expect(useInputStore.getState().consumePendingSessionRestore(sessionId)).toBe('Restored prompt');
      expect(focusCount).toBe(0);
    } finally {
      navigateSpy.mockRestore();
    }
  });

  test('preserves a non-empty composer draft when navigation returns editorText', async () => {
    const identity = createChatDraftIdentity(getRuntimeKey(), directory, sessionId);
    if (!identity) throw new Error('Missing draft identity');
    writeChatDraft(identity, 'Keep existing draft', new Set());
    const navigateSpy = spyOn(piClient, 'navigateSessionTree').mockResolvedValue({ cancelled: false, editorText: 'Restored prompt' });
    try {
      await renderProbe({ entryId: 'entry-1' });
      await act(async () => latestAction?.handleOpenRevertDialog());
      await act(async () => {
        await latestAction?.handleConfirmRevert();
      });

      expect(useInputStore.getState().pendingSessionRestores.get(sessionId)).toBeUndefined();
      expect(replaceCalls).toHaveLength(1);
      expect(latestAction?.isRevertDialogOpen).toBe(false);
    } finally {
      navigateSpy.mockRestore();
    }
  });

  test('fetches entryID via getSessionMessage when missing on the message', async () => {
    const messageSpy = spyOn(piClient, 'getSessionMessage').mockResolvedValue({
      info: { id: 'msg-1', sessionID: sessionId, role: 'user', entryID: 'entry-fetched', time: { created: 1 } },
      parts: [],
    });
    const navigateSpy = spyOn(piClient, 'navigateSessionTree').mockResolvedValue({ cancelled: false });
    try {
      await renderProbe({ entryId: undefined });
      await act(async () => latestAction?.handleOpenRevertDialog());
      await act(async () => {
        await latestAction?.handleConfirmRevert();
      });

      expect(messageSpy.mock.calls).toEqual([[sessionId, 'msg-1', directory]]);
      expect(navigateSpy.mock.calls).toEqual([[{ sessionId, targetId: 'entry-fetched' }]]);
      expect(latestAction?.isRevertDialogOpen).toBe(false);
    } finally {
      messageSpy.mockRestore();
      navigateSpy.mockRestore();
    }
  });

  test('closes quietly when navigation is cancelled and keeps dialog open on error', async () => {
    const errorSpy = spyOn(toast, 'error').mockImplementation(() => '');
    const navigateSpy = spyOn(piClient, 'navigateSessionTree').mockResolvedValue({ cancelled: true, editorText: 'ignored' });
    try {
      await renderProbe({ entryId: 'entry-1' });
      await act(async () => latestAction?.handleOpenRevertDialog());
      await act(async () => {
        await latestAction?.handleConfirmRevert();
      });
      expect(latestAction?.isRevertDialogOpen).toBe(false);
      expect(useInputStore.getState().pendingSessionRestores.size).toBe(0);
      expect(replaceCalls).toEqual([]);

      navigateSpy.mockRejectedValueOnce(new Error('SESSION_BUSY'));
      await act(async () => latestAction?.handleOpenRevertDialog());
      await act(async () => {
        await latestAction?.handleConfirmRevert();
      });
      expect(latestAction?.isRevertDialogOpen).toBe(true);
      expect(errorSpy.mock.calls).toEqual([['SESSION_BUSY']]);
      expect(useInputStore.getState().pendingSessionRestores.size).toBe(0);
    } finally {
      navigateSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
