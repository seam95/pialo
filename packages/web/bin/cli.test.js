import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createServer } from 'http';
import net from 'net';
import { spawn } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

import { isModuleCliExecution, normalizeCliEntryPath } from './cli-entry.js';
import { INJECTED_ENV_KEY, assignInjectedEnv } from '../server/lib/injected-env.js';
import { inspectTunnelAttachability } from './lib/cli-lifecycle.js';
import { startupCommand } from './lib/commands-startup.js';
import { getLogFilePath } from './lib/cli-paths.js';
import { isProcessRunning } from './lib/cli-process.js';
import { resolveTargetPort } from './lib/cli-api-target.js';
import { DEFAULT_TUNNEL_PROVIDER_CAPABILITIES } from './lib/cli-tunnel-capabilities.js';
import {
  TUNNEL_PROVIDER_CLOUDFLARE,
  TUNNEL_PROVIDER_NGROK,
  TUNNEL_PROVIDER_TAILSCALE,
} from '../server/lib/tunnels/types.js';
import {
  assertAuthenticatedNetworkExposure,
  commands,
  discoverPialoInstanceOnPort,
  discoverLifecycleInstances,
  discoverRunningInstances,
  discoverUnconfirmedRegistryInstanceOnPort,
  ensureTunnelProfilesMigrated,
  EXIT_CODE,
  generateUiPassword,
  getInstanceFilePath,
  getPidFilePath,
  isPialoCmdline,
  isPialoProcessRunning,
  parseArgs,
  resolveServeHost,
  resolveServeUiPassword,
} from './cli.js';
import { buildWindowsStartupTaskCommand } from './lib/cli-startup.js';

async function withTempPialoDataDir(fn) {
  const previous = process.env.PIALO_DATA_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-cli-test-'));
  process.env.PIALO_DATA_DIR = dir;
  try {
    return await fn(dir);
  } finally {
    if (typeof previous === 'string') {
      process.env.PIALO_DATA_DIR = previous;
    } else {
      delete process.env.PIALO_DATA_DIR;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function createMockJsonResponse(body, ok = true) {
  return {
    ok,
    json: async () => body,
  };
}

async function captureStdout(fn) {
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk, encoding, callback) => {
    output += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    if (typeof encoding === 'function') encoding();
    if (typeof callback === 'function') callback();
    return true;
  };
  try {
    await fn();
    return output;
  } finally {
    process.stdout.write = originalWrite;
  }
}

async function startMockPialoServer(options = {}) {
  const runtime = options.runtime || 'web';
  const pid = Number.isFinite(options.pid) ? options.pid : null;
  let shutdownRequested = false;
  let closed = false;
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/system/info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ runtime, pid }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/system/shutdown') {
      shutdownRequested = true;
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ ok: true }));
      try {
        server.close(() => {
          closed = true;
        });
      } catch {
        closed = true;
      }
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    get shutdownRequested() {
      return shutdownRequested;
    },
    close: async () => {
      if (closed || !server.listening) return;
      await new Promise((resolve) => {
        try {
          server.close(() => {
            closed = true;
            resolve();
          });
        } catch {
          closed = true;
          resolve();
        }
      });
    },
  };
}

async function allocateLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForTcpPort(port, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const connected = await new Promise((resolve) => {
      const socket = net.createConnection({ port, host: '127.0.0.1' });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        socket.destroy();
        resolve(false);
      });
      socket.setTimeout(250, () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (connected) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

function spawnPialoLikeIdleProcess() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'pialo-idle'], { stdio: 'ignore' });
}

function spawnPialoLikeHungServer(port) {
  const script = `
    const net = require('net');
    const sockets = new Set();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    server.listen(${port}, '127.0.0.1');
    setInterval(() => {}, 1000);
  `;
  return spawn(process.execPath, ['-e', script, 'pialo-hung-server'], { stdio: 'ignore' });
}

