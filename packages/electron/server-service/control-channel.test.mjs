import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ServiceAlreadyRunning, startControlServer } from './control-server.mjs';
import { createServiceConnection } from './client.mjs';
import { probeRunningService } from './probe.mjs';
import {
  PROTOCOL_VERSION,
  attachLineReader,
  controlEndpoint,
  sendMessage,
  serviceKeyPath,
} from './protocol.mjs';

const makeInfo = (overrides = {}) => ({
  protocol: PROTOCOL_VERSION,
  appVersion: '0.3.0',
  buildId: '0.3.0+abc123',
  launchKey: 'lk-1',
  generation: 'gen-1',
  pid: process.pid,
  startedAt: 1000,
  state: 'ready',
  port: 57223,
  error: null,
  ...overrides,
});

test('enforces single instance, rejects bad proofs, isolates observers, and fails closed on idle checks', async () => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-ctrl-'));
  let attachedCount = 0;
  let detachedCount = 0;
  let currentInfo = makeInfo();
  let idleMode = 'idle';
  const server = await startControlServer({
    userDataDir,
    getInfo: () => currentInfo,
    handlers: {
      getUpdateIdleStatus: () => {
        if (idleMode === 'throw') throw new Error('busy check failed');
        if (idleMode === 'invalid') return { bad: true };
        return { state: 'idle', reasons: [] };
      },
      keepsRunning: () => false,
      getServiceStatus: () => ({ pid: process.pid, startedAt: 1000 }),
      shutdown: () => true,
    },
    onMainAttached: () => { attachedCount += 1; },
    onMainDetached: () => { detachedCount += 1; },
    log: console,
  });

  try {
    await assert.rejects(
      () => startControlServer({ userDataDir, getInfo: () => currentInfo, handlers: {}, log: console }),
      ServiceAlreadyRunning,
    );

    const refusedReason = await new Promise((resolve) => {
      const socket = net.connect(controlEndpoint(userDataDir));
      attachLineReader(socket, (message) => {
        if (message.t === 'challenge') {
          sendMessage(socket, { t: 'hello', protocol: PROTOCOL_VERSION, nonce: 'n1', proof: 'wrong' });
        } else if (message.t === 'refused') {
          socket.destroy();
          resolve(message.reason);
        }
      }, () => resolve('error'));
    });
    assert.equal(refusedReason, 'proof');

    const key = (await fs.readFile(serviceKeyPath(userDataDir), 'utf8')).trim();
    assert.ok(key.length > 20);

    const probe = await probeRunningService({ userDataDir });
    assert.deepEqual(probe, {
      buildId: '0.3.0+abc123',
      idleStatus: { state: 'idle', reasons: [] },
      survivesRelaunch: false,
    });
    assert.equal(attachedCount, 0);
    assert.equal(detachedCount, 0);

    const conn = createServiceConnection({
      userDataDir,
      buildId: '0.3.0+abc123',
      launchKey: 'lk-1',
      spawnService: async () => { throw new Error('should reuse existing server'); },
      log: console,
    });
    await conn.connectOrStart({ timeoutMs: 2000 });
    assert.equal(conn.startedHere(), false);
    assert.equal(attachedCount, 1);
    assert.deepEqual(await conn.getUpdateIdleStatus(), { state: 'idle', reasons: [] });

    idleMode = 'throw';
    assert.deepEqual(await conn.getUpdateIdleStatus(), { state: 'busy', reasons: ['unreachable'] });

    idleMode = 'invalid';
    assert.deepEqual(await conn.getUpdateIdleStatus(), { state: 'busy', reasons: ['unreachable'] });

    conn.detach();
  } finally {
    await server.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
  }
});

test('probeRunningService returns null when no service listens', async () => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-ctrl-empty-'));
  try {
    const result = await probeRunningService({ userDataDir, handshakeTimeoutMs: 500 });
    assert.equal(result, null);
  } finally {
    await fs.rm(userDataDir, { recursive: true, force: true });
  }
});
