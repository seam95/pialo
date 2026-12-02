import type { IncomingMessage } from 'node:http';

import { describe, expect, test } from 'vitest';

import { authorizeWsUpgrade, type WsUpgradeAuthDependencies, type WsUpgradeTunnelAuth } from './ws-upgrade-auth.js';
import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';

// SAFETY: the guard reads only headers and the socket from an upgrade request.
const request = (headers: Record<string, string> = {}): IncomingMessage => ({
  headers,
  socket: { remoteAddress: '127.0.0.1' },
} as IncomingMessage);

const tunnel = (
  scope: 'local' | 'tunnel' | 'unknown-public',
  session: { sessionId: string } | null = null,
  activeOrigin: string | null = null,
): WsUpgradeTunnelAuth => ({
  classifyRequestScope: () => scope,
  // SAFETY: the upgrade guard only checks that a tunnel session exists.
  getTunnelSessionFromRequest: () => session as never,
  getActiveTunnelOrigin: () => activeOrigin,
});

const authorize = (
  req: IncomingMessage,
  overrides: Partial<WsUpgradeAuthDependencies> = {},
) => authorizeWsUpgrade(req, {
  isRequestOriginAllowed: async () => true,
  ...overrides,
});

describe('WebSocket upgrade authorization', () => {
  test('refuses an opaque origin before any scope check', async () => {
    const result = await authorize(request({ origin: 'null' }), {
      tunnelAuthController: tunnel('tunnel', { sessionId: 's-1' }),
    });
    expect(result).toEqual({ ok: false, statusCode: 403, reason: 'Invalid origin' });
  });

  test('requires a tunnel session for public scopes even when UI auth is disabled', async () => {
    for (const scope of ['tunnel', 'unknown-public'] as const) {
      await expect(authorize(request({ origin: 'https://host.example' }), {
        tunnelAuthController: tunnel(scope),
        uiAuthController: { enabled: false, ensureSessionToken: async () => 'token' },
      })).resolves.toEqual({
        ok: false,
        statusCode: 401,
        reason: 'Tunnel authentication required',
      });
    }
  });

  test('accepts a tunnel session and then applies the origin check', async () => {
    const publicRequest = request({ origin: 'https://host.example' });
    await expect(authorize(publicRequest, {
      tunnelAuthController: tunnel('tunnel', { sessionId: 's-1' }),
    })).resolves.toEqual({ ok: true, interactive: true, scope: 'tunnel' });

    await expect(authorize(publicRequest, {
      tunnelAuthController: tunnel('unknown-public', { sessionId: 's-1' }),
      isRequestOriginAllowed: async () => false,
    })).resolves.toEqual({ ok: false, statusCode: 403, reason: 'Invalid origin' });
  });

  test('keeps UI authentication for local upgrades when the password is enabled', async () => {
    const local = request({ origin: 'pialo-ui://app' });
    await expect(authorize(local, {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: true, ensureSessionToken: async () => null },
    })).resolves.toEqual({
      ok: false,
      statusCode: 401,
      reason: 'UI authentication required',
    });

    await expect(authorize(local, {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: true, ensureSessionToken: async () => 'cookie-token' },
      isRequestOriginAllowed: async () => false,
    })).resolves.toEqual({ ok: false, statusCode: 403, reason: 'Invalid origin' });

    await expect(authorize(local, {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: true, ensureSessionToken: async () => 'cookie-token' },
    })).resolves.toEqual({ ok: true, interactive: true, scope: 'credential' });
  });

  test('validates origin only for passwordless local upgrades', async () => {
    await expect(authorize(request(), {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: false, ensureSessionToken: async () => 'token' },
    })).resolves.toEqual({ ok: true, interactive: false, scope: 'local' });
    await expect(authorize(request({ origin: 'http://localhost:5280' }), {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: false, ensureSessionToken: async () => 'token' },
    })).resolves.toEqual({ ok: true, interactive: true, scope: 'local' });

    await expect(authorize(request({ origin: 'https://evil.example' }), {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: false, ensureSessionToken: async () => 'token' },
      isRequestOriginAllowed: async () => false,
    })).resolves.toEqual({ ok: false, statusCode: 403, reason: 'Invalid origin' });
  });

  test('checks client credentials for relayed upgrades with UI passwords disabled', async () => {
    const relayed = request({ ...relayProofHeaders() });
    consumeRelayProof(relayed);
    await expect(authorize(relayed, {
      uiAuthController: { enabled: false, ensureSessionToken: async () => null },
    })).resolves.toMatchObject({ ok: false, statusCode: 401 });
    await expect(authorize(relayed, {
      uiAuthController: { enabled: false, ensureSessionToken: async () => 'client:fixture' },
    })).resolves.toEqual({ ok: true, interactive: true, scope: 'credential' });
  });

  test('treats a missing tunnel controller as local', async () => {
    await expect(authorize(request({ origin: 'https://evil.example' }), {
      isRequestOriginAllowed: async () => false,
    })).resolves.toEqual({ ok: false, statusCode: 403, reason: 'Invalid origin' });
  });

  test('does not trust a forged x-pialo-relay-connection header when UI auth is disabled', async () => {
    await expect(authorize(request({ 'x-pialo-relay-connection': '1' }), {
      tunnelAuthController: tunnel('local'),
      uiAuthController: { enabled: false, ensureSessionToken: async () => null },
    })).resolves.toEqual({ ok: true, interactive: false, scope: 'local' });
  });
});

describe('tunnel origin validation', () => {
  test('rejects an upgrade whose origin is not the active tunnel origin', async () => {
    const controller = tunnel('tunnel', { sessionId: 's-1' }, 'https://tunnel.example.com');
    await expect(authorize(request({ origin: 'https://evil.example' }), {
      tunnelAuthController: controller,
    })).resolves.toEqual({ ok: false, statusCode: 403, reason: 'Invalid origin' });

    await expect(authorize(request({ origin: 'https://tunnel.example.com' }), {
      tunnelAuthController: controller,
    })).resolves.toEqual({ ok: true, interactive: true, scope: 'tunnel' });
  });
});
