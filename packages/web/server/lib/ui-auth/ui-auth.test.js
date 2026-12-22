import { afterAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-ui-auth-test-'));
process.env.PIALO_DATA_DIR = dataDir;

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const loadCreateUiAuth = async () => {
  const module = await import('./ui-auth.js');
  return module.createUiAuth;
};

const createResponse = () => {
  let statusCode = 200;
  let body = null;
  const headers = new Map();
  return {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
    end(payload) {
      body = payload === undefined ? null : JSON.parse(String(payload));
      return this;
    },
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
      return this;
    },
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    getHeader(name) {
      return headers.get(name.toLowerCase());
    },
  };
};

describe('ui auth client credential seam', () => {
  it('preserves upgrade cookie handling with a null response', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth();
    try {
      const req = { headers: { host: 'localhost:3000', upgrade: 'websocket' } };
      await expect(auth.ensureSessionToken(req, null)).rejects.toThrow("Cannot read properties of null (reading 'setHeader')");
      req.headers.cookie = 'pl_ui_session_3000=existing';
      expect(await auth.ensureSessionToken(req, null)).toBe('existing');
    } finally {
      auth.dispose();
    }
  });

  it('accepts upgrade bearer credentials without a response', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({
      clientAuthController: {
        authenticateBearerToken: async () => ({ ok: true, clientId: 'device-1' }),
      },
    });
    try {
      expect(await auth.ensureSessionToken({ headers: { authorization: 'Bearer client-token', upgrade: 'websocket' } }, null)).toBe('client:device-1');
    } finally {
      auth.dispose();
    }
  });

  it('accepts bearer client credentials when UI password auth is enabled', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({
      password: 'secret',
      clientAuthController: {
        authenticateBearerToken: async (token) => token === 'client-token' ? { ok: true, clientId: 'device-1' } : null,
      },
    });

    const req = { method: 'GET', headers: { authorization: 'Bearer client-token' } };
    const res = createResponse();
    let called = false;

    await auth.requireAuth(req, res, () => {
      called = true;
    });

    expect(called).toBe(true);
    expect(await auth.ensureSessionToken(req, res)).toBe('client:device-1');
    expect(await auth.resolveAuthContext(req, res, { allowUrlToken: false })).toMatchObject({
      type: 'client',
      clientId: 'device-1',
      token: 'client:device-1',
    });
  });

  it('does not accept bearer client credentials for UI-session-only auth', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({
      password: 'secret',
      clientAuthController: {
        authenticateBearerToken: async (token) => token === 'client-token' ? { ok: true, clientId: 'device-1' } : null,
      },
    });

    const clientReq = { method: 'GET', path: '/api/client-auth/clients', headers: { authorization: 'Bearer client-token' } };
    const clientRes = createResponse();
    let clientCalled = false;
    await auth.requireSessionAuth(clientReq, clientRes, () => {
      clientCalled = true;
    });
    expect(clientCalled).toBe(false);
    expect(clientRes.statusCode).toBe(401);

    const loginReq = { method: 'POST', headers: {}, body: { password: 'secret' } };
    const loginRes = createResponse();
    await auth.handleSessionCreate(loginReq, loginRes);
    const sessionCookie = String(loginRes.getHeader('set-cookie') || '').split(';', 1)[0];
    expect(sessionCookie.startsWith('pl_ui_session=')).toBe(true);

    const sessionReq = { method: 'GET', path: '/api/client-auth/clients', headers: { cookie: sessionCookie } };
    const sessionRes = createResponse();
    let sessionCalled = false;
    await auth.requireSessionAuth(sessionReq, sessionRes, () => {
      sessionCalled = true;
    });
    expect(sessionCalled).toBe(true);
  });

  it('can require bearer client credentials when UI password is disabled', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({
      requireClientAuth: true,
      clientAuthController: {
        authenticateBearerToken: async (token) => token === 'client-token' ? { ok: true, sessionToken: 'remote-session' } : null,
      },
    });

    const allowedReq = { method: 'GET', headers: { authorization: 'Bearer client-token' } };
    const allowedRes = createResponse();
    let called = false;
    await auth.requireAuth(allowedReq, allowedRes, () => {
      called = true;
    });
    expect(called).toBe(true);
    expect(await auth.ensureSessionToken(allowedReq, allowedRes)).toBe('client:remote-session');

    const deniedReq = { method: 'GET', headers: {} };
    const deniedRes = createResponse();
    await auth.requireAuth(deniedReq, deniedRes, () => {});
    expect(deniedRes.statusCode).toBe(401);
    expect(deniedRes.body).toEqual({ error: 'Client authentication required', locked: true, clientAuthRequired: true });
  });

  it('reports authenticated client session status with bearer credentials', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({
      password: 'secret',
      clientAuthController: {
        authenticateBearerToken: async (token) => token === 'client-token' ? { ok: true, clientId: 'device-1' } : null,
      },
    });
    const req = { method: 'GET', headers: { authorization: 'Bearer client-token' } };
    const res = createResponse();

    await auth.handleSessionStatus(req, res);

    expect(res.body).toEqual({ authenticated: true, scope: 'client' });
  });

  it('refuses a scope on URL token requests in both auth modes', async () => {
    const createUiAuth = await loadCreateUiAuth();
    for (const options of [{}, { password: 'secret' }]) {
      const auth = createUiAuth({
        ...options,
        clientAuthController: {
          authenticateBearerToken: async () => ({ ok: true, clientId: 'device-1' }),
        },
      });
      try {
        const response = createResponse();
        await auth.handleUrlAuthToken({
          method: 'POST', path: '/auth/url-token', query: { scope: 'guest:example' },
          headers: { authorization: 'Bearer client-token' },
        }, response);
        expect(response.statusCode).toBe(400);
        expect(response.body.token).toBeUndefined();
      } finally {
        auth.dispose();
      }
    }
  });

  it('exchanges bearer credentials for short-lived URL auth tokens', async () => {
    const createUiAuth = await loadCreateUiAuth();
    let clientActive = true;
    const auth = createUiAuth({
      password: 'secret',
      clientAuthController: {
        authenticateBearerToken: async (token) => token === 'client-token' ? { ok: true, clientId: 'device-1' } : null,
        isClientActive: async (id) => clientActive && id === 'device-1',
      },
    });

    const oldQueryReq = { method: 'GET', path: '/api/config/settings', url: '/api/config/settings?pl_client_token=client-token', headers: { accept: 'application/json' } };
    const oldQueryRes = createResponse();
    let oldQueryCalled = false;
    await auth.requireAuth(oldQueryReq, oldQueryRes, () => {
      oldQueryCalled = true;
    });
    expect(oldQueryCalled).toBe(false);
    expect(oldQueryRes.statusCode).toBe(401);

    const mintReq = { method: 'POST', path: '/auth/url-token', headers: { authorization: 'Bearer client-token', accept: 'application/json' } };
    const mintRes = createResponse();
    await auth.handleUrlAuthToken(mintReq, mintRes);
    expect(typeof mintRes.body.token).toBe('string');
    expect(mintRes.body.token.startsWith('pl_url_')).toBe(true);
    expect(mintRes.body.expiresAt).toBeGreaterThan(Date.now());
    expect(mintRes.body.expiresIn).toBe(60_000);
    expect(mintRes.getHeader('cache-control')).toBe('no-store');

    const urlToken = mintRes.body.token;
    const urlReq = { method: 'GET', path: '/api/fs/raw', url: `/api/fs/raw?path=%2Ftmp%2Fimage.png&pl_url_token=${encodeURIComponent(urlToken)}`, headers: {} };
    const urlRes = createResponse();
    let urlCalled = false;
    await auth.requireAuth(urlReq, urlRes, () => {
      urlCalled = true;
    });
    expect(urlCalled).toBe(true);
    expect(await auth.ensureSessionToken(urlReq, urlRes)).toBe('client:device-1');
    expect(await auth.resolveAuthContext(urlReq, urlRes, { allowUrlToken: false })).toBe(null);

    // The session URL token no longer opens file previews: a preview page can
    // read its own URL, so it gets a narrow fs grant instead (see fs routes).
    for (const denied of [
      { method: 'GET', path: '/api/fs/serve/tmp/index.html', url: `/api/fs/serve/tmp/index.html?pl_url_token=${encodeURIComponent(urlToken)}`, headers: {} },
      { method: 'GET', path: '/api/fs/preview/grant/tmp/index.html', url: `/api/fs/preview/grant/tmp/index.html?pl_url_token=${encodeURIComponent(urlToken)}`, headers: {} },
    ]) {
      const deniedRes = createResponse();
      let deniedCalled = false;
      await auth.requireAuth(denied, deniedRes, () => {
        deniedCalled = true;
      });
      expect(deniedCalled).toBe(false);
      expect(deniedRes.statusCode).toBe(401);
    }

    const mountedRawReq = {
      method: 'GET',
      baseUrl: '/api',
      path: '/fs/raw',
      originalUrl: `/api/fs/raw?path=%2Ftmp%2Fimage.png&pl_url_token=${encodeURIComponent(urlToken)}`,
      url: `/fs/raw?path=%2Ftmp%2Fimage.png&pl_url_token=${encodeURIComponent(urlToken)}`,
      headers: {},
    };
    const mountedRawRes = createResponse();
    let mountedRawCalled = false;
    await auth.requireAuth(mountedRawReq, mountedRawRes, () => {
      mountedRawCalled = true;
    });
    expect(mountedRawCalled).toBe(true);

    const dictationWsReq = {
      method: 'GET',
      path: '/api/dictation/ws',
      url: `/api/dictation/ws?pl_url_token=${encodeURIComponent(urlToken)}`,
      headers: { upgrade: 'websocket' },
    };
    expect(await auth.ensureSessionToken(dictationWsReq, null)).toBe('client:device-1');
    clientActive = false;
    expect(await auth.ensureSessionToken(dictationWsReq, null)).toBe(null);
    clientActive = true;

    const dictationHttpReq = {
      method: 'GET',
      path: '/api/dictation/ws',
      url: `/api/dictation/ws?pl_url_token=${encodeURIComponent(urlToken)}`,
      headers: { accept: 'application/json' },
    };
    const dictationHttpRes = createResponse();
    let dictationHttpCalled = false;
    await auth.requireAuth(dictationHttpReq, dictationHttpRes, () => {
      dictationHttpCalled = true;
    });
    expect(dictationHttpCalled).toBe(false);
    expect(dictationHttpRes.statusCode).toBe(401);

    const piWsReq = {
      method: 'GET',
      path: '/api/pi/ws',
      url: `/api/pi/ws?client=phone-1&protocol=1&pl_url_token=${encodeURIComponent(urlToken)}`,
      headers: { upgrade: 'websocket' },
    };
    expect(await auth.ensureSessionToken(piWsReq, null)).toBe('client:device-1');

    const imageHash = 'a'.repeat(64);
    const piImageReq = {
      method: 'GET',
      path: `/api/pi/images/session-1/${imageHash}`,
      url: `/api/pi/images/session-1/${imageHash}?pl_url_token=${encodeURIComponent(urlToken)}`,
      headers: {},
    };
    const piImageRes = createResponse();
    let piImageCalled = false;
    await auth.requireAuth(piImageReq, piImageRes, () => {
      piImageCalled = true;
    });
    expect(piImageCalled).toBe(true);

    const piImageHeadReq = { ...piImageReq, method: 'HEAD' };
    const piImageHeadRes = createResponse();
    let piImageHeadCalled = false;
    await auth.requireAuth(piImageHeadReq, piImageHeadRes, () => {
      piImageHeadCalled = true;
    });
    expect(piImageHeadCalled).toBe(true);

    for (const denied of [
      {
        method: 'HEAD',
        path: '/api/fs/raw',
        url: `/api/fs/raw?path=%2Ftmp%2Fimage.png&pl_url_token=${encodeURIComponent(urlToken)}`,
        headers: {},
      },
      {
        method: 'GET',
        path: '/api/pi/images/session-1/not-a-hash',
        url: `/api/pi/images/session-1/not-a-hash?pl_url_token=${encodeURIComponent(urlToken)}`,
        headers: {},
      },
      {
        method: 'POST',
        path: `/api/pi/images/session-1/${imageHash}`,
        url: `/api/pi/images/session-1/${imageHash}?pl_url_token=${encodeURIComponent(urlToken)}`,
        headers: {},
      },
    ]) {
      const deniedRes = createResponse();
      let deniedCalled = false;
      await auth.requireAuth(denied, deniedRes, () => {
        deniedCalled = true;
      });
      expect(deniedCalled).toBe(false);
      expect(deniedRes.statusCode).toBe(401);
    }

    const arbitraryGetReq = { method: 'GET', path: '/api/config/settings', url: `/api/config/settings?pl_url_token=${encodeURIComponent(urlToken)}`, headers: { accept: 'application/json' } };
    const arbitraryGetRes = createResponse();
    let arbitraryGetCalled = false;
    await auth.requireAuth(arbitraryGetReq, arbitraryGetRes, () => {
      arbitraryGetCalled = true;
    });
    expect(arbitraryGetCalled).toBe(false);
    expect(arbitraryGetRes.statusCode).toBe(401);

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const writeReq = { method, path: '/api/fs/raw', url: `/api/fs/raw?path=%2Ftmp%2Fimage.png&pl_url_token=${encodeURIComponent(urlToken)}`, headers: { accept: 'application/json' } };
      const writeRes = createResponse();
      let writeCalled = false;
      await auth.requireAuth(writeReq, writeRes, () => {
        writeCalled = true;
      });
      expect(writeCalled).toBe(false);
      expect(writeRes.statusCode).toBe(401);
    }
  });

  it('issues desktop client tokens with the UI session expiry', async () => {
    const createUiAuth = await loadCreateUiAuth();
    let createClientInput = null;
    const auth = createUiAuth({
      password: 'secret',
      sessionTtlMs: 123_000,
      clientAuthController: {
        createClient: async (input) => {
          createClientInput = input;
          return {
            token: 'client-token',
            client: {
              id: 'device-1',
              label: input.label ?? input.fallbackLabel,
              createdAt: new Date().toISOString(),
              lastUsedAt: null,
              revokedAt: null,
              expiresAt: input.expiresAt,
            },
          };
        },
      },
    });

    const before = Date.now();
    const req = {
      method: 'POST',
      headers: {},
      body: {
        password: 'secret',
        issueClientToken: true,
        clientLabel: 'Pialo Desktop',
      },
    };
    const res = createResponse();

    await auth.handleSessionCreate(req, res);

    expect(res.body.clientToken).toBe('client-token');
    expect(createClientInput.fallbackLabel).toBe('Pialo Desktop');
    const expiresAt = Date.parse(createClientInput.expiresAt);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 122_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 124_000);
  });

  it('gives a trusted device the trusted session lifetime', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret', sessionTtlMs: 60_000, trustedSessionTtlMs: 3_600_000 });
    const maxAgeFor = async (trustDevice) => {
      const res = createResponse();
      await auth.handleSessionCreate({ method: 'POST', headers: {}, body: { password: 'secret', trustDevice } }, res);
      return String(res.getHeader('set-cookie')).match(/Max-Age=(\d+)/i)?.[1];
    };
    expect(await maxAgeFor(false)).toBe('60');
    expect(await maxAgeFor(true)).toBe('3600');
  });

  it('reads session lifetimes from the environment', async () => {
    const { readSessionTtlMs } = await import('./ui-auth.js');
    expect(readSessionTtlMs('24', 1000, 5)).toBe(24_000);
    expect(readSessionTtlMs(' 0.5 ', 1000, 5)).toBe(500);
    for (const invalid of [undefined, '', 'abc', '0', '-3']) {
      expect(readSessionTtlMs(invalid, 1000, 5)).toBe(5);
    }
  });
});

