import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import type { TranscriptMessage } from '@pialo/contracts';
import { registerMarkdownImageGrantRoutes } from './routes.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

// SAFETY: the grant route reads only entryId, role and text content from a transcript message.
const messages = new Map<string, TranscriptMessage>([
  ['entry-a', {
    entryId: 'entry-a',
    role: 'assistant',
    content: [{ type: 'text', text: '![one](one.png)' }],
  } as TranscriptMessage],
  ['entry-b', {
    entryId: 'entry-b',
    role: 'assistant',
    content: [{ type: 'text', text: '![two](two.png)' }],
  } as TranscriptMessage],
  ['entry-utf8', {
    entryId: 'entry-utf8',
    role: 'assistant',
    content: [{ type: 'text', text: '![cn](./截图%20测试.png) ![raw](./截图 测试.png) ![pct](./100%完成.png)' }],
  } as TranscriptMessage],
]);

let directory = '';
let outsideDirectory = '';
let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-markdown-grants-'));
  outsideDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-markdown-grants-outside-'));
  await fs.writeFile(path.join(directory, 'one.png'), PNG);
  await fs.writeFile(path.join(directory, 'two.png'), PNG);
  await fs.writeFile(path.join(directory, '截图 测试.png'), PNG);
  await fs.writeFile(path.join(directory, '100%完成.png'), PNG);
  await fs.writeFile(path.join(outsideDirectory, 'outside.png'), PNG);
  const app = express();
  registerMarkdownImageGrantRoutes(app, {
    fsPromises: fs,
    path,
    crypto,
    validateDirectoryPath: async () => ({ ok: true, directory }),
    readMessageByEntryId: async (_directory, _sessionId, entryId) => messages.get(entryId) ?? null,
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  // SAFETY: app.listen(0) always reports an AddressInfo object once listening.
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(directory, { recursive: true, force: true });
  await fs.rm(outsideDirectory, { recursive: true, force: true });
});

const grant = async (messageId: string, sources: string[]) => {
  const response = await fetch(`${baseUrl}/api/pialo/sessions/session-1/markdown-image-grants`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ directory, messageId, sources }),
  });
  // SAFETY: the route always answers JSON; the test reads only status entries it inspects.
  return { status: response.status, body: await response.json() as { results?: Array<{ source: string; status: string; outsideFileGrant?: string }> } };
};

describe('markdown image grants on the Pi transcript', () => {
  it('prepares an image referenced by the requested message', async () => {
    const result = await grant('entry-a', ['one.png']);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: 'one.png', status: 'ready' })]);
  });

  it('rejects an image that only another message of the same session references', async () => {
    const result = await grant('entry-a', ['two.png']);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: 'two.png', status: 'error' })]);
  });

  it('returns 404 when the Pi entry does not exist', async () => {
    const result = await grant('missing', ['one.png']);
    expect(result.status).toBe(404);
  });

  it('matches percent-encoded, raw UTF-8, and malformed percent paths without throwing', async () => {
    const result = await grant('entry-utf8', ['./截图 测试.png', './截图%20测试.png', './100%完成.png']);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([
      expect.objectContaining({ source: './截图 测试.png', status: 'ready' }),
      expect.objectContaining({ source: './截图%20测试.png', status: 'ready' }),
      expect.objectContaining({ source: './100%完成.png', status: 'ready' }),
    ]);
  });
});
