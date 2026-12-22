import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@pialo/ui/lib/runtime-auth', () => ({
  getRuntimeBearerTokenSync: vi.fn(() => ''),
  getRuntimeExtraHeadersSync: vi.fn(() => ({})),
  refreshLocalRuntimeUrlAuthToken: vi.fn(() => Promise.resolve()),
  refreshRuntimeUrlAuthToken: vi.fn(() => Promise.resolve()),
  setRuntimeAuthEndpoint: vi.fn(),
  setRuntimeBearerToken: vi.fn(),
  setRuntimeExtraHeaders: vi.fn(),
}));
vi.mock('@pialo/ui/lib/runtime-fetch', () => ({ installRuntimeFetchBridge: vi.fn() }));
const { runtimeChangeSubscribers } = vi.hoisted(() => ({
  runtimeChangeSubscribers: new Array<(detail: { runtimeKey: string }) => void>(),
}));
vi.mock('@pialo/ui/lib/runtime-switch', () => ({
  getRuntimeApiBaseUrl: vi.fn(() => ''),
  getRuntimeKey: vi.fn(() => 'local'),
  initializeRuntimeEndpoint: vi.fn(),
  switchRuntimeEndpoint: vi.fn(),
  subscribeRuntimeEndpointChanged: vi.fn((callback: (detail: { runtimeKey: string }) => void) => {
    runtimeChangeSubscribers.push(callback);
    return () => {};
  }),
}));
vi.mock('@pialo/ui/lib/desktopRelayRestore', () => ({ restoreDesktopRelayRuntime: vi.fn(() => Promise.resolve()) }));
vi.mock('@pialo/ui/lib/runtime-url', () => ({
  configureRuntimeUrlResolver: vi.fn(() => ({})),
  getRuntimeUrlResolver: vi.fn(() => ({
    websocket: () => 'ws://runtime.test/api/pi/ws',
    authenticatedAsset: () => '',
    api: () => 'http://runtime.test/api',
  })),
}));
vi.mock('./api', () => ({ createWebAPIs: vi.fn() }));

import { refreshRuntimeUrlAuthToken, setRuntimeAuthEndpoint } from '@pialo/ui/lib/runtime-auth';
import { initializeRuntimeEndpoint } from '@pialo/ui/lib/runtime-switch';
import { restoreDesktopRelayRuntime } from '@pialo/ui/lib/desktopRelayRestore';
import { createConfiguredWebAPIs, readRuntimeBootstrapConfig } from './runtimeConfig';

const originalWindow = globalThis.window;

const installWindow = (value: Record<string, unknown>) => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value,
  });
};

const makeWindow = (search = ''): Record<string, unknown> => {
  const value: Record<string, unknown> = {
    location: { origin: 'pialo-ui://app', search },
    setTimeout: vi.fn(() => 1),
  };
  value.parent = value;
  return value;
};

beforeEach(() => {
  vi.clearAllMocks();
  runtimeChangeSubscribers.length = 0;
  installWindow(makeWindow());
});

afterAll(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: originalWindow,
  });
});

describe('readRuntimeBootstrapConfig', () => {
  test('reads the runtime injected into the current window', () => {
    const current = makeWindow();
    current.__PIALO_API_BASE_URL__ = ' https://remote.example.com ';
    current.__PIALO_CLIENT_TOKEN__ = ' remote-token ';
    current.__PIALO_LOCAL_ORIGIN__ = ' http://127.0.0.1:3000 ';
    current.__PIALO_RUNTIME_HEADERS__ = { 'x-pialo-relay': 'relay-value' };
    current.__PIALO_RELAY_HOST_ID__ = ' remote-host ';
    installWindow(current);

    expect(readRuntimeBootstrapConfig()).toEqual({
      apiBaseUrl: 'https://remote.example.com',
      clientToken: 'remote-token',
      localOrigin: 'http://127.0.0.1:3000',
      runtimeHeaders: { 'x-pialo-relay': 'relay-value' },
      relayHostId: 'remote-host',
      explicitRuntime: false,
    });
  });

  test('does not read runtime credentials directly from a parent window', () => {
    const parent = makeWindow();
    parent.__PIALO_API_BASE_URL__ = 'https://remote.example.com';
    parent.__PIALO_CLIENT_TOKEN__ = 'remote-token';
    const child = makeWindow();
    child.parent = parent;
    installWindow(child);

    expect(readRuntimeBootstrapConfig()).toEqual({
      apiBaseUrl: '',
      clientToken: '',
      localOrigin: '',
      runtimeHeaders: undefined,
      relayHostId: '',
      explicitRuntime: false,
    });
  });
});

