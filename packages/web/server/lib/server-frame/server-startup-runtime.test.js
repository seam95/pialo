import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createServerStartupRuntime } from './server-startup-runtime.js';

/**
 * The desktop app embeds this server and nothing restarts it, so shutting down
 * on a single uncaught exception turned every stray socket error into "the
 * instance is unreachable until restarted". Only a sustained storm shuts down.
 */
describe('uncaught exception policy', () => {
  const setup = () => {
    const fakeProcess = new EventEmitter();
    let shutdowns = 0;
    const runtime = createServerStartupRuntime({
      process: fakeProcess,
      gracefulShutdown: () => { shutdowns += 1; },
      getSignalsAttached: () => true,
      setSignalsAttached: () => {},
      syncToHmrState: () => {},
    });
    runtime.attachProcessHandlers({ attachSignals: false });
    return { fakeProcess, shutdowns: () => shutdowns };
  };

  test('a single uncaught exception keeps the server running', () => {
    const { fakeProcess, shutdowns } = setup();
    fakeProcess.emit('uncaughtException', new Error('setTypeOfService EINVAL'));
    expect(shutdowns()).toBe(0);
  });

  test('a storm of uncaught exceptions still shuts down', () => {
    const { fakeProcess, shutdowns } = setup();
    for (let i = 0; i < 11; i += 1) {
      fakeProcess.emit('uncaughtException', new Error(`stray ${i}`));
    }
    expect(shutdowns()).toBeGreaterThan(0);
  });

  test('an unhandled rejection is logged without shutting down', () => {
    const { fakeProcess, shutdowns } = setup();
    fakeProcess.emit('unhandledRejection', new Error('late failure'), Promise.resolve());
    expect(shutdowns()).toBe(0);
  });

  test('warns and reports unauthenticatedLan in IPC ready payload only for passwordless non-loopback binds', async () => {
    const runBind = async ({ bindHost, hasUiPassword, env = {} }) => {
      const messages = [];
      const warnings = [];
      const originalWarn = console.warn;
      console.warn = (...args) => warnings.push(args.join(' '));
      const fakeServer = Object.assign(new EventEmitter(), {
        address: () => ({ port: 4123 }),
        listen: (_port, _host, cb) => cb(),
      });
      const fakeProcess = Object.assign(new EventEmitter(), {
        env,
        connected: true,
        send: (msg, cb) => {
          messages.push(msg);
          cb?.(null);
        },
      });
      try {
        const runtime = createServerStartupRuntime({
          process: fakeProcess,
          server: fakeServer,
          gracefulShutdown: () => {},
          getSignalsAttached: () => true,
          setSignalsAttached: () => {},
          syncToHmrState: () => {},
          hasUiPassword: () => hasUiPassword,
        });
        await runtime.startListeningAndMaybeTunnel({ port: 0, bindHost, startupTunnelRequest: null, onTunnelReady: null });
        return { messages, warnings };
      } finally {
        console.warn = originalWarn;
      }
    };

    const exposed = await runBind({ bindHost: '0.0.0.0', hasUiPassword: false, env: { PIALO_ALLOW_UNAUTHENTICATED_LAN: 'true' } });
    expect(exposed.messages).toEqual([{ type: 'pialo:ready', port: 4123, unauthenticatedLan: true }]);
    expect(exposed.warnings.some((line) => line.includes('PIALO_UI_PASSWORD'))).toBe(true);

    const loopback = await runBind({ bindHost: '127.0.0.1', hasUiPassword: false });
    expect(loopback.messages).toEqual([{ type: 'pialo:ready', port: 4123, unauthenticatedLan: false }]);

    const authed = await runBind({ bindHost: '0.0.0.0', hasUiPassword: true });
    expect(authed.messages).toEqual([{ type: 'pialo:ready', port: 4123, unauthenticatedLan: false }]);
  });
});
