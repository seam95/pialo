import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { Metadata } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { formatMessage, useI18nStore } from '@/lib/i18n/store';
import { piClient } from '@/lib/pi/client';
import { LeadDigestRow } from './LeadDigestRow';

// SAFETY: the test writes the exact metadata record the Lead runtime stores for a digest.
const digestMetadata = (): Metadata => ({
  pialo: {
    lead: {
      active: true,
      at: 1,
      digest: {
        updatedAt: 1_000,
        needsYou: [
          { question: 'Roll back the migration?', options: ['yes', 'no'], recommended: 'yes' },
        ],
        now: ['Migration paused on staging'],
        news: ['Tests are green'],
        suggestions: ['Split the strand'],
      },
    },
  },
}) as Metadata;

describe('LeadDigestRow', () => {
  let dom: Window;
  let root: Root | undefined;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  let dismissCalls: Array<{ sessionId: string; suggestion: string }>;
  let briefCalls: string[];
  let replies: Array<{ sessionId: string; text: string }>;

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
    dismissCalls = [];
    briefCalls = [];
    replies = [];
    const originalConnection = piClient.connection.bind(piClient);
    // SAFETY: the row reads only connection().request and sendMessage from piClient.
    // SAFETY: the row calls only connection().request and the spied sendMessage on piClient.
    piClient.connection = () => ({
      request: async (method: string, params: { sessionId?: string; suggestion?: string; text?: string }) => {
        if (method === 'lead.dismissSuggestion') {
          dismissCalls.push({ sessionId: params.sessionId ?? '', suggestion: params.suggestion ?? '' });
          return { dismissed: true };
        }
        if (method === 'lead.readBrief') {
          briefCalls.push(params.sessionId ?? '');
          return { text: '# Goal\nShip it.', chars: 18, strands: ['fix-login'] };
        }
        return {};
      },
    }) as never;
    const originalSend = piClient.sendMessage.bind(piClient);
    // SAFETY: sendLeadReply always passes the PiSendMessageParams shape with a text field.
    const sendSpy = spyOn(piClient, 'sendMessage').mockImplementation(((params: { id: string; text?: string }) => {
      replies.push({ sessionId: params.id, text: params.text ?? '' });
      return Promise.resolve('');
    }) as never);
    void sendSpy;
    restoreClients = () => {
      piClient.connection = originalConnection;
      sendSpy.mockRestore();
      void originalSend;
    };
  });

  let restoreClients: (() => void) | undefined;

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

  const renderRow = async (metadata: Metadata | undefined): Promise<HTMLDivElement> => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <LeadDigestRow sessionId="lead-1" directory="/repo" metadata={metadata} />
        </I18nProvider>,
      );
    });
    return container;
  };

  test('renders collapsed summary counts and expands four digest sections with recommended option first', async () => {
    const container = await renderRow(digestMetadata());
    const dictionary = useI18nStore.getState().dictionary;
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.leadDigest.decisions', { count: 1 }));
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.leadDigest.active', { count: 1 }));

    const expand = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
    expect(expand).not.toBeNull();
    await act(async () => { expand?.click(); });
    expect(container.textContent).toContain('Roll back the migration?');
    expect(container.textContent).toContain('Migration paused on staging');
    expect(container.textContent).toContain('Tests are green');
    expect(container.textContent).toContain('Split the strand');
  });

  test('sends structured reply when clicking a needsYou option and calls lead.dismissSuggestion on Ignore', async () => {
    const container = await renderRow(digestMetadata());
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click(); });

    const yes = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'yes');
    expect(yes).toBeDefined();
    await act(async () => { yes?.click(); });
    expect(replies).toHaveLength(1);
    expect(replies[0]?.sessionId).toBe('lead-1');
    expect(replies[0]?.text).toContain('Roll back the migration?');

    const ignore = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes(formatMessage(useI18nStore.getState().dictionary, 'chat.leadDigest.ignore')));
    expect(ignore).toBeDefined();
    await act(async () => { ignore?.click(); });
    expect(dismissCalls).toEqual([{ sessionId: 'lead-1', suggestion: 'Split the strand' }]);
  });

  test('opens LeadBriefDialog and fetches markdown via lead.readBrief', async () => {
    const container = await renderRow(digestMetadata());
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click(); });

    const view = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes(formatMessage(useI18nStore.getState().dictionary, 'chat.leadDigest.viewBrief')));
    expect(view).toBeDefined();
    await act(async () => { view?.click(); });
    for (let round = 0; round < 10; round += 1) await Promise.resolve();
    expect(briefCalls).toEqual(['lead-1']);
    expect(document.body.textContent).toContain('Ship it.');
  });

  test('renders task dependencies, elapsed duration, evidence, and session link', async () => {
    // SAFETY: fixture mirrors the persisted Lead digest metadata contract including optional tasks.
    const metadata = {
      pialo: {
        lead: {
          active: true,
          at: 1,
          digest: {
            updatedAt: 1_000,
            needsYou: [],
            now: [],
            news: [],
            suggestions: [],
            tasks: [{
              title: 'Verify batching',
              status: 'done',
              dependsOn: ['Contracts'],
              elapsedMs: 125_000,
              evidence: ['dispatch test green'],
              sessionId: 'child-1',
            }],
          },
        },
      },
    } as Metadata;
    const container = await renderRow(metadata);
    const dictionary = useI18nStore.getState().dictionary;
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.leadDigest.active', { count: 0 }));

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    });
    expect(container.querySelector('[data-lead-digest-tasks]') ?? null).not.toBeNull();
    expect(container.textContent).toContain('Verify batching');
    expect(container.textContent).toContain('Contracts');
    expect(container.textContent).toContain('2m 5s');
    expect(container.textContent).toContain('dispatch test green');
    expect(container.textContent).toContain(formatMessage(dictionary, 'chat.leadDigest.openSession'));
  });
});
