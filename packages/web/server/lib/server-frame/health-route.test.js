import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';
import { isLocalHealthRequest, registerHealthRoute } from './health-route.js';

const createApp = ({ snapshot = { piHostReady: true }, tunnelAuthController = null } = {}) => {
  const app = express();
  registerHealthRoute(app, {
    pialoVersion: '1.2.3',
    runtimeName: 'web',
    getHealthSnapshot: () => ({ ...snapshot }),
    getServerId: async () => 'server-1',
    tunnelAuthController,
  });
  return app;
};

describe('health route', () => {
  it('returns the diagnostic snapshot to a direct loopback request', async () => {
    const response = await request(createApp()).get('/health').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      pialoVersion: '1.2.3',
      runtime: 'web',
      serverId: 'server-1',
      piHostReady: true,
    });
    expect(response.body.compatibility.capabilities).not.toContain('api.notifications.emit.v1');
  });

  it('hides the snapshot when a proxy forwarded the request', async () => {
    const response = await request(createApp())
      .get('/health')
      .set('x-forwarded-for', '203.0.113.9')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.piHostReady).toBeUndefined();
  });

  it('hides the snapshot for tunnel scope and for proven relay traffic', async () => {
    const tunnelSnapshot = vi.fn(() => ({ piHostReady: true, containerInstanceId: 'cid-secret' }));
    const appWithTunnel = express();
    registerHealthRoute(appWithTunnel, {
      pialoVersion: '1.2.3',
      runtimeName: 'web',
      getHealthSnapshot: tunnelSnapshot,
      getServerId: async () => 'server-1',
      tunnelAuthController: { classifyRequestScope: () => 'tunnel' },
    });
    const tunneled = await request(appWithTunnel)
      .get('/health')
      .expect(200);
    expect(tunneled.body.piHostReady).toBeUndefined();
    expect(tunneled.body.containerInstanceId).toBeUndefined();
    expect(tunnelSnapshot).not.toHaveBeenCalled();

    const app = express();
    app.use((req, _res, next) => {
      consumeRelayProof(req);
      next();
    });
    registerHealthRoute(app, {
      pialoVersion: '1.2.3',
      runtimeName: 'web',
      getHealthSnapshot: () => ({ piHostReady: true }),
      getServerId: async () => 'server-1',
      tunnelAuthController: { classifyRequestScope: () => 'local' },
    });
    const relayed = await request(app).get('/health').set(relayProofHeaders()).expect(200);
    expect(relayed.body.piHostReady).toBeUndefined();
  });

  it('judges locality from the connection peer, tunnel scope and forwarding headers', () => {
    const local = { headers: {}, socket: { remoteAddress: '::ffff:127.0.0.1' } };
    expect(isLocalHealthRequest(local, null)).toBe(true);
    expect(isLocalHealthRequest({ headers: {}, socket: { remoteAddress: '203.0.113.9' } }, null)).toBe(false);
    expect(isLocalHealthRequest({ headers: { 'x-real-ip': '203.0.113.9' }, socket: { remoteAddress: '127.0.0.1' } }, null)).toBe(false);
    expect(isLocalHealthRequest(local, { classifyRequestScope: () => 'unknown-public' })).toBe(false);
  });

  it('omits the server id when identity lookup fails', async () => {
    const app = express();
    registerHealthRoute(app, {
      pialoVersion: '1.2.3',
      runtimeName: 'web',
      getHealthSnapshot: () => ({}),
      getServerId: async () => { throw new Error('no relay'); },
    });

    const response = await request(app).get('/health').expect(200);
    expect(response.body.serverId).toBeUndefined();
  });

  it('keeps the health snapshot free of writes to the response for remote callers', async () => {
    const snapshot = vi.fn(() => ({ piHostReady: true }));
    const app = express();
    registerHealthRoute(app, {
      pialoVersion: '1.2.3',
      runtimeName: 'web',
      getHealthSnapshot: snapshot,
      tunnelAuthController: { classifyRequestScope: () => 'tunnel' },
    });

    await request(app).get('/health').set('x-forwarded-for', '198.51.100.2').expect(200);
    expect(snapshot).not.toHaveBeenCalled();
  });

  it('returns only containerInstanceId to a direct same-host non-loopback peer', async () => {
    const app = express();
    app.use((req, _res, next) => {
      Object.defineProperty(req, 'socket', {
        configurable: true,
        value: { remoteAddress: '::ffff:172.17.0.2', localAddress: '172.17.0.2' },
      });
      next();
    });
    registerHealthRoute(app, {
      pialoVersion: '1.2.3',
      runtimeName: 'web',
      getHealthSnapshot: () => ({ piHostReady: true, containerInstanceId: 'cid-123' }),
      getServerId: async () => 'server-1',
    });

    const response = await request(app).get('/health').expect(200);
    expect(response.body.containerInstanceId).toBe('cid-123');
    expect(response.body.piHostReady).toBeUndefined();
  });
});
