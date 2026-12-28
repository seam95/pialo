import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { TranscriptMessage, VisualizationMode } from '@pialo/contracts';

import {
  createVisualizationStore,
  VisualizationStoreError,
  type VisualizationCaptureMessage,
  type VisualizationStoreOptions,
} from './store.js';
import { createVisualizationStateStore } from './state-store.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

let root = '';
let dataDir = '';
let projectDir = '';
let sessionId = '';
const messages = new Map<string, TranscriptMessage>();

const captureMessage = (entryId: string, ...texts: string[]): VisualizationCaptureMessage => ({
  entryId,
  content: texts.map((text) => ({ type: 'text', text })),
});

const fenceOf = (file: string, extra: Record<string, string> = {}): string => {
  const block = `\`\`\`pialo-visualize\n${JSON.stringify({ path: file, ...extra })}\n\`\`\``;
  return `Here is the chart.\n\n${block}\n`;
};

const assistantEntry = (entryId: string, text: string): TranscriptMessage => {
  // SAFETY: the store reads the entry id, the assistant role and the text parts of this fixture.
  return { entryId, role: 'assistant', content: [{ type: 'text', text }] } as TranscriptMessage;
};

const createStore = (options: Partial<VisualizationStoreOptions> = {}) => createVisualizationStore({
  dataDir,
  sessions: {
    readMessageByEntryId: async (_directory, _sessionId, entryId) => messages.get(entryId) ?? null,
    directoryOf: async () => projectDir,
  },
  networkPolicy: () => ({ offlineOnly: false, locked: false, lockReason: null }),
  ...options,
});

const workDirOf = (id: string): string => path.join(dataDir, 'visualizations', 'sessions', id);

