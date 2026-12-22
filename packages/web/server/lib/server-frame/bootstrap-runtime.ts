import { registerHttpResponseDiagnostics } from './core-routes.js';
import { registerHealthRoute } from './health-route.js';
import { registerFreePortRoute } from './free-port-route.js';
import type {
  AuthAndAccessDependencies,
  CommonRequestDependencies,
  ServerStatusDependencies,
  registerAuthAndAccessRoutes,
  registerCommonRequestMiddleware,
  registerServerStatusRoutes,
} from './core-routes.js';
import type { Application, ExpressFactory } from '../shared/http-contracts.js';
import type { registerNotificationRoutes } from '../notifications/routes.js';
import type { PialoRouteDependencies, registerPialoRoutes } from '../self-update/pialo-routes.js';
import type { SayTtsCapability } from '../tts/capability-runtime.js';
import type { createUiAuth } from '../ui-auth/ui-auth.js';

type Notifications = Parameters<typeof registerNotificationRoutes>[1];
type SayTtsDependencies = {
  sayTTSCapability: Promise<SayTtsCapability>;
  resolveApiKey: () => Promise<string | null>;
};

interface BootstrapDependencies {
  createUiAuth: typeof createUiAuth;
  registerServerStatusRoutes: typeof registerServerStatusRoutes;
  registerCommonRequestMiddleware: typeof registerCommonRequestMiddleware;
  registerAuthAndAccessRoutes: typeof registerAuthAndAccessRoutes;
  registerTtsRoutes: (app: Application, dependencies: SayTtsDependencies) => void;
  registerNotificationRoutes: typeof registerNotificationRoutes;
  registerPialoRoutes: typeof registerPialoRoutes;
  express: ExpressFactory;
}

type BaseRoutesOptions =
  & Required<Omit<ServerStatusDependencies, 'express' | 'uiAuthController' | 'tunnelAuthController'>>
  & Required<Omit<AuthAndAccessDependencies, 'express' | 'uiAuthController'>>
  & Required<Omit<CommonRequestDependencies, 'express' | 'authenticateBearerToken' | 'allowLocalDevOrigins'>>
  & Required<Omit<Notifications, 'uiAuthController'>>
  & Required<Omit<PialoRouteDependencies, 'desktopUpdater'>>
  & { desktopUpdater: PialoRouteDependencies['desktopUpdater'] }
  & { getHealthSnapshot: () => object }
  & SayTtsDependencies
  & {
    uiPassword: string | null;
  };

export const createBootstrapRuntime = (dependencies: BootstrapDependencies) => {
  const {
    createUiAuth,
    registerServerStatusRoutes,
    registerCommonRequestMiddleware,
    registerAuthAndAccessRoutes,
    registerTtsRoutes,
    registerNotificationRoutes,
    registerPialoRoutes,
    express,
  } = dependencies;

  const setupBaseRoutes = (app: Application, options: BaseRoutesOptions) => {
    const {
      process,
      pialoVersion,
      runtimeName,
      serverStartedAt,
      gracefulShutdown,
      getServerPort,
      getTunnelUrl,
      verboseRequestLogs,
      uiPassword,
      tunnelAuthController,
      remoteClientAuthRuntime,
      clientPairingRuntime,
      getRelayPairingCandidate,
      reconcileRelay,
      removeClientPushDevices,
      getPairingTransports,
      getDirectCandidateUrls,
      getServerId,
      getServerLabel,
      readSettingsFromDiskMigrated,
      normalizeTunnelSessionTtlMs,
      sayTTSCapability,
      resolveApiKey,
      ensurePushInitialized,
      getOrCreateVapidKeys,
      getUiSessionTokenFromRequest,
      writeSettingsToDisk,
      addOrUpdatePushSubscription,
      removePushSubscription,
      addOrUpdateApnsToken,
      removeApnsToken,
      updateUiVisibility,
      clearPendingPushBadge,
      clearSessionPushNotifications,
      isUiVisible,
      getUiNotificationClients,
      writeSseEvent,
      setPushInitialized,
      fs,
      os,
      path,
      server,
      cliEntry,
      pialoDataDir,
      readModelsMetadata,
      isLocalOnlyPushRequest,
      desktopUpdater,
    } = options;

    registerHttpResponseDiagnostics(app);

    const uiAuthController = createUiAuth({
      password: uiPassword,
      readSettingsFromDiskMigrated,
      clientAuthController: remoteClientAuthRuntime,
    });
    if (uiAuthController.enabled) {
      console.log('UI password protection enabled for browser sessions');
    }

    registerCommonRequestMiddleware(app, {
      express,
      verboseRequestLogs,
      authenticateBearerToken: remoteClientAuthRuntime.authenticateBearerToken,
    });

    registerServerStatusRoutes(app, {
      express,
      process,
      pialoVersion,
      runtimeName,
      serverStartedAt,
      gracefulShutdown,
      getServerId,
      getServerPort,
      getTunnelUrl,
      tunnelAuthController,
      uiAuthController,
    });

    registerHealthRoute(app, {
      pialoVersion,
      runtimeName,
      getHealthSnapshot: options.getHealthSnapshot,
      getServerId,
      tunnelAuthController,
    });

    registerAuthAndAccessRoutes(app, {
      express,
      tunnelAuthController,
      uiAuthController,
      remoteClientAuthRuntime,
      clientPairingRuntime,
      getRelayPairingCandidate,
      reconcileRelay,
      removeClientPushDevices,
      getPairingTransports,
      getDirectCandidateUrls,
      getServerId,
      getServerLabel,
      readSettingsFromDiskMigrated,
      normalizeTunnelSessionTtlMs,
    });

    registerFreePortRoute(app);
    registerTtsRoutes(app, { sayTTSCapability, resolveApiKey });

    registerNotificationRoutes(app, {
      uiAuthController,
      ensurePushInitialized,
      getOrCreateVapidKeys,
      getUiSessionTokenFromRequest,
      readSettingsFromDiskMigrated,
      writeSettingsToDisk,
      addOrUpdatePushSubscription,
      removePushSubscription,
      addOrUpdateApnsToken,
      removeApnsToken,
      updateUiVisibility,
      clearPendingPushBadge,
      clearSessionPushNotifications,
      isUiVisible,
      getUiNotificationClients,
      writeSseEvent,
      setPushInitialized,
      isLocalOnlyPushRequest,
    });

    registerPialoRoutes(app, {
      fs,
      os,
      path,
      process,
      server,
      cliEntry,
      pialoDataDir,
      readSettingsFromDiskMigrated,
      readModelsMetadata,
      desktopUpdater,
      gracefulShutdown,
    });

    return {
      uiAuthController,
    };
  };

  return {
    setupBaseRoutes,
  };
};