describe('cli args', () => {
  it('loads fallback tunnel provider capabilities for CLI startup', () => {
    expect(DEFAULT_TUNNEL_PROVIDER_CAPABILITIES.map((provider) => provider.provider)).toEqual([
      TUNNEL_PROVIDER_CLOUDFLARE,
      TUNNEL_PROVIDER_NGROK,
      TUNNEL_PROVIDER_TAILSCALE,
    ]);
  });

  it('parses --https-port as a number and refuses anything else', () => {
    expect(parseArgs(['tunnel', 'start', '--https-port', '8443']).options.httpsPort).toBe(8443);
    expect(() => parseArgs(['tunnel', 'start', '--https-port', 'abc'])).toThrow('Missing or invalid value for --https-port.');
  });

  it('accepts legacy daemon flags as no-ops', () => {
    expect(parseArgs(['serve', '--daemon']).removedFlagErrors).toEqual([]);
    expect(parseArgs(['serve', '-d']).removedFlagErrors).toEqual([]);
  });

  it('rejects a flag that only another command reads', () => {
    expect(parseArgs(['serve', '--daily', '09:30']).removedFlagErrors).toEqual([
      'Unknown option for serve: --daily (used by: schedule)',
    ]);
    expect(parseArgs(['--port', '8080', '--lines', '5']).removedFlagErrors).toEqual([
      'Unknown option for serve: --lines (used by: logs)',
    ]);
    expect(parseArgs(['status', '--token', 'x']).removedFlagErrors).toEqual([
      'Unknown option for status: --token (used by: tunnel)',
    ]);
  });

  it('accepts command-owned flags on their own commands and global flags anywhere', () => {
    expect(parseArgs(['schedule', 'create', '--daily', '09:30', '--prompt', 'hi', '--project', 'p']).removedFlagErrors).toEqual([]);
    expect(parseArgs(['session', 'send', '--session', 's', '--message', 'hi', '--wait', '--timeout', '30']).removedFlagErrors).toEqual([]);
    expect(parseArgs(['tunnel', 'start', '--provider', 'cloudflare', '--mode', 'quick', '--dry-run']).removedFlagErrors).toEqual([]);
    expect(parseArgs(['logs', '--lines', '20', '--no-follow']).removedFlagErrors).toEqual([]);
    expect(parseArgs(['--port', '8080']).command).toBe('serve');
    expect(parseArgs(['serve', '--hostname', 'h', '--port', '3000', '--json', '--quiet']).removedFlagErrors).toEqual([]);
  });

  it('parses explicit connect-url server overrides', () => {
    const parsed = parseArgs(['connect-url', '--server', 'https://pialo.example.com', '--port', '3002']);

    expect(parsed.command).toBe('connect-url');
    expect(parsed.options.server).toBe('https://pialo.example.com');
    expect(parsed.options.port).toBe(3002);
  });

  it('parses connect-url server-url alias', () => {
    const parsed = parseArgs(['connect-url', '--server-url=http://homebridge:3002']);

    expect(parsed.options.server).toBe('http://homebridge:3002');
  });

  it('parses connect-url --relay flag', () => {
    const parsed = parseArgs(['connect-url', '--relay', '--name', 'My laptop']);

    expect(parsed.command).toBe('connect-url');
    expect(parsed.options.relay).toBe(true);
    expect(parsed.options.name).toBe('My laptop');
  });

  it('parses connect-url api-only help', () => {
    const parsed = parseArgs(['connect-url', '--api-only', '--help']);

    expect(parsed.command).toBe('connect-url');
    expect(parsed.options.apiOnly).toBe(true);
    expect(parsed.helpRequested).toBe(true);
  });

  it('parses startup api-only option', () => {
    const parsed = parseArgs(['startup', 'enable', '--api-only', '--port', '3002']);

    expect(parsed.command).toBe('startup');
    expect(parsed.startupAction).toBe('enable');
    expect(parsed.options.apiOnly).toBe(true);
    expect(parsed.options.port).toBe(3002);
  });

  it('parses tunnel auto-start server options', () => {
    const parsed = parseArgs(['tunnel', 'start', '--port', '3002', '--api-only', '--lan', '--ui-password', 'secret']);

    expect(parsed.command).toBe('tunnel');
    expect(parsed.subcommand).toBe('start');
    expect(parsed.options.port).toBe(3002);
    expect(parsed.options.apiOnly).toBe(true);
    expect(parsed.options.host).toBe('0.0.0.0');
    expect(parsed.options.uiPassword).toBe('secret');
  });

  it('maps --lan to wildcard bind host', () => {
    const parsed = parseArgs(['serve', '--lan', '--port', '3002']);

    expect(parsed.options.host).toBe('0.0.0.0');
    expect(parsed.options.lan).toBe(true);
  });

  it('supports --hostname as top-level bind alias', () => {
    const parsed = parseArgs(['serve', '--hostname', '0.0.0.0']);

    expect(parsed.options.host).toBe('0.0.0.0');
  });

  it('keeps --hostname for tunnel commands', () => {
    const parsed = parseArgs(['tunnel', 'start', '--hostname', 'app.example.com']);

    expect(parsed.options.hostname).toBe('app.example.com');
    expect(parsed.options.host).toBeUndefined();
  });
});

describe('cli API target resolution', () => {
  it('uses an explicit port without discovery', async () => {
    await expect(resolveTargetPort(
      { explicitPort: true, port: 4567 },
      {
        discoverDesktopInstance: async () => { throw new Error('should not discover desktop'); },
        discoverLifecycleInstances: async () => { throw new Error('should not discover lifecycle'); },
      },
    )).resolves.toBe(4567);
  });

  it('prefers a desktop instance when no port is explicit', async () => {
    await expect(resolveTargetPort({}, {
      discoverDesktopInstance: async () => ({ port: 4500 }),
      discoverLifecycleInstances: async () => [{ port: 3001 }],
      isServerHealthReady: async () => false,
    })).resolves.toBe(4500);
  });

  it('uses the only discovered lifecycle instance', async () => {
    await expect(resolveTargetPort({}, {
      discoverDesktopInstance: async () => null,
      discoverLifecycleInstances: async () => [{ port: 3002 }],
      isServerHealthReady: async () => false,
    })).resolves.toBe(3002);
  });

  it('uses healthy default port when discovery finds no instances', async () => {
    await expect(resolveTargetPort({}, {
      discoverDesktopInstance: async () => null,
      discoverLifecycleInstances: async () => [],
      isServerHealthReady: async (port) => port === 3100,
    })).resolves.toBe(3100);
  });

  it('fails when multiple non-default instances are running', async () => {
    await expect(resolveTargetPort({}, {
      discoverDesktopInstance: async () => null,
      discoverLifecycleInstances: async () => [{ port: 3001 }, { port: 3002 }],
      isServerHealthReady: async () => false,
    })).rejects.toThrow('Multiple Pialo instances are running');
  });
});

