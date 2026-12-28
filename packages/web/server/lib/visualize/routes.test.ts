import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { TranscriptMessage } from '@pialo/contracts';

import type { JsonObject } from '../shared/json-values.js';

import { createVisualizationStore, type VisualizationStore } from './store.js';
import { registerVisualizationRoutes } from './routes.js';

const sessionId = 'ses_route';
const entryId = 'entry-route';

let root = '';
let dataDir = '';
let projectDir = '';
let outsideDir = '';
let server: http.Server;
let baseUrl = '';
let store: VisualizationStore;
const messages = new Map<string, TranscriptMessage>();
const disabled = { value: false };
let storeReady = true;

const fenceOf = (file: string): string => `\`\`\`pialo-visualize\n${JSON.stringify({ path: file })}\n\`\`\``;

const workDirOf = (): string => path.join(dataDir, 'visualizations', 'sessions', sessionId);

const assistantEntry = (text: string): TranscriptMessage => {
  // SAFETY: the route reads the entry id, the assistant role and the text parts of this fixture.
  return { entryId, role: 'assistant', content: [{ type: 'text', text }] } as TranscriptMessage;
};

const resolve = async (body: JsonObject): Promise<Response> => fetch(
  `${baseUrl}/api/pialo/sessions/${sessionId}/visualizations/resolve`,
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  },
);

const preview = async (body: JsonObject): Promise<Response> => fetch(
  `${baseUrl}/api/pialo/sessions/${sessionId}/visualizations/preview`,
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  },
);

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-visualize-routes-'));
  dataDir = path.join(root, 'data');
  projectDir = path.join(root, 'project');
  outsideDir = path.join(root, 'outside');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
  await fs.mkdir(workDirOf(), { recursive: true });
  messages.set(entryId, assistantEntry(fenceOf(path.join(workDirOf(), 'chart.html'))));

  store = createVisualizationStore({
    dataDir,
    sessions: {
      readMessageByEntryId: async (_directory, _sessionId, requestedEntryId) => messages.get(requestedEntryId) ?? null,
      directoryOf: async () => projectDir,
    },
    isEnabled: () => !disabled.value,
    networkPolicy: () => ({ offlineOnly: false, locked: false, lockReason: null }),
  });
  const app = express();
  registerVisualizationRoutes(app, {
    store: () => (storeReady ? store : null),
    validateDirectoryPath: async (candidate) => {
      try {
        const resolved = await fs.realpath(candidate);
        return { ok: true, directory: resolved };
      } catch {
        return { ok: false, error: 'Directory not found' };
      }
    },
  });
  server = app.listen(0);
  await new Promise<void>((resolveListening) => server.once('listening', resolveListening));
  // SAFETY: app.listen(0) always reports an AddressInfo object once listening.
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  await fs.rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  disabled.value = false;
  storeReady = true;
  await fs.writeFile(path.join(workDirOf(), 'chart.html'), '<div>chart</div>', 'utf8');
  messages.set(entryId, assistantEntry(fenceOf(path.join(workDirOf(), 'chart.html'))));
});

describe('the visualization resolve route', () => {
  it('parses its own JSON body and answers with the snapshot', async () => {
    const response = await resolve({
      directory: projectDir,
      entryId,
      refIndex: 0,
      path: path.join(workDirOf(), 'chart.html'),
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ status: 'ready', html: '<div>chart</div>', vizAssetsVersion: '1.2.1' });
  });

  it('refuses a session id outside the safe alphabet', async () => {
    const response = await fetch(`${baseUrl}/api/pialo/sessions/..%2Fescape/visualizations/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ directory: projectDir, entryId, refIndex: 0, path: path.join(workDirOf(), 'chart.html') }),
    });
    expect(response.status).toBe(400);
  });

  it('refuses a request without a directory', async () => {
    const response = await resolve({ entryId, refIndex: 0, path: path.join(workDirOf(), 'chart.html') });
    expect(response.status).toBe(400);
  });

  it('refuses a request whose directory cannot be validated', async () => {
    const response = await resolve({
      directory: path.join(root, 'missing'),
      entryId,
      refIndex: 0,
      path: path.join(workDirOf(), 'chart.html'),
    });
    expect(response.status).toBe(400);
  });

  it('refuses a path the named message does not reference', async () => {
    const response = await resolve({
      directory: projectDir,
      entryId,
      refIndex: 0,
      path: path.join(workDirOf(), 'other.html'),
    });
    expect(response.status).toBe(403);
  });

  it('refuses an unknown entry id', async () => {
    const response = await resolve({
      directory: projectDir,
      entryId: 'entry-unknown',
      refIndex: 0,
      path: path.join(workDirOf(), 'chart.html'),
    });
    expect(response.status).toBe(403);
  });

  it('refuses a symbolic link', async () => {
    const link = path.join(workDirOf(), 'link.html');
    await fs.symlink(path.join(workDirOf(), 'chart.html'), link);
    messages.set(entryId, assistantEntry(fenceOf(link)));
    const response = await resolve({ directory: projectDir, entryId, refIndex: 0, path: link });
    expect(response.status).toBe(403);
  });

  it('refuses a source outside the session directory and the authorized directory', async () => {
    const outside = path.join(outsideDir, 'chart.html');
    await fs.writeFile(outside, '<div>outside</div>', 'utf8');
    messages.set(entryId, assistantEntry(fenceOf(outside)));
    const response = await resolve({ directory: projectDir, entryId, refIndex: 0, path: outside });
    expect(response.status).toBe(403);
  });

  it('answers missing for a deleted file that has no snapshot', async () => {
    const file = path.join(workDirOf(), 'deleted.html');
    messages.set(entryId, assistantEntry(`${fenceOf(path.join(workDirOf(), 'chart.html'))}\n${fenceOf(file)}`));
    const response = await resolve({ directory: projectDir, entryId, refIndex: 1, path: file });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'missing' });
  });

  it('answers disabled once the plugin is off', async () => {
    disabled.value = true;
    const response = await resolve({
      directory: projectDir,
      entryId,
      refIndex: 0,
      path: path.join(workDirOf(), 'chart.html'),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'disabled' });
  });
});

describe('the visualization preview route', () => {
  it('answers with the session work file and ignores an entry id in the body', async () => {
    const response = await preview({
      directory: projectDir,
      refIndex: 0,
      path: path.join(workDirOf(), 'chart.html'),
      entryId: 'entry-ignored',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ready', html: '<div>chart</div>', vizAssetsVersion: '1.2.1' });
  });

  it('refuses a bad body, an unsafe session id and a file outside the session directory', async () => {
    expect((await preview({ refIndex: 0, path: path.join(workDirOf(), 'chart.html') })).status).toBe(400);
    const unsafe = await fetch(`${baseUrl}/api/pialo/sessions/..%2Fescape/visualizations/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ directory: projectDir, refIndex: 0, path: path.join(workDirOf(), 'chart.html') }),
    });
    expect(unsafe.status).toBe(400);

    const outside = path.join(projectDir, 'project-page.html');
    await fs.writeFile(outside, '<div>project</div>', 'utf8');
    expect((await preview({ directory: projectDir, refIndex: 0, path: outside })).status).toBe(403);
  });

  it('answers 503 while the Pi host store is not ready', async () => {
    storeReady = false;
    const response = await preview({ directory: projectDir, refIndex: 0, path: path.join(workDirOf(), 'chart.html') });
    expect(response.status).toBe(503);
  });
});
