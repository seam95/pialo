import { describe, expect, jest, test } from 'bun:test';
import {
  getRuntimeApiBaseUrl,
  getRuntimeKey,
  initializeRuntimeEndpoint,
  isSshForwardedRuntime,
  subscribeRuntimeEndpointChanged,
  subscribeRuntimeEndpointWillChange,
  switchRuntimeEndpoint,
} from './runtime-switch';
import {
  clearRuntimeAuthCredentialProvider,
  clearRuntimeUrlAuthToken,
  refreshRuntimeUrlAuthToken,
  setRuntimeExtraHeaders,
} from './runtime-auth';
import { getRuntimeUrlResolver } from './runtime-url';
import {
  activateRelayTunnel,
  deactivateRelayTunnel,
  getActiveRelayDescriptor,
} from './relay/runtime-tunnel';

describe('runtime endpoint switching', () => {
  test('uses the injected SSH forward at boot and replaces it on host switches', () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const forwarded = 'http://127.0.0.1:54000';
    try {
      globalThis.fetch = Object.assign(async () => new Response(null, { status: 404 }), { preconnect: async () => {} });
      const runtimeWindow = { __PIALO_API_BASE_URL__: forwarded, dispatchEvent: () => true };
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: runtimeWindow,
      });

      initializeRuntimeEndpoint({ apiBaseUrl: forwarded, runtimeKey: 'host:ssh-1' });
      expect(isSshForwardedRuntime()).toBe(false);
      Object.defineProperty(runtimeWindow, '__PIALO_SSH_FORWARD_API_URL__', { value: forwarded });
      expect(isSshForwardedRuntime()).toBe(true);
      switchRuntimeEndpoint({ apiBaseUrl: forwarded, runtimeKey: 'host:ssh-1', sshForwarded: true });
      expect(isSshForwardedRuntime()).toBe(true);
      switchRuntimeEndpoint({ apiBaseUrl: forwarded, runtimeKey: 'host:local-2' });
      expect(isSshForwardedRuntime()).toBe(false);
      switchRuntimeEndpoint({ apiBaseUrl: forwarded, runtimeKey: 'host:ssh-1', sshForwarded: true });
      switchRuntimeEndpoint({ apiBaseUrl: forwarded, runtimeKey: 'host:ssh-1', clientToken: 'new-token' });
      expect(isSshForwardedRuntime()).toBe(true);
    } finally {
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('exposes a credential-free copy of the active relay descriptor', () => {
    const descriptor = {
      relayUrl: 'wss://relay.example.com',
      serverId: 'server-1',
      hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'public-x', y: 'public-y' },
      grant: 'one-time-secret',
    };

    try {
      activateRelayTunnel(descriptor);
      const exposed = getActiveRelayDescriptor();
      expect(exposed).toEqual({
        relayUrl: descriptor.relayUrl,
        serverId: descriptor.serverId,
        hostEncPubJwk: descriptor.hostEncPubJwk,
      });
      expect(exposed).not.toBe(descriptor);
      expect(exposed?.hostEncPubJwk).not.toBe(descriptor.hostEncPubJwk);
    } finally {
      deactivateRelayTunnel();
    }
  });

  test('keeps the relay tunnel only for credential updates on the same runtime and endpoint', () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const relay = {
      relayUrl: 'wss://relay.example.com',
      serverId: 'server-1',
      hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'public-x', y: 'public-y' },
    };
    const page = 'pialo-ui://app';
    try {
      globalThis.fetch = Object.assign(async () => new Response(null, { status: 404 }), { preconnect: async () => {} });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent: () => true } });

      switchRuntimeEndpoint({ apiBaseUrl: page, runtimeKey: 'host:relay-1', clientToken: 'revoked', relay });
      expect(getActiveRelayDescriptor()).not.toBeNull();

      switchRuntimeEndpoint({ apiBaseUrl: page, runtimeKey: 'host:relay-1', clientToken: 'renewed', keepRelay: true });
      expect(getActiveRelayDescriptor()).not.toBeNull();

      switchRuntimeEndpoint({ apiBaseUrl: page, runtimeKey: 'host:other', clientToken: 'renewed', keepRelay: true });
      expect(getActiveRelayDescriptor()).toBeNull();

      switchRuntimeEndpoint({ apiBaseUrl: page, runtimeKey: 'host:relay-1', clientToken: 'renewed', relay });
      switchRuntimeEndpoint({ apiBaseUrl: 'http://192.168.1.5:3000', runtimeKey: 'host:relay-1', clientToken: 'renewed', keepRelay: true });
      expect(getActiveRelayDescriptor()).toBeNull();

      switchRuntimeEndpoint({ apiBaseUrl: page, runtimeKey: 'host:relay-1', clientToken: 'renewed', relay });
      switchRuntimeEndpoint({ apiBaseUrl: page, runtimeKey: 'host:relay-1', clientToken: 'renewed' });
      expect(getActiveRelayDescriptor()).toBeNull();
    } finally {
      deactivateRelayTunnel();
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('notifies listeners before and after mutating the active endpoint', () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const events = new EventTarget();
    const runtimeWindow = {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
    };

    try {
      globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: runtimeWindow,
      });
      switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-a.example', runtimeKey: 'runtime-a' });
      const observed: Array<[string, string, string]> = [];
      const unsubscribeWillChange = subscribeRuntimeEndpointWillChange((detail) => {
        observed.push(['will-change', getRuntimeKey(), detail.previousRuntimeKey]);
      });
      const unsubscribeChanged = subscribeRuntimeEndpointChanged((detail) => {
        observed.push(['changed', getRuntimeKey(), detail.runtimeKey]);
      });

      switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-b.example', runtimeKey: 'runtime-b' });

      expect(observed).toEqual([
        ['will-change', 'runtime-a', 'runtime-a'],
        ['changed', 'runtime-b', 'runtime-b'],
      ]);
      unsubscribeWillChange();
      unsubscribeChanged();
    } finally {
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
    }
  });

  test('refreshes path-prefixed remote URL tokens when Electron preload globals are read-only', async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const runtimeWindow = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => true,
    };
    const mints: Array<{ url: string; authorization: string | null }> = [];
    jest.useFakeTimers();

    try {
      clearRuntimeUrlAuthToken();
      setRuntimeExtraHeaders(null);
      globalThis.fetch = Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const headers = new Headers(init?.headers);
          mints.push({ url: String(input), authorization: headers.get('Authorization') });
          return Response.json({ token: `remote-${mints.length}`, expiresAt: Date.now() + 60_000 });
        },
        { preconnect: async () => {} },
      );
      Object.defineProperty(runtimeWindow, '__PIALO_API_BASE_URL__', {
        configurable: true,
        value: 'http://127.0.0.1:3000',
        writable: false,
      });
      Object.defineProperty(runtimeWindow, '__PIALO_CLIENT_TOKEN__', {
        configurable: true,
        value: '',
        writable: false,
      });
      Object.defineProperty(runtimeWindow, '__PIALO_RUNTIME_HEADERS__', {
        configurable: true,
        value: {},
        writable: false,
      });
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: runtimeWindow,
      });

      const remote = 'https://remote.example/pialo';
      switchRuntimeEndpoint({
        apiBaseUrl: remote,
        clientToken: 'client-token',
        requestHeaders: null,
      });
      expect(getRuntimeApiBaseUrl()).toBe(remote);
      await refreshRuntimeUrlAuthToken();

      jest.advanceTimersByTime(61_000);
      await refreshRuntimeUrlAuthToken();
      const socket = new URL(getRuntimeUrlResolver().websocket('/api/dictation/ws'));

      expect(mints).toEqual([
        { url: 'https://remote.example/pialo/auth/url-token', authorization: 'Bearer client-token' },
        { url: 'https://remote.example/pialo/auth/url-token', authorization: 'Bearer client-token' },
      ]);
      expect(socket.origin).toBe('wss://remote.example');
      expect(socket.pathname).toBe('/pialo/api/dictation/ws');
      expect(socket.searchParams.get('pl_url_token')).toBe('remote-2');
    } finally {
      clearRuntimeAuthCredentialProvider();
      jest.useRealTimers();
      globalThis.fetch = previousFetch;
      clearRuntimeUrlAuthToken();
      setRuntimeExtraHeaders(null);
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
    }
  });

  test('drops a pending mint and does not carry preload credentials to a new host', async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const runtimeWindow = Object.defineProperties(new EventTarget(), {
      __PIALO_CLIENT_TOKEN__: { value: 'bootstrap-token' },
      __PIALO_RUNTIME_HEADERS__: { value: { 'x-host-access': 'bootstrap-header' } },
    });
    const requests: Array<{ url: string; authorization: string | null; hostAccess: string | null }> = [];
    try {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: runtimeWindow });
      globalThis.fetch = Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const headers = new Headers(init?.headers);
          requests.push({ url: String(input), authorization: headers.get('Authorization'), hostAccess: headers.get('x-host-access') });
          return Response.json({ token: 'url-token', expiresAt: Date.now() + 60_000 });
        },
        { preconnect: async () => {} },
      );

      switchRuntimeEndpoint({ apiBaseUrl: 'https://first.example', clientToken: 'first-token' });
      switchRuntimeEndpoint({ apiBaseUrl: 'https://second.example' });
      await refreshRuntimeUrlAuthToken();

      expect(requests).toEqual([
        { url: 'https://second.example/auth/url-token', authorization: null, hostAccess: null },
      ]);
    } finally {
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      clearRuntimeUrlAuthToken();
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('reconnecting to a host renews shared URL auth', async () => {
    const previousFetch = globalThis.fetch;
    const endpoint = {
      apiBaseUrl: 'https://remote.example',
      runtimeKey: 'host:remote',
    };
    let sharedMints = 0;
    try {
      globalThis.fetch = Object.assign(
        async () => Response.json({ token: `shared-${++sharedMints}`, expiresAt: Date.now() + 60_000 }),
        { preconnect: async () => {} },
      );
      switchRuntimeEndpoint(endpoint);
      expect(await refreshRuntimeUrlAuthToken()).toBe('shared-1');

      switchRuntimeEndpoint(endpoint);
      expect(await refreshRuntimeUrlAuthToken()).toBe('shared-2');
      switchRuntimeEndpoint({ ...endpoint, apiBaseUrl: 'https://remote-lan.example' });
      expect(await refreshRuntimeUrlAuthToken()).toBe('shared-3');
    } finally {
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      clearRuntimeUrlAuthToken();
    }
  });
});

