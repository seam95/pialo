import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { guardServerHosts, isRebindSafeHost } from './host-guard.js';

describe('isRebindSafeHost', () => {
  it('accepts names a public website cannot point at this machine', () => {
    for (const host of [
      undefined,
      'localhost:3000',
      '127.0.0.1:3000',
      '[::1]:3000',
      '192.168.1.20',
      'app.localhost',
      'mybox.local',
      'pialo:3000',
      'nas.home.arpa',
      'LOCALHOST.',
    ]) {
      expect(isRebindSafeHost(host), String(host)).toBe(true);
    }
  });

  it('refuses public names unless explicitly trusted', () => {
    expect(isRebindSafeHost('evil.example:3000')).toBe(false);
    expect(isRebindSafeHost('localhost.evil.example')).toBe(false);
    expect(isRebindSafeHost('pialo.corp.example')).toBe(false);
    expect(isRebindSafeHost('pialo.corp.example:3000', new Set(['pialo.corp.example']))).toBe(true);
    expect(isRebindSafeHost('demo.trycloudflare.com', new Set(), 'demo.trycloudflare.com')).toBe(true);
  });
});

describe('guardServerHosts', () => {
  let server;
  afterEach(() => new Promise((resolve) => (server ? server.close(() => resolve()) : resolve())));

  const start = async ({ active, getExtraTrustedHostname = () => null }) => {
    let upgradeReached = 0;
    server = http.createServer((_req, res) => res.end('ok'));
    server.on('upgrade', (_req, socket) => {
      upgradeReached += 1;
      socket.write('HTTP/1.1 101 Switching Protocols\r\n\r\n');
      socket.destroy();
    });
    guardServerHosts(server, {
      isActive: () => active,
      trustedHostnames: new Set(['pialo.corp.example']),
      getExtraTrustedHostname,
      rejectUpgrade: (socket, statusCode) => {
        socket.write(`HTTP/1.1 ${statusCode} Forbidden\r\nConnection: close\r\n\r\n`);
        socket.destroy();
      },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { port: server.address().port, getUpgradeReached: () => upgradeReached };
  };

  const statusFor = (port, host) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });

  const upgradeStatusFor = (port, host) => new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(
        `GET /api/terminal/ws HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    let data = '';
    socket.on('data', (chunk) => { data += chunk.toString('utf8'); });
    socket.on('close', () => {
      const match = data.match(/^HTTP\/1\.1 (\d{3})/);
      resolve(match ? Number(match[1]) : null);
    });
    socket.on('error', reject);
  });

  it('refuses a rebinding host on HTTP and WebSocket upgrades without a password', async () => {
    let activeTunnelHost = null;
    const { port, getUpgradeReached } = await start({
      active: true,
      getExtraTrustedHostname: () => activeTunnelHost,
    });

    expect(await statusFor(port, `evil.example:${port}`)).toBe(403);
    expect(await upgradeStatusFor(port, `evil.example:${port}`)).toBe(403);
    expect(getUpgradeReached()).toBe(0);

    expect(await statusFor(port, `localhost:${port}`)).toBe(200);
    expect(await statusFor(port, 'pialo.corp.example')).toBe(200);
    expect(await upgradeStatusFor(port, `localhost:${port}`)).toBe(101);
    expect(getUpgradeReached()).toBe(1);

    activeTunnelHost = 'demo.trycloudflare.com';
    expect(await statusFor(port, 'demo.trycloudflare.com')).toBe(200);
    activeTunnelHost = null;
    expect(await statusFor(port, 'demo.trycloudflare.com')).toBe(403);
  });

  it('leaves every host to the password check when a password is set', async () => {
    const { port } = await start({ active: false });
    expect(await statusFor(port, `evil.example:${port}`)).toBe(200);
    expect(await upgradeStatusFor(port, `evil.example:${port}`)).toBe(101);
  });
});
