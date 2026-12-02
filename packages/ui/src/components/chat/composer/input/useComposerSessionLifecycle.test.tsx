import React, { act } from 'react';
import { beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';

import type { ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { ChildStoreManager } from '@/sync/child-store';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { useInputStore } from '@/sync/input-store';
import { useBtwStore } from '@/stores/useBtwStore';
import { createComposerText } from '../state/composerText';
import { useComposerDraft } from '../state/useComposerDraft';
import { useComposerSessionLifecycle } from './useComposerSessionLifecycle';

type HarnessProps = {
  currentSessionId: string;
  btwPanelSessionId: string;
  btwSessionId: string | null;
  isBtwActive: boolean;
  isBtwSideScope?: boolean;
  btwTakesComposer?: boolean;
  initialText?: string;
  onFocus: () => void;
  immediateBtwSubmitRef: React.MutableRefObject<{ identity: ChatDraftIdentity; text: string } | null>;
};

async function withDom(run: () => Promise<void>) {
  const dom = new Window({ url: 'http://localhost' });
  const globals = {
    window: dom,
    document: dom.document,
    localStorage: dom.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  try {
    await run();
  } finally {
    await dom.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

function createHarness(props: HarnessProps) {
  const composerText = createComposerText(props.initialText ?? '');
  const confirmedMentionsRef = { current: new Set<string>() };
  const childStores = new ChildStoreManager();
  childStores.ensureChild('/repo', { bootstrap: false });
  const runtime: SyncRuntime = {
    childStores,
    // SAFETY: the hook under test reads only childStores; nothing calls the message loader.
    messageLoader: {} as SyncRuntime['messageLoader'],
    runtimeKey: 'local',
    sdk: null,
    currentDirectory: { get: () => '/repo', subscribe: () => () => undefined },
  };
  const initialIdentity: ChatDraftIdentity = {
    runtimeKey: 'local',
    directory: '/repo',
    sessionId: props.btwSessionId ?? `btw-pending:${props.btwPanelSessionId}`,
  };

  function HarnessInner(current: HarnessProps) {
    const pendingBtwComposerRequest = useInputStore((state) => state.pendingBtwComposerRequest);
    const consumePendingBtwComposerRequest = useInputStore((state) => state.consumePendingBtwComposerRequest);
    const currentIdentity: ChatDraftIdentity = React.useMemo(() => ({
      runtimeKey: 'local',
      directory: '/repo',
      sessionId: current.btwSessionId ?? `btw-pending:${current.btwPanelSessionId}`,
    }), [current.btwPanelSessionId, current.btwSessionId]);

    const { restoreDraft, handoffDraft } = useComposerDraft({
      text: composerText,
      setMessage: (text) => composerText.set(text),
      confirmedMentionsRef,
      identity: currentIdentity,
      selectAttachmentsOnIdentityChange: false,
      initialDraft: { text: props.initialText ?? '', identity: initialIdentity },
      newSessionDraftId: null,
      onIdentityChange: () => {},
    });

    useComposerSessionLifecycle({
      sessionScope: {
        currentSessionId: current.currentSessionId,
        btwPanelSessionId: current.btwPanelSessionId,
        immediateBtwSubmitRef: current.immediateBtwSubmitRef,
        btwSessionId: current.btwSessionId,
        activeRuntimeKey: 'local',
        currentSessionDirectoryForSync: '/repo',
        currentDirectory: '/repo',
        pendingBtwComposerRequest,
        isBtwActive: current.isBtwActive,
        btwTakesComposer: current.btwTakesComposer ?? true,
        isBtwSideScope: current.isBtwSideScope ?? true,
        chatDraftIdentity: currentIdentity,
        consumePendingBtwComposerRequest,
        newSessionDraftOpen: false,
        btwDirectory: current.btwSessionId ? '/repo' : null,
      },
      draftHistory: { restoreDraft, handoffDraft },
      column: {
        focusColumnInput: current.onFocus,
        columnPinned: true,
      },
      editorState: {
        composerRef: { current: null },
      },
      mobilePanels: {
        setMobileControlsPanel: () => {},
      },
      draftText: {
        setInputMode: () => {},
        composerText,
        setMessage: (text) => composerText.set(text),
      },
      preferences: { isMobile: false },
      selection: {
        mailboxTarget: current.currentSessionId,
        shownSessionId: currentIdentity.sessionId,
      },
    });
    return null;
  }

  function Harness(current: HarnessProps) {
    return (
      <SyncRuntimeContext.Provider value={runtime}>
        <HarnessInner {...current} />
      </SyncRuntimeContext.Provider>
    );
  }

  return { Harness, composerText };
}

describe('useComposerSessionLifecycle btw handoff', () => {
  beforeEach(() => {
    useBtwStore.setState({ byParent: {} });
    useInputStore.setState({ pendingBtwComposerRequest: null });
  });

  test('consumes a quote request in an established side btw composer using btwPanelSessionId and appends once to the existing draft', async () => {
    await withDom(async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      let focusCount = 0;
      const immediateBtwSubmitRef: React.MutableRefObject<{ identity: ChatDraftIdentity; text: string } | null> = { current: null };

      const props: HarnessProps = {
        currentSessionId: 'fork-old',
        btwPanelSessionId: 'parent-1',
        btwSessionId: 'fork-old',
        isBtwActive: true,
        initialText: 'existing note',
        onFocus: () => { focusCount += 1; },
        immediateBtwSubmitRef,
      };
      const { Harness, composerText } = createHarness(props);
      const root = createRoot(host);

      try {
        useInputStore.getState().requestBtwComposer({
          parentSessionId: 'parent-1',
          text: '> quoted text\n\n',
        });

        await act(async () => root.render(<Harness {...props} />));
        await Promise.resolve();

        expect(useInputStore.getState().pendingBtwComposerRequest).toBeNull();
        expect(composerText.get()).toBe('existing note\n\n> quoted text\n\n');
        expect(immediateBtwSubmitRef.current).toBeNull();
        expect(focusCount).toBe(1);
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  test('keeps an existing btw draft intact when opening via bare /btw', async () => {
    await withDom(async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      let focusCount = 0;
      const immediateBtwSubmitRef: React.MutableRefObject<{ identity: ChatDraftIdentity; text: string } | null> = { current: null };

      const props: HarnessProps = {
        currentSessionId: 'fork-old',
        btwPanelSessionId: 'parent-1',
        btwSessionId: 'fork-old',
        isBtwActive: true,
        initialText: 'draft in progress',
        onFocus: () => { focusCount += 1; },
        immediateBtwSubmitRef,
      };
      const { Harness, composerText } = createHarness(props);
      const root = createRoot(host);

      try {
        useInputStore.getState().requestBtwComposer({
          parentSessionId: 'parent-1',
          text: '',
          autoSubmit: false,
        });

        await act(async () => root.render(<Harness {...props} />));
        await Promise.resolve();

        expect(useInputStore.getState().pendingBtwComposerRequest).toBeNull();
        expect(composerText.get()).toBe('draft in progress');
        expect(focusCount).toBe(1);
      } finally {
        await act(async () => root.unmount());
      }
    });
  });

  test('waits until the composer enters pending replacement before consuming a replaceExisting btw request and replaces any stale pending draft', async () => {
    await withDom(async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const immediateBtwSubmitRef: React.MutableRefObject<{ identity: ChatDraftIdentity; text: string } | null> = { current: null };

      const initialProps: HarnessProps = {
        currentSessionId: 'fork-old',
        btwPanelSessionId: 'parent-1',
        btwSessionId: 'fork-old',
        isBtwActive: true,
        initialText: 'old draft text',
        onFocus: () => {},
        immediateBtwSubmitRef,
      };
      const { Harness, composerText } = createHarness(initialProps);
      const root = createRoot(host);

      try {
        useInputStore.getState().requestBtwComposer({
          parentSessionId: 'parent-1',
          text: 'fresh question',
          autoSubmit: true,
          replaceExisting: true,
        });

        await act(async () => root.render(<Harness {...initialProps} />));
        expect(useInputStore.getState().pendingBtwComposerRequest).not.toBeNull();
        expect(composerText.get()).toBe('old draft text');
        expect(immediateBtwSubmitRef.current).toBeNull();

        await act(async () => root.render(
          <Harness
            {...initialProps}
            currentSessionId="parent-1"
            btwSessionId={null}
          />,
        ));

        expect(useInputStore.getState().pendingBtwComposerRequest).toBeNull();
        expect(composerText.get()).toBe('fresh question');
        expect(immediateBtwSubmitRef.current).toEqual({
          identity: { runtimeKey: 'local', directory: '/repo', sessionId: 'btw-pending:parent-1' },
          text: 'fresh question',
        });
      } finally {
        await act(async () => root.unmount());
      }
    });
  });
});