describe('desktop renderer diagnostics target reporting', () => {
  test('revokes the old capture before a switch and reports the new target after it', () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const events = new EventTarget();
    const calls: string[] = [];
    const runtimeWindow = {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
      __PIALO_DESKTOP__: {
        revokeRendererDiagnostics: (payload: { runtimeKey?: string }) => {
          calls.push(`revoke:${payload.runtimeKey}`);
          return true;
        },
        invoke: async (command: string, args: { runtimeKey?: string }) => {
          calls.push(`${command}:${args.runtimeKey}`);
          return null;
        },
      },
    };

    try {
      // SAFETY: The test only needs a fetch stub that returns a fixed status; no response body is read.
      globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
      Object.defineProperty(globalThis, 'window', { configurable: true, value: runtimeWindow });

      switchRuntimeEndpoint({ apiBaseUrl: 'https://remote.example', runtimeKey: 'host:h1' });

      expect(calls).toEqual([
        'revoke:host:h1',
        'desktop_set_window_runtime_key:host:h1',
      ]);
    } finally {
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('keeps web runtime switching free of desktop calls', () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousFetch = globalThis.fetch;
    const events = new EventTarget();
    const runtimeWindow = {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
    };

    try {
      globalThis.fetch = Object.assign(async () => new Response(null, { status: 404 }), { preconnect: async () => {} });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: runtimeWindow });
      switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-c.example', runtimeKey: 'runtime-c' });
    } finally {
      clearRuntimeAuthCredentialProvider();
      globalThis.fetch = previousFetch;
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
});
