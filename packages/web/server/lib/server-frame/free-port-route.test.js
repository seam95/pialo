import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

import { registerFreePortRoute } from './free-port-route.js';

const createApp = ({ requireAuth, allocatePort = async () => 4321 }) => {
  const app = express();
  app.use('/api', requireAuth);
  registerFreePortRoute(app, { allocatePort });
  return app;
};

describe('free port route', () => {
  it('refuses an anonymous request', async () => {
    const requireAuth = vi.fn((_req, res) => res.status(401).json({ error: 'Unauthorized' }));
    const allocatePort = vi.fn(async () => 4321);

    const response = await request(createApp({ requireAuth, allocatePort })).get('/api/system/free-port').expect(401);

    expect(response.body).toEqual({ error: 'Unauthorized' });
    expect(allocatePort).not.toHaveBeenCalled();
  });

  it('allocates a port for an authenticated caller', async () => {
    const requireAuth = (_req, _res, next) => next();

    const response = await request(createApp({ requireAuth })).get('/api/system/free-port').expect(200);

    expect(response.body).toEqual({ port: 4321 });
  });

  it('reports allocation failures without exposing internals', async () => {
    const requireAuth = (_req, _res, next) => next();
    const app = createApp({
      requireAuth,
      allocatePort: async () => { throw new Error('no ports'); },
    });

    await request(app).get('/api/system/free-port').expect(500, { error: 'no ports' });

    const invalid = createApp({ requireAuth, allocatePort: async () => 0 });
    await request(invalid).get('/api/system/free-port').expect(500, { error: 'Failed to allocate port' });
  });

  it('requires the tunnel session before allocating on public scopes', async () => {
    const requireTunnelSession = vi.fn((_req, res) => res.status(401).json({ error: 'Tunnel authentication required' }));
    const allocatePort = vi.fn(async () => 4321);
    const app = express();
    app.use('/api', (req, res, next) => {
      if (req.path === '/system/free-port') return requireTunnelSession(req, res, next);
      next();
    });
    registerFreePortRoute(app, { allocatePort });

    await request(app).get('/api/system/free-port').expect(401);
    expect(allocatePort).not.toHaveBeenCalled();
  });
});