describe('network-exposed auth validation', () => {
  it('allows loopback without a UI password', () => {
    expect(() => assertAuthenticatedNetworkExposure({ host: '127.0.0.1' })).not.toThrow();
    expect(() => assertAuthenticatedNetworkExposure({ host: 'localhost' })).not.toThrow();
    expect(() => assertAuthenticatedNetworkExposure({ host: '::1' })).not.toThrow();
  });

  it('requires a UI password for LAN and wildcard bind hosts', () => {
    expect(() => assertAuthenticatedNetworkExposure({ host: '0.0.0.0' })).toThrow(/refuses to bind/);
    expect(() => assertAuthenticatedNetworkExposure({ host: '192.168.1.10' })).toThrow(/refuses to bind/);
  });

  it('allows network-exposed bind hosts with a UI password', () => {
    expect(() => assertAuthenticatedNetworkExposure({ host: '0.0.0.0', uiPassword: 'secret' })).not.toThrow();
  });

  it('allows explicit unsafe LAN override from process env only', () => {
    const previous = process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN;
    process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN = 'true';
    try {
      expect(() => assertAuthenticatedNetworkExposure({ host: '0.0.0.0' })).not.toThrow();
    } finally {
      if (typeof previous === 'string') {
        process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN = previous;
      } else {
        delete process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN;
      }
    }
  });
});

describe('serve UI password resolution', () => {
  it('keeps a configured password untouched', () => {
    expect(resolveServeUiPassword({ uiPassword: 'secret', explicitUiPassword: true }))
      .toEqual({ password: 'secret', generated: false });
  });

  it('generates a password for an explicit --ui-password flag without a value', () => {
    const resolved = resolveServeUiPassword({ uiPassword: '', explicitUiPassword: true });
    expect(resolved.generated).toBe(true);
    expect(typeof resolved.password).toBe('string');
    expect(resolved.password.length).toBe(16);
  });

  it('does not generate a password when the flag is absent', () => {
    expect(resolveServeUiPassword({ uiPassword: undefined, explicitUiPassword: false }))
      .toEqual({ password: undefined, generated: false });
  });

  it('generates passwords from an ambiguity-free charset', () => {
    const resolved = resolveServeUiPassword({ uiPassword: '', explicitUiPassword: true });
    expect(resolved.password).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    expect(resolved.password).not.toMatch(/[0O1Il]/);
  });

  it('generates distinct passwords on repeated calls', () => {
    const a = generateUiPassword();
    const b = generateUiPassword();
    expect(a).not.toBe(b);
  });

  it('parses --ui-password without a value as explicit but empty', () => {
    const parsed = parseArgs(['serve', '--ui-password']);
    expect(parsed.options.explicitUiPassword).toBe(true);
    expect(parsed.options.uiPassword).toBe('');
  });
});

