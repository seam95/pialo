import { describe, expect, test } from 'bun:test';

const windowTarget = new EventTarget();
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: Object.assign(windowTarget, { location: { origin: 'pialo-ui://app' } }),
});

const { getRuntimeBearerTokenSync } = await import('@/lib/runtime-auth');
const { switchRuntimeEndpoint } = await import('@/lib/runtime-switch');
const { installRenewedClientTokenAdoption } = await import('./desktopClientToken');

const renew = (apiBaseUrl: string, clientToken: string) => {
  window.dispatchEvent(new CustomEvent('pialo:client-token-renewed', { detail: { apiBaseUrl, clientToken } }));
};

describe('a token another window of this app renewed', () => {
  test('replaces the revoked token only for the server this window is on', () => {
    switchRuntimeEndpoint({ apiBaseUrl: 'https://host-a.example/', clientToken: 'revoked-token', runtimeKey: 'host:a' });
    installRenewedClientTokenAdoption();

    renew('https://host-b.example', 'other-server-token');
    expect(getRuntimeBearerTokenSync()).toBe('revoked-token');

    renew('https://host-a.example', 'renewed-token');
    expect(getRuntimeBearerTokenSync()).toBe('renewed-token');
  });

  test('does not match different path-prefix hosts behind the same reverse-proxy origin', () => {
    switchRuntimeEndpoint({ apiBaseUrl: 'https://proxy.example/a', clientToken: 'token-a', runtimeKey: 'host:proxy-a' });
    installRenewedClientTokenAdoption();

    renew('https://proxy.example/b', 'token-b');
    expect(getRuntimeBearerTokenSync()).toBe('token-a');

    renew('https://proxy.example/a/', 'token-a-renewed');
    expect(getRuntimeBearerTokenSync()).toBe('token-a-renewed');
  });
});
