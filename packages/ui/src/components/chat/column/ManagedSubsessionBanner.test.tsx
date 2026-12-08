import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import type { Metadata, Session } from '@/lib/pi/model';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { I18nProvider } from '@/lib/i18n';
import { formatMessage, useI18nStore } from '@/lib/i18n/store';
import { piClient } from '@/lib/pi/client';
import { ManagedSubsessionBanner } from './ManagedSubsessionBanner';

const childSession = {
  id: 'ses_child',
  title: 'Child',
  projectID: 'proj',
  directory: '/repo',
  cost: 0,
  tokens: { input: 0, output: 0 },
  time: { created: 1, updated: 1 },
  metadata: { pialo: { kind: 'operator-child', parentID: 'ses_parent' } },
};

const parentSession = {
  id: 'ses_parent',
  title: 'Parent Runner',
  projectID: 'proj',
  directory: '/repo',
  cost: 0,
  tokens: { input: 0, output: 0 },
  time: { created: 1, updated: 1 },
};

describe('ManagedSubsessionBanner', () => {
  let dom: Window;
  let root: Root | undefined;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  let restoreClients: (() => void) | undefined;
  let takeOverRequests: Array<{ sessionId: string; directory: string }>;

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
    takeOverRequests = [];
    const originalConnection = piClient.connection.bind(piClient);
    // SAFETY: the takeover flow reads only connection().request and the spied client methods.
    piClient.connection = () => ({
      request: async (method: string, params: { sessionId?: string; directory?: string }) => {
        if (method === 'subsession.takeOver') {
          takeOverRequests.push({ sessionId: params.sessionId ?? '', directory: params.directory ?? '' });
          return { detached: true, parentSessionId: 'ses_parent' };
        }
        return { sessions: [] };
      },
    }) as never;
    const sessionWithLink: Session = {
      ...childSession,
      metadata: { pialo: { kind: 'operator-child', parentID: 'ses_parent' } },
    };
    const getSessionSpy = spyOn(piClient, 'getSession').mockImplementation(async () => sessionWithLink);
    const permissionsSpy = spyOn(piClient, 'setSessionPermissions').mockImplementation(async () => {});
    const metadataSpy = spyOn(piClient, 'updateSessionMetadata').mockImplementation(async (_id: string, patch: Metadata) => patch);
    restoreClients = () => {
      piClient.connection = originalConnection;
      getSessionSpy.mockRestore();
      permissionsSpy.mockRestore();
      metadataSpy.mockRestore();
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
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
  });

  const renderBanner = async (): Promise<HTMLDivElement> => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ManagedSubsessionBanner sessionId="ses_child" directory="/repo" />
        </I18nProvider>,
      );
    });
    return container;
  };

  test('shows the parent session, the interjection notice, and calls the takeOver RPC on click', async () => {
    useGlobalSessionsStore.getState().upsertSessions([childSession, parentSession]);
    const container = await renderBanner();

    const dictionary = useI18nStore.getState().dictionary;
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.managedSubsession.parent', { title: 'Parent Runner' }));
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.managedSubsession.notice'));

    const takeOverLabel = formatMessage(dictionary, 'chat.managedSubsession.takeOver');
    const button = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(takeOverLabel));
    expect(button).toBeDefined();
    await act(async () => {
      button?.click();
      for (let index = 0; index < 12; index += 1) await Promise.resolve();
    });
    expect(takeOverRequests).toEqual([{ sessionId: 'ses_child', directory: '/repo' }]);
  });

  test('renders nothing for a plain session', async () => {
    useGlobalSessionsStore.getState().upsertSessions([parentSession]);
    const container = await renderBanner();
    expect(container.textContent).toBe('');
  });
});