describe('serve host resolution', () => {
  it('uses PIALO_HOST when --host is not provided', () => {
    const previous = { PIALO_HOST: process.env.PIALO_HOST, [INJECTED_ENV_KEY]: process.env[INJECTED_ENV_KEY] };
    delete process.env[INJECTED_ENV_KEY];
    process.env.PIALO_HOST = '192.0.2.20';
    try {
      expect(resolveServeHost(undefined)).toBe('192.0.2.20');
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('ignores an PIALO_HOST that Pialo put into the shell', () => {
    const previous = { PIALO_HOST: process.env.PIALO_HOST, [INJECTED_ENV_KEY]: process.env[INJECTED_ENV_KEY] };
    delete process.env[INJECTED_ENV_KEY];
    delete process.env.PIALO_HOST;
    assignInjectedEnv(process.env, { PIALO_HOST: '0.0.0.0' });
    try {
      expect(resolveServeHost(undefined)).toBe('127.0.0.1');
      expect(resolveServeHost('192.0.2.21')).toBe('192.0.2.21');
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('prefers explicit --host over PIALO_HOST', () => {
    const previous = process.env.PIALO_HOST;
    process.env.PIALO_HOST = '192.0.2.20';
    try {
      expect(resolveServeHost('192.0.2.21')).toBe('192.0.2.21');
    } finally {
      if (typeof previous === 'string') {
        process.env.PIALO_HOST = previous;
      } else {
        delete process.env.PIALO_HOST;
      }
    }
  });
});

describe('compatibility exports', () => {
  it('allows tunnel profile migration before command options are initialized', async () => {
    await withTempPialoDataDir(async () => {
      const store = ensureTunnelProfilesMigrated();

      expect(store).toEqual({ version: 1, profiles: [] });
    });
  });

  it('includes ngrok in fallback tunnel providers when no server is reachable', async () => {
    await withTempPialoDataDir(async () => {
      const port = await allocateLoopbackPort();
      const output = await captureStdout(async () => {
        await commands.tunnel({ json: true, explicitPort: true, port }, 'providers');
      });

      const body = JSON.parse(output);
      expect(body.source).toBe('fallback');
      expect(body.providers.map((entry) => entry.provider)).toContain('ngrok');
    });
  });

  it('supports ngrok quick dry-run with an explicit port', async () => {
    await withTempPialoDataDir(async () => {
      const output = await captureStdout(async () => {
        await commands.tunnel({
          json: true,
          dryRun: true,
          explicitPort: true,
          port: 3003,
          provider: 'ngrok',
          mode: 'quick',
        }, 'start');
      });

      const body = JSON.parse(output);
      expect(body).toEqual(expect.objectContaining({
        ok: true,
        dryRun: true,
        provider: 'ngrok',
        mode: 'quick',
      }));
    });
  });

  it('starts Tailscale in its own first mode, Serve, when no mode is given', async () => {
    await withTempPialoDataDir(async () => {
      const output = await captureStdout(async () => {
        await commands.tunnel({
          json: true,
          dryRun: true,
          explicitPort: true,
          port: 3003,
          provider: 'tailscale',
          httpsPort: 8443,
        }, 'start');
      });

      expect(JSON.parse(output)).toEqual(expect.objectContaining({
        provider: 'tailscale',
        mode: 'serve',
        httpsPort: 8443,
      }));
    });
  });
});

describe('cli entry detection', () => {
  const modulePath = '/tmp/pialo/bin/cli.js';
  const moduleUrl = pathToFileURL(modulePath).href;

  it('resolves symlinked entry paths before comparing', () => {
    const symlinkPath = '/usr/local/bin/pialo';
    const realpath = (filePath) => {
      if (filePath === path.resolve(symlinkPath)) {
        return modulePath;
      }
      return filePath;
    };

    expect(isModuleCliExecution(symlinkPath, moduleUrl, realpath)).toBe(true);
  });

  it('falls back to resolved paths when realpath fails', () => {
    const realpath = () => {
      throw new Error('realpath unavailable');
    };

    expect(isModuleCliExecution(modulePath, moduleUrl, realpath)).toBe(true);
  });

  it('returns false for non-matching entry path', () => {
    expect(isModuleCliExecution('/tmp/other-cli.js', moduleUrl)).toBe(false);
  });

  it('returns false for empty entry path', () => {
    expect(isModuleCliExecution('', moduleUrl)).toBe(false);
  });

  it('returns false when module url is not provided', () => {
    expect(isModuleCliExecution(modulePath)).toBe(false);
  });

  it('accepts wrapper binary name fallback when requested', () => {
    const wrapperPath = '/home/user/.local/bin/pialo';
    expect(isModuleCliExecution(wrapperPath, moduleUrl, undefined, 'pialo')).toBe(true);
  });

  it('normalizes direct paths when realpath fails', () => {
    const unresolvedPath = './packages/web/bin/cli.js';
    const realpath = () => {
      throw new Error('no symlink resolution');
    };

    expect(normalizeCliEntryPath(unresolvedPath, realpath)).toBe(path.resolve(unresolvedPath));
  });
});

describe('isPialoCmdline', () => {
  it('accepts Pialo CLI and daemon cmdlines', () => {
    expect(isPialoCmdline('node /x/@pialo/web/bin/cli.js serve')).toBe(true);
    expect(isPialoCmdline('node /x/@pialo/web/server/index.js --port 9090')).toBe(true);
    expect(isPialoCmdline('bun /home/u/projects/pialo/packages/web/server/index.js --port 3001')).toBe(true);
  });

  it('rejects recycled and unrelated processes (issue #1721)', () => {
    expect(isPialoCmdline('node /home/herjarsa/npm-global/bin/agentmemory')).toBe(false);
    expect(isPialoCmdline('node /usr/lib/node_modules/npm/bin/npm-cli.js install')).toBe(false);
    expect(isPialoCmdline('')).toBe(false);
    expect(isPialoCmdline(null)).toBe(false);
  });
});

describe('isPialoProcessRunning', () => {
  it('returns false for a dead PID', () => {
    expect(isPialoProcessRunning(2147483646)).toBe(false);
  });

  // Identity verification is available on Linux (/proc) and macOS (ps); on those
  // platforms a live but unrelated process (a recycled stale PID) must read as
  // not-running so it can't trip the "already running" guard (issue #1721).
  it.skipIf(process.platform !== 'linux' && process.platform !== 'darwin')(
    'returns false for a live non-Pialo PID',
    async () => {
      const child = spawn('sleep', ['30'], { stdio: 'ignore' });
      try {
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(isPialoProcessRunning(child.pid)).toBe(false);
      } finally {
        child.kill('SIGKILL');
      }
    }
  );
});

describe('lifecycle instance discovery', () => {
  it('does not attribute a desktop runtime response to a different explicit port', async () => {
    await withTempPialoDataDir(async (dir) => {
      fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ desktopLocalPort: 57123 }, null, 2));

      const instance = await discoverPialoInstanceOnPort(3003, {
        fetchImpl: async () => createMockJsonResponse({ runtime: 'desktop', pid: 934 }),
      });

      expect(instance).toBeNull();
    });
  });

  it('attributes a desktop runtime response to its configured desktop port', async () => {
    await withTempPialoDataDir(async (dir) => {
      fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ desktopLocalPort: 57123 }, null, 2));

      const instance = await discoverPialoInstanceOnPort(57123, {
        fetchImpl: async () => createMockJsonResponse({ runtime: 'desktop', pid: 934 }),
      });

      expect(instance).toEqual(expect.objectContaining({
        port: 57123,
        pid: 934,
        runtime: 'desktop',
      }));
    });
  });

  it('does not mark tunnel attachability as desktop for a different explicit port', async () => {
    await withTempPialoDataDir(async (dir) => {
      fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ desktopLocalPort: 57123 }, null, 2));
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => createMockJsonResponse({ runtime: 'desktop', pid: 934 });
      try {
        const attachability = await inspectTunnelAttachability(3004, { requireHealthy: false });

        expect(attachability.reason).not.toBe('desktop');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  it('keeps pid and instance files when live port probe confirms a cmdline mismatch', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45123;
      const pid = 12345;
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      fs.writeFileSync(pidFile, String(pid));
      fs.writeFileSync(instanceFile, JSON.stringify({ port, launchMode: 'daemon', startedAt: 123 }, null, 2));

      const instances = await discoverRunningInstances({
        fetchImpl: async () => createMockJsonResponse({ runtime: 'web', pid }),
        getPialoProcessState: () => 'mismatched',
      });

      expect(instances).toEqual([
        expect.objectContaining({ port, pid, runtime: 'web', source: 'registry+probe' }),
      ]);
      expect(fs.existsSync(pidFile)).toBe(true);
      expect(fs.existsSync(instanceFile)).toBe(true);
    });
  });

  it('removes stale pid and instance files when a cmdline mismatch is not confirmed by live probe', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45124;
      const pid = 12346;
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      fs.writeFileSync(pidFile, String(pid));
      fs.writeFileSync(instanceFile, JSON.stringify({ port, launchMode: 'daemon' }, null, 2));

      const instances = await discoverRunningInstances({
        fetchImpl: async () => createMockJsonResponse(null, false),
        getPialoProcessState: () => 'mismatched',
      });

      expect(instances).toEqual([]);
      expect(fs.existsSync(pidFile)).toBe(false);
      expect(fs.existsSync(instanceFile)).toBe(false);
    });
  });

  it('preserves matched pid and instance files when the recorded port probe is inconclusive', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45126;
      const pid = 12347;
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      fs.writeFileSync(pidFile, String(pid));
      fs.writeFileSync(instanceFile, JSON.stringify({ port, launchMode: 'daemon' }, null, 2));

      const instances = await discoverRunningInstances({
        fetchImpl: async () => createMockJsonResponse(null, false),
        getPialoProcessState: () => 'matched',
      });

      expect(instances).toEqual([]);
      expect(fs.existsSync(pidFile)).toBe(true);
      expect(fs.existsSync(instanceFile)).toBe(true);
    });
  });

  it('preserves unknown-identity pid and instance files when the recorded port probe is inconclusive', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45129;
      const pid = 12350;
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      fs.writeFileSync(pidFile, String(pid));
      fs.writeFileSync(instanceFile, JSON.stringify({ port, launchMode: 'daemon' }, null, 2));

      const instances = await discoverRunningInstances({
        fetchImpl: async () => createMockJsonResponse(null, false),
        getPialoProcessState: () => 'unknown',
      });

      expect(instances).toEqual([]);
      expect(fs.existsSync(pidFile)).toBe(true);
      expect(fs.existsSync(instanceFile)).toBe(true);
    });
  });

  it('uses the live system-info pid instead of a stale Pialo-looking pid-file pid', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45127;
      const stalePid = 12348;
      const livePid = 54321;
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      fs.writeFileSync(pidFile, String(stalePid));
      fs.writeFileSync(instanceFile, JSON.stringify({ port, launchMode: 'daemon' }, null, 2));

      const instances = await discoverRunningInstances({
        fetchImpl: async () => createMockJsonResponse({ runtime: 'web', pid: livePid }),
        getPialoProcessState: () => 'matched',
      });

      expect(instances).toEqual([
        expect.objectContaining({ port, pid: livePid, runtime: 'web', source: 'registry+probe' }),
      ]);
    });
  });

  it('uses the explicit host when probing a pid-file entry without a stored host', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45128;
      const pid = 12349;
      const host = '192.0.2.10';
      const urls = [];
      fs.writeFileSync(await getPidFilePath(port), String(pid));
      fs.writeFileSync(await getInstanceFilePath(port), JSON.stringify({ port, launchMode: 'daemon' }, null, 2));

      const instances = await discoverLifecycleInstances(
        { explicitPort: true, port, host },
        {
          fetchImpl: async (url) => {
            urls.push(String(url));
            return createMockJsonResponse({ runtime: 'web', pid });
          },
          getPialoProcessState: () => 'matched',
        },
      );

      expect(instances).toEqual([
        expect.objectContaining({ port, pid, runtime: 'web', source: 'registry+probe' }),
      ]);
      expect(new URL(urls[0]).hostname).toBe(host);
    });
  });

  it('tries loopback before treating an explicit-host pid-file probe as inconclusive', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45130;
      const pid = 12351;
      const host = '192.0.2.11';
      const urls = [];
      fs.writeFileSync(await getPidFilePath(port), String(pid));
      fs.writeFileSync(await getInstanceFilePath(port), JSON.stringify({ port, launchMode: 'daemon' }, null, 2));

      const instances = await discoverLifecycleInstances(
        { explicitPort: true, port, host },
        {
          fetchImpl: async (url) => {
            urls.push(String(url));
            return new URL(String(url)).hostname === '127.0.0.1'
              ? createMockJsonResponse({ runtime: 'web', pid })
              : createMockJsonResponse(null, false);
          },
          getPialoProcessState: () => 'matched',
        },
      );

      expect(urls.map((url) => new URL(url).hostname)).toContain(host);
      expect(urls.map((url) => new URL(url).hostname)).toContain('127.0.0.1');
      expect(instances).toEqual([
        expect.objectContaining({ port, pid, runtime: 'web', source: 'registry+probe' }),
      ]);
    });
  });

  it('does not accept a fallback loopback probe with a different pid for a concrete host registry', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45131;
      const pid = 12352;
      const otherPid = 54322;
      const host = '192.0.2.12';
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      fs.writeFileSync(pidFile, String(pid));
      fs.writeFileSync(instanceFile, JSON.stringify({ port, host, launchMode: 'daemon' }, null, 2));

      const instances = await discoverLifecycleInstances(
        { explicitPort: true, port, host },
        {
          fetchImpl: async (url) => {
            return new URL(String(url)).hostname === '127.0.0.1'
              ? createMockJsonResponse({ runtime: 'web', pid: otherPid })
              : createMockJsonResponse(null, false);
          },
          getPialoProcessState: () => 'matched',
        },
      );

      expect(instances).toEqual([]);
      expect(fs.existsSync(pidFile)).toBe(true);
      expect(fs.existsSync(instanceFile)).toBe(true);
    });
  });

  it('discovers an explicit live Pialo port without a pid-file registry entry', async () => {
    await withTempPialoDataDir(async () => {
      const port = 45125;
      const instances = await discoverLifecycleInstances(
        { explicitPort: true, port },
        { fetchImpl: async () => createMockJsonResponse({ runtime: 'web', pid: null }) },
      );

      expect(instances).toEqual([
        expect.objectContaining({ port, pid: null, runtime: 'web', source: 'probe' }),
      ]);
    });
  });

  it('cleans a matched pid-file entry without stopping it when the recorded port is free', async () => {
    await withTempPialoDataDir(async () => {
      const port = await allocateLoopbackPort();
      const child = spawnPialoLikeIdleProcess();
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      try {
        await new Promise((resolve) => setTimeout(resolve, 150));
        fs.writeFileSync(pidFile, String(child.pid));
        fs.writeFileSync(instanceFile, JSON.stringify({ port, host: '127.0.0.1', launchMode: 'daemon' }, null, 2));

        const instance = await discoverUnconfirmedRegistryInstanceOnPort(port, { host: '127.0.0.1' });

        expect(instance).toBeNull();
        expect(fs.existsSync(pidFile)).toBe(false);
        expect(fs.existsSync(instanceFile)).toBe(false);
        expect(child.exitCode).toBeNull();
      } finally {
        child.kill('SIGKILL');
      }
    });
  });
});

