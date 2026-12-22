import { describe, expect, it, vi } from 'vitest';

import { createStartupPipelineRuntime } from './startup-pipeline-runtime.js';

describe('startup pipeline runtime', () => {
  it('publishes the listening port before attaching the Pi WebSocket', async () => {
    const order = [];
    const broadcastUiEvent = vi.fn();
    const createTerminalRuntime = vi.fn(() => ({}));
    const runtime = createStartupPipelineRuntime({
      createTerminalRuntime,
      createDictationRuntime: () => ({}),
      createServerStartupRuntime: () => ({
        resolveBindHost: () => '127.0.0.1',
        startListeningAndMaybeTunnel: async () => {
          order.push('listen');
          return { activePort: 3901 };
        },
        attachProcessHandlers: vi.fn(),
      }),
    });

    await runtime.run({
      app: {},
      broadcastUiEvent,
      staticRoutesRuntime: { registerStaticRoutes: vi.fn() },
      apiOnly: false,
      tunnelRuntimeContext: {
        setActivePort: (port) => order.push(`port:${port}`),
      },
      process: {},
      crypto: {},
      server: {},
      attachSignals: false,
      attachPiWebSocket: () => order.push('pi-ws'),
      readSettingsFromDiskMigrated: async () => null,
    });

    expect(order).toEqual(['pi-ws', 'listen', 'port:3901']);
    expect(createTerminalRuntime).toHaveBeenCalledWith(expect.objectContaining({ broadcastUiEvent }));
  });

  it('preloads the settings policy before the server can serve a request', async () => {
    const order = [];
    const runtime = createStartupPipelineRuntime({
      createTerminalRuntime: () => ({}),
      createDictationRuntime: () => ({}),
      createServerStartupRuntime: () => ({
        resolveBindHost: () => '127.0.0.1',
        startListeningAndMaybeTunnel: async () => {
          order.push('listen');
          return { activePort: 3902 };
        },
        attachProcessHandlers: vi.fn(),
      }),
    });

    await runtime.run({
      app: {},
      broadcastUiEvent: vi.fn(),
      staticRoutesRuntime: { registerStaticRoutes: vi.fn() },
      apiOnly: false,
      tunnelRuntimeContext: { setActivePort: vi.fn() },
      process: {},
      crypto: {},
      server: {},
      attachSignals: false,
      readSettingsFromDiskMigrated: async () => {
        order.push('settings');
        return null;
      },
    });

    expect(order).toEqual(['settings', 'listen']);
  });

  it('keeps starting when the settings preload fails', async () => {
    const order = [];
    const runtime = createStartupPipelineRuntime({
      createTerminalRuntime: () => ({}),
      createDictationRuntime: () => ({}),
      createServerStartupRuntime: () => ({
        resolveBindHost: () => '127.0.0.1',
        startListeningAndMaybeTunnel: async () => {
          order.push('listen');
          return { activePort: 3903 };
        },
        attachProcessHandlers: vi.fn(),
      }),
    });

    await runtime.run({
      app: {},
      broadcastUiEvent: vi.fn(),
      staticRoutesRuntime: { registerStaticRoutes: vi.fn() },
      apiOnly: false,
      tunnelRuntimeContext: { setActivePort: vi.fn() },
      process: {},
      crypto: {},
      server: {},
      attachSignals: false,
      readSettingsFromDiskMigrated: async () => {
        throw new Error('settings are unreadable');
      },
    });

    expect(order).toEqual(['listen']);
  });

  it('forwards hasUiPassword to createServerStartupRuntime', async () => {
    const createServerStartupRuntime = vi.fn(() => ({
      resolveBindHost: () => '0.0.0.0',
      startListeningAndMaybeTunnel: async () => ({ activePort: 3904 }),
      attachProcessHandlers: vi.fn(),
    }));
    const hasUiPassword = () => false;
    const runtime = createStartupPipelineRuntime({
      createTerminalRuntime: () => ({}),
      createDictationRuntime: () => ({}),
      createServerStartupRuntime,
    });

    await runtime.run({
      app: {},
      broadcastUiEvent: vi.fn(),
      staticRoutesRuntime: { registerStaticRoutes: vi.fn() },
      apiOnly: false,
      tunnelRuntimeContext: { setActivePort: vi.fn() },
      process: {},
      crypto: {},
      server: {},
      attachSignals: false,
      hasUiPassword,
      readSettingsFromDiskMigrated: async () => null,
    });

    expect(createServerStartupRuntime).toHaveBeenCalledWith(expect.objectContaining({ hasUiPassword }));
  });
});