// issue #2377: browsers key cookie jars on host only, so two instances on one
// LAN IP (different ports) collided on `pl_ui_session`. Cookies are now scoped
// by the request port so each instance owns its own slot.
describe('ui auth port-scoped session cookies (issue #2377)', () => {
  const loginHost = async (auth, host) => {
    const req = { method: 'POST', headers: { host }, body: { password: 'secret' } };
    const res = createResponse();
    await auth.handleSessionCreate(req, res);
    return String(res.getHeader('set-cookie') || '').split(';', 1)[0];
  };

  it('names the issued cookie with the request port', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret' });

    const issued = await loginHost(auth, '192.168.0.1:3000');
    expect(issued).toMatch(/^pl_ui_session_3000=/);
    expect(issued.length).toBeGreaterThan('pl_ui_session_3000='.length);
  });

  it('keeps the bare cookie name when the host has no explicit port', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret' });

    expect(await loginHost(auth, '192.168.0.1')).toMatch(/^pl_ui_session=/);
  });

  it('reads the slot for the request port and ignores another port cookie', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret' });

    // Valid token issued against :3000.
    const portCookie = await loginHost(auth, '192.168.0.1:3000');
    const validToken = portCookie.slice('pl_ui_session_3000='.length);

    // A request that lands on :3001 must read the :3001 slot, NOT the :3000 one,
    // even though the browser ships both cookies to either port.
    const wrongSlot = {
      method: 'GET',
      headers: { host: '192.168.0.1:3001', cookie: `pl_ui_session_3000=${validToken}; pl_ui_session_3001=stale` },
    };
    const wrongRes = createResponse();
    await auth.handleSessionStatus(wrongSlot, wrongRes);
    expect(wrongRes.body.authenticated).toBe(false);

    // The same token read on its own port authenticates.
    const rightSlot = {
      method: 'GET',
      headers: { host: '192.168.0.1:3000', cookie: `pl_ui_session_3000=${validToken}` },
    };
    const rightRes = createResponse();
    await auth.handleSessionStatus(rightSlot, rightRes);
    expect(rightRes.body.authenticated).toBe(true);
  });
});