describe('lifecycle commands with unmanaged explicit ports', () => {
  it('serve refuses to start on a live Pialo port without requiring pid files', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer();
      try {
        await expect(commands.serve({ explicitPort: true, port: server.port, quiet: true })).rejects.toThrow(
          /already running on port/
        );
      } finally {
        await server.close();
      }
    });
  });

  it('status --port reports a live unmanaged server when the registry is empty', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer();
      try {
        const output = await captureStdout(() => commands.status({ explicitPort: true, port: server.port, json: true }));
        const payload = JSON.parse(output);
        expect(payload.state).toBe('running');
        expect(payload.runningCount).toBe(1);
        expect(payload.instances).toEqual([
          expect.objectContaining({ runtime: 'unmanaged', port: server.port, pid: null }),
        ]);
      } finally {
        await server.close();
      }
    });
  });

  it('status --json reports the address a registered server was asked to bind', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer();
      const child = spawnPialoLikeIdleProcess();
      try {
        await new Promise((resolve) => setTimeout(resolve, 150));
        fs.writeFileSync(await getPidFilePath(server.port), String(child.pid));
        fs.writeFileSync(await getInstanceFilePath(server.port), JSON.stringify({ port: server.port, host: '0.0.0.0', launchMode: 'daemon' }, null, 2));

        const output = await captureStdout(() => commands.status({ json: true }));

        // The probe answers on loopback; the bind address comes from the registry.
        expect(JSON.parse(output).instances).toEqual([
          expect.objectContaining({ runtime: 'cli', port: server.port, launchMode: 'daemon', bindHost: '0.0.0.0' }),
        ]);
      } finally {
        child.kill('SIGKILL');
        await server.close();
      }
    });
  });

  it('stop --port reaches unmanaged shutdown when the registry is empty', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer();
      try {
        await commands.stop({ explicitPort: true, port: server.port, quiet: true, suppressQuietOutput: true });
        expect(server.shutdownRequested).toBe(true);
      } finally {
        await server.close();
      }
    });
  });

  it.each([
    { shutdownMs: 6000, forced: false },
    { shutdownMs: Infinity, forced: true },
  ])('waits for accepted shutdown and bounds a stuck server: $shutdownMs ms', async ({ shutdownMs, forced }) => {
    await withTempPialoDataDir(async () => {
      vi.useFakeTimers();
      const pid = 987654321;
      const port = 52073;
      let shutdownAt = null;
      let killedAt = null;
      const kill = vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
        expect(target).toBe(pid);
        if (signal !== 0) killedAt = Date.now();
        if (killedAt !== null || (shutdownAt !== null && Date.now() - shutdownAt >= shutdownMs)) {
          throw Object.assign(new Error('Process exited'), { code: 'ESRCH' });
        }
        return true;
      });
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
        if (String(url).endsWith('/api/system/shutdown')) {
          expect(options.method).toBe('POST');
          shutdownAt = Date.now();
          return createMockJsonResponse({ ok: true });
        }
        return createMockJsonResponse({ status: 'ok', runtime: 'web', pid });
      });
      try {
        const stop = captureStdout(() => commands.stop({ explicitPort: true, port, host: '127.0.0.1', json: true }));
        await vi.runAllTimersAsync();
        const output = await stop;
        expect(shutdownAt).not.toBeNull();
        expect(killedAt !== null).toBe(forced);
        if (forced) expect(killedAt - shutdownAt).toBe(30_000);
        expect(JSON.parse(output).stoppedCount).toBe(1);
      } finally {
        kill.mockRestore();
        fetchMock.mockRestore();
        vi.useRealTimers();
      }
    });
  });

  it('stop --port can recover a matched pid-file instance whose HTTP endpoint is unresponsive', async () => {
    await withTempPialoDataDir(async () => {
      const port = await allocateLoopbackPort();
      const child = spawnPialoLikeHungServer(port);
      const pidFile = await getPidFilePath(port);
      const instanceFile = await getInstanceFilePath(port);
      try {
        expect(await waitForTcpPort(port)).toBe(true);
        fs.writeFileSync(pidFile, String(child.pid));
        fs.writeFileSync(instanceFile, JSON.stringify({ port, host: '127.0.0.1', launchMode: 'daemon' }, null, 2));

        await commands.stop({ explicitPort: true, port, host: '127.0.0.1', quiet: true, suppressQuietOutput: true });

        expect(fs.existsSync(pidFile)).toBe(false);
        expect(fs.existsSync(instanceFile)).toBe(false);
        expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
      } finally {
        child.kill('SIGKILL');
      }
    });
  });

  it('plain stop ignores a stale CLI registry entry that resolves to desktop runtime', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer({ runtime: 'desktop' });
      const child = spawn('sleep', ['30'], { stdio: 'ignore' });
      const pidFile = await getPidFilePath(server.port);
      const instanceFile = await getInstanceFilePath(server.port);
      try {
        await new Promise((resolve) => setTimeout(resolve, 150));
        fs.writeFileSync(pidFile, String(child.pid));
        fs.writeFileSync(instanceFile, JSON.stringify({ port: server.port, launchMode: 'daemon' }, null, 2));

        await commands.stop({ quiet: true, suppressQuietOutput: true });

        expect(server.shutdownRequested).toBe(false);
        expect(fs.existsSync(pidFile)).toBe(false);
        expect(fs.existsSync(instanceFile)).toBe(false);
      } finally {
        child.kill('SIGKILL');
        await server.close();
      }
    });
  });

  it('restart starts the server with the launch settings it was started with, not the restarting shell\'s', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer();
      const instanceFile = await getInstanceFilePath(server.port);
      fs.writeFileSync(instanceFile, JSON.stringify({
        port: server.port,
        launchMode: 'daemon',
        launchEnv: { PIALO_NODE_BINARY: '/opt/node22/bin/node' },
      }));
      const served = [];
      try {
        await captureStdout(() => commands.restart.call({
          stop: async () => {},
          serve: async (options) => {
            served.push(options);
            return options.port;
          },
        }, { explicitPort: true, port: server.port, host: '127.0.0.1', json: true }));
        expect(served).toHaveLength(1);
        expect(served[0].launchEnv).toEqual({ PIALO_NODE_BINARY: '/opt/node22/bin/node' });
      } finally {
        await server.close();
      }
    });
  });

  it('restart --port restarts a live unmanaged server through the shared explicit-port discovery path', async () => {
    await withTempPialoDataDir(async () => {
      const server = await startMockPialoServer();
      const calls = [];
      const host = '127.0.0.1';
      try {
        const output = await captureStdout(() => commands.restart.call({
          stop: async (options) => {
            calls.push(['stop', options.port, options.host]);
          },
          serve: async (options) => {
            calls.push(['serve', options.port, options.host]);
            return options.port;
          },
        }, { explicitPort: true, port: server.port, host, json: true }));

        const payload = JSON.parse(output);
        expect(calls).toEqual([
          ['stop', server.port, host],
          ['serve', server.port, host],
        ]);
        expect(payload.restartedCount).toBe(1);
        expect(payload.results).toEqual([
          expect.objectContaining({ fromPort: server.port, toPort: server.port, ok: true }),
        ]);
      } finally {
        await server.close();
      }
    });
  });
});

