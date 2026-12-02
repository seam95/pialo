import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTunnelAuth } from './tunnel-auth.js';

import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';

const request = (cookie, ip = '203.0.113.10') => ({
  headers: { host: 'tunnel.example.com', cookie, 'x-forwarded-proto': 'https' },
  hostname: 'tunnel.example.com',
  secure: false,
  ip,
  socket: { remoteAddress: ip },
});

const response = () => ({ setHeader: vi.fn() });

const activeAuth = () => {
  const auth = createTunnelAuth();
  auth.setActiveTunnel({
    tunnelId: 'tunnel-1',
    publicUrl: 'https://tunnel.example.com',
    mode: 'managed-remote',
  });
  return auth;
};

afterEach(() => vi.restoreAllMocks());

describe('tunnel authentication lifecycle', () => {
  it('exchanges a bootstrap token once, reads its cookie and revokes the session', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const auth = activeAuth();
    const bootstrap = auth.issueBootstrapToken({ ttlMs: 10_000 });
    expect(auth.getBootstrapStatus()).toEqual({ hasBootstrapToken: true, bootstrapExpiresAt: 11_000 });
    const res = response();
    const exchange = () => auth.exchangeBootstrapToken({
      req: request(), res, token: bootstrap.token, sessionTtlMs: 60_000,
    });

    expect(exchange()).toEqual({ ok: true, sessionExpiresAt: 61_000 });
    const cookie = res.setHeader.mock.calls[0][1];
    expect(cookie).toContain('HttpOnly; SameSite=Lax; Max-Age=60;');
    expect(cookie).toContain('; Secure');
    const sessionRequest = request(cookie.split(';')[0]);
    expect(auth.getTunnelSessionFromRequest(sessionRequest)).toMatchObject({
      tunnelId: 'tunnel-1', mode: 'managed-remote', expiresAt: 61_000,
    });
    expect(exchange()).toEqual({ ok: false, reason: 'expired' });
    expect(auth.getBootstrapStatus()).toEqual({ hasBootstrapToken: false, bootstrapExpiresAt: null });
    expect(auth.revokeTunnelArtifacts('tunnel-1')).toEqual({
      revokedBootstrapCount: 1, invalidatedSessionCount: 1,
    });
    expect(auth.getTunnelSessionFromRequest(sessionRequest)).toBeNull();
    expect(auth.listTunnelSessions()[0]).toMatchObject({
      status: 'inactive', inactiveReason: 'tunnel-revoked', revokedAt: 1_000,
    });
  });

  it('keeps an unlimited bootstrap token usable and expires sessions at the exact deadline', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const auth = activeAuth();
    const { token } = auth.issueBootstrapToken({ ttlMs: null });
    now.mockReturnValue(1_000_000);
    expect(auth.getBootstrapStatus()).toEqual({ hasBootstrapToken: true, bootstrapExpiresAt: null });
    const res = response();
    expect(auth.exchangeBootstrapToken({ req: request(), res, token, sessionTtlMs: 1_000 }).ok).toBe(true);
    const sessionRequest = request(res.setHeader.mock.calls[0][1].split(';')[0]);
    now.mockReturnValue(1_001_000);
    expect(auth.getTunnelSessionFromRequest(sessionRequest)).toBeNull();
    expect(auth.listTunnelSessions()[0]).toMatchObject({ status: 'inactive', inactiveReason: 'expired' });
  });

  it('rejects expired and non-text tokens without issuing cookies', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const auth = activeAuth();
    const { token } = auth.issueBootstrapToken({ ttlMs: 1_000 });
    const res = response();
    for (const invalidToken of [undefined, null, '', 12, {}, []]) {
      expect(auth.exchangeBootstrapToken({
        req: request(), res, token: invalidToken, sessionTtlMs: 1_000,
      })).toEqual({ ok: false, reason: 'missing-token' });
    }
    now.mockReturnValue(2_000);
    expect(auth.exchangeBootstrapToken({ req: request(), res, token, sessionTtlMs: 1_000 }))
      .toEqual({ ok: false, reason: 'expired' });
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it.each([[undefined, 5], ['203.0.113.10', 20]])('limits failed exchanges for %s', (ip, attempts) => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const auth = activeAuth();
    auth.issueBootstrapToken({ ttlMs: null });
    const req = request(undefined, ip);
    if (ip === undefined) {
      req.ip = undefined;
      req.socket.remoteAddress = undefined;
    }
    const res = response();
    const exchange = () => auth.exchangeBootstrapToken({ req, res, token: 'invalid', sessionTtlMs: 1_000 });
    for (let index = 0; index < attempts; index += 1) {
      expect(exchange()).toEqual({ ok: false, reason: 'invalid-token' });
    }
    expect(exchange()).toEqual({ ok: false, reason: 'rate-limited', retryAfter: 600 });
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('preserves malformed cookie failures and ignores unrelated inherited cookie names', () => {
    const auth = activeAuth();
    expect(() => auth.getTunnelSessionFromRequest(request('pl_tunnel_session=%'))).toThrow(URIError);
    expect(auth.getTunnelSessionFromRequest(request('constructor=value; toString=other'))).toBeNull();
    expect(auth.getTunnelSessionFromRequest(request('pl_tunnel_session=constructor'))).toBeNull();
  });
});