describe('ui auth login rate limit', () => {
  it('keys failed logins on the connection, not on a client-chosen X-Forwarded-For', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret' });
    const attempt = async (index) => {
      // A rotated header is a deliberate spoof: without a trusted proxy in
      // front, Express leaves req.ip at the socket address.
      const req = {
        method: 'POST',
        ip: '198.51.100.7',
        headers: { host: '127.0.0.1:3000', 'x-forwarded-for': `203.0.113.${index}` },
        body: { password: 'wrong' },
      };
      const res = createResponse();
      await auth.handleSessionCreate(req, res);
      return res.statusCode;
    };

    const statuses = [];
    for (let index = 0; index < 12; index += 1) {
      statuses.push(await attempt(index));
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('counts rejected passkey assertions against the same budget as passwords', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret' });

    try {
      const statuses = [];
      for (let index = 0; index < 12; index += 1) {
        const req = {
          method: 'POST',
          ip: '198.51.100.99',
          headers: { host: '127.0.0.1:3000' },
          body: index % 2 === 0
            ? { response: { id: 'invalid-passkey-credential' } }
            : { password: 'wrong' },
        };
        const res = createResponse();
        if (index % 2 === 0) {
          await auth.handlePasskeyAuthenticationVerify(req, res);
        } else {
          await auth.handleSessionCreate(req, res);
        }
        statuses.push(res.statusCode);
      }

      expect(statuses.slice(0, 10).every((status) => status !== 429)).toBe(true);
      expect(statuses.slice(10)).toEqual([429, 429]);
    } finally {
      auth.dispose();
    }
  });

  it('follows a trusted proxy chain instead of the direct peer when hops are configured', async () => {
    process.env.PIALO_TRUSTED_PROXY_HOPS = '1';
    try {
      const createUiAuth = await loadCreateUiAuth();
      const auth = createUiAuth({ password: 'secret' });
      const attempt = async (clientIp) => {
        const req = {
          method: 'POST',
          ip: '127.0.0.1',
          socket: { remoteAddress: '127.0.0.1' },
          headers: { host: '127.0.0.1:3000', 'x-forwarded-for': clientIp },
          body: { password: 'wrong' },
        };
        const res = createResponse();
        await auth.handleSessionCreate(req, res);
        return res.statusCode;
      };

      const repeated = [];
      for (let index = 0; index < 11; index += 1) repeated.push(await attempt('198.51.100.21'));
      expect(repeated.slice(0, 10)).toEqual(Array(10).fill(401));
      expect(repeated[10]).toBe(429);

      const otherClient = [];
      for (let index = 0; index < 11; index += 1) otherClient.push(await attempt('198.51.100.22'));
      expect(otherClient.slice(0, 10)).toEqual(Array(10).fill(401));
      expect(otherClient[10]).toBe(429);
    } finally {
      delete process.env.PIALO_TRUSTED_PROXY_HOPS;
    }
  });

  it('shares one login bucket for requests proven to arrive through the relay', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const auth = createUiAuth({ password: 'secret' });
    const attempt = async (forwardedFor) => {
      const req = {
        method: 'POST',
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { host: '127.0.0.1:3000', 'x-forwarded-for': forwardedFor, ...relayProofHeaders() },
        body: { password: 'wrong' },
      };
      consumeRelayProof(req);
      const res = createResponse();
      await auth.handleSessionCreate(req, res);
      return res.statusCode;
    };

    const statuses = [];
    for (let index = 0; index < 11; index += 1) statuses.push(await attempt(`198.51.100.${100 + index}`));
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
  });

  it('sends no-store session status directly without ETag in passwordless and password modes', async () => {
    const createUiAuth = await loadCreateUiAuth();
    const callStatus = async (auth, req) => {
      const headers = new Map();
      let statusCode = 200;
      let rawBody = '';
      const res = {
        status(code) { statusCode = code; return this; },
        setHeader(name, value) { headers.set(name.toLowerCase(), value); return this; },
        getHeader(name) { return headers.get(name.toLowerCase()); },
        json(payload) { rawBody = JSON.stringify(payload); headers.set('etag', 'W/"auto"'); return this; },
        end(payload) { rawBody = String(payload ?? ''); return this; },
      };
      await auth.handleSessionStatus(req, res);
      return { statusCode, headers, body: rawBody ? JSON.parse(rawBody) : null };
    };

    const openAuth = createUiAuth();
    const protectedAuth = createUiAuth({ password: 'secret' });
    try {
      const openRes = await callStatus(openAuth, { headers: { 'if-none-match': 'W/"auto"' } });
      expect(openRes.statusCode).toBe(200);
      expect(openRes.headers.get('cache-control')).toBe('no-store');
      expect(openRes.headers.get('etag')).toBeUndefined();
      expect(openRes.body).toEqual({ authenticated: true, disabled: true });

      const lockedRes = await callStatus(protectedAuth, { headers: { 'if-none-match': 'W/"auto"' } });
      expect(lockedRes.statusCode).toBe(401);
      expect(lockedRes.headers.get('cache-control')).toBe('no-store');
      expect(lockedRes.headers.get('etag')).toBeUndefined();
      expect(lockedRes.body).toEqual({ authenticated: false, locked: true });
    } finally {
      openAuth.dispose();
      protectedAuth.dispose();
    }
  });
});