describe('Windows startup task command builder', () => {
  it('default-path length stays under 200 chars', () => {
    const cmd = buildWindowsStartupTaskCommand(
      'C:\\Users\\test\\.config\\pialo\\bin\\Pialo.ps1'
    );
    expect(cmd).toMatch(/^powershell\.exe -NoProfile -ExecutionPolicy Bypass -File /);
    expect(cmd.length).toBeLessThan(200);
  });

  it('worst-case long path stays under 261-char Task Scheduler ceiling', () => {
    // Build a wrapper path >= 180 chars (simulates long PIALO_DATA_DIR)
    // Overhead = 57 chars (prefix + closing quote), so max wrapper for <261 total is 203
    const longPath =
      'C:\\Users\\' +
      'a'.repeat(143) +
      '\\.config\\pialo\\bin\\Pialo.ps1';
    expect(longPath.length).toBeGreaterThanOrEqual(180);

    const cmd = buildWindowsStartupTaskCommand(longPath);
    expect(cmd.length).toBeLessThan(261);
  });

  it('does NOT inline SetEnvironmentVariable (externalization invariant)', () => {
    const cmd = buildWindowsStartupTaskCommand('C:\\wrapper.ps1');
    expect(cmd).not.toContain('SetEnvironmentVariable');
  });

  it('uses -File form, not -Command', () => {
    const cmd = buildWindowsStartupTaskCommand('C:\\wrapper.ps1');
    expect(cmd).toContain('-File ');
    expect(cmd).not.toContain('-Command ');
  });
});

