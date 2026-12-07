import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { SessionWaitsSnapshot, SessionWaitItem, WsPush } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { formatMessage, useI18nStore } from '@/lib/i18n/store';
import { piClient } from '@/lib/pi/client';
import { SessionWaitsStrip } from './SessionWaitsStrip';

const waitOf = (overrides: Partial<SessionWaitItem> = {}): SessionWaitItem => ({
  waitId: 'wait-1',
  sessionId: 'ses-1',
  source: 'timer',
  label: 'cooldown',
  status: 'waiting',
  startedAt: Date.now(),
  nextCheckAt: Date.now() + 30 * 60_000,
  ...overrides,
});

const snapshotOf = (waits: SessionWaitItem[], wakePausedReason: SessionWaitsSnapshot['wakePausedReason'] = null, revision = 5): SessionWaitsSnapshot => ({
  revision,
  sessionId: waits[0]?.sessionId ?? 'ses-1',
  waits,
  wakePausedReason,
});

describe('SessionWaitsStrip', () => {
  let dom: Window;
  let root: Root | undefined;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  let restoreClients: (() => void) | undefined;
  let listRequests: string[];
  let stopRequests: Array<{ sessionId: string; waitId?: string }>;
  let resumeRequests: Array<{ parentSessionId: string }>;
  let listResponse: SessionWaitsSnapshot;
  let stopResponse: SessionWaitsSnapshot;
  let pushListeners: Set<(push: WsPush) => void>;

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
    listRequests = [];
    stopRequests = [];
    resumeRequests = [];
    pushListeners = new Set();
    listResponse = snapshotOf([]);
    stopResponse = snapshotOf([], null, 6);

    const originalConnection = piClient.connection.bind(piClient);
    const originalSubscribe = piClient.subscribePushes.bind(piClient);
    // SAFETY: the strip calls only connection().request and subscribePushes on piClient.
    piClient.connection = () => ({
      request: async (method: string, params: { sessionId?: string; parentSessionId?: string; waitId?: string }) => {
        if (method === 'session.listWaits') {
          listRequests.push(params.sessionId ?? '');
          return listResponse;
        }
        if (method === 'session.stopWait') {
          stopRequests.push({ sessionId: params.sessionId ?? '', waitId: params.waitId });
          const snap = stopResponse;
          queueMicrotask(() => {
            for (const listener of pushListeners) {
              // SAFETY: the hook reads only channel and data from the push envelope.
              listener({ channel: 'session.waitsChanged', data: snap } as WsPush);
            }
          });
          return snap;
        }
        if (method === 'subsession.resumeWake') {
          resumeRequests.push({ parentSessionId: params.parentSessionId ?? '' });
          return { resumed: true, snapshot: { parentSessionId: 'parent', notes: [], wakePausedReason: null } };
        }
        throw new Error(`unexpected method ${method}`);
      },
    }) as never;
    piClient.subscribePushes = (listener: (push: WsPush) => void) => {
      pushListeners.add(listener);
      return () => { pushListeners.delete(listener); };
    };
    restoreClients = () => {
      piClient.connection = originalConnection;
      piClient.subscribePushes = originalSubscribe;
    };
  });

  afterEach(async () => {
    if (root) await act(async () => { root?.unmount(); });
    root = undefined;
    await dom.happyDOM.close();
    restoreClients?.();
    restoreClients = undefined;
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  const renderStrip = async (): Promise<HTMLDivElement> => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <SessionWaitsStrip sessionId="ses-1" />
        </I18nProvider>,
      );
    });
    const flush = async (): Promise<void> => {
      await act(async () => {
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
    };
    await flush();
    return container;
  };

  const click = async (button: HTMLButtonElement): Promise<void> => {
    await act(async () => {
      button.click();
      for (let index = 0; index < 12; index += 1) await Promise.resolve();
    });
  };

  const push = async (data: SessionWaitsSnapshot): Promise<void> => {
    await act(async () => {
      for (const listener of pushListeners) {
        // SAFETY: the strip reads only channel and data from the push envelope.
        listener({ channel: 'session.waitsChanged', data } as WsPush);
      }
    });
  };

  test('renders active timer and script waits with stop button and drops stale revision pushes', async () => {
    listResponse = snapshotOf([
      waitOf({ waitId: 'wait-t', label: 'cooldown', source: 'timer', nextCheckAt: Date.now() + 30 * 60_000 }),
      waitOf({ waitId: 'wait-s', label: 'poll tests', source: 'script', status: 'waking', nextCheckAt: Date.now() + 5 * 60_000 }),
    ]);
    const container = await renderStrip();

    const dictionary = useI18nStore.getState().dictionary;
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.sessionWaits.count', { count: 2 }));
    const expand = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
    expect(expand).not.toBeNull();
    // SAFETY: the expand button was found by its aria-expanded attribute above.
    await click(expand as HTMLButtonElement);
    expect(container.textContent).toContain('cooldown');
    expect(container.textContent).toContain('poll tests');
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.sessionWaits.source.script'));

    const stopAria = formatMessage(dictionary, 'chat.sessionWaits.stopAria', { label: 'cooldown' });
    const stopButton = [...container.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === stopAria);
    expect(stopButton).toBeDefined();
    await act(async () => { stopButton?.click(); });
    expect(stopRequests).toEqual([{ sessionId: 'ses-1', waitId: 'wait-t' }]);
    expect(container.textContent).not.toContain('cooldown');

    // A stale push (lower revision than the authoritative snapshot) must not resurrect the stopped wait.
    await push(snapshotOf([waitOf({ waitId: 'wait-t', label: 'cooldown' })], null, 2));
    expect(container.textContent).not.toContain('cooldown');

    await push(snapshotOf([waitOf({ waitId: 'wait-n', label: 'fresh wait' })], null, 7));
    expect(container.textContent).toContain('fresh wait');
    expect(listRequests).toEqual(['ses-1']);
  });

  test('renders paused wake indicator with Resume button when wakePausedReason is set on a standalone session', async () => {
    listResponse = snapshotOf(
      [waitOf({ waitId: 'wait-p', label: 'nightly check', source: 'script', status: 'paused' })],
      'wake_cap',
    );
    const container = await renderStrip();

    const dictionary = useI18nStore.getState().dictionary;
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.sessionWaits.pausedBadge'));
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.sessionWaits.paused.wakeCap'));

    const resume = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes(formatMessage(dictionary, 'chat.sessionWaits.resume')));
    expect(resume).toBeDefined();
    await act(async () => { resume?.click(); });
    expect(resumeRequests).toEqual([{ parentSessionId: 'ses-1' }]);
  });
});
