import { describe, expect, test } from 'bun:test';
import {
  configureRuntimeUrlResolver,
  createRuntimeUrlResolver,
  getRuntimeUrlResolver,
  setRuntimeUrlResolver,
} from './runtime-url';
import { clearRuntimeUrlAuthToken, setLocalRuntimeUrlAuthToken, setRuntimeBearerToken, setRuntimeExtraHeaders, setRuntimeUrlAuthToken } from './runtime-auth';

describe('createRuntimeUrlResolver', () => {
  const withWindow = <T>(value: unknown, callback: () => T): T => {
    const originalWindow = globalThis.window;
    try {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value,
      });
      return callback();
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: originalWindow });
    }
  };

  test('preserves relative same-origin URLs by default', () => {
    const urls = createRuntimeUrlResolver({ currentHref: () => 'http://127.0.0.1:3000/app' });

    expect(urls.api('/api/config/settings')).toBe('/api/config/settings');
    expect(urls.health()).toBe('/health');
    expect(urls.rawFile('/tmp/a b.txt')).toBe('/api/fs/raw?path=%2Ftmp%2Fa+b.txt');
  });

  test('builds absolute API URLs when an API base URL is configured', () => {
    const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://server.example/base/' });

    // The base URL's path prefix (/base) is preserved so instances served
    // under a reverse-proxy sub-path receive requests at the right location.
    expect(urls.api('/api/config/settings')).toBe('https://server.example/base/api/config/settings');
    expect(urls.auth('/auth/device', { next: '/app' })).toBe('https://server.example/base/auth/device?next=%2Fapp');
    expect(urls.health({ probe: true })).toBe('https://server.example/base/health?probe=true');
  });

  test('builds absolute API URLs from an origin-only API base URL', () => {
    const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://server.example' });

    expect(urls.api('/api/config/settings')).toBe('https://server.example/api/config/settings');
    expect(urls.health({ probe: true })).toBe('https://server.example/health?probe=true');
  });

  test('drops a query or hash carried by a saved host URL', () => {
    const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://server.example:3000/?session=ses_1#top' });

    expect(urls.api('/api/config/settings')).toBe('https://server.example:3000/api/config/settings');
    expect(urls.health({ probe: true })).toBe('https://server.example:3000/health?probe=true');
  });

  test('uses realtime base URL for SSE and WebSocket URLs', () => {
    const urls = createRuntimeUrlResolver({
      apiBaseUrl: 'https://api.example',
      realtimeBaseUrl: 'https://realtime.example/root',
    });

    expect(urls.sse('/api/pialo/events')).toBe('https://realtime.example/root/api/pialo/events');
    expect(urls.websocket('/api/global/event/ws', { lastEventId: 'evt-1' })).toBe(
      'wss://realtime.example/root/api/global/event/ws?lastEventId=evt-1',
    );
  });

  test('converts absolute HTTP URLs to WebSocket URLs', () => {
    const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://api.example' });

    expect(urls.websocket('http://remote.example/api/terminal/ws')).toBe('ws://remote.example/api/terminal/ws');
    expect(urls.websocket('https://remote.example/api/global/event/ws', { lastEventId: '2' })).toBe(
      'wss://remote.example/api/global/event/ws?lastEventId=2',
    );
    expect(urls.websocket('wss://remote.example/api/terminal/ws')).toBe('wss://remote.example/api/terminal/ws');
  });

  test('derives WebSocket origin from the current page for default relative URLs', () => {
    const urls = createRuntimeUrlResolver({ currentHref: () => 'http://localhost:5173/mobile.html' });

    expect(urls.websocket('/api/terminal/ws')).toBe('ws://localhost:5173/api/terminal/ws');
  });

  test('uses injected desktop API base URL for packaged WebSocket URLs', () => {
    withWindow({
      location: { origin: 'pialo-ui://app', href: 'pialo-ui://app/index.html' },
      __PIALO_API_BASE_URL__: 'http://127.0.0.1:57123',
    }, () => {
      const urls = createRuntimeUrlResolver({});

      expect(urls.websocket('/api/global/event/ws')).toBe('ws://127.0.0.1:57123/api/global/event/ws');
    });
  });

  test('routes realtime URLs through local desktop proxy when runtime headers are configured', () => {
    setRuntimeExtraHeaders({ 'CF-Access-Client-Id': 'client-id' });
    try {
      withWindow({
        location: { origin: 'pialo-ui://app', href: 'pialo-ui://app/index.html' },
        __PIALO_API_BASE_URL__: 'https://remote.example',
        __PIALO_LOCAL_ORIGIN__: 'http://127.0.0.1:57123',
      }, () => {
        const urls = createRuntimeUrlResolver({});
        const sse = new URL(urls.sse('/api/global/event'));
        const ws = new URL(urls.websocket('/api/global/event/ws'));

        expect(sse.origin).toBe('http://127.0.0.1:57123');
        expect(sse.pathname).toBe('/api/pialo/realtime-proxy/sse');
        expect(sse.searchParams.get('url')).toBe('https://remote.example/api/global/event');
        expect(ws.origin).toBe('ws://127.0.0.1:57123');
        expect(ws.pathname).toBe('/api/pialo/realtime-proxy/ws');
        expect(ws.searchParams.get('url')).toBe('wss://remote.example/api/global/event/ws');
      });
    } finally {
      setRuntimeExtraHeaders(null);
    }
  });

  test('adds local URL auth token to desktop realtime proxy URL', () => {
    setRuntimeExtraHeaders({ 'CF-Access-Client-Id': 'client-id' });
    setRuntimeUrlAuthToken('remote-url-token', Date.now() + 60_000);
    setLocalRuntimeUrlAuthToken('local-url-token', Date.now() + 60_000, 'http://127.0.0.1:57123');
    try {
      withWindow({
        location: { origin: 'pialo-ui://app', href: 'pialo-ui://app/index.html' },
        __PIALO_API_BASE_URL__: 'https://remote.example',
        __PIALO_LOCAL_ORIGIN__: 'http://127.0.0.1:57123',
      }, () => {
        const urls = createRuntimeUrlResolver({});
        const sse = new URL(urls.sse('/api/global/event'));
        const target = new URL(sse.searchParams.get('url') || '');

        expect(sse.searchParams.get('pl_url_token')).toBe('local-url-token');
        expect(target.searchParams.get('pl_url_token')).toBe('remote-url-token');
      });
    } finally {
      setRuntimeExtraHeaders(null);
      setRuntimeUrlAuthToken(null, null);
      setLocalRuntimeUrlAuthToken(null, null);
    }
  });

  test('reads injected desktop API base URL at call time', () => {
    withWindow({
      location: { origin: 'pialo-ui://app', href: 'pialo-ui://app/index.html' },
    }, () => {
      const urls = createRuntimeUrlResolver({});
      (window as typeof window & { __PIALO_API_BASE_URL__?: string }).__PIALO_API_BASE_URL__ = 'http://127.0.0.1:57123';

      expect(urls.api('/api/config/settings')).toBe('http://127.0.0.1:57123/api/config/settings');
      expect(urls.websocket('/api/global/event/ws')).toBe('ws://127.0.0.1:57123/api/global/event/ws');
    });
  });

  test('allows runtime-wide resolver configuration', () => {
    const previous = getRuntimeUrlResolver();
    try {
      const configured = configureRuntimeUrlResolver({ apiBaseUrl: 'https://api.example' });
      expect(getRuntimeUrlResolver()).toBe(configured);
      expect(getRuntimeUrlResolver().api('/api/version')).toBe('https://api.example/api/version');
    } finally {
      setRuntimeUrlResolver(previous);
    }
  });

  test('adds short-lived URL auth query to realtime and authenticated asset URLs only', () => {
    setRuntimeBearerToken('pl_client_secret');
    setRuntimeUrlAuthToken('pl_url_secret', Date.now() + 60_000);
    try {
      const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://api.example' });

      expect(urls.api('/api/config/settings')).toBe('https://api.example/api/config/settings');
      expect(urls.authenticatedAsset('/api/projects/p1/icon', { v: 123 })).toBe(
        'https://api.example/api/projects/p1/icon?v=123&pl_url_token=pl_url_secret',
      );
      expect(urls.sse('/api/pialo/events')).toBe(
        'https://api.example/api/pialo/events?pl_url_token=pl_url_secret',
      );
      expect(urls.websocket('/api/global/event/ws', { lastEventId: 'evt-1' })).toBe(
        'wss://api.example/api/global/event/ws?lastEventId=evt-1&pl_url_token=pl_url_secret',
      );
    } finally {
      setRuntimeBearerToken(null);
    }
  });

  test('replaces existing short-lived URL auth query on relative authenticated URLs', () => {
    setRuntimeUrlAuthToken('pl_url_secret', Date.now() + 60_000);
    try {
      const urls = createRuntimeUrlResolver();

      expect(urls.authenticatedAsset('/api/preview/proxy/abc/?pl_url_token=stale&x=1#top')).toBe(
        '/api/preview/proxy/abc/?pl_url_token=pl_url_secret&x=1#top',
      );
    } finally {
      setRuntimeUrlAuthToken(null, null);
    }
  });

  test('keeps a query key a URLSearchParams names twice', () => {
    // Two `label`s narrow a list together; `set` would keep only the last one.
    const repeated = new URLSearchParams([['label', 'bug'], ['label', 'docs']]);
    const urls = createRuntimeUrlResolver();
    expect(urls.api('/api/source-control/github/issues/list', repeated)).toBe(
      '/api/source-control/github/issues/list?label=bug&label=docs',
    );
    const absolute = createRuntimeUrlResolver({ apiBaseUrl: 'https://api.example' });
    expect(absolute.api('/api/source-control/github/issues/list', repeated)).toBe(
      'https://api.example/api/source-control/github/issues/list?label=bug&label=docs',
    );
  });

  test('keeps the URL auth token off absolute URLs the runtime does not own', () => {
    setRuntimeUrlAuthToken('pl_url_secret', Date.now() + 60_000);
    try {
      const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://api.example' });

      expect(urls.authenticatedAsset('https://attacker.example/img.png')).toBe('https://attacker.example/img.png');
      expect(urls.assetWithUrlToken('https://attacker.example/img.png', 'pl_url_guest')).toBe('https://attacker.example/img.png');
      expect(urls.authenticatedAsset('https://api.example/api/projects/p1/icon')).toBe(
        'https://api.example/api/projects/p1/icon?pl_url_token=pl_url_secret',
      );
      expect(urls.sse('https://attacker.example/events')).toBe('https://attacker.example/events');
      expect(urls.websocket('wss://evil.example/ws')).toBe('wss://evil.example/ws');
    } finally {
      setRuntimeUrlAuthToken(null, null);
    }
  });

  test('keeps the URL auth token on runtime origins and off opaque or missing locations', () => {
    setRuntimeUrlAuthToken('pl_url_secret', Date.now() + 60_000);
    try {
      withWindow({}, () => {
        const urls = createRuntimeUrlResolver({
          apiBaseUrl: 'https://api.example',
          realtimeBaseUrl: 'https://realtime.example',
        });

        expect(urls.websocket('wss://realtime.example/api/global/event/ws')).toBe(
          'wss://realtime.example/api/global/event/ws?pl_url_token=pl_url_secret',
        );
        expect(urls.sse('https://realtime.example/api/pialo/events')).toBe(
          'https://realtime.example/api/pialo/events?pl_url_token=pl_url_secret',
        );
        expect(urls.authenticatedAsset('file:///tmp/a.png')).toBe('file:///tmp/a.png');
      });
    } finally {
      setRuntimeUrlAuthToken(null, null);
    }
  });

  test('keeps the URL auth token off protocol-relative URLs and dot-segment escapes', () => {
    setRuntimeUrlAuthToken('pl_url_secret', Date.now() + 60_000);
    try {
      const urls = createRuntimeUrlResolver({ currentHref: () => 'https://app.example/chat' });
      const traversal = '/api/source-control/gitlab/uploads/0123456789abcdef0123456789abcdef/../../../../..//evil.example/x.png';
      const encoded = '/api/source-control/gitlab/uploads/0123456789abcdef0123456789abcdef/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e//evil.example/x.png';

      expect(urls.authenticatedAsset('//evil.example/a.png')).toBe('//evil.example/a.png');
      expect(urls.authenticatedAsset('/\\evil.example/a.png')).toBe('/\\evil.example/a.png');
      expect(urls.authenticatedAsset(traversal)).toBe(traversal);
      expect(urls.authenticatedAsset(encoded)).toBe(encoded);
      expect(urls.assetWithUrlToken(traversal, 'pl_url_guest')).toBe(traversal);
      expect(urls.sse('//evil.example/events')).toBe('//evil.example/events');
      expect(urls.authenticatedAsset('/api/fs/raw?path=a.png')).toBe('/api/fs/raw?path=a.png&pl_url_token=pl_url_secret');
    } finally {
      setRuntimeUrlAuthToken(null, null);
    }
  });

  test('does not put the long-lived client token in URLs', () => {
    setRuntimeBearerToken('pl_client_secret');
    try {
      const urls = createRuntimeUrlResolver({ apiBaseUrl: 'https://api.example' });
      expect(urls.sse('/api/pialo/events')).toBe('https://api.example/api/pialo/events');
      expect(urls.websocket('/api/global/event/ws')).toBe('wss://api.example/api/global/event/ws');
      expect(urls.authenticatedAsset('/api/projects/p1/icon')).toBe('https://api.example/api/projects/p1/icon');
      expect(urls.assetWithUrlToken('/api/guests/hello/panel/index.html', 'pl_url_guest', { pl_ui: 'issue-page' })).toBe(
        'https://api.example/api/guests/hello/panel/index.html?pl_ui=issue-page&pl_url_token=pl_url_guest',
      );
    } finally {
      setRuntimeBearerToken(null);
    }
  });
});