describe('startup command lingering output', () => {
  const linuxStatus = (lingerEnabled, lingerUser = 'alice') => ({
    supported: true,
    platform: 'linux',
    enabled: true,
    active: true,
    activeState: 'active',
    servicePath: '/home/alice/.config/systemd/user/pialo.service',
    lingerEnabled,
    lingerUser,
  });

  const dependenciesFor = (status) => ({
    getStartupStatus: () => status,
    enableStartupService: () => status,
    disableStartupService: () => status,
  });

  const runCommand = (status, options, action) => startupCommand(options, action, dependenciesFor(status));

  it.each([
    ['enable', true, 'ok', undefined],
    ['enable', false, 'warning', 'LINGER_DISABLED'],
    ['enable', null, 'warning', 'LINGER_UNKNOWN'],
    ['status', true, 'ok', undefined],
    ['status', false, 'warning', 'LINGER_DISABLED'],
    ['status', null, 'warning', 'LINGER_UNKNOWN'],
  ])('reports %s with Linux linger=%s as JSON-only output', async (action, lingerEnabled, expectedStatus, warningCode) => {
    const output = await captureStdout(() => runCommand(linuxStatus(lingerEnabled), { json: true }, action));
    const payload = JSON.parse(output);

    expect(payload.status).toBe(expectedStatus);
    expect(payload.action).toBe(action);
    expect(payload.lingerEnabled).toBe(lingerEnabled);
    expect(payload.messages?.[0]?.code).toBe(warningCode);
  });

  it.each([
    ['enable', true, 'yes'],
    ['enable', false, 'no'],
    ['enable', null, 'unknown'],
    ['status', true, 'yes'],
    ['status', false, 'no'],
    ['status', null, 'unknown'],
  ])('reports %s with Linux linger=%s in one quiet result line', async (action, lingerEnabled, label) => {
    const output = await captureStdout(() => runCommand(linuxStatus(lingerEnabled), { quiet: true }, action));

    expect(output.split('\n')).toHaveLength(2);
    expect(output).toContain(` linger:${label}\n`);
    expect(output).not.toContain('loginctl');
  });

  it.each([true, false])('warns with an actionable command in human TTY=%s output', async (isTTY) => {
    const descriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: isTTY });
    try {
      const output = await captureStdout(() => runCommand(linuxStatus(false), {}, 'enable'));

      expect(output).toContain('[LINGER_DISABLED]');
      expect(output).toContain('sudo loginctl enable-linger alice');
    } finally {
      if (descriptor) Object.defineProperty(process.stdout, 'isTTY', descriptor);
      else delete process.stdout.isTTY;
    }
  });

  it('reports unknown state without inventing a user when detection is unavailable', async () => {
    const output = await captureStdout(() => runCommand(linuxStatus(null, null), {}, 'status'));

    expect(output).toContain('[LINGER_UNKNOWN]');
    expect(output).toContain('loginctl show-user "$USER" -p Linger');
  });

  it('reports disabled-service linger state without warning or remediation', async () => {
    const output = await captureStdout(() => runCommand({ ...linuxStatus(false), enabled: false }, {}, 'status'));

    expect(output).toContain('user lingering is disabled');
    expect(output).not.toContain('[LINGER_DISABLED]');
    expect(output).not.toContain('loginctl enable-linger');
  });

  it('does not emit linger guidance for unsupported systems', async () => {
    await expect(runCommand(
      { supported: false, platform: 'freebsd', enabled: false, servicePath: null },
      { json: true },
      'status'
    )).rejects.toMatchObject({ exitCode: EXIT_CODE.USAGE_ERROR });
  });
});

