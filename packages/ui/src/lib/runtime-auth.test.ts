import { describe, expect, spyOn, test } from 'bun:test';
import {
  buildRuntimeAuthHeaders,
  clearRuntimeAuthCredentialProvider,
  clearRuntimeUrlAuthToken,
  getRuntimeBearerTokenSync,
  hasSameOriginTunnelSession,
  refreshRuntimeUrlAuthToken,
  refreshLocalRuntimeUrlAuthToken,
  getLocalRuntimeUrlAuthTokenSync,
  setRuntimeAuthCredentialProvider,
  setRuntimeBearerToken,
  setRuntimeExtraHeaders,
} from './runtime-auth';
import { createRuntimeUrlResolver } from './runtime-url';

describe('runtime auth headers', () => {
  test('does not add authorization by default', async () => {
    clearRuntimeAuthCredentialProvider();
    const headers = await buildRuntimeAuthHeaders({ Accept: 'application/json' });

    expect(headers.get('Accept')).toBe('application/json');
    expect(headers.has('Authorization')).toBe(false);
  });

  test('adds bearer token when configured', async () => {
    try {
      setRuntimeBearerToken('token-123');
      const headers = await buildRuntimeAuthHeaders();

      expect(headers.get('Authorization')).toBe('Bearer token-123');
    } finally {
      clearRuntimeAuthCredentialProvider();
    }
  });

  test('preserves explicit authorization header', async () => {
    try {
      setRuntimeAuthCredentialProvider(() => ({ type: 'bearer', token: 'runtime-token' }));
      const headers = await buildRuntimeAuthHeaders({ Authorization: 'Bearer explicit-token' });

      expect(headers.get('Authorization')).toBe('Bearer explicit-token');
    } finally {
      clearRuntimeAuthCredentialProvider();
    }
  });

  test('falls back to injected desktop client token', async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    try {
      clearRuntimeAuthCredentialProvider();
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: { __PIALO_CLIENT_TOKEN__: ' injected-token ' },
      });

      expect(getRuntimeBearerTokenSync()).toBe('injected-token');

      const headers = await buildRuntimeAuthHeaders();
      expect(headers.get('Authorization')).toBe('Bearer injected-token');
    } finally {
      clearRuntimeAuthCredentialProvider();
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
    }
  });

  test('adds runtime extra headers without overriding bearer authorization', async () => {
    try {
      setRuntimeBearerToken('runtime-token');
      setRuntimeExtraHeaders({
        'CF-Access-Client-Id': 'client-id',
        Authorization: 'Bearer proxy-token',
      });

      const headers = await buildRuntimeAuthHeaders();

      expect(headers.get('CF-Access-Client-Id')).toBe('client-id');
      expect(headers.get('Authorization')).toBe('Bearer runtime-token');
    } finally {
      setRuntimeExtraHeaders(null);
      clearRuntimeAuthCredentialProvider();
    }
  });

  test('sends runtime extra headers when minting URL auth tokens', async () => {
    let seenUrl = '';
    let seenHeaders = new Headers();
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seenUrl = String(input);
      seenHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ token: 'url-token', expiresAt: Date.now() + 60_000 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    try {
      clearRuntimeUrlAuthToken();
      setRuntimeBearerToken('runtime-token');
      setRuntimeExtraHeaders({
        'CF-Access-Client-Id': 'client-id',
        Authorization: 'Bearer proxy-token',
      });

      const token = await refreshRuntimeUrlAuthToken('https://runtime.example');

      expect(token).toBe('url-token');
      expect(seenUrl).toBe('https://runtime.example/auth/url-token');
      expect(seenHeaders.get('CF-Access-Client-Id')).toBe('client-id');
      expect(seenHeaders.get('Authorization')).toBe('Bearer runtime-token');
    } finally {
      fetchSpy.mockRestore();
      clearRuntimeUrlAuthToken();
      setRuntimeExtraHeaders(null);
      clearRuntimeAuthCredentialProvider();
    }
  });

  test('does not remint URL auth token when setting equivalent empty runtime headers', async () => {
    let fetchCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ token: `url-token-${fetchCount}`, expiresAt: Date.now() + 60_000 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    try {
      clearRuntimeUrlAuthToken();
      setRuntimeBearerToken('runtime-token');
      setRuntimeExtraHeaders(null);

      const firstToken = await refreshRuntimeUrlAuthToken('https://runtime.example');
      setRuntimeExtraHeaders({});
      const secondToken = await refreshRuntimeUrlAuthToken('https://runtime.example');

      expect(firstToken).toBe('url-token-1');
      expect(secondToken).toBe('url-token-1');
      expect(fetchCount).toBe(1);
    } finally {
      fetchSpy.mockRestore();
      clearRuntimeUrlAuthToken();
      setRuntimeExtraHeaders(null);
      clearRuntimeAuthCredentialProvider();
    }
  });

  test('keeps a fresh URL token when the server clock is behind this device', async () => {
    const previousFetch = globalThis.fetch;
    try {
      clearRuntimeUrlAuthToken();
      setRuntimeBearerToken('runtime-token');
      // Server clock 90 s behind: its absolute expiry is already past here.
      const mintFromSlowServerClock: typeof fetch = async () => Response.json({
        token: 'fresh-url-token',
        expiresAt: Date.now() - 30_000,
        expiresIn: 60_000,
      });
      globalThis.fetch = mintFromSlowServerClock;

      await refreshRuntimeUrlAuthToken('https://runtime.example');
      const socketUrl = new URL(createRuntimeUrlResolver({ apiBaseUrl: 'https://runtime.example' }).websocket('/api/terminal/ws'));

      expect(socketUrl.searchParams.get('pl_url_token')).toBe('fresh-url-token');
    } finally {
      globalThis.fetch = previousFetch;
      clearRuntimeUrlAuthToken();
      clearRuntimeAuthCredentialProvider();
    }
  });

  test('never reuses a local URL token for another origin', async () => {
    let fetchCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      fetchCount += 1;
      const origin = new URL(String(input)).origin;
      return Response.json({ token: `${origin}-token`, expiresAt: Date.now() + 60_000 });
    });
    try {
      clearRuntimeUrlAuthToken();

      const a = await refreshLocalRuntimeUrlAuthToken('http://127.0.0.1:3001');
      const b = await refreshLocalRuntimeUrlAuthToken('http://127.0.0.1:3002');

      expect(a).toBe('http://127.0.0.1:3001-token');
      expect(b).toBe('http://127.0.0.1:3002-token');
      expect(getLocalRuntimeUrlAuthTokenSync('http://127.0.0.1:3001')).toBe('');
      expect(getLocalRuntimeUrlAuthTokenSync('http://127.0.0.1:3002')).toBe(b);
      expect(fetchCount).toBe(2);
    } finally {
      fetchSpy.mockRestore();
      clearRuntimeUrlAuthToken();
    }
  });

  test('rejects a local mint that completes after switching origins', async () => {
    let resolveA!: (response: Response) => void;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const origin = new URL(String(input)).origin;
      if (origin.endsWith(':3001')) return new Promise<Response>((resolve) => { resolveA = resolve; });
      return Promise.resolve(Response.json({ token: 'token-b', expiresAt: Date.now() + 60_000 }));
    });
    try {
      clearRuntimeUrlAuthToken();

      const requestA = refreshLocalRuntimeUrlAuthToken('http://127.0.0.1:3001');
      const tokenB = await refreshLocalRuntimeUrlAuthToken('http://127.0.0.1:3002');
      resolveA(Response.json({ token: 'token-a', expiresAt: Date.now() + 60_000 }));

      expect(tokenB).toBe('token-b');
      await expect(requestA).rejects.toThrow('stale');
      expect(getLocalRuntimeUrlAuthTokenSync('http://127.0.0.1:3002')).toBe('token-b');
    } finally {
      fetchSpy.mockRestore();
      clearRuntimeUrlAuthToken();
    }
  });

  test('probes GET /auth/session asynchronously for HttpOnly tunnel sessions', async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    let seenUrl = '';
    let seenInit: RequestInit | undefined;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return Response.json({ authenticated: true, scope: 'tunnel' });
    });
    try {
      clearRuntimeAuthCredentialProvider();
      setRuntimeExtraHeaders(null);
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: { location: { protocol: 'https:', href: 'https://tunnel.example/app', origin: 'https://tunnel.example' } },
      });

      expect(await hasSameOriginTunnelSession('https://tunnel.example')).toBe(true);
      expect(seenUrl).toBe('https://tunnel.example/auth/session');
      expect(seenInit?.credentials).toBe('same-origin');
      expect(seenInit?.mode).toBe('same-origin');
      expect(seenInit?.redirect).toBe('error');

      // Rejects non-tunnel scope or when bearer credentials are active.
      fetchSpy.mockImplementation(async () => Response.json({ authenticated: true, scope: 'ui' }));
      expect(await hasSameOriginTunnelSession('https://tunnel.example')).toBe(false);

      setRuntimeBearerToken('pl_client_token');
      fetchSpy.mockImplementation(async () => Response.json({ authenticated: true, scope: 'tunnel' }));
      expect(await hasSameOriginTunnelSession('https://tunnel.example')).toBe(false);

      clearRuntimeAuthCredentialProvider();
      let seenSignal: AbortSignal | undefined;
      fetchSpy.mockImplementation(async (input, init) => {
        seenUrl = String(input);
        seenSignal = init?.signal ?? undefined;
        return Response.json({ authenticated: true, scope: 'tunnel' });
      });
      expect(await hasSameOriginTunnelSession('https://tunnel.example/auth/session')).toBe(true);
      expect(seenUrl).toBe('https://tunnel.example/auth/session');
      expect(seenSignal).toBeDefined();
    } finally {
      fetchSpy.mockRestore();
      clearRuntimeAuthCredentialProvider();
      setRuntimeExtraHeaders(null);
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
});
