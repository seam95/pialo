import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { WebSocket, type RawData } from 'ws';
import { z } from 'zod';
import type { WireJson } from '@pialo/contracts';

import { createSessionMetadataStore } from '../host-sessions/session-metadata-store.js';
import { createHostEnvironmentRuntime } from './host-env.js';
import { createPiHost } from './server-wiring.js';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

test('metadata writes require a live session in the requested directory and cannot recreate a deleted record', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-metadata-ws-')));
  directories.push(root);
  const project = path.join(root, 'project');
  const agent = path.join(root, 'agent');
  fs.mkdirSync(project);
  fs.mkdirSync(agent);
  const oldAgent = process.env.PI_CODING_AGENT_DIR;
  const oldOffline = process.env.PI_OFFLINE;
  process.env.PI_CODING_AGENT_DIR = agent;
  process.env.PI_OFFLINE = '1';
  const metadata = createSessionMetadataStore({ dataDir: root });
  const server = http.createServer();
  const host = createPiHost({
    server, dataDir: root, appVersion: 'test',
    hostEnvironment: createHostEnvironmentRuntime({ dataDir: root }),
    validateDirectoryPath: async (candidate) => ({ ok: true, directory: fs.realpathSync(candidate) }),
    isRequestOriginAllowed: async () => true,
    rejectWebSocketUpgrade: () => {},
    readArchivedSessions: async () => ({ ok: true, archivedAtById: new Map() }),
    onSessionDeleted: async (id) => { await metadata.remove(id); },
    sessionMetadataStore: metadata,
  });
  host.attachWebSocket(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = z.object({ port: z.number() }).parse(server.address());
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/api/pi/ws?client=metadata-test&protocol=1`);
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const request = (method: string, params: Record<string, WireJson>) => new Promise<{ ok: boolean; errorCode?: string }>((resolve) => {
    const id = crypto.randomUUID();
    const receive = (data: RawData) => {
      const frame = JSON.parse(String(data));
      if (frame.id !== id) return;
      ws.off('message', receive);
      resolve(frame);
    };
    ws.on('message', receive);
    ws.send(JSON.stringify({ id, method, params }));
  });
  try {
    const session = await host.sessionManager.create({ directory: project });
    const patch = { sessionId: session.sessionId, directory: project, patch: { pinned: true } };
    expect(await request('session.updateMetadata', { ...patch, directory: root })).toMatchObject({ ok: false, errorCode: 'SESSION_NOT_FOUND' });
    expect(await request('session.updateMetadata', patch)).toMatchObject({ ok: true });
    expect(await request('session.updateMetadata', { ...patch, patch: { pinned: false }, expectedMetadata: {} }))
      .toMatchObject({ ok: true, result: { conflict: true, metadata: { pinned: true } } });
    expect(await request('session.updateMetadata', { ...patch, patch: { pinned: false }, expectedMetadata: { pinned: true } }))
      .toMatchObject({ ok: true, result: { conflict: false, metadata: { pinned: false } } });
    expect(await request('session.delete', { sessionId: session.sessionId, directory: project })).toMatchObject({ ok: true });
    expect(await request('session.updateMetadata', patch)).toMatchObject({ ok: false, errorCode: 'SESSION_NOT_FOUND' });
    expect(await metadata.get(session.sessionId)).toEqual({});
  } finally {
    ws.close();
    await host.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (oldAgent === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgent;
    if (oldOffline === undefined) delete process.env.PI_OFFLINE; else process.env.PI_OFFLINE = oldOffline;
  }
});
