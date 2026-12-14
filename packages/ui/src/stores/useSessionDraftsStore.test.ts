import { afterEach, describe, expect, test } from 'bun:test';

import type { AttachedFile } from '@/stores/types/sessionTypes';
import {
  forgetSessionDraftComposerAttachments,
  hasUnloadedSessionDraftAttachments,
  noteSessionDraftComposerAttachment,
  useSessionDraftsStore,
  type SessionDraft,
} from './useSessionDraftsStore';

const originalFetch = globalThis.fetch;
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const image: AttachedFile = { id: 'img', file: new File([], 'shot.png'), filename: 'shot.png', mimeType: 'image/png', size: 8, source: 'local', dataUrl: PNG };
const content = (text: string) => ({ directory: '/repo', projectId: 'p1', text, mentions: [], attachments: [image] });

type SentBody = { directory?: string; text?: string; attachments?: Array<{ id: string; filename: string; mimeType: string; size: number; dataUrl?: string; path?: string }> };
type RecordedRequest = { method: string; path: string; body: SentBody | null };

const serve = (requests: RecordedRequest[]) => {
  const stored = new Map<string, SessionDraft>();
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://host').pathname;
    const method = init?.method ?? 'GET';
    const body: SentBody | null = init?.body ? JSON.parse(String(init.body)) : null;
    requests.push({ method, path, body });
    if (method === 'GET') return new Response(JSON.stringify({ drafts: [...stored.values()] }));
    const id = path.split('/').at(-1) ?? '';
    if (method === 'DELETE') {
      stored.delete(id);
      return new Response(JSON.stringify({ deleted: true }));
    }
    const draft: SessionDraft = {
      id,
      directory: String(body?.directory),
      projectId: 'p1',
      text: String(body?.text),
      mentions: [],
      attachments: [{ id: 'aimg', filename: 'shot.png', mimeType: 'image/png', size: 8, kind: 'data' }],
      createdAt: 1,
      updatedAt: 2,
    };
    stored.set(id, draft);
    return new Response(JSON.stringify({ draft }));
  }, originalFetch);
};

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await useSessionDraftsStore.getState().discard('d1').catch(() => undefined);
  useSessionDraftsStore.setState({ drafts: [], runtimeKey: null });
});

describe('a saved draft opened while its attachments load', () => {
  test('keeps a stored attachment the composer has not loaded and drops one the user removed', async () => {
    const requests: RecordedRequest[] = [];
    serve(requests);
    const store = useSessionDraftsStore.getState();
    await store.load();
    useSessionDraftsStore.setState({
      drafts: [{
        id: 'd1',
        directory: '/repo',
        projectId: 'p1',
        text: 'See [shot.png]',
        mentions: [],
        attachments: [
          { id: 'aimg', filename: 'shot.png', mimeType: 'image/png', size: 8, kind: 'data' },
          { id: 'adoc', filename: 'spec.md', mimeType: 'text/markdown', size: 3, kind: 'path', path: '/repo/spec.md' },
        ],
        createdAt: 1,
        updatedAt: 1,
      }],
    });
    forgetSessionDraftComposerAttachments('d1');
    const puts = () => requests.filter((request) => request.method === 'PUT').map((request) => request.body?.attachments);
    expect(hasUnloadedSessionDraftAttachments('d1')).toBe(true);

    const leaving = store.save('d1', { ...content('See [shot.png]'), attachments: [] });
    const loaded = store.save('d1', { ...content('See [shot.png]'), attachments: [{ ...image, id: 'restored-1', draftAttachmentId: 'aimg' }] });
    await Promise.all([leaving, loaded]);
    expect(puts()).toEqual([
      [{ id: 'aimg', filename: 'shot.png', mimeType: 'image/png', size: 8 }, { id: 'adoc', filename: 'spec.md', mimeType: 'text/markdown', size: 3 }],
      [{ id: 'aimg', filename: 'shot.png', mimeType: 'image/png', size: 8 }, { id: 'adoc', filename: 'spec.md', mimeType: 'text/markdown', size: 3 }],
    ]);
    expect(hasUnloadedSessionDraftAttachments('d1')).toBe(false);

    await store.save('d1', { ...content('See'), attachments: [] });
    expect(puts().at(-1)).toEqual([]);
  });

  test('drops a restored attachment removed before the first debounced save', async () => {
    const requests: RecordedRequest[] = [];
    serve(requests);
    const store = useSessionDraftsStore.getState();
    await store.load();
    useSessionDraftsStore.setState({
      drafts: [{
        id: 'd1',
        directory: '/repo',
        projectId: 'p1',
        text: 'See [shot.png]',
        mentions: [],
        attachments: [{ id: 'aimg', filename: 'shot.png', mimeType: 'image/png', size: 8, kind: 'data' }],
        createdAt: 1,
        updatedAt: 1,
      }],
    });
    forgetSessionDraftComposerAttachments('d1');
    noteSessionDraftComposerAttachment('d1', 'aimg');
    expect(hasUnloadedSessionDraftAttachments('d1')).toBe(false);

    await store.save('d1', { ...content('See'), attachments: [] });
    const puts = requests.filter((request) => request.method === 'PUT').map((request) => request.body?.attachments);
    expect(puts).toEqual([[]]);
  });
});
