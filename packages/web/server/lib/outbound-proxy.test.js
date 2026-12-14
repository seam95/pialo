import { describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';

import { applyOutboundProxyFromEnv, createProxyWebSocket, createWebSocketProxyAgent, resolveOutboundProxyEnv, resolveWebSocketProxy } from './outbound-proxy.js';

describe('resolveOutboundProxyEnv', () => {
  it('is null without a proxy', () => {
    expect(resolveOutboundProxyEnv({ NO_PROXY: 'internal.example' })).toBeNull();
  });

  it('reads either case and always bypasses loopback', () => {
    expect(resolveOutboundProxyEnv({ https_proxy: 'http://proxy:7897', no_proxy: 'corp.example, 127.0.0.1' })).toEqual({
      HTTPS_PROXY: 'http://proxy:7897',
      NO_PROXY: 'corp.example,127.0.0.1,localhost,::1',
    });
  });
});

describe('applyOutboundProxyFromEnv', () => {
  it('leaves the process alone without a proxy', () => {
    const setGlobalProxyFromEnv = vi.fn();
    expect(applyOutboundProxyFromEnv({ env: {}, httpModule: { setGlobalProxyFromEnv } })).toBe(false);
    expect(setGlobalProxyFromEnv).not.toHaveBeenCalled();
  });

  it('writes the loopback bypass back for clients that read the environment', () => {
    const env = { HTTP_PROXY: 'http://proxy:3128' };
    const setGlobalProxyFromEnv = vi.fn();
    expect(applyOutboundProxyFromEnv({ env, httpModule: { setGlobalProxyFromEnv } })).toBe(true);
    expect(env.NO_PROXY).toBe('localhost,127.0.0.1,::1');
    expect(env.no_proxy).toBe('localhost,127.0.0.1,::1');
    expect(setGlobalProxyFromEnv).toHaveBeenCalledWith({ HTTP_PROXY: 'http://proxy:3128', NO_PROXY: 'localhost,127.0.0.1,::1' });
  });

  it('sends fetch through the proxy and keeps loopback direct in a real Node process', () => {
    const moduleUrl = new URL('./outbound-proxy.js', import.meta.url).href;
    const result = spawnSync('node', ['--import', new URL('../../scripts/register-server-sources.mjs', import.meta.url).href, '--input-type=module', '--eval', `
      import http from 'node:http';
      import assert from 'node:assert/strict';
      const seen = [];
      const proxy = http.createServer((req, res) => { seen.push(req.method + ' ' + req.url); res.end(); });
      proxy.on('connect', (req, socket) => { seen.push('proxy ' + req.url); socket.end('HTTP/1.1 502 Bad Gateway\\r\\n\\r\\n'); });
      const local = http.createServer((req, res) => { seen.push('direct'); res.end('ok'); });
      await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
      await new Promise((resolve) => local.listen(0, '127.0.0.1', resolve));
      const { applyOutboundProxyFromEnv } = await import(${JSON.stringify(moduleUrl)});
      assert.equal(applyOutboundProxyFromEnv({ env: { HTTPS_PROXY: 'http://127.0.0.1:' + proxy.address().port, HTTP_PROXY: 'http://127.0.0.1:' + proxy.address().port } }), true);
      // HTTPS tunnels through CONNECT on every Node version; plain HTTP became a
      // forward-proxy request in Node 26.
      await fetch('https://upstream.invalid/usage').catch(() => {});
      await fetch('http://upstream.invalid/usage').catch(() => {});
      assert.equal(await (await fetch('http://127.0.0.1:' + local.address().port + '/')).text(), 'ok');
      assert.equal(seen.length, 3);
      assert.equal(seen[0], 'proxy upstream.invalid:443');
      assert.ok(seen[1] === 'proxy upstream.invalid:80' || seen[1] === 'GET http://upstream.invalid/usage');
      assert.equal(seen[2], 'direct');
      process.exit(0);
    `], { encoding: 'utf8', timeout: 15_000, windowsHide: true });
    expect(result.status, result.stderr).toBe(0);
  });
});

describe('WebSocket proxy routing', () => {
  it('picks HTTPS_PROXY for wss and HTTP_PROXY for ws, honoring NO_PROXY', () => {
    const env = { HTTP_PROXY: 'http://proxy.local:8080', HTTPS_PROXY: 'http://secure-proxy.local:8443', NO_PROXY: 'internal.example' };
    expect(resolveWebSocketProxy('wss://relay.example/ws', env)?.proxyUrl).toBe('http://secure-proxy.local:8443');
    expect(resolveWebSocketProxy('ws://relay.example/ws', env)?.proxyUrl).toBe('http://proxy.local:8080');
    expect(resolveWebSocketProxy('wss://internal.example/ws', env)).toBeNull();
    expect(resolveWebSocketProxy('wss://relay.example/ws', {})).toBeNull();
  });

  it('dials through the proxy agent only when a proxy applies', () => {
    const created = [];
    class FakeSocket {
      constructor(url, options) {
        created.push({ url, options });
      }
    }
    const env = { HTTPS_PROXY: 'http://proxy.local:3128' };

    createProxyWebSocket('wss://relay.example/ws', FakeSocket, env);
    createProxyWebSocket('ws://localhost:3000/ws', FakeSocket, env);
    createProxyWebSocket('wss://relay.example/ws', FakeSocket, {});

    expect(created).toHaveLength(3);
    expect(created[0].options.agent).toBeTruthy();
    expect(created[1].options).toBeUndefined();
    expect(created[2].options?.agent ?? null).toBeNull();
  });

  it('bypasses bracketed IPv6 loopback and handles schemeless proxy URLs without throwing', () => {
    expect(resolveWebSocketProxy('ws://[::1]:8787/ws', { HTTP_PROXY: 'http://proxy.local:8080' })).toBeNull();
    expect(createWebSocketProxyAgent('wss://relay.example/ws', { HTTPS_PROXY: 'proxy.local:8443' })).toBeNull();
  });

  it.each([
    ['wss://[fd00::1]:8443/ws', '[fd00::1]:8443', true],
    ['wss://[fd00::1]:8443/ws', '[fd00::1]:9443', false],
    ['wss://[fd00::1]:8443/ws', 'fd00::1:8443', false],
    ['wss://[fd00::1]:8443/ws', '[FD00:0:0::1]:8443', true],
    ['wss://[fd00::1]:8443/ws', 'fd00:0000:0000:0000:0000:0000:0000:0001', true],
    ['wss://[fd00::1]:8443/ws', '[fd00::2]:8443', false],
    ['wss://[fd00::1]:8443/ws', 'fe80::1%en0,[fd00::1]:8443', true],
    ['wss://[fd00::1]:8443/ws', '[fe80::1%en0]:8443,fd00::1', true],
    ['wss://relay.example.com/ws', 'fe80::1%en0', false],
    ['wss://sub.internal.example:8443/ws', '*.internal.example:8443', true],
    ['wss://sub.internal.example:9443/ws', '*.internal.example:8443', false],
    ['wss://10.0.0.5:443/ws', '10.0.0.1-10.0.0.10', true],
    ['wss://10.0.0.20:443/ws', '10.0.0.1-10.0.0.10', false],
  ])('matches NO_PROXY host, port, canonical IPv6, and skips scoped IPv6 (%s against %s => %s)', (targetUrl, noProxy, bypassed) => {
    const result = resolveWebSocketProxy(targetUrl, {
      HTTPS_PROXY: 'http://proxy.local:8080',
      NO_PROXY: noProxy,
    });
    expect(result === null).toBe(bypassed);
  });

  it('uses https transport and Proxy-Authorization for authenticated HTTPS proxies', async () => {
    const https = await import('node:https');
    const spy = vi.spyOn(https.default, 'request').mockImplementation((options, _cb) => {
      expect(options.host).toBe('secure-proxy.local');
      expect(options.port).toBe('8443');
      expect(options.headers['proxy-authorization']).toBe(`Basic ${Buffer.from('alice:s3cr3t').toString('base64')}`);
      const fakeReq = {
        once: (event, handler) => {
          if (event === 'error') queueMicrotask(() => handler(new Error('stopped')));
          return fakeReq;
        },
        end: () => {},
      };
      return fakeReq;
    });
    try {
      const agent = createWebSocketProxyAgent('wss://relay.example/ws', {
        HTTPS_PROXY: 'https://alice:s3cr3t@secure-proxy.local:8443',
      });
      await new Promise((resolve) => {
        agent.createConnection({}, () => resolve());
      });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('falls back cleanly on malformed percent-encoded credentials, unshifts connect head, and omits IP servername', async () => {
    expect(createWebSocketProxyAgent('wss://relay.example/ws', {
      HTTPS_PROXY: 'http://user%ZZ:pass@proxy.local:8080',
    })).toBeNull();

    const http = await import('node:http');
    const tls = await import('node:tls');
    const fakeSocket = {
      unshift: vi.fn(),
      destroy: vi.fn(),
    };
    const headBuffer = Buffer.from('buffered-tls-bytes');
    const reqSpy = vi.spyOn(http.default, 'request').mockImplementation((_opts) => {
      const fakeReq = {
        once: (event, handler) => {
          if (event === 'connect') queueMicrotask(() => handler({ statusCode: 200 }, fakeSocket, headBuffer));
          return fakeReq;
        },
        end: () => {},
      };
      return fakeReq;
    });
    const tlsSpy = vi.spyOn(tls.default, 'connect').mockImplementation((opts) => ({ opts }));
    try {
      const agent = createWebSocketProxyAgent('wss://127.0.0.2:9443/ws', {
        HTTPS_PROXY: 'http://proxy.local:8080',
      });
      const connected = await new Promise((resolve, reject) => {
        agent.createConnection({}, (err, sock) => (err ? reject(err) : resolve(sock)));
      });
      expect(fakeSocket.unshift).toHaveBeenCalledWith(headBuffer);
      expect(tlsSpy).toHaveBeenCalledWith({ socket: fakeSocket });
      expect(connected.opts.servername).toBeUndefined();
    } finally {
      reqSpy.mockRestore();
      tlsSpy.mockRestore();
    }
  });
});