const writeFragment = async (file: string, html: string): Promise<void> => {
  await fs.writeFile(file, html, 'utf8');
};

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-visualize-store-'));
  dataDir = path.join(root, 'data');
  projectDir = path.join(root, 'project');
  sessionId = 'ses-store';
  messages.clear();
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(projectDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('visualization store', () => {
  test('a session work directory is flat, so a fragment written on an earlier day keeps its path', async () => {
    const store = createStore();
    const first = await store.ensureSessionWorkDir(sessionId);
    const second = await store.ensureSessionWorkDir(sessionId);

    expect(first).toBe(workDirOf(sessionId));
    expect(second).toBe(first);
    expect(path.relative(dataDir, first).split(path.sep)).toEqual(['visualizations', 'sessions', sessionId]);
    expect((await fs.stat(first)).isDirectory()).toBe(true);
  });

  test('a session id outside the safe alphabet is refused', async () => {
    const store = createStore();
    await expect(store.ensureSessionWorkDir('../escape')).rejects.toBeInstanceOf(VisualizationStoreError);
    await expect(store.resolveForMessage({
      sessionId: '../escape',
      directory: projectDir,
      entryId: 'entry-1',
      refIndex: 0,
      path: path.join(projectDir, 'page.html'),
    })).rejects.toBeInstanceOf(VisualizationStoreError);
  });

  test('an earlier turn keeps its snapshot after a later turn overwrites the work file', async () => {
    const file = path.join(workDirOf(sessionId), 'latency.html');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFragment(file, '<div class="v1">first</div>');
    const store = createStore();
    const firstText = fenceOf(file, { title: 'First', mode: 'wide' });
    messages.set('entry-1', assistantEntry('entry-1', firstText));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', firstText)],
    });

    const first = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(first.status).toBe('ready');
    if (first.status !== 'ready') return;
    expect(first.html).toContain('first');
    expect(first.title).toBe('First');
    expect(first.mode).toBe('wide');
    expect(first.snapshotId).toMatch(/^[a-f0-9]{16}$/);

    await writeFragment(file, '<div class="v2">second</div>');
    const secondText = fenceOf(file);
    messages.set('entry-2', assistantEntry('entry-2', secondText));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-2', secondText)],
    });
    const resolvedFirst = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    const resolvedSecond = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-2', refIndex: 0, path: file,
    });
    expect(resolvedFirst.status === 'ready' && resolvedFirst.html).toContain('first');
    expect(resolvedSecond.status === 'ready' && resolvedSecond.html).toContain('second');
  });

  test('re-capturing a branch keeps the snapshot an earlier turn already settled', async () => {
    const file = path.join(workDirOf(sessionId), 'latency.html');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFragment(file, '<div>first</div>');
    const store = createStore();
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));
    await store.captureTurnSnapshots({ sessionId, directory: projectDir, messages: [captureMessage('entry-1', text)] });
    const before = await store.resolveForMessage({ sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file });
    if (before.status !== 'ready') throw new Error('expected a snapshot');

    await writeFragment(file, '<div>second</div>');
    await store.captureTurnSnapshots({ sessionId, directory: projectDir, messages: [captureMessage('entry-1', text)] });
    const after = await store.resolveForMessage({ sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file });

    expect(after.status).toBe('ready');
    if (after.status !== 'ready') return;
    expect(after.html).toContain('first');
    expect(after.snapshotId).toBe(before.snapshotId);
  });

  test('a session work directory replaced by a symlink stops resolving its files', async () => {
    const outside = path.join(root, 'outside');
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'passwd'), 'root:x:0:0', 'utf8');
    const workDir = workDirOf(sessionId);
    await fs.mkdir(path.dirname(workDir), { recursive: true });
    await fs.symlink(outside, workDir);

    const store = createStore();
    const file = path.join(workDir, 'passwd');
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));
    await store.captureTurnSnapshots({ sessionId, directory: projectDir, messages: [captureMessage('entry-1', text)] });

    await expect(store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    })).rejects.toThrow();
  });

  test('a fence pasted into a user message never becomes a snapshot', async () => {
    const file = path.join(workDirOf(sessionId), 'latency.html');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFragment(file, '<div>user</div>');
    const text = fenceOf(file);
    // SAFETY: the store reads the entry id, the role and the text parts of this fixture.
    messages.set('entry-user', { entryId: 'entry-user', role: 'user', content: [{ type: 'text', text }] } as TranscriptMessage);
    const store = createStore();

    await expect(store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-user', refIndex: 0, path: file,
    })).rejects.toThrow(/does not exist/);
  });

  test('concurrent captures keep every index entry', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const entries = Array.from({ length: 8 }, (_, index) => `entry-${index}`);
    await Promise.all(entries.map(async (entryId, index) => {
      const file = path.join(directory, `page-${index}.html`);
      await writeFragment(file, `<div>page ${index}</div>`);
      const text = fenceOf(file);
      messages.set(entryId, assistantEntry(entryId, text));
      await store.captureTurnSnapshots({
        sessionId,
        directory: projectDir,
        messages: [captureMessage(entryId, text)],
      });
    }));

    const index = JSON.parse(await fs.readFile(path.join(dataDir, 'visualizations', 'snapshots', sessionId, 'index.json'), 'utf8'));
    expect(Object.keys(index.entries).sort()).toEqual(entries.map((entryId) => `${entryId}:0`).sort());
  });

  test('one broken ref does not block the other refs of the same message', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const good = path.join(directory, 'good.html');
    const broken = path.join(directory, 'broken.html');
    await writeFragment(good, '<div>good</div>');
    await writeFragment(broken, '<!doctype html><html><body>page</body></html>');
    const text = `${fenceOf(broken)}\n${fenceOf(good)}`;
    messages.set('entry-1', assistantEntry('entry-1', text));

    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', text)],
    });

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 1, path: good,
    });
    expect(resolved.status).toBe('ready');
    const invalid = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: broken,
    });
    expect(invalid).toEqual({ status: 'invalid', reason: expect.stringContaining('document') });
  });

  test('a snapshot written before a fork is cloned under the remapped entry id and survives the parent', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'chart.html');
    await writeFragment(file, '<div>forked</div>');
    const text = fenceOf(file, { title: 'Forked' });
    messages.set('entry-parent', assistantEntry('entry-parent', text));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-parent', text)],
    });

    await writeFragment(file, '<div>rewritten after the fork</div>');
    await store.cloneSnapshotsForFork(sessionId, 'ses-child', new Map([['entry-parent', 'entry-child']]));
    await store.removeSession(sessionId);

    await expect(fs.stat(path.join(dataDir, 'visualizations', 'sessions', sessionId))).rejects.toMatchObject({ code: 'ENOENT' });
    const cloned = await store.resolveForMessage({
      sessionId: 'ses-child', directory: projectDir, entryId: 'entry-child', refIndex: 0, path: file,
    });
    expect(cloned.status).toBe('ready');
    if (cloned.status !== 'ready') return;
    expect(cloned.html).toContain('forked');
    expect(cloned.title).toBe('Forked');
  });

  test('a clone without a remap skips the entries the fork did not copy', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'chart.html');
    await writeFragment(file, '<div>kept</div>');
    const text = fenceOf(file);
    messages.set('entry-a', assistantEntry('entry-a', text));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-a', text)],
    });

    await store.cloneSnapshotsForFork(sessionId, 'ses-child', new Map());
    await expect(fs.stat(path.join(dataDir, 'visualizations', 'snapshots', 'ses-child', 'index.json')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('a symbolic link, an out-of-bounds path and a missing path are reported separately', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const target = path.join(directory, 'target.html');
    await writeFragment(target, '<div>target</div>');
    const link = path.join(directory, 'link.html');
    await fs.symlink(target, link);
    const outside = path.join(root, 'outside.html');
    await writeFragment(outside, '<div>outside</div>');
    const gone = path.join(directory, 'gone.html');
    const text = fenceOf(link) + fenceOf(outside) + fenceOf(gone);
    messages.set('entry-1', assistantEntry('entry-1', text));
    const resolveAt = (refIndex: number, file: string) => store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex, path: file,
    });

    await expect(resolveAt(0, link)).rejects.toBeInstanceOf(VisualizationStoreError);
    await expect(resolveAt(1, outside)).rejects.toBeInstanceOf(VisualizationStoreError);
    expect(await resolveAt(2, gone)).toEqual({ status: 'missing', reason: expect.any(String) });
  });

  test('a fragment over the byte budget or a full HTML page is invalid', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const huge = path.join(directory, 'huge.html');
    await writeFragment(huge, `<div>${'x'.repeat(1_000_000)}</div>`);
    const page = path.join(directory, 'page.html');
    await writeFragment(page, '<html><body><div>page</div></body></html>');
    const resolveAt = async (file: string) => {
      const text = fenceOf(file);
      messages.set('entry-1', assistantEntry('entry-1', text));
      return store.resolveForMessage({ sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file });
    };

    const oversized = await resolveAt(huge);
    expect(oversized.status).toBe('invalid');
    const fullPage = await resolveAt(page);
    expect(fullPage.status).toBe('invalid');
  });

  test('turning the plugin off answers disabled without touching the disk', async () => {
    const store = createStore({ isEnabled: () => false });
    const result = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: path.join(projectDir, 'page.html'),
    });
    expect(result).toEqual({ status: 'disabled', reason: expect.any(String) });
  });

  test('local images are inlined as data URIs within the page budget', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'shot.png'), PNG);
    await fs.writeFile(path.join(directory, 'shot-2.png'), PNG);
    const file = path.join(directory, 'page.html');
    await writeFragment(
      file,
      `<div><img src="${path.join(directory, 'shot.png')}"><span style="background-image:url('${path.join(directory, 'shot-2.png')}')"></span></div>`,
    );
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html.match(/data:image\/png;base64,/g)).toHaveLength(2);
    expect(resolved.hiddenImages).toBeUndefined();
  });

  test('an image beyond the single-file limit is hidden instead of inlined', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const big = path.join(directory, 'big.png');
    await fs.writeFile(big, Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]));
    const file = path.join(directory, 'page.html');
    await writeFragment(file, `<div><img src="${big}"></div>`);
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html).not.toContain('data:image');
    expect(resolved.hiddenImages?.map((image) => image.reason)).toEqual(['unreadable']);
  });

  test('a saved script dependency follows the current policy without changing its snapshot', async () => {
    let offlineOnly = false;
    const store = createStore({ networkPolicy: () => ({ offlineOnly, locked: false, lockReason: null }) });
    const file = path.join(await store.ensureSessionWorkDir(sessionId), 'page.html');
    const html = '<script>new Chart(canvas, config)</script>';
    await writeFragment(file, html);
    messages.set('entry-cdn', assistantEntry('entry-cdn', fenceOf(file)));
    const query = { sessionId, directory: projectDir, entryId: 'entry-cdn', refIndex: 0, path: file };
    const saved = await store.resolveForMessage(query);
    expect(saved).toMatchObject({ status: 'ready', html });
    offlineOnly = true;
    expect(await store.resolveForMessage(query)).toMatchObject({ status: 'invalid', reason: expect.stringContaining('offline') });
    offlineOnly = false;
    expect(await store.resolveForMessage(query)).toEqual(saved);
  });

  test('the network policy travels with every ready answer', async () => {
    const store = createStore({
      networkPolicy: () => ({ offlineOnly: true, locked: true, lockReason: 'env' }),
    });
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'page.html');
    await writeFragment(file, '<div>offline</div>');
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.offlineOnly).toBe(true);
    expect(resolved.vizAssetsVersion).toBe('1.3.0');
  });

  test('a resolve whose directory does not belong to the session is refused', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'page.html');
    await writeFragment(file, '<div>page</div>');
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', fenceOf(file))],
    });

    const foreign = await store.resolveForMessage({
      sessionId, directory: path.dirname(projectDir), entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(foreign).toEqual({ status: 'forbidden', reason: expect.any(String) });

    const known = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(known.status).toBe('ready');
  });

  test('a session without a project directory cannot resolve or capture a snapshot', async () => {
    const store = createStore({
      sessions: {
        readMessageByEntryId: async (_directory, _sessionId, entryId) => messages.get(entryId) ?? null,
        directoryOf: async () => null,
      },
    });
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'page.html');
    await writeFragment(file, '<div>page</div>');
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));

    const result = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(result).toEqual({ status: 'forbidden', reason: expect.any(String) });
  });

  test('an image whose path leaves the session directory through a symbolic link stays hidden', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    const outside = path.join(root, 'outside');
    const project = await fs.realpath(projectDir);
    await fs.mkdir(directory, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'secret.png'), PNG);
    const link = path.join(project, 'link.png');
    await fs.symlink(path.join(outside, 'secret.png'), link);
    const file = path.join(directory, 'page.html');
    await writeFragment(file, `<div><img src="${link}"></div>`);
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html).not.toContain('data:image');
    expect(resolved.hiddenImages?.map((image) => image.src)).toEqual([link]);
  });

  test('an unreadable image path is hidden instead of failing the whole resolve', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'page.html');
    const unreadable = path.join(directory, 'page.html', 'nested.png');
    await writeFragment(file, `<div><img src="${unreadable}"><img src="${path.join(directory, 'missing.png')}"></div>`);
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html).not.toContain('data:image');
    expect(resolved.hiddenImages).toHaveLength(2);
  });

  test('an image outside the session directory is hidden even when the file is readable', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    const outside = path.join(root, 'outside');
    await fs.mkdir(directory, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    const secret = path.join(outside, 'secret.png');
    await fs.writeFile(secret, PNG);
    const file = path.join(directory, 'page.html');
    await writeFragment(file, `<div><img src="${secret}"></div>`);
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html).not.toContain('data:image');
    expect(resolved.hiddenImages).toEqual([{ src: secret, reason: 'outside-workspace' }]);
  });

  test('a fork whose every snapshot file is gone does not create an empty index', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'chart.html');
    await writeFragment(file, '<div>gone</div>');
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', fenceOf(file))],
    });
    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    await fs.rm(path.join(dataDir, 'visualizations', 'snapshots', sessionId, `${resolved.snapshotId}.html`));

    await store.cloneSnapshotsForFork(sessionId, 'ses-child', new Map([['entry-1', 'entry-1']]));
    await expect(fs.stat(path.join(dataDir, 'visualizations', 'snapshots', 'ses-child')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('only the image attributes are rewritten, not the same path in the fragment text', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const shot = path.join(directory, 'shot.png');
    await fs.writeFile(shot, PNG);
    const file = path.join(directory, 'page.html');
    await writeFragment(file, `<p>Saved at ${shot}</p><div><img src="${shot}"></div>`);
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html).toContain(`<p>Saved at ${shot}</p>`);
    expect(resolved.html.match(/data:image\/png;base64,/g)).toHaveLength(1);
  });

  test('a lazy capture does not replace a snapshot settled while the request was in flight', async () => {
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'chart.html');
    await writeFragment(file, '<div>first</div>');
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = createStore({
      sessions: {
        readMessageByEntryId: async (_directory, _sessionId, entryId) => {
          await gate;
          return messages.get(entryId) ?? null;
        },
        directoryOf: async () => projectDir,
      },
    });

    const resolving = store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    await writeFragment(file, '<div>settled</div>');
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', text)],
    });
    await writeFragment(file, '<div>later</div>');
    release();

    const resolved = await resolving;
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.html).toContain('settled');
  });

  test('removing a session leaves the state file to the state store', async () => {
    const states = createVisualizationStateStore({ dataDir, publish: () => undefined, canWriteSession: () => true });
    await states.setState({
      sessionId,
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: { filter: 'errors' }, privateContent: null },
    });
    const stateFile = path.join(dataDir, 'visualizations', 'states', `${sessionId}.json`);
    const store = createStore();

    await store.removeSession(sessionId);
    await expect(fs.stat(stateFile)).resolves.toBeDefined();
    await states.removeSession(sessionId);
    await expect(fs.stat(stateFile)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('cloning a session onto itself leaves the snapshot index alone', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'chart.html');
    await writeFragment(file, '<div>once</div>');
    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', fenceOf(file))],
    });

    await store.cloneSnapshotsForFork(sessionId, sessionId, new Map([['entry-1', 'entry-2']]));
    await expect(store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-2', refIndex: 0, path: file,
    })).rejects.toBeInstanceOf(VisualizationStoreError);
  });

  test('a fork skips a snapshot whose file is gone and copies the rest', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const first = path.join(directory, 'first.html');
    const second = path.join(directory, 'second.html');
    await writeFragment(first, '<div>first</div>');
    await writeFragment(second, '<div>second</div>');
    const text = fenceOf(first) + fenceOf(second);
    messages.set('entry-1', assistantEntry('entry-1', text));
    await store.captureTurnSnapshots({
      sessionId,
      directory: projectDir,
      messages: [captureMessage('entry-1', text)],
    });
    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: first,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    await fs.rm(path.join(dataDir, 'visualizations', 'snapshots', sessionId, `${resolved.snapshotId}.html`));

    await store.cloneSnapshotsForFork(sessionId, 'ses-child', new Map([['entry-1', 'entry-1']]));
    const cloned = await store.resolveForMessage({
      sessionId: 'ses-child', directory: projectDir, entryId: 'entry-1', refIndex: 1, path: second,
    });
    expect(cloned.status).toBe('ready');
  });

  test('a mode and a title fall back to the source file when the reference omits them', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'latency-dist.html');
    await writeFragment(file, '<div>chart</div>');
    const text = fenceOf(file);
    messages.set('entry-1', assistantEntry('entry-1', text));

    const resolved = await store.resolveForMessage({
      sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file,
    });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.title).toBe('latency-dist');
    expect(resolved.mode).toBe<VisualizationMode>('regular');
    expect(resolved.sourcePath).toBe(file);
  });
});

