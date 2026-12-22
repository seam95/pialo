import { describe, expect, test, vi } from 'vitest';
import {
  clearRuntimeAuthCredentialProvider,
  getRuntimeBearerTokenSync,
  getRuntimeExtraHeadersSync,
  isRuntimeRelayPending,
  readInjectedRuntimeApiBaseUrl,
  refreshRuntimeUrlAuthToken,
  setRuntimeAuthEndpoint,
} from '@pialo/ui/lib/runtime-auth';
import { installRuntimeFetchBridge, runtimeFetch } from '@pialo/ui/lib/runtime-fetch';
import { initializeRuntimeEndpoint, switchRuntimeEndpoint } from '@pialo/ui/lib/runtime-switch';
import { createRuntimeUrlResolver } from '@pialo/ui/lib/runtime-url';

interface MockWindow {
  location: { origin: string; href: string };
  dispatchEvent: () => boolean;
  fetch: typeof fetch;
  __PIALO_CLIENT_TOKEN__?: string | null;
  __PIALO_READ_RUNTIME_CONFIG__: () => {
    apiBaseUrl: string;
    clientToken: string;
    requestHeaders: Record<string, string>;
    relayHostId: string;
  };
}

const withWindow = (value: MockWindow, run: () => Promise<void> | void) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value });
  return Promise.resolve()
    .then(run)
    .finally(() => {
      clearRuntimeAuthCredentialProvider();
      if (original) Object.defineProperty(globalThis, 'window', original);
      else Reflect.deleteProperty(globalThis, 'window');
    });
};

describe('runtime auth isolation', () => {
  test('reads isolated per-window runtime bootstrap and refuses sidecar requests while relay is pending', async () => {
    const fetchCalls: string[] = [];
    const originalFetch = globalThis.fetch;
    // SAFETY: stub fetch captures requested URLs and returns a canned 200 response.
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    try {
      await withWindow({
        location: { origin: 'pialo-ui://app', href: 'pialo-ui://app/index.html' },
        dispatchEvent: () => true,
        fetch: globalThis.fetch,
        __PIALO_READ_RUNTIME_CONFIG__: () => ({
          apiBaseUrl: '',
          clientToken: 'must-not-be-used',
          requestHeaders: { 'X-Leak': '1' },
          relayHostId: 'relay-1',
        }),
      }, async () => {
        expect(readInjectedRuntimeApiBaseUrl()).toBe('');
        expect(getRuntimeBearerTokenSync()).toBe('');
        expect(getRuntimeExtraHeadersSync()).toEqual({});
        expect(isRuntimeRelayPending()).toBe(true);

        initializeRuntimeEndpoint({ apiBaseUrl: '', runtimeKey: 'host:relay-1' });
        setRuntimeAuthEndpoint({ apiBaseUrl: '', clientToken: null, requestHeaders: null, runtimeChanged: true, relayPending: true });
        await expect(runtimeFetch('/api/config/settings')).rejects.toThrow('Relay runtime is not connected');
        await expect(refreshRuntimeUrlAuthToken()).rejects.toThrow('Relay runtime is not connected');

        installRuntimeFetchBridge();
        await expect(window.fetch('/api/config/settings')).rejects.toThrow('Relay runtime is not connected');
        expect(fetchCalls).toEqual([]);

        const emptyBaseResolver = createRuntimeUrlResolver({ apiBaseUrl: '' });
        expect(emptyBaseResolver.api('/api/health')).toBe('/api/health');

        switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:4567', runtimeKey: 'local', clientToken: 'local-token' });
        expect(isRuntimeRelayPending()).toBe(false);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('ignores an unrelated null global without discarding the window runtime snapshot', async () => {
    vi.resetModules();
    const freshAuth = await import('@pialo/ui/lib/runtime-auth');
    const windowValue = {
      location: { origin: 'pialo-ui://app', href: 'pialo-ui://app/index.html' },
      dispatchEvent: () => true,
      fetch: globalThis.fetch,
      __PIALO_CLIENT_TOKEN__: null,
      __PIALO_READ_RUNTIME_CONFIG__: () => ({
        apiBaseUrl: '',
        clientToken: 'must-not-be-used',
        requestHeaders: {},
        relayHostId: 'relay-null-test',
      }),
    };
    await withWindow(windowValue, () => {
      expect(freshAuth.readInjectedRuntimeApiBaseUrl()).toBe('');
      expect(freshAuth.isRuntimeRelayPending()).toBe(true);
    });
  });
});