describe('tunnel connect rate limiting', () => {
  const attempt = (auth, { ip = '203.0.113.10', forwardedFor, proof = false } = {}) => {
    const req = request('', ip);
    if (forwardedFor) req.headers['x-forwarded-for'] = forwardedFor;
    if (proof) {
      Object.assign(req.headers, relayProofHeaders());
      consumeRelayProof(req);
    }
    return auth.exchangeBootstrapToken({
      req,
      res: response(),
      token: 'invalid-bootstrap-token',
      sessionTtlMs: 60_000,
    });
  };

  afterEach(() => {
    delete process.env.PIALO_TRUSTED_PROXY_HOPS;
  });

  it('locks out a peer that rotates X-Forwarded-For values without a trusted proxy', () => {
    const auth = activeAuth();
    const results = [];
    for (let index = 0; index < 21; index += 1) {
      results.push(attempt(auth, { forwardedFor: `198.51.100.${index}` }));
    }
    expect(results.slice(0, 20).every((result) => result.reason === 'inactive')).toBe(true);
    expect(results[20]).toMatchObject({ ok: false, reason: 'rate-limited' });
  });

  it('keys attempts on the client address reported by a trusted proxy chain', () => {
    process.env.PIALO_TRUSTED_PROXY_HOPS = '1';
    const auth = activeAuth();
    const results = [];
    for (let index = 0; index < 21; index += 1) {
      results.push(attempt(auth, {
        ip: '127.0.0.1',
        forwardedFor: '198.51.100.31',
      }));
    }
    expect(results.slice(0, 20).every((result) => result.reason === 'inactive')).toBe(true);
    expect(results[20]).toMatchObject({ ok: false, reason: 'rate-limited' });
  });

  it('puts every proven relay client into the same bucket', () => {
    const auth = activeAuth();
    const results = [];
    for (let index = 0; index < 21; index += 1) {
      results.push(attempt(auth, {
        ip: '127.0.0.1',
        forwardedFor: `198.51.100.${200 + index}`,
        proof: true,
      }));
    }
    expect(results.slice(0, 20).every((result) => result.reason === 'inactive')).toBe(true);
    expect(results[20]).toMatchObject({ ok: false, reason: 'rate-limited' });
  });
});

describe('tunnel session lifecycle binding', () => {
  const openSession = (auth) => {
    const bootstrap = auth.issueBootstrapToken({ ttlMs: 10_000 });
    const res = response();
    const exchange = auth.exchangeBootstrapToken({ req: request(), res, token: bootstrap.token, sessionTtlMs: 60_000 });
    expect(exchange.ok).toBe(true);
    const cookie = String(res.setHeader.mock.calls[0][1]).split(';')[0];
    return request(cookie);
  };

  it('reports the active tunnel origin and closes bound sockets on revoke', () => {
    const auth = activeAuth();
    expect(auth.getActiveTunnelOrigin()).toBe('https://tunnel.example.com');
    const sessionRequest = openSession(auth);
    const closed = [];

    const unbind = auth.bindTunnelSession(sessionRequest, () => closed.push('closed'));
    expect(typeof unbind).toBe('function');
    auth.clearActiveTunnel();

    expect(closed).toEqual(['closed']);
    expect(auth.getActiveTunnelOrigin()).toBeNull();
    unbind();
  });

  it('closes bound sockets when a different tunnel replaces the active one', () => {
    const auth = activeAuth();
    const sessionRequest = openSession(auth);
    const closed = [];
    auth.bindTunnelSession(sessionRequest, () => closed.push('closed'));

    auth.setActiveTunnel({ tunnelId: 'tunnel-2', publicUrl: 'https://two.example.com' });

    expect(closed).toEqual(['closed']);
  });

  it('stops notifying after the socket unbinds itself', () => {
    const auth = activeAuth();
    const sessionRequest = openSession(auth);
    const closed = [];
    const unbind = auth.bindTunnelSession(sessionRequest, () => closed.push('closed'));
    unbind();

    auth.clearActiveTunnel();
    expect(closed).toEqual([]);
  });

  it('closes bound sockets when a session expires on timer or during listTunnelSessions', async () => {
    vi.useFakeTimers();
    try {
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      const auth = createTunnelAuth();
      auth.setActiveTunnel({ tunnelId: 'tunnel-exp', publicUrl: 'https://tunnel.example.com' });
      const bootstrap = auth.issueBootstrapToken({ ttlMs: 10_000 });
      const res = response();
      auth.exchangeBootstrapToken({ req: request(), res, token: bootstrap.token, sessionTtlMs: 30 });
      const cookie = String(res.setHeader.mock.calls[0][1]).split(';')[0];

      const timerClosed = [];
      auth.bindTunnelSession(request(cookie), () => timerClosed.push('timer'));
      now.mockReturnValue(1_000_040);
      await vi.advanceTimersByTimeAsync(40);
      expect(timerClosed).toEqual(['timer']);

      const bootstrap2 = auth.issueBootstrapToken({ ttlMs: 10_000 });
      const res2 = response();
      auth.exchangeBootstrapToken({ req: request(), res: res2, token: bootstrap2.token, sessionTtlMs: 60_000 });
      const cookie2 = String(res2.setHeader.mock.calls[0][1]).split(';')[0];
      const listClosed = [];
      auth.bindTunnelSession(request(cookie2), () => listClosed.push('list'));
      now.mockReturnValue(1_065_040);
      auth.listTunnelSessions();
      expect(listClosed).toEqual(['list']);
    } finally {
      vi.useRealTimers();
    }
  });
});