describe('visualization preview', () => {
  test('a preview reads a session work file without writing a snapshot or index', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'latency.html');
    await writeFragment(file, '<div>preview</div>');
    const snapshots = path.join(dataDir, 'visualizations', 'snapshots', sessionId);

    const preview = await store.previewSource({ sessionId, directory: projectDir, path: file, title: 'Latency', mode: 'wide' });
    expect(preview.status).toBe('ready');
    if (preview.status !== 'ready') return;
    expect(preview.html).toBe('<div>preview</div>');
    expect(preview.title).toBe('Latency');
    expect(preview.mode).toBe('wide');
    expect(preview.snapshotId).toMatch(/^[a-f0-9]{16}$/);
    await expect(fs.stat(snapshots)).rejects.toMatchObject({ code: 'ENOENT' });

    messages.set('entry-1', assistantEntry('entry-1', fenceOf(file)));
    const resolved = await store.resolveForMessage({ sessionId, directory: projectDir, entryId: 'entry-1', refIndex: 0, path: file });
    expect(resolved.status).toBe('ready');
    if (resolved.status !== 'ready') return;
    expect(resolved.snapshotId).toBe(preview.snapshotId);
  });

  test('a preview refuses files outside the session work directory and mirrors the capture failures', async () => {
    const store = createStore();
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const projectFile = path.join(projectDir, 'page.html');
    await writeFragment(projectFile, '<div>project</div>');
    expect(await store.previewSource({ sessionId, directory: projectDir, path: projectFile }))
      .toEqual({ status: 'forbidden', reason: expect.any(String) });

    const target = path.join(directory, 'target.html');
    await writeFragment(target, '<div>target</div>');
    const link = path.join(directory, 'link.html');
    await fs.symlink(target, link);
    expect(await store.previewSource({ sessionId, directory: projectDir, path: link }))
      .toEqual({ status: 'forbidden', reason: expect.any(String) });

    const invalid = path.join(directory, 'invalid.html');
    await writeFragment(invalid, '<html><body>full document</body></html>');
    expect((await store.previewSource({ sessionId, directory: projectDir, path: invalid })).status).toBe('invalid');

    const heavy = path.join(directory, 'heavy.html');
    await writeFragment(heavy, `<div>${'x'.repeat(1_000_001)}</div>`);
    expect((await store.previewSource({ sessionId, directory: projectDir, path: heavy })).status).toBe('invalid');

    expect((await store.previewSource({ sessionId, directory: projectDir, path: path.join(directory, 'missing.html') })).status).toBe('missing');
  });

  test('a preview is disabled with the plugin and refused for a foreign directory', async () => {
    const disabled = createStore({ isEnabled: () => false });
    const directory = workDirOf(sessionId);
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, 'page.html');
    await writeFragment(file, '<div>page</div>');
    expect(await disabled.previewSource({ sessionId, directory: projectDir, path: file }))
      .toEqual({ status: 'disabled', reason: expect.any(String) });

    const enabled = createStore();
    expect(await enabled.previewSource({ sessionId, directory: path.dirname(projectDir), path: file }))
      .toEqual({ status: 'forbidden', reason: expect.any(String) });
  });
});
