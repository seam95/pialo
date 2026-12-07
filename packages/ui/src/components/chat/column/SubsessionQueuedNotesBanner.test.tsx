import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { SubsessionQueuedNote, SubsessionQueuedNotesSnapshot, WsPush } from '@pialo/contracts';

import { useSubsessionQueuedNotes } from '@/hooks/useSubsessionQueuedNotes';
import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { SubsessionQueuedNotesBanner, SubsessionQueuedNotesBannerView } from './SubsessionQueuedNotesBanner';

const noteOf = (overrides: Partial<SubsessionQueuedNote> = {}): SubsessionQueuedNote => ({
  noteId: 'note-1',
  parentSessionId: 'parent-1',
  childSessionId: 'child-1',
  title: 'Phase 2',
  ending: 'finished',
  turnOrigin: 'agent',
  excerpt: 'Task 14 done, remaining Task 15.',
  totalChars: 32,
  createdAt: 100,
  worktreeBranch: 'upstream-security-sync',
  contextUsage: {
    tokens: 925_000,
    contextWindow: 1_000_000,
    percent: 92.5,
    compactAtTokens: 800_000,
  },
  ...overrides,
});

describe('SubsessionQueuedNotesBanner', () => {
  let dom: Window;
  let root: Root | undefined;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      Event: dom.Event,
      MouseEvent: dom.MouseEvent,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    if (root) await act(async () => { root?.unmount(); });
    root = undefined;
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  test('shows paused notice, expands queued reports, and opens the target child session', async () => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const opened: Array<{ id: string; title: string }> = [];

    await act(async () => {
      root?.render(
        <I18nProvider>
          <SubsessionQueuedNotesBannerView
            notes={[noteOf({ excerpt: 'Line 1 ⏎ Line 2', totalChars: 500 })]}
            wakePausedReason="wake_cap"
            onOpenSession={(id, title) => { opened.push({ id, title }); }}
          />
        </I18nProvider>,
      );
    });

    expect(container.textContent).toContain('Update from Phase 2');
    expect(container.textContent).toContain('Auto-continue reached its limit');
    expect(container.textContent).not.toContain('Line 1');

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
    expect(toggle).not.toBeNull();
    await act(async () => { toggle?.click(); });

    expect(container.textContent).toContain('Line 1\nLine 2…');
    expect(container.textContent).not.toContain(' ⏎ ');
    expect(container.textContent).toContain('93% context');
    expect(container.textContent).toContain('upstream-security-sync');

    const buttons = [...container.querySelectorAll('button')];
    const openButton = buttons.find((button) => button.textContent?.includes('Open'));
    expect(openButton).toBeDefined();
    await act(async () => { openButton?.click(); });
    expect(opened).toEqual([{ id: 'child-1', title: 'Phase 2' }]);

    await act(async () => {
      root?.render(
        <I18nProvider>
          <SubsessionQueuedNotesBanner
            sessionId="parent-1"
            sessionIsWorking={true}
            isMobile={false}
            snapshotOverride={{ parentSessionId: 'parent-1', notes: [noteOf()], wakePausedReason: 'stopped' }}
          />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toBe('');
  });

  test('renders Resume auto-wake when paused and calls resumeSubsessionWake on click', async () => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    const originalConnection = piClient.connection.bind(piClient);
    const originalSubscribe = piClient.subscribePushes.bind(piClient);
    const pushListeners = new Set<(push: WsPush) => void>();
    const resumeRequests: Array<{ parentSessionId: string }> = [];
    // SAFETY: resumeSubsessionWake calls only connection().request on piClient.
    piClient.connection = () => ({
      request: async (method: string, params: { parentSessionId?: string }) => {
        if (method === 'subsession.resumeWake' && params.parentSessionId !== undefined) {
          resumeRequests.push({ parentSessionId: params.parentSessionId });
          return {
            resumed: true,
            snapshot: { parentSessionId: 'parent-1', notes: [], wakePausedReason: null },
          };
        }
        return { parentSessionId: 'parent-1', notes: [noteOf()], wakePausedReason: 'stopped' };
      },
    }) as never;
    piClient.subscribePushes = (listener: (push: WsPush) => void) => {
      pushListeners.add(listener);
      return () => { pushListeners.delete(listener); };
    };

    try {
      await act(async () => {
        root?.render(
          <I18nProvider>
            <SubsessionQueuedNotesBanner
              sessionId="parent-1"
              sessionIsWorking={false}
              isMobile={false}
            />
          </I18nProvider>,
        );
      });
      expect(container.textContent).toContain('Auto-continue is paused after the last stop');

      const resumeButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Resume auto-wake'));
      expect(resumeButton).toBeDefined();
      await act(async () => { resumeButton?.click(); });
      expect(resumeRequests).toEqual([{ parentSessionId: 'parent-1' }]);

      await act(async () => {
        for (const listener of pushListeners) {
          listener({ channel: 'subsession.queuedNotesChanged', data: { parentSessionId: 'parent-1', notes: [], wakePausedReason: null } });
        }
      });
      expect(container.textContent).not.toContain('Resume auto-wake');
      expect(container.textContent).not.toContain('Update from Phase 2');
    } finally {
      piClient.connection = originalConnection;
      piClient.subscribePushes = originalSubscribe;
    }
  });

  test('useSubsessionQueuedNotes preserves authoritative state on fetch failure and reconciles live pushes', async () => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    const originalConnection = piClient.connection.bind(piClient);
    const originalSubscribe = piClient.subscribePushes.bind(piClient);
    const pushListeners = new Set<(push: WsPush) => void>();
    let failReads = false;
    const currentResponse: SubsessionQueuedNotesSnapshot = {
      parentSessionId: 'parent-1',
      notes: [noteOf()],
      wakePausedReason: 'wake_cap',
    };

    const fakeConnection = {
      request: async () => {
        if (failReads) throw new Error('network down');
        return currentResponse;
      },
    };
    // SAFETY: listSubsessionQueuedNotes calls only connection().request on piClient.
    piClient.connection = () => fakeConnection as never;
    piClient.subscribePushes = (listener: (push: WsPush) => void) => {
      pushListeners.add(listener);
      return () => { pushListeners.delete(listener); };
    };

    const latest: Array<SubsessionQueuedNotesSnapshot | null> = [];
    const Probe: React.FC<{ sessionId: string }> = ({ sessionId }) => {
      const snapshot = useSubsessionQueuedNotes(sessionId);
      latest.push(snapshot);
      return <div>{snapshot ? `${snapshot.notes.length}:${snapshot.wakePausedReason ?? 'none'}` : 'empty'}</div>;
    };

    const flush = async () => {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };

    try {
      await act(async () => { root?.render(<Probe sessionId="parent-1" />); });
      await flush();
      expect(container.textContent).toBe('1:wake_cap');

      failReads = true;
      await act(async () => {
        for (const listener of pushListeners) {
          listener({ channel: 'server.welcome', data: null });
        }
      });
      await flush();
      expect(container.textContent).toBe('1:wake_cap');

      await act(async () => { root?.render(<Probe sessionId="parent-2" />); });
      await flush();
      expect(container.textContent).toBe('empty');

      failReads = false;
      await act(async () => { root?.render(<Probe sessionId="parent-1" />); });
      await flush();
      expect(container.textContent).toBe('1:wake_cap');

      await act(async () => {
        for (const listener of pushListeners) {
          listener({
            channel: 'subsession.queuedNotesChanged',
            data: { parentSessionId: 'parent-1', notes: [], wakePausedReason: null },
          });
        }
      });
      expect(container.textContent).toBe('0:none');
    } finally {
      piClient.connection = originalConnection;
      piClient.subscribePushes = originalSubscribe;
    }
    expect(latest.length).toBeGreaterThan(0);
  });
});