describe('same-origin tunnel terminal WebSocket', () => {
  test('omits URL token on sameOriginCookieWebSocket and keeps it on regular websocket', () => {
    setRuntimeUrlAuthToken('url-token', Date.now() + 60_000);
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { protocol: 'https:', href: 'https://tunnel.example/app', origin: 'https://tunnel.example' } },
    });
    try {
      const resolver = createRuntimeUrlResolver({ apiBaseUrl: 'https://tunnel.example' });
      const tunnelSocketUrl = resolver.sameOriginCookieWebSocket('/api/terminal/ws');
      expect(tunnelSocketUrl).not.toBeNull();
      const tunnelSocket = new URL(tunnelSocketUrl ?? '');
      expect(tunnelSocket.searchParams.get('pl_url_token')).toBeNull();
      expect(tunnelSocket.searchParams.get('token')).toBeNull();

      const crossOriginResolver = createRuntimeUrlResolver({ apiBaseUrl: 'https://other.example' });
      expect(crossOriginResolver.sameOriginCookieWebSocket('/api/terminal/ws')).toBeNull();

      const standardSocket = new URL(resolver.websocket('/api/terminal/ws'));
      expect(standardSocket.searchParams.get('pl_url_token')).toBe('url-token');
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
      clearRuntimeUrlAuthToken();
    }
  });
});
