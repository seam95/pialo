import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { WebSocket, type RawData } from 'ws';
import { z } from 'zod';
import type { WireJson } from '@pialo/contracts';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import { createSessionMetadataStore } from '../host-sessions/session-metadata-store.js';
import { createHostEnvironmentRuntime } from './host-env.js';
import { appendDetachedSessionLineage, appendSessionLineage } from './session-lineage.js';
import { createPiHost } from './server-wiring.js';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

async function startMetadataWsHost() {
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
  const request = (method: string, params: Record<string, WireJson>) => new Promise<{ ok: boolean; errorCode?: string; result?: WireJson }>((resolve) => {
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
  const close = async () => {
    ws.close();
    await host.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (oldAgent === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgent;
    if (oldOffline === undefined) delete process.env.PI_OFFLINE; else process.env.PI_OFFLINE = oldOffline;
  };
  return { root, project, metadata, host, request, close };
}

test('metadata writes require a live session in the requested directory and cannot recreate a deleted record', async () => {
  const { root, project, metadata, host, request, close } = await startMetadataWsHost();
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
    await close();
  }
});

test('lead.setEnabled allows top-level sessions with non-lineage custom entries and rolled-back handovers, and rejects live or cold subsessions', async () => {
  const { project, host, request, close } = await startMetadataWsHost();
  try {
    const liveTop = await host.sessionManager.create({ directory: project });
    const liveManager = host.sessionManager.sessionEntry(liveTop.sessionId)?.session.sessionManager;
    if (!liveManager) throw new Error('Expected live session manager');
    liveManager.appendMessage({ role: 'user', content: 'hi', timestamp: Date.now() });
    liveManager.appendCustomEntry('pialo:assistant-timing', { timestamp: Date.now(), firstTokenMs: 95 });
    liveManager.appendCustomEntry('pialo-lead-tools', { suppressed: ['lead_brief', 'lead_digest'] });

    expect(await request('lead.setEnabled', { sessionId: liveTop.sessionId, directory: project, enabled: true }))
      .toMatchObject({ ok: true, result: { active: true } });
    expect(await request('lead.setEnabled', { sessionId: liveTop.sessionId, directory: project, enabled: false }))
      .toMatchObject({ ok: true, result: { active: false } });

    appendSessionLineage(liveManager, { kind: 'subsession', parentSessionId: 'lead-parent', ownership: 'managed', depth: 1 });
    appendDetachedSessionLineage(liveManager, { reason: 'handover_rollback' });
    expect(await request('lead.setEnabled', { sessionId: liveTop.sessionId, directory: project, enabled: true }))
      .toMatchObject({ ok: true, result: { active: true } });

    const liveSub = await host.sessionManager.create({ directory: project });
    const liveSubManager = host.sessionManager.sessionEntry(liveSub.sessionId)?.session.sessionManager;
    if (!liveSubManager) throw new Error('Expected live subsession manager');
    appendSessionLineage(liveSubManager, { kind: 'subsession', parentSessionId: liveTop.sessionId, ownership: 'managed', depth: 1 });
    expect(await request('lead.setEnabled', { sessionId: liveSub.sessionId, directory: project, enabled: true }))
      .toMatchObject({ ok: false, errorCode: 'INVALID_PARAMS' });

    const coldTop = SessionManager.create(project, undefined, { id: 'ses_cold_top' });
    coldTop.appendMessage({ role: 'user', content: 'cold top', timestamp: Date.now() });
    coldTop.appendCustomEntry('pialo:assistant-timing', { timestamp: Date.now(), firstTokenMs: 80 });
    expect(await request('lead.setEnabled', { sessionId: 'ses_cold_top', directory: project, enabled: true }))
      .toMatchObject({ ok: true, result: { active: true } });

    const coldSubsession = SessionManager.create(project, undefined, { id: 'ses_cold_sub' });
    coldSubsession.appendMessage({ role: 'user', content: 'cold child', timestamp: Date.now() });
    appendSessionLineage(coldSubsession, { kind: 'subsession', parentSessionId: liveTop.sessionId, ownership: 'managed', depth: 1 });
    expect(await request('lead.setEnabled', { sessionId: 'ses_cold_sub', directory: project, enabled: true }))
      .toMatchObject({ ok: false, errorCode: 'INVALID_PARAMS' });

    const coldDetached = SessionManager.create(project, undefined, { id: 'ses_cold_detached' });
    coldDetached.appendMessage({ role: 'user', content: 'taken over child', timestamp: Date.now() });
    appendSessionLineage(coldDetached, { kind: 'subsession', parentSessionId: liveTop.sessionId, ownership: 'managed', depth: 1 });
    appendDetachedSessionLineage(coldDetached, { reason: 'user_takeover', parentSessionId: liveTop.sessionId });
    expect(await request('lead.setEnabled', { sessionId: 'ses_cold_detached', directory: project, enabled: true }))
      .toMatchObject({ ok: false, errorCode: 'INVALID_PARAMS' });
  } finally {
    await close();
  }
});
