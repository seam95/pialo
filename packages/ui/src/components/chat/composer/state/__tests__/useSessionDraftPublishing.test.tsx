import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { AttachedFile } from '@/stores/types/sessionTypes';

const PUBLISH_DEBOUNCE_MS = 700;
const settle = () => new Promise((resolve) => setTimeout(resolve, PUBLISH_DEBOUNCE_MS + 250));

type Call = { method: string; url: string; body: Record<string, unknown> | null };

describe('useSessionDraftPublishing', () => {
  let dom: Window;
  const originalFetch = globalThis.fetch;
  const calls: Call[] = [];

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    Object.assign(globalThis, {
      document: dom.document,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    Object.assign(globalThis, { window: dom });
    calls.length = 0;
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ method, url, body });
      if (method === 'GET') return new Response(JSON.stringify({ drafts: [] }), { status: 200 });
      if (method === 'PUT') {
        const incoming = (body as { attachments?: Array<{ id?: string }> }).attachments ?? [];
        return new Response(JSON.stringify({
          draft: {
            id: url.split('/').pop(), directory: '/repo', projectId: null, text: (body as { text?: string }).text ?? '',
            mentions: [],
            attachments: incoming.map((attachment, index) => ({
              kind: 'data', id: attachment?.id ?? `a${index}`, filename: 'image-1.png', mimeType: 'image/png', size: 4,
            })),
            createdAt: 1, updatedAt: 1,
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }, originalFetch);
  });

  afterEach(async () => {
    const { useInputStore } = await import('@/sync/input-store');
    const { useSessionDraftsStore } = await import('@/stores/useSessionDraftsStore');
    useInputStore.setState({ attachedFiles: [], attachmentDraftKey: null, attachmentDrafts: new Map() });
    useSessionDraftsStore.setState({ drafts: [], runtimeKey: null });
    globalThis.fetch = originalFetch;
    dom.close();
  });

  const attachedImage = (): AttachedFile => ({
    id: 'file-1',
    file: new File([], 'image-1.png', { type: 'image/png' }),
    dataUrl: 'data:image/png;base64,AAAA',
    mimeType: 'image/png',
    filename: 'image-1.png',
    size: 4,
    source: 'local',
  });

  async function mountDraft(draftId: string, initialAttachments: readonly AttachedFile[] = [attachedImage()]) {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { createComposerText } = await import('../composerText');
    const { useSessionDraftPublishing } = await import('../useSessionDraftPublishing');
    const { attachmentsCitedIn } = await import('@/lib/attachmentIdentity');
    const { useInputStore } = await import('@/sync/input-store');
    const { createChatDraftIdentity, workDraftComposerKey } = await import('@/lib/chatDraftPersistence');
    const { getRuntimeKey } = await import('@/lib/runtime-switch');

    const text = createComposerText('');
    const identity = createChatDraftIdentity(getRuntimeKey(), '/repo', workDraftComposerKey(draftId));
    useInputStore.setState({
      attachedFiles: [...initialAttachments],
      attachmentDraftKey: identity ? `${identity.runtimeKey}\u0000${identity.directory}\u0000${identity.sessionId}` : null,
    });

    function Harness() {
      const files = useInputStore((state) => state.attachedFiles);
      const confirmedMentionsRef = React.useRef(new Set<string>());
      const attachmentsFor = React.useCallback((message: string) => attachmentsCitedIn(message, files), [files]);
      useSessionDraftPublishing({
        identity,
        text,
        confirmedMentionsRef,
        projectId: null,
        enabled: true,
        attachmentsFor,
      });
      return null;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<I18nProvider><Harness /></I18nProvider>);
    });
    return { root, text };
  }

  const write = async (text: { set: (value: string) => void }, value: string) => {
    await act(async () => {
      text.set(value);
      await settle();
    });
  };

  const writes = () => calls.filter((call) => call.method === 'PUT');
  const lastWrite = () => {
    const put = writes().at(-1);
    expect(put).toBeDefined();
    if (!put) throw new Error('expected a PUT');
    return put.body as { text: string; attachments: unknown[] };
  };

  test('keeps the draft attachment while the text cites it', async () => {
    const { root, text } = await mountDraft('d1');
    await write(text, '[image-1.png] hello');
    expect(lastWrite().attachments).toHaveLength(1);
    await act(async () => { root.unmount(); });
  });

  test('publishes an attachment added after the text already cites it', async () => {
    const { root, text } = await mountDraft('d2', []);
    await write(text, '[image-1.png] hello');
    expect(lastWrite().attachments).toHaveLength(0);

    const { useInputStore } = await import('@/sync/input-store');
    await act(async () => {
      useInputStore.setState({ attachedFiles: [attachedImage()] });
      await settle();
    });
    expect(lastWrite().attachments).toHaveLength(1);
    await act(async () => { root.unmount(); });
  });

  test('drops the attachment and the draft once the text stops citing it', async () => {
    const { root, text } = await mountDraft('d3');
    await write(text, '[image-1.png] hello');
    expect(writes()).toHaveLength(1);

    calls.length = 0;
    await write(text, '');
    expect(writes()).toHaveLength(0);
    expect(calls.some((call) => call.method === 'DELETE')).toBe(true);
    await act(async () => { root.unmount(); });
  });

  test('saves the remaining text without the attachment when the citation is removed', async () => {
    const { root, text } = await mountDraft('d4');
    await write(text, '[image-1.png] hello');
    expect(writes()).toHaveLength(1);

    calls.length = 0;
    await write(text, 'hello');
    const put = lastWrite();
    expect(put.text).toBe('hello');
    expect(put.attachments).toHaveLength(0);
    await act(async () => { root.unmount(); });
  });
});