describe('createConfiguredWebAPIs', () => {
  test('uses the configured desktop host id across changing SSH tunnel URLs', () => {
    const current = makeWindow();
    current.__PIALO_DESKTOP_BOOT_OUTCOME__ = {
      target: 'remote',
      status: 'ok',
      hostId: 'ssh-castle',
      url: 'http://127.0.0.1:62545',
      localAvailable: true,
    };
    current.__PIALO_API_BASE_URL__ = 'http://127.0.0.1:62545';
    current.__PIALO_LOCAL_ORIGIN__ = 'http://127.0.0.1:3901';
    installWindow(current);

    createConfiguredWebAPIs();

    expect(initializeRuntimeEndpoint).toHaveBeenCalledWith({
      apiBaseUrl: 'http://127.0.0.1:62545',
      runtimeKey: 'host:ssh-castle',
    });
  });

  test('a window opened for an explicit instance keeps its runtime instead of the default host', () => {
    const current = makeWindow();
    current.__PIALO_API_BASE_URL__ = 'http://127.0.0.1:3901';
    current.__PIALO_LOCAL_ORIGIN__ = 'http://127.0.0.1:3901';
    current.__PIALO_EXPLICIT_RUNTIME__ = true;
    installWindow(current);

    createConfiguredWebAPIs();

    expect(restoreDesktopRelayRuntime).not.toHaveBeenCalled();
  });

  test('a relay-capable explicit window still restores through its injected host id', () => {
    const current = makeWindow();
    current.__PIALO_API_BASE_URL__ = 'http://127.0.0.1:3901';
    current.__PIALO_LOCAL_ORIGIN__ = 'http://127.0.0.1:3901';
    current.__PIALO_RELAY_HOST_ID__ = 'relay-host';
    current.__PIALO_EXPLICIT_RUNTIME__ = true;
    installWindow(current);

    createConfiguredWebAPIs();

    expect(restoreDesktopRelayRuntime).toHaveBeenCalledWith('relay-host', { reconnectActive: true });
  });

  test('the main window still restores the default host', () => {
    const current = makeWindow();
    current.__PIALO_API_BASE_URL__ = 'http://127.0.0.1:3901';
    current.__PIALO_LOCAL_ORIGIN__ = 'http://127.0.0.1:3901';
    installWindow(current);

    createConfiguredWebAPIs();

    expect(restoreDesktopRelayRuntime).toHaveBeenCalledWith();
  });

  test('reports the runtime key to the desktop shell at boot and on switch', async () => {
    const invoke = vi.fn(() => Promise.resolve());
    const current = makeWindow();
    current.__PIALO_API_BASE_URL__ = 'http://127.0.0.1:3901';
    current.__PIALO_LOCAL_ORIGIN__ = 'http://127.0.0.1:3902';
    current.__PIALO_DESKTOP__ = { invoke };
    installWindow(current);

    createConfiguredWebAPIs();

    expect(invoke).toHaveBeenCalledWith('desktop_set_window_runtime_key', { runtimeKey: 'local' });
    runtimeChangeSubscribers.at(-1)?.({ runtimeKey: 'host:abc123' });
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('desktop_set_window_runtime_key', { runtimeKey: 'host:abc123' });
    });
  });

  test('skips the runtime key report when the desktop bridge is absent', () => {
    const current = makeWindow();
    current.__PIALO_API_BASE_URL__ = 'http://127.0.0.1:3901';
    current.__PIALO_LOCAL_ORIGIN__ = 'http://127.0.0.1:3902';
    installWindow(current);

    expect(() => createConfiguredWebAPIs()).not.toThrow();
  });

  test('marks relayPending and skips URL auth refresh when booting in relay mode', () => {
    const current = makeWindow();
    current.__PIALO_WINDOW_RUNTIME__ = {
      apiBaseUrl: 'https://stale.example.test',
      clientToken: 'stale-token',
      requestHeaders: { 'X-Stale': '1' },
      localOrigin: 'http://127.0.0.1:3901',
      relayHostId: 'relay-host',
      explicitRuntime: true,
    };
    installWindow(current);

    createConfiguredWebAPIs();

    expect(initializeRuntimeEndpoint).toHaveBeenCalledWith({
      apiBaseUrl: '',
      runtimeKey: 'host:relay-host',
    });
    expect(setRuntimeAuthEndpoint).toHaveBeenCalledWith({
      apiBaseUrl: '',
      clientToken: '',
      requestHeaders: {},
      runtimeChanged: false,
      relayPending: true,
    });
    expect(refreshRuntimeUrlAuthToken).not.toHaveBeenCalled();
  });

  test('resolves dev-proxy local windows with empty apiBaseUrl to the local runtime key', () => {
    const current = makeWindow();
    current.__PIALO_WINDOW_RUNTIME__ = {
      apiBaseUrl: '',
      clientToken: '',
      requestHeaders: {},
      localOrigin: 'http://127.0.0.1:3901',
      relayHostId: '',
      explicitRuntime: false,
    };
    installWindow(current);

    createConfiguredWebAPIs();

    expect(initializeRuntimeEndpoint).toHaveBeenCalledWith({
      apiBaseUrl: '',
      runtimeKey: 'local',
    });
  });
});
