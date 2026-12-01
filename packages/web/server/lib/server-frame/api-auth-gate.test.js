import { describe, expect, it, vi } from 'vitest';

import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';
import { createApiAuthGate, requestPathname } from './api-auth-gate.js';

const createGate = ({ requireAuth = vi.fn((_req, res) => res.status(401).json({ error: 'Unauthorized' })) } = {}) => {
  const requireTunnelSession = vi.fn((_req, res) => res.status(401).json({ error: 'Tunnel authentication required' }));
  const gate = createApiAuthGate({
    tunnelAuthController: {
      classifyRequestScope: () => 'local',
      requireTunnelSession,
    },
    uiAuthController: { requireAuth },
    remoteClientAuthRuntime: {},
  });
  return { gate, requireAuth, requireTunnelSession };
};

const call = async (gate, { method = 'GET', url, headers = {}, proof = false } = {}) => {
  let statusCode = 200;
  let body = null;
  const res = {
    status(code) { statusCode = code; return this; },
    json(value) { body = value; return this; },
  };
  const next = vi.fn();
  const request = { method, originalUrl: url, url, headers: { ...headers, ...(proof ? relayProofHeaders() : {}) }, query: {}, path: url };
  if (proof) consumeRelayProof(request);
  await gate(request, res, next);
  return { statusCode, body, next };
};

describe('API auth gate', () => {
  it('reads the pathname from the original URL without the query string', () => {
    expect(requestPathname({ originalUrl: '/api/fs/preview/grant/a.html?inline=1' })).toBe('/api/fs/preview/grant/a.html');
    expect(requestPathname({ url: '/api/mcp/oauth/srv/callback?code=x' })).toBe('/api/mcp/oauth/srv/callback');
  });

  it('lets a callback and a preview read through without relay provenance', async () => {
    const { gate, requireAuth } = createGate();

    expect((await call(gate, { url: '/api/mcp/oauth/server-1/callback?code=x' })).next).toHaveBeenCalled();
    expect((await call(gate, { url: '/api/fs/preview/grant-1/index.html?inline=1' })).next).toHaveBeenCalled();
    expect(requireAuth).not.toHaveBeenCalled();
  });

  it('requires auth when the same paths arrive through proven relay traffic', async () => {
    const { gate, requireAuth } = createGate();
    const result = await call(gate, { url: '/api/fs/preview/grant-1/index.html', proof: true });

    expect(result.statusCode).toBe(401);
    expect(requireAuth).toHaveBeenCalledTimes(1);
  });

  it('does not exempt other methods, nested paths or lookalike prefixes', async () => {
    const { gate, requireAuth } = createGate();

    for (const url of [
      '/api/mcp/oauth/server-1/callback/extra',
      '/api/fs/preview/grant-1',
      '/api/system/free-port',
    ]) {
      const result = await call(gate, { url });
      expect(result.statusCode).toBe(401);
    }

    const post = await call(gate, { method: 'POST', url: '/api/mcp/oauth/server-1/callback' });
    expect(post.statusCode).toBe(401);
    expect(requireAuth).toHaveBeenCalledTimes(4);
  });

  it('requires a tunnel session on public scopes before UI auth', async () => {
    const requireAuth = vi.fn();
    const requireTunnelSession = vi.fn((_req, res) => res.status(401).json({ error: 'Tunnel authentication required' }));
    const gate = createApiAuthGate({
      tunnelAuthController: {
        classifyRequestScope: () => 'tunnel',
        requireTunnelSession,
      },
      uiAuthController: { requireAuth },
      remoteClientAuthRuntime: {},
    });

    const result = await call(gate, { url: '/api/sessions' });

    expect(result.statusCode).toBe(401);
    expect(requireTunnelSession).toHaveBeenCalledTimes(1);
    expect(requireAuth).not.toHaveBeenCalled();
  });
});
