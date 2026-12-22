import { recordStartupPerformance } from '../diagnostics/startup-performance.js';
import type { DictationRuntimeDependencies, createDictationRuntime } from '../dictation/runtime.js';
import type { createTerminalRuntime } from '../terminal/runtime.js';
import type { createEnvironmentRuntime } from '../environment/runtime.js';
import type { createServerStartupRuntime, ListenOptions, ServerStartupDependencies } from './server-startup-runtime.js';
import type { createStaticRoutesRuntime } from './static-routes-runtime.js';
import type { Duplex } from 'node:stream';

type RejectWebSocketUpgrade = (socket: Duplex | null | undefined, statusCode: number, reason?: string) => void;

type TerminalOptions =
  & Required<Pick<DictationRuntimeDependencies, 'app' | 'express' | 'uiAuthController' | 'isRequestOriginAllowed' | 'tunnelAuthController'>>
  & {
    rejectWebSocketUpgrade: RejectWebSocketUpgrade;
    searchPathFor: (binaryName: string, searchPath?: string) => string | null;
    isExecutable: (filePath: string) => boolean;
    probeExecutable?: ((candidate: string) => Promise<boolean>) | undefined;
    server: ServerStartupDependencies['server'];
    fs: typeof import('node:fs');
    path: typeof import('node:path');
    buildAugmentedPath: () => string;
    TERMINAL_INPUT_WS_HEARTBEAT_INTERVAL_MS: number;
    TERMINAL_INPUT_WS_REBIND_WINDOW_MS: number;
    TERMINAL_INPUT_WS_MAX_REBINDS_PER_WINDOW: number;
    environmentRuntime: ReturnType<typeof createEnvironmentRuntime> | null;
    broadcastUiEvent: (event: { type: string; properties: object }) => void;
  };

interface StartupPipelineDependencies {
  createTerminalRuntime: (options: TerminalOptions) => ReturnType<typeof createTerminalRuntime>;
  createDictationRuntime: typeof createDictationRuntime;
  createServerStartupRuntime: typeof createServerStartupRuntime;
}

type PipelineOptions =
  & ServerStartupDependencies
  & Pick<ListenOptions, 'port' | 'startupTunnelRequest' | 'onTunnelReady'>
  & Pick<TerminalOptions, 'fs' | 'path' | 'buildAugmentedPath' | 'searchPathFor' | 'isExecutable' | 'probeExecutable' | 'broadcastUiEvent'>
  & Pick<TerminalOptions, 'app' | 'express' | 'uiAuthController' | 'isRequestOriginAllowed' | 'rejectWebSocketUpgrade'>
  & {
    host: string | undefined;
    terminalHeartbeatIntervalMs: number;
    terminalRebindWindowMs: number;
    terminalMaxRebindsPerWindow: number;
    environmentRuntime?: TerminalOptions['environmentRuntime'];
    staticRoutesRuntime: ReturnType<typeof createStaticRoutesRuntime>;
    tunnelRuntimeContext: { setActivePort: (port: number) => void };
    attachSignals: boolean;
    apiOnly: boolean;
    dictationModelsDir: string;
    attachPiWebSocket?: (() => void) | null;
    hasUiPassword?: (() => boolean) | undefined;
  };

export const createStartupPipelineRuntime = (dependencies: StartupPipelineDependencies) => {
  const {
    createTerminalRuntime,
    createDictationRuntime,
    createServerStartupRuntime,
  } = dependencies;

  const run = async (options: PipelineOptions) => {
    const pipelineStartedAt = performance.now();
    recordStartupPerformance('web.pipeline.start');
    const {
      app,
      server,
      express,
      fs,
      path,
      uiAuthController,
      tunnelAuthController,
      buildAugmentedPath,
      searchPathFor,
      isExecutable,
      probeExecutable,
      isRequestOriginAllowed,
      rejectWebSocketUpgrade,
      terminalHeartbeatIntervalMs,
      terminalRebindWindowMs,
      terminalMaxRebindsPerWindow,
      environmentRuntime = null,
      broadcastUiEvent,
      staticRoutesRuntime,
      process,
      crypto,
      normalizeTunnelBootstrapTtlMs,
      readSettingsFromDiskMigrated,
      startTunnelWithNormalizedRequest,
      gracefulShutdown,
      getSignalsAttached,
      setSignalsAttached,
      syncToHmrState,
      TUNNEL_MODE_QUICK,
      TUNNEL_MODE_MANAGED_LOCAL,
      TUNNEL_MODE_MANAGED_REMOTE,
      host,
      port,
      startupTunnelRequest,
      onTunnelReady,
      tunnelRuntimeContext,
      attachSignals,
      apiOnly,
      dictationModelsDir,
      attachPiWebSocket = null,
      hasUiPassword,
    } = options;

    await readSettingsFromDiskMigrated().catch((error: Error) => {
      console.warn('[settings] Could not preload the settings before startup:', error.message);
    });

    const terminalRuntime = createTerminalRuntime({
      app,
      server,
      express,
      fs,
      path,
      uiAuthController,
      tunnelAuthController,
      buildAugmentedPath,
      searchPathFor,
      isExecutable,
      probeExecutable,
      isRequestOriginAllowed,
      rejectWebSocketUpgrade,
      TERMINAL_INPUT_WS_HEARTBEAT_INTERVAL_MS: terminalHeartbeatIntervalMs,
      TERMINAL_INPUT_WS_REBIND_WINDOW_MS: terminalRebindWindowMs,
      TERMINAL_INPUT_WS_MAX_REBINDS_PER_WINDOW: terminalMaxRebindsPerWindow,
      environmentRuntime,
      broadcastUiEvent,
    });

    const dictationRuntime = createDictationRuntime({
      app,
      server,
      express,
      uiAuthController,
      tunnelAuthController,
      isRequestOriginAllowed,
      rejectWebSocketUpgrade,
      modelsDir: dictationModelsDir,
    });

    if (attachPiWebSocket) attachPiWebSocket();

    if (apiOnly) {
      staticRoutesRuntime.registerApiOnlyFallbackRoutes(app);
    } else {
      staticRoutesRuntime.registerStaticRoutes(app);
    }

    const serverStartupRuntime = createServerStartupRuntime({
      process,
      crypto,
      server,
      normalizeTunnelBootstrapTtlMs,
      readSettingsFromDiskMigrated,
      tunnelAuthController,
      startTunnelWithNormalizedRequest,
      gracefulShutdown,
      getSignalsAttached,
      setSignalsAttached,
      syncToHmrState,
      TUNNEL_MODE_QUICK,
      TUNNEL_MODE_MANAGED_LOCAL,
      TUNNEL_MODE_MANAGED_REMOTE,
      hasUiPassword,
    });

    const bindHost = serverStartupRuntime.resolveBindHost(host);
    const startupResult = await serverStartupRuntime.startListeningAndMaybeTunnel({
      port,
      bindHost,
      startupTunnelRequest,
      onTunnelReady,
    });
    recordStartupPerformance('web.listener.ready', {
      durationMs: performance.now() - pipelineStartedAt,
    });
    tunnelRuntimeContext.setActivePort(startupResult.activePort);
    serverStartupRuntime.attachProcessHandlers({ attachSignals });

    return {
      terminalRuntime,
      dictationRuntime,
    };
  };

  return {
    run,
  };
};