it('starts the CLI host and shuts it down', async () => {
  await withTempPialoDataDir(async (dir) => {
    const cliPath = fileURLToPath(new URL('./cli.js', import.meta.url));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(PIALO_|XDG_)/.test(key)));
    const port = await allocateLoopbackPort();
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cliPath, 'serve', '--port', String(port), '--json'], {
        env: { ...env, HOME: dir, PIALO_DATA_DIR: dir, PIALO_RELAY_HOST: 'off' },
        stdio: ['ignore', 'pipe', 'pipe'],
        signal: AbortSignal.timeout(12_000),
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
    const payload = JSON.parse(result.stdout);
    try {
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(payload.port).toBe(port);
      expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
      await vi.waitFor(() => expect(fs.readFileSync(getLogFilePath(port), 'utf8')).toContain('Starting Pialo'), { timeout: 3000 });
    } finally {
      if (payload.pid) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/api/system/shutdown`, { method: 'POST', signal: AbortSignal.timeout(2500) });
          expect(response.status).toBe(200);
          await vi.waitFor(() => expect(isProcessRunning(payload.pid)).toBe(false), { timeout: 3000 });
        } finally {
          if (isProcessRunning(payload.pid)) process.kill(payload.pid);
        }
      }
    }
  });
}, 15_000);
