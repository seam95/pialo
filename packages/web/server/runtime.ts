import 'reflect-metadata';
import express from 'express';
import compression from 'compression';
import path from 'path';
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import { webPackagePaths } from './lib/web-package-paths.js';
import { fileURLToPath } from 'url';
import os from 'os';
import crypto from 'crypto';
import http2 from 'node:http2';
import { PROTOCOL_VERSION } from '@pialo/contracts'; import { createDesktopWork, hasActivePiSessionWork } from './lib/desktop-host/work.js';
import { createUiAuth, getBearerTokenFromRequest } from './lib/ui-auth/ui-auth.js';
import { createTunnelAuth } from './lib/tunnels/tunnel-auth.js';
import { createManagedTunnelConfigRuntime } from './lib/tunnels/managed-config.js';
import { createTunnelProviderRegistry } from './lib/tunnels/registry.js';
import { createCloudflareTunnelProvider } from './lib/tunnels/providers/cloudflare.js';
import { createNgrokTunnelProvider } from './lib/tunnels/providers/ngrok.js';
import { createTailscaleTunnelProvider } from './lib/tunnels/providers/tailscale.js';
import { allowsLocalDevOrigins, buildFrameAncestorsPolicy, createRequestSecurityRuntime, resolveClientCorsHeaders } from './lib/security/request-security.js'; import { withVisualizeSettings } from './lib/security/visualize-policy.js';
import {
  getUnauthenticatedLanErrorMessage,
  isNetworkExposedBindHost,
  isUnsafeUnauthenticatedLanAllowed,
  readAdvertisedLanUrl,
} from './lib/security/bind-host.js';
import {
  TUNNEL_MODE_MANAGED_LOCAL,
  TUNNEL_MODE_MANAGED_REMOTE,
  TUNNEL_MODE_QUICK,
  TUNNEL_PROVIDER_CLOUDFLARE,
  TunnelServiceError,
  isSupportedTunnelMode,
  normalizeOptionalPath,
  normalizeTunnelStartRequest,
  normalizeTunnelMode,
  normalizeTunnelProvider,
} from './lib/tunnels/types.js';
import { prepareNotificationLastMessage } from './lib/notifications/index.js';
import { registerTtsRoutes } from './lib/tts/routes.js';
import { detectSayTtsCapability } from './lib/tts/capability-runtime.js';
import { readVoiceKey } from './lib/tts/voice-keys.js';
import { createTerminalRuntime } from './lib/terminal/runtime.js';
import { createDictationRuntime } from './lib/dictation/runtime.js';
import { createFsSearchRuntime as createFsSearchRuntimeFactory } from './lib/fs/search.js';
import { createProjectDirectoryRuntime } from './lib/projects/project-directory-runtime.js';
import { createSettingsNormalizationRuntime } from './lib/settings/settings-normalization-runtime.js';
import { createSettingsHelpers } from './lib/settings/settings-helpers.js'; import { readSubsessionLeadEnabled, readSubsessionLeadModelApproval, readSubsessionLeadWakeImmediately, readSubsessionNewTaskPrompt, readSubsessionWaitsEnabled } from './lib/settings/subsession-settings.js';
import { createThemeRuntime } from './lib/appearance/theme-runtime.js';
import { createFeatureRoutesRuntime } from './lib/server-frame/feature-routes-runtime.js'; import { createUsageStatsRuntime } from './lib/usage-stats/host-runtime.js'; import { worktreeTeardownOf } from './lib/projects/worktree-setup.js';
import { parseServeCliOptions } from './lib/server-frame/cli-options.js';
import {
  isRequestAuthorized,
  registerAuthAndAccessRoutes,
  registerCommonRequestMiddleware,
  registerServerStatusRoutes,
} from './lib/server-frame/core-routes.js';
import { registerPialoRoutes } from './lib/self-update/pialo-routes.js'; import { createSessionSearchRuntime } from './lib/session-search/host-runtime.js';
import { createServerUtilsRuntime } from './lib/server-frame/server-utils-runtime.js';
import { registerSessionProjectRoutes } from './lib/projects/session-directory.js';
import { createStaticRoutesRuntime } from './lib/server-frame/static-routes-runtime.js';
import { createSettingsRuntime } from './lib/settings/settings-runtime.js';
import { createBootstrapRuntime } from './lib/server-frame/bootstrap-runtime.js';
import { readPiModelCatalog as readHostModelCatalog } from './lib/pi/model-catalog.js';
import { createProjectConfigRuntime } from './lib/projects/project-config.js';
import { configureGitEnvironment, resolveGitBinary, resolvePrimaryWorktreeRoot, subscribeWorktreeTopologyChanges } from './lib/git/service.js'; import { createHostCommitMessageGenerator } from './lib/git/commit-message-runtime.js';
import { createEnvironmentStore } from './lib/environment/store.js';
import { createEnvironmentRuntime } from './lib/environment/runtime.js';
import { providedLoginShellEnvSnapshot } from './lib/environment/login-shell-env.js';
import { createLoginShellEnvRuntime, isExecutable, searchPathFor } from './lib/environment/login-shell-env-runtime.js';
import { createWorktreeBootstrapStore } from './lib/git/worktree-bootstrap-storage.js';
import { createRemoteClientAuthRuntime } from './lib/client-auth/remote-clients.js';
import { createClientPushAccess } from './lib/notifications/client-push-access.js';
import { createClientPairingRuntime } from './lib/client-auth/pairing.js';
import { attachRealtimeProxy } from './lib/realtime-proxy.js';
import { createRelayService } from './lib/relay/service.js';
import { createRelayHostLock } from './lib/relay/host-lock.js';
import { createRelayKeyStore } from './lib/relay/key-store.js';
import { createChatsScope } from './lib/scheduled-tasks/chats-scope.js';
import { createScheduledTasksRuntime } from './lib/scheduled-tasks/runtime.js';
import { createScheduledTaskService } from './lib/scheduled-tasks/service.js';
import { createUnregisteredScheduledWorktreeBridge } from './lib/scheduled-tasks/worktree-bridge.js';
import { createSessionDefaultsResolver } from './lib/scheduled-tasks/session-defaults.js';
import { scheduledTaskRanEvent } from './lib/scheduled-tasks/events.js';
import { createSessionDirectoryReader } from './lib/scheduled-tasks/session-directory.js';
import { createArchiveStore } from './lib/host-sessions/archive-store.js';
import { createSessionMetadataStore } from './lib/host-sessions/session-metadata-store.js';
import { sessionParentId } from './lib/session-lineage.js';
import { createServerStartupRuntime } from './lib/server-frame/server-startup-runtime.js';
import { createTunnelWiringRuntime } from './lib/tunnels/tunnel-wiring-runtime.js';
import { createStartupPipelineRuntime } from './lib/server-frame/startup-pipeline-runtime.js';
import { runCliEntryIfMain } from './lib/server-frame/cli-entry-runtime.js';
import { registerNotificationRoutes } from './lib/notifications/routes.js';
import { createNotificationEmitterRuntime } from './lib/notifications/emitter-runtime.js';
import { createNotificationTriggerRuntime } from './lib/notifications/runtime.js';
import { createPushRuntime } from './lib/notifications/push-runtime.js';
import { createApnsRuntime } from './lib/notifications/apns-runtime.js';
import { resolveStartupUiPassword } from './lib/ui-auth/ui-password-file.js';
import { publishDockerHealthTarget } from '../bin/lib/docker-health-target.js';
import { createGracefulShutdownRuntime } from './lib/server-frame/shutdown-runtime.js';
import { createPairingTransportRuntime } from './lib/server-frame/pairing-transports-runtime.js';
import { createHostEnvironmentRuntime } from './lib/pi/host-env.js';
import { createPiHostFactory } from './lib/pi/host-integrations.js';
import type { PiHost } from './lib/pi/server-wiring.js';
import { applyConnectAttemptTimeout } from './lib/network-defaults.js';
import { applyOutboundProxyFromEnv } from './lib/outbound-proxy.js';
import { applySystemCertificates } from './lib/system-ca.js';
import type { TunnelWiringDependencies } from './lib/tunnels/tunnel-wiring-runtime.js';
import type { Request, Response } from './lib/shared/http-contracts.js';
import type { PialoEventClient } from './lib/server-frame/pialo-events-routes.js';
import { isBoolean, isRecord, isString } from './lib/shared/object-guards.js';
import type { JsonValue } from './lib/shared/json-values.js';

type BootstrapResult = ReturnType<ReturnType<typeof createBootstrapRuntime>['setupBaseRoutes']>;
type StartupPipelineInput = Parameters<ReturnType<typeof createStartupPipelineRuntime>['run']>[0];
type StartupPipelineResult = Awaited<ReturnType<ReturnType<typeof createStartupPipelineRuntime>['run']>>;
type BootstrapInput = Parameters<ReturnType<typeof createBootstrapRuntime>['setupBaseRoutes']>[1];

interface WebUiServerOptions {
  port?: number | undefined;
  host?: string | undefined;
  uiPassword?: string | null | undefined; uiPasswordFile?: string | undefined;
  tryCfTunnel?: boolean | undefined;
  apiOnly?: boolean | undefined;
  tunnelMode?: string | undefined;
  tunnelProvider?: string | undefined;
  tunnelConfigPath?: string | null | undefined;
  tunnelToken?: string | undefined;
  tunnelHostname?: string | undefined;
  attachSignals?: boolean | undefined;
  exitOnShutdown?: boolean | undefined;
  onTunnelReady?: StartupPipelineInput['onTunnelReady'] | undefined;
  onDesktopNotification?: Parameters<ReturnType<typeof createNotificationEmitterRuntime>['setOnDesktopNotification']>[0] | undefined;
  getIsWindowFocused?: Parameters<ReturnType<typeof createNotificationTriggerRuntime>['setGetIsWindowFocused']>[0] | undefined;
  getDesktopRuntimeConfig?: Parameters<typeof attachRealtimeProxy>[0]['getDesktopRuntimeConfig'] | undefined;
  desktopUpdater?: BootstrapInput['desktopUpdater'] | undefined;
  trashFile?: ((filePath: string) => Promise<void>) | undefined;
}

applyConnectAttemptTimeout();
applySystemCertificates();
applyOutboundProxyFromEnv();

const DEFAULT_PORT = 3000;
const DESKTOP_NOTIFY_PREFIX = '[PialoDesktopNotify] ';
const uiNotificationClients = new Set<Response>();
const uiPialoEventClients = new Set<PialoEventClient>();
const SHUTDOWN_TIMEOUT = 10000;
const CLIENT_RELOAD_DELAY_MS = 800;
const TUNNEL_BOOTSTRAP_TTL_DEFAULT_MS = 30 * 60 * 1000;
const TUNNEL_BOOTSTRAP_TTL_MIN_MS = 60 * 1000;
const TUNNEL_BOOTSTRAP_TTL_MAX_MS = 24 * 60 * 60 * 1000;
const TUNNEL_SESSION_TTL_DEFAULT_MS = 8 * 60 * 60 * 1000;
const TUNNEL_SESSION_TTL_MIN_MS = 5 * 60 * 1000;
const TUNNEL_SESSION_TTL_MAX_MS = 30 * 24 * 60 * 60 * 1000;

const isNumber = (value: unknown): value is number => typeof value === 'number';

const probeWindowsAppsExecutable = (candidate: string) => new Promise<boolean>((resolve) => {
  try {
    const child = spawn(candidate, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 5000,
    });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
  } catch {
    resolve(false);
  }
});
const isCallback = <Callback extends (...args: never[]) => void>(value: Callback | null | undefined): value is Callback => typeof value === 'function';

function headerIncludesEventStream(value: string | number | readonly string[] | undefined) {
  if (isString(value)) {
    return value.toLowerCase().includes('text/event-stream');
  }

  if (Array.isArray(value)) {
    return value.some((entry) => isString(entry) && entry.toLowerCase().includes('text/event-stream'));
  }

  return false;
}

const SSE_PATH_PREFIXES = [
  '/api/notifications/stream', '/api/desktop/work',
  '/api/pialo/events',
  '/api/pialo/realtime-proxy/sse',
];

function shouldSkipCompression(req: Request, res: Response) {
  if (process.env.PIALO_RUNTIME === 'desktop') {
    return true;
  }

  if (headerIncludesEventStream(req.headers.accept)) {
    return true;
  }

  const pathname = req.path || req.url || '';
  if ((pathname === '/api' || pathname.startsWith('/api/')) && shouldSkipApiCompression()) {
    return true;
  }

  for (const prefix of SSE_PATH_PREFIXES) {
    if (pathname === prefix) {
      return true;
    }
  }

  return headerIncludesEventStream(res.getHeader('Content-Type'));
}

const PIALO_VERSION = (() => {
  try {
    const packagePath = webPackagePaths.packageJson;
    const raw = fs.readFileSync(packagePath, 'utf8');
    const pkg: unknown = JSON.parse(raw);
    if (isRecord(pkg) && isString(pkg.version) && pkg.version.trim().length > 0) {
      return pkg.version.trim();
    }
  } catch {
    return 'unknown';
  }
  return 'unknown';
})();

const isEnvFlagEnabled = (value: string | boolean | number | undefined) => {
  if (value === true || value === 1) return true;
  if (!isString(value)) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
};

const isEnvFlagDisabled = (value: string | boolean | number | undefined) => {
  if (value === false || value === 0) return true;
  if (!isString(value)) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '0' || normalized === 'false';
};

const shouldSkipApiCompression = () => {
  if (isEnvFlagEnabled(process.env.PIALO_SKIP_API_COMPRESSION)) return true;
  if (isEnvFlagEnabled(process.env.PIALO_COMPRESS_API)) return false;
  if (isEnvFlagDisabled(process.env.PIALO_COMPRESS_API)) return true;
  return process.env.PIALO_RUNTIME === 'desktop';
};

const PIALO_VERBOSE_REQUEST_LOGS = isEnvFlagEnabled(process.env.PIALO_VERBOSE_REQUEST_LOGS);

const fsPromises = fs.promises;

const settingsNormalizationRuntime = createSettingsNormalizationRuntime({
  os,
  path,
  processLike: process,
  realpathSync: fs.realpathSync,
  readdirSync: fs.readdirSync,
  tunnelBootstrapTtlDefaultMs: TUNNEL_BOOTSTRAP_TTL_DEFAULT_MS,
  tunnelBootstrapTtlMinMs: TUNNEL_BOOTSTRAP_TTL_MIN_MS,
  tunnelBootstrapTtlMaxMs: TUNNEL_BOOTSTRAP_TTL_MAX_MS,
  tunnelSessionTtlDefaultMs: TUNNEL_SESSION_TTL_DEFAULT_MS,
  tunnelSessionTtlMinMs: TUNNEL_SESSION_TTL_MIN_MS,
  tunnelSessionTtlMaxMs: TUNNEL_SESSION_TTL_MAX_MS,
});

const normalizeDirectoryPath: typeof settingsNormalizationRuntime.normalizeDirectoryPath = (...args) => settingsNormalizationRuntime.normalizeDirectoryPath(...args);
const normalizePathForPersistence: typeof settingsNormalizationRuntime.normalizePathForPersistence = (...args) => settingsNormalizationRuntime.normalizePathForPersistence(...args);
const normalizeSettingsPaths: typeof settingsNormalizationRuntime.normalizeSettingsPaths = (...args) => settingsNormalizationRuntime.normalizeSettingsPaths(...args);
const normalizeTunnelBootstrapTtlMs: typeof settingsNormalizationRuntime.normalizeTunnelBootstrapTtlMs = (...args) => settingsNormalizationRuntime.normalizeTunnelBootstrapTtlMs(...args);
const normalizeTunnelSessionTtlMs: typeof settingsNormalizationRuntime.normalizeTunnelSessionTtlMs = (...args) => settingsNormalizationRuntime.normalizeTunnelSessionTtlMs(...args);
const normalizeManagedRemoteTunnelHostname: typeof settingsNormalizationRuntime.normalizeManagedRemoteTunnelHostname = (...args) =>
  settingsNormalizationRuntime.normalizeManagedRemoteTunnelHostname(...args);
const normalizeManagedRemoteTunnelPresets: typeof settingsNormalizationRuntime.normalizeManagedRemoteTunnelPresets = (...args) =>
  settingsNormalizationRuntime.normalizeManagedRemoteTunnelPresets(...args);
const normalizeManagedRemoteTunnelPresetTokens: typeof settingsNormalizationRuntime.normalizeManagedRemoteTunnelPresetTokens = (...args) =>
  settingsNormalizationRuntime.normalizeManagedRemoteTunnelPresetTokens(...args);
const normalizeStringArray: typeof settingsNormalizationRuntime.normalizeStringArray = (...args) => settingsNormalizationRuntime.normalizeStringArray(...args);
const sanitizeModelRefs: typeof settingsNormalizationRuntime.sanitizeModelRefs = (...args) => settingsNormalizationRuntime.sanitizeModelRefs(...args);
const sanitizeSkillCatalogs: typeof settingsNormalizationRuntime.sanitizeSkillCatalogs = (...args) => settingsNormalizationRuntime.sanitizeSkillCatalogs(...args);
const sanitizeProjects: typeof settingsNormalizationRuntime.sanitizeProjects = (...args) => settingsNormalizationRuntime.sanitizeProjects(...args);
const sanitizeProjectList = (projects: Parameters<typeof sanitizeProjects>[0]) => sanitizeProjects(projects) ?? [];

const PIALO_DEFAULT_CONFIG_ROOT = path.join(os.homedir(), '.config', 'pialo');
const PIALO_USER_CONFIG_ROOT = process.env.PIALO_DATA_DIR
  ? path.resolve(process.env.PIALO_DATA_DIR)
  : PIALO_DEFAULT_CONFIG_ROOT;
const PIALO_USER_THEMES_DIR = path.join(PIALO_USER_CONFIG_ROOT, 'themes');
const PIALO_PROJECTS_CONFIG_DIR = path.join(PIALO_USER_CONFIG_ROOT, 'projects');
const PIALO_CHATS_DIR = process.env.PIALO_CHATS_DIR && process.env.PIALO_CHATS_DIR.trim()
  ? path.resolve(process.env.PIALO_CHATS_DIR.trim())
  : path.join(PIALO_USER_CONFIG_ROOT, 'chats');

const MAX_THEME_JSON_BYTES = 512 * 1024;

const themeRuntime = createThemeRuntime({
  fsPromises,
  path,
  themesDir: PIALO_USER_THEMES_DIR,
  maxThemeJsonBytes: MAX_THEME_JSON_BYTES,
  logger: console,
});

const readCustomThemesFromDisk: typeof themeRuntime.readCustomThemesFromDisk = (...args) => themeRuntime.readCustomThemesFromDisk(...args);
const saveImportedTheme: typeof themeRuntime.saveImportedTheme = (...args) => themeRuntime.saveImportedTheme(...args);
const deleteImportedTheme: typeof themeRuntime.deleteImportedTheme = (...args) => themeRuntime.deleteImportedTheme(...args);

const PIALO_DATA_DIR = PIALO_USER_CONFIG_ROOT;
const piHostEnvironmentRuntime = createHostEnvironmentRuntime({ dataDir: PIALO_DATA_DIR });
const SETTINGS_FILE_PATH = path.join(PIALO_DATA_DIR, 'settings.json');
const PUSH_SUBSCRIPTIONS_FILE_PATH = path.join(PIALO_DATA_DIR, 'push-subscriptions.json');
const APNS_TOKENS_FILE_PATH = path.join(PIALO_DATA_DIR, 'apns-tokens.json');
const PUSH_OPEN_TAGS_FILE_PATH = path.join(PIALO_DATA_DIR, 'push-open-tags.json');
const REMOTE_CLIENTS_FILE_PATH = path.join(PIALO_DATA_DIR, 'remote-clients.json');
const CLIENT_PAIRING_SESSIONS_FILE_PATH = path.join(PIALO_DATA_DIR, 'client-pairing-sessions.json');
const CLOUDFLARE_MANAGED_REMOTE_TUNNELS_FILE_PATH = path.join(PIALO_DATA_DIR, 'cloudflare-managed-remote-tunnels.json');
const CLOUDFLARE_LEGACY_NAMED_TUNNELS_FILE_PATH = path.join(PIALO_DATA_DIR, 'cloudflare-named-tunnels.json');
const CLOUDFLARE_MANAGED_REMOTE_TUNNELS_VERSION = 1;
const worktreeBootstrapStore = createWorktreeBootstrapStore({
  filePath: path.join(PIALO_DATA_DIR, 'git-worktree-bootstrap.json'),
  fsImpl: fsPromises,
});

const loginShellEnvRuntime = createLoginShellEnvRuntime({
  env: process.env,
  providedSnapshot: providedLoginShellEnvSnapshot,
});
loginShellEnvRuntime.apply();
piHostEnvironmentRuntime.apply();

const managedTunnelConfigRuntime = createManagedTunnelConfigRuntime({
  fsPromises,
  path,
  normalizeManagedRemoteTunnelHostname,
  normalizeManagedRemoteTunnelPresets,
  constants: {
    CLOUDFLARE_MANAGED_REMOTE_TUNNELS_FILE_PATH,
    CLOUDFLARE_LEGACY_NAMED_TUNNELS_FILE_PATH,
    CLOUDFLARE_MANAGED_REMOTE_TUNNELS_VERSION,
  },
});

const readManagedRemoteTunnelConfigFromDisk: typeof managedTunnelConfigRuntime.readManagedRemoteTunnelConfigFromDisk = (...args) => managedTunnelConfigRuntime.readManagedRemoteTunnelConfigFromDisk(...args);
const syncManagedRemoteTunnelConfigWithPresets: typeof managedTunnelConfigRuntime.syncManagedRemoteTunnelConfigWithPresets = (...args) => managedTunnelConfigRuntime.syncManagedRemoteTunnelConfigWithPresets(...args);
const upsertManagedRemoteTunnelToken: typeof managedTunnelConfigRuntime.upsertManagedRemoteTunnelToken = (...args) => managedTunnelConfigRuntime.upsertManagedRemoteTunnelToken(...args);
const resolveManagedRemoteTunnelToken: typeof managedTunnelConfigRuntime.resolveManagedRemoteTunnelToken = (...args) => managedTunnelConfigRuntime.resolveManagedRemoteTunnelToken(...args);

const settingsHelpers = createSettingsHelpers({
  normalizePathForPersistence,
  normalizeTunnelBootstrapTtlMs,
  normalizeTunnelSessionTtlMs,
  normalizeTunnelProvider,
  normalizeTunnelMode,
  normalizeOptionalPath,
  normalizeManagedRemoteTunnelHostname,
  normalizeManagedRemoteTunnelPresets,
  normalizeManagedRemoteTunnelPresetTokens,
  normalizeStringArray,
  sanitizeModelRefs,
  sanitizeSkillCatalogs,
  sanitizeProjects,
});

const normalizePwaAppName: typeof settingsHelpers.normalizePwaAppName = (...args) => settingsHelpers.normalizePwaAppName(...args);
const normalizePwaOrientation: typeof settingsHelpers.normalizePwaOrientation = (...args) => settingsHelpers.normalizePwaOrientation(...args);
const sanitizeSettingsUpdate: typeof settingsHelpers.sanitizeSettingsUpdate = (...args) => settingsHelpers.sanitizeSettingsUpdate(...args);
const mergePersistedSettings: typeof settingsHelpers.mergePersistedSettings = (...args) => settingsHelpers.mergePersistedSettings(...args);
const formatSettingsResponse: typeof settingsHelpers.formatSettingsResponse = (...args) => settingsHelpers.formatSettingsResponse(...args);

const projectDirectoryRuntime = createProjectDirectoryRuntime({
  fsPromises,
  path,
  normalizeDirectoryPath,
  getReadSettingsFromDiskMigrated: () => readSettingsFromDiskMigrated,
  sanitizeProjects,
});

const resolveDirectoryCandidate: typeof projectDirectoryRuntime.resolveDirectoryCandidate = (...args) => projectDirectoryRuntime.resolveDirectoryCandidate(...args);
const validateDirectoryPath: typeof projectDirectoryRuntime.validateDirectoryPath = (...args) => projectDirectoryRuntime.validateDirectoryPath(...args);
const resolveProjectDirectory: typeof projectDirectoryRuntime.resolveProjectDirectory = (...args) => projectDirectoryRuntime.resolveProjectDirectory(...args);
const resolveOptionalProjectDirectory: typeof projectDirectoryRuntime.resolveOptionalProjectDirectory = (...args) => projectDirectoryRuntime.resolveOptionalProjectDirectory(...args);

const settingsRuntime = createSettingsRuntime({
  fsPromises,
  path,
  crypto,
  SETTINGS_FILE_PATH,
  sanitizeProjects,
  sanitizeSettingsUpdate,
  mergePersistedSettings,
  normalizeSettingsPaths,
  normalizeStringArray,
  formatSettingsResponse,
  resolveDirectoryCandidate,
  normalizeManagedRemoteTunnelHostname,
  normalizeManagedRemoteTunnelPresets,
  normalizeManagedRemoteTunnelPresetTokens,
  syncManagedRemoteTunnelConfigWithPresets,
  upsertManagedRemoteTunnelToken,
  chatRoots: [path.join(PIALO_USER_CONFIG_ROOT, 'chats'), PIALO_CHATS_DIR],
});

const readSettingsFromDiskMigrated: typeof settingsRuntime.readSettingsFromDiskMigrated = (...args) => withVisualizeSettings(settingsRuntime.readSettingsFromDiskMigrated(...args));
const readSettingsFromDisk: typeof settingsRuntime.readSettingsFromDisk = (...args) => settingsRuntime.readSettingsFromDisk(...args);
const readSettingsFromDiskStrict: typeof settingsRuntime.readSettingsFromDiskStrict = (...args) => settingsRuntime.readSettingsFromDiskStrict(...args);
const writeSettingsToDisk: typeof settingsRuntime.writeSettingsToDisk = (...args) => settingsRuntime.writeSettingsToDisk(...args);
const persistSettings: typeof settingsRuntime.persistSettings = (...args) => settingsRuntime.persistSettings(...args);

const requestSecurityRuntime = createRequestSecurityRuntime({
  readSettingsFromDiskMigrated,
  allowLocalDevOrigins: allowsLocalDevOrigins(process.env),
});

const getUiSessionTokenFromRequest: typeof requestSecurityRuntime.getUiSessionTokenFromRequest = (...args) => requestSecurityRuntime.getUiSessionTokenFromRequest(...args);
const rejectWebSocketUpgrade: typeof requestSecurityRuntime.rejectWebSocketUpgrade = (...args) => requestSecurityRuntime.rejectWebSocketUpgrade(...args);
const isRequestOriginAllowed: typeof requestSecurityRuntime.isRequestOriginAllowed = (...args) => requestSecurityRuntime.isRequestOriginAllowed(...args);

const pushRuntime = createPushRuntime({
  fsPromises,
  path,
  loadWebPush: () => import('web-push').then((module) => module.default),
  PUSH_SUBSCRIPTIONS_FILE_PATH,
  readSettingsFromDiskMigrated,
  writeSettingsToDisk,
  getInvalidSessionKeys: () => clientPushAccess.invalidSessionKeys(),
});

const getOrCreateVapidKeys: typeof pushRuntime.getOrCreateVapidKeys = (...args) => pushRuntime.getOrCreateVapidKeys(...args);
const addOrUpdatePushSubscription: typeof pushRuntime.addOrUpdatePushSubscription = (...args) => pushRuntime.addOrUpdatePushSubscription(...args);
const removePushSubscription: typeof pushRuntime.removePushSubscription = (...args) => pushRuntime.removePushSubscription(...args);
const sendPushToAllUiSessions: typeof pushRuntime.sendPushToAllUiSessions = (...args) => pushRuntime.sendPushToAllUiSessions(...args);
let clearPendingPushBadge = () => {};
const updateUiVisibility = (token: string, visible: boolean, platform?: string, clientId?: string) => {
  if (visible === true) clearPendingPushBadge();
  return pushRuntime.updateUiVisibility(token, visible, platform, clientId);
};
const isAnyUiVisible: typeof pushRuntime.isAnyUiVisible = (...args) => pushRuntime.isAnyUiVisible(...args);
const isAnyInteractiveClientVisible: typeof pushRuntime.isAnyInteractiveClientVisible = (...args) => pushRuntime.isAnyInteractiveClientVisible(...args);
const isUiVisible: typeof pushRuntime.isUiVisible = (...args) => pushRuntime.isUiVisible(...args);
const ensurePushInitialized: typeof pushRuntime.ensurePushInitialized = (...args) => pushRuntime.ensurePushInitialized(...args);
const setPushInitialized: typeof pushRuntime.setPushInitialized = (...args) => pushRuntime.setPushInitialized(...args);

const relayKeyStore = createRelayKeyStore({
  fsPromises,
  path,
  dataDir: PIALO_DATA_DIR,
  readSettingsFromDiskMigrated,
  readSettingsStrict: readSettingsFromDiskStrict,
  writeSettingsToDisk,
});

const apnsRuntime = createApnsRuntime({
  fsPromises,
  path,
  crypto,
  http2,
  APNS_TOKENS_FILE_PATH,
  readSettingsFromDiskMigrated,
  relayKeyStore,
  getInvalidSessionKeys: () => clientPushAccess.invalidSessionKeys(),
});

const addOrUpdateApnsToken: typeof apnsRuntime.addOrUpdateApnsToken = (...args) => apnsRuntime.addOrUpdateApnsToken(...args);
const removeApnsToken: typeof apnsRuntime.removeApnsToken = (...args) => apnsRuntime.removeApnsToken(...args);
const sendApnsToAllUiSessions: typeof apnsRuntime.sendApnsToAllUiSessions = (...args) => apnsRuntime.sendApnsToAllUiSessions(...args);
const clearApnsNotifications: typeof apnsRuntime.clearApnsNotifications = (...args) => apnsRuntime.clearApnsNotifications(...args);

const TERMINAL_INPUT_WS_MAX_REBINDS_PER_WINDOW = 128;
const TERMINAL_INPUT_WS_REBIND_WINDOW_MS = 60 * 1000;
const TERMINAL_INPUT_WS_HEARTBEAT_INTERVAL_MS = 15 * 1000;

const notificationEmitterRuntime = createNotificationEmitterRuntime({
  process,
  getDesktopNotifyEnabled: () => ENV_DESKTOP_NOTIFY,
  desktopNotifyPrefix: DESKTOP_NOTIFY_PREFIX,
  getUiNotificationClients: () => uiNotificationClients,
  getPialoEventClients: () => uiPialoEventClients,
});

const writeSseEvent: typeof notificationEmitterRuntime.writeSseEvent = (...args) => notificationEmitterRuntime.writeSseEvent(...args);
const emitDesktopNotification: typeof notificationEmitterRuntime.emitDesktopNotification = (...args) => notificationEmitterRuntime.emitDesktopNotification(...args);
const broadcastUiNotification: typeof notificationEmitterRuntime.broadcastUiNotification = (...args) => notificationEmitterRuntime.broadcastUiNotification(...args);

const sessionMetadataStore = createSessionMetadataStore({ dataDir: PIALO_DATA_DIR });
const readStoredSessionMetadata = (sessionID: string | null, options?: { signal?: AbortSignal }) => sessionMetadataStore.get(sessionID, options);

const listSessionDescendants = async (sessionID: string) => {
  if (!piHost) return [];
  const { sessions } = await piHost.sessionManager.list({});
  const parentById = new Map<string, string>();
  for (const session of sessions) {
    const parentID = session.lineage?.parentSessionId;
    if (parentID) parentById.set(session.sessionId, parentID);
  }
  await Promise.all(sessions.map(async (session) => {
    if (parentById.has(session.sessionId)) return;
    const metadata = await readStoredSessionMetadata(session.sessionId).catch(() => null);
    const parentID = sessionParentId({ metadata });
    if (parentID) parentById.set(session.sessionId, parentID);
  }));
  const descendants = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [childID, parentID] of parentById) {
      if (descendants.has(childID)) continue;
      if (parentID !== sessionID && !descendants.has(parentID)) continue;
      descendants.add(childID);
      grew = true;
    }
  }
  return [...descendants];
};

const projectConfigRuntime = createProjectConfigRuntime({
  fsPromises,
  path,
  projectsDirPath: PIALO_PROJECTS_CONFIG_DIR,
});

let server: http.Server | null = null;
let uiAuthController: BootstrapResult['uiAuthController'] | null = null;
let activeTunnelController: ReturnType<TunnelWiringDependencies['getActiveTunnelController']> = null;
const tunnelProviderRegistry = createTunnelProviderRegistry([
  createCloudflareTunnelProvider(),
  createNgrokTunnelProvider(),
  createTailscaleTunnelProvider(),
]);
tunnelProviderRegistry.seal();
const tunnelAuthController = createTunnelAuth();
let runtimeManagedRemoteTunnelToken = '';
let runtimeManagedRemoteTunnelHostname: string | undefined = '';
let terminalRuntime: StartupPipelineResult['terminalRuntime'] | null = null;
let dictationRuntime: StartupPipelineResult['dictationRuntime'] | null = null;
let realtimeProxyRuntime: ReturnType<typeof attachRealtimeProxy> | null = null;
let relayServiceInstance: ReturnType<typeof createRelayService> | null = null;
let relayReconcileTimer: ReturnType<typeof setInterval> | null = null;
let piHost: PiHost | null = null;
let piHostGenerationId = 0;
let isShuttingDown = false;
let signalsAttached = false;
let exitOnShutdown = true;

const ENV_DESKTOP_NOTIFY = (() => {
  if (process.env.PIALO_DESKTOP_NOTIFY === 'true') {
    return true;
  }

  if (process.env.PIALO_RUNTIME === 'desktop') {
    return true;
  }

  const argv0 = isString(process.argv?.[0]) ? process.argv[0] : '';
  const argv1 = isString(process.argv?.[1]) ? process.argv[1] : '';
  return /pialo-server/i.test(argv0) || /pialo-server/i.test(argv1);
})();

const serverUtilsRuntime = createServerUtilsRuntime({
  os,
  path,
  process,
  getLoginShellPath: () => {
    const snapshot = loginShellEnvRuntime.getSnapshot();
    if (!snapshot || !isString(snapshot.PATH) || snapshot.PATH.length === 0) {
      return null;
    }
    return snapshot.PATH;
  },
});

const buildAugmentedPath: typeof serverUtilsRuntime.buildAugmentedPath = (...args) => serverUtilsRuntime.buildAugmentedPath(...args);
const resolveGitBinaryForSpawn = () => resolveGitBinary();

const environmentStore = createEnvironmentStore({
  filePath: path.join(PIALO_USER_CONFIG_ROOT, 'environment.json'),
});
const listConfiguredProjects = async () => {
  const settings = await readSettingsFromDiskMigrated();
  return sanitizeProjects(settings?.projects || []) ?? [];
};
const environmentRuntime = createEnvironmentRuntime({
  store: environmentStore,
  listProjects: listConfiguredProjects,
  spawn,
  commandBaseEnv: () => ({ ...process.env, PATH: buildAugmentedPath() }),
});
configureGitEnvironment(environmentRuntime);

const staticRoutesRuntime = createStaticRoutesRuntime({
  fs,
  path,
  process,
  express,
  resolveProjectDirectory,
  listRecentSessions: async () => {
    if (!piHost) return [];
    const { sessions } = await piHost.sessionManager.list({});
    return sessions.map((session) => ({
      sessionId: session.sessionId,
      directory: session.directory,
      title: session.title,
      updatedAt: session.updatedAt,
    }));
  },
  readSettingsFromDiskMigrated,
  normalizePwaAppName,
  normalizePwaOrientation,
  isRequestAuthorized: (req, res) => isRequestAuthorized(req, res, { tunnelAuthController, uiAuthController }),
});
const remoteClientAuthRuntime = createRemoteClientAuthRuntime({
  fsPromises,
  path,
  crypto,
  storePath: REMOTE_CLIENTS_FILE_PATH,
});
const clientPushAccess = createClientPushAccess({
  listClients: remoteClientAuthRuntime.listClients,
  authenticateBearerClient: async (req) => {
    const token = getBearerTokenFromRequest(req);
    return token ? (await remoteClientAuthRuntime.authenticateBearerToken(token, req))?.client ?? null : null;
  },
  removeDevicesOfSessions: [apnsRuntime.removeApnsDevicesOfSessions, pushRuntime.removePushDevicesOfSessions],
});
const clientPairingRuntime = createClientPairingRuntime({
  fsPromises,
  path,
  crypto,
  storePath: CLIENT_PAIRING_SESSIONS_FILE_PATH,
  remoteClientAuthRuntime,
});
const sessionArchive = createArchiveStore({ dataDir: PIALO_DATA_DIR }); const sessionSearchRuntime = createSessionSearchRuntime({ dataDir: PIALO_DATA_DIR, chatsRoots: [PIALO_CHATS_DIR, path.join(PIALO_DEFAULT_CONFIG_ROOT, 'chats')], getHost: () => piHost, listProjects: async () => (await listConfiguredProjects()).map((project) => ({ id: project.id, path: project.path })), resolvePrimaryWorktreeRoot: async (directory) => (await resolvePrimaryWorktreeRoot(directory)).root, archiveStore: sessionArchive, sessionMetadataStore });
const worktreeCreateBridge: import('./lib/server-frame/feature-routes-runtime.js').FeatureRuntimeDependencies['worktreeCreateBridge'] = {}; const featureRoutesRuntime = createFeatureRoutesRuntime({
  clientReloadDelayMs: CLIENT_RELOAD_DELAY_MS, sessionArchiveStore: sessionArchive, worktreeCreateBridge,
});
const scheduledChatsScope = createChatsScope(PIALO_CHATS_DIR);
const scheduledWorktreeBridge = createUnregisteredScheduledWorktreeBridge();
const resolveScheduledSessionDefaults = createSessionDefaultsResolver({
  readSettings: readSettingsFromDiskMigrated,
  // SAFETY: persisted settings are parsed by the settings runtime; the resolver only reads project fields.
  sanitizeProjects: (value) => sanitizeProjectList(value as Parameters<typeof sanitizeProjects>[0]),
});
const readSessionDirectory = createSessionDirectoryReader(() => piHost);
const scheduledTasksRuntime = createScheduledTasksRuntime({
  projectConfigRuntime,
  listProjects: listConfiguredProjects,
  chatsScope: scheduledChatsScope,
  readSessionDirectory: (sessionId) => readSessionDirectory(sessionId),
  isSessionArchived: async (sessionID) => (await sessionArchive.entry(sessionID)) != null,
  resolvePrimaryWorktreeRoot,
  getPiHost: () => (piHost ? { generationId: piHostGenerationId, host: piHost } : null),
  resolveSessionDefaults: resolveScheduledSessionDefaults,
  worktreeBridge: scheduledWorktreeBridge,
  publishScheduledTaskRan: (event) => { broadcastPialoUiEvent(scheduledTaskRanEvent(event)); desktopWork.changed(); },
  logger: console,
}); const desktopWork = createDesktopWork({ hasRunningSession: () => (piHost ? hasActivePiSessionWork(piHost.stateStore.list()) : false), hasRunningScheduledTasks: () => scheduledTasksRuntime.getStatus().hasRunningScheduledTasks, hasActiveTunnel: () => Boolean(activeTunnelController), readSessions: () => (piHost ? piHost.stateStore.list() : []), readConnectedRelayClients: () => (relayServiceInstance ? relayServiceInstance.getStatus().then((status) => status.connectedClients) : Promise.resolve(0)) });
const readPiModelCatalog = () => readHostModelCatalog(() => piHost);
const scheduledTaskService = createScheduledTaskService({
  readSettingsFromDiskMigrated,
  sanitizeProjects: sanitizeProjectList,
  projectConfigRuntime,
  scheduledTasksRuntime,
  chatsScope: scheduledChatsScope,
  resolvePrimaryWorktreeRoot,
  readModelCatalog: readPiModelCatalog,
});
const notificationTriggerRuntime = createNotificationTriggerRuntime({
  getHostGeneration: () => piHostGenerationId,
  readSettingsFromDisk,
  prepareNotificationLastMessage,
  emitDesktopNotification,
  broadcastUiNotification,
  sendPushToAllUiSessions,
  sendApnsToAllUiSessions,
  clearApnsNotifications,
  onTagsCleared: (tags) => broadcastPialoUiEvent({ type: 'pialo:notification-cleared', properties: { tags } }),
  openPushTagsStore: {
    read: async () => {
      try {
        const saved: JsonValue = JSON.parse(await fsPromises.readFile(PUSH_OPEN_TAGS_FILE_PATH, 'utf8'));
        return saved;
      } catch (error) {
        if (isRecord(error) && error.code === 'ENOENT') return null;
        throw error;
      }
    },
    write: async (state) => {
      await fsPromises.mkdir(path.dirname(PUSH_OPEN_TAGS_FILE_PATH), { recursive: true });
      await fsPromises.writeFile(PUSH_OPEN_TAGS_FILE_PATH, JSON.stringify({ version: 1, ...state }), { encoding: 'utf8', mode: 0o600 });
    },
  },
  isAnyInteractiveClientVisible,
  isAnyUiVisible,
  readSessionMetadata: (sessionID, options) => readStoredSessionMetadata(sessionID, options),
  listSessionDescendants,
  readSessionSummary: async (sessionID, directory) => {
    if (!piHost) return null;
    const { sessions } = await piHost.sessionManager.list({ directory });
    const session = sessions.find((candidate) => candidate.sessionId === sessionID);
    if (!session) return null;
    return {
      title: session.title,
      modelLabel: session.model?.name ?? (session.model ? `${session.model.provider}/${session.model.id}` : 'Assistant'),
    };
  },
  readLastAssistantReply: async (directory, sessionID) => (
    piHost ? piHost.sessionManager.readLastAssistantReply(directory, sessionID, 0) : { text: '' }
  ),
});
clearPendingPushBadge = () => notificationTriggerRuntime.clearPendingPushBadge();

const bootstrapRuntime = createBootstrapRuntime({
  createUiAuth,
  registerServerStatusRoutes,
  registerCommonRequestMiddleware,
  registerAuthAndAccessRoutes,
  registerTtsRoutes,
  registerNotificationRoutes,
  registerPialoRoutes,
  express,
});
const tunnelWiringRuntime = createTunnelWiringRuntime({
  crypto,
  URL,
  tunnelProviderRegistry,
  tunnelAuthController,
  readSettingsFromDiskMigrated,
  readManagedRemoteTunnelConfigFromDisk,
  normalizeTunnelProvider,
  normalizeTunnelMode,
  normalizeOptionalPath,
  normalizeManagedRemoteTunnelHostname,
  normalizeTunnelBootstrapTtlMs,
  normalizeTunnelSessionTtlMs,
  isSupportedTunnelMode,
  upsertManagedRemoteTunnelToken,
  resolveManagedRemoteTunnelToken,
  TUNNEL_MODE_MANAGED_REMOTE,
  TUNNEL_PROVIDER_CLOUDFLARE,
  TunnelServiceError,
  getActiveTunnelController: () => activeTunnelController,
  setActiveTunnelController: (value) => {
    activeTunnelController = value;
  },
  getRuntimeManagedRemoteTunnelHostname: () => runtimeManagedRemoteTunnelHostname,
  setRuntimeManagedRemoteTunnelHostname: (value) => {
    runtimeManagedRemoteTunnelHostname = value;
  },
  getRuntimeManagedRemoteTunnelToken: () => runtimeManagedRemoteTunnelToken,
  setRuntimeManagedRemoteTunnelToken: (value) => {
    runtimeManagedRemoteTunnelToken = value;
  },
});
const startupPipelineRuntime = createStartupPipelineRuntime({
  createTerminalRuntime,
  createDictationRuntime,
  createServerStartupRuntime,
});

const emitPialoEvent = (type: string, properties: { [key: string]: JsonValue | undefined }) => {
  for (const client of uiPialoEventClients) {
    try {
      writeSseEvent(client, { type, properties });
    } catch {
      uiPialoEventClients.delete(client);
    }
  }
};

const broadcastPialoUiEvent = (payload: { type: string; properties: { [key: string]: JsonValue | undefined } }) => {
  emitPialoEvent(payload.type, payload.properties);
};

subscribeWorktreeTopologyChanges(({ directories, at }) => emitPialoEvent('pialo:worktree-changed', { directories, at }));

const gracefulShutdownRuntime = createGracefulShutdownRuntime({
  process,
  shutdownTimeoutMs: SHUTDOWN_TIMEOUT,
  getExitOnShutdown: () => exitOnShutdown,
  getIsShuttingDown: () => isShuttingDown,
  setIsShuttingDown: (value) => {
    isShuttingDown = value;
  },
  syncToHmrState: () => {},
  scheduledTasksRuntime,
  getTerminalRuntime: () => terminalRuntime,
  setTerminalRuntime: (value) => {
    terminalRuntime = value;
  },
  getServer: () => server,
  getUiAuthController: () => uiAuthController,
  setUiAuthController: (value) => {
    uiAuthController = value;
  },
  getActiveTunnelController: () => activeTunnelController,
  setActiveTunnelController: (value) => {
    activeTunnelController = value;
  },
  tunnelAuthController,
  getRealtimeProxyRuntime: () => realtimeProxyRuntime,
  getDictationRuntime: () => dictationRuntime,
  getRelayService: () => relayServiceInstance,
  getRelayReconcileTimer: () => relayReconcileTimer,
  getPiHostRuntime: () => piHost,
  stopFolderWatches: () => {
    featureRoutesRuntime.stopFolderWatches();
  },
});

const gracefulShutdown: typeof gracefulShutdownRuntime.gracefulShutdown = (...args) => gracefulShutdownRuntime.gracefulShutdown(...args);

let piHostTrashFile: ((filePath: string) => Promise<void>) | null = null;

const createHost = createPiHostFactory({
  onCreate: () => { piHostGenerationId += 1; },
  dataDir: PIALO_DATA_DIR,
  appVersion: PIALO_VERSION,
  hostEnvironment: piHostEnvironmentRuntime,
  validateDirectoryPath,
  getUiAuthController: () => uiAuthController,
  tunnelAuthController,
  isRequestOriginAllowed,
  rejectWebSocketUpgrade,
  getTrashFile: () => piHostTrashFile,
  onSessionState: (record) => {
    desktopWork.changed();
    void notificationTriggerRuntime.handleSessionState(record).catch((error) => {
      console.warn('[Notification] session state handling failed:', isRecord(error) ? error.message ?? error : error);
    });
  },
  onSessionDeleted: async (sessionId) => { notificationTriggerRuntime.invalidateSession(sessionId); desktopWork.changed(); await sessionMetadataStore.remove(sessionId); },
  sessionMetadataStore, sessionArchive, scheduledTaskService, sessionSearchIndex: sessionSearchRuntime.index,
  isTodosToolEnabled: async () => (await readSettingsFromDiskMigrated())?.agentTodosToolEnabled !== false, readSettings: readSettingsFromDiskMigrated, isScheduleToolEnabled: async () => (await readSettingsFromDiskMigrated())?.agentScheduleToolEnabled !== false, isBackgroundCommandsToolEnabled: async () => (await readSettingsFromDiskMigrated())?.agentBackgroundCommandsToolEnabled !== false, getSubsessionNewTaskPrompt: () => readSubsessionNewTaskPrompt(readSettingsFromDiskMigrated), isSubsessionWaitsEnabled: async () => await readSubsessionWaitsEnabled(readSettingsFromDiskMigrated), isSubsessionLeadEnabled: async () => await readSubsessionLeadEnabled(readSettingsFromDiskMigrated), isSubsessionLeadWakeImmediately: async () => await readSubsessionLeadWakeImmediately(readSettingsFromDiskMigrated), isSubsessionLeadModelApproval: async () => await readSubsessionLeadModelApproval(readSettingsFromDiskMigrated), getSessionTitleModel: async () => { const value = (await readSettingsFromDiskMigrated())?.sessionTitleModel; return isString(value) && value.trim() ? value.trim() : undefined; }, worktree: { isToolEnabled: async () => (await readSettingsFromDiskMigrated())?.agentWorktreeToolEnabled !== false, bootstrapStore: worktreeBootstrapStore, readProjectSetup: projectConfigRuntime.readProjectSetup, createWorktree: (directory, input) => worktreeCreateBridge.current ? worktreeCreateBridge.current(directory, input) : Promise.reject(new Error('Worktree creation is not available')), isCheckoutBusy: (directory, excludeSessionIds) => piHost?.isCheckoutBusy(directory, excludeSessionIds) ?? false, readTeardownCommand: async (projectID, projectPath) => worktreeTeardownOf(await projectConfigRuntime.readProjectSetup(projectID), projectPath) || undefined, projectRoots: async () => (await listConfiguredProjects()).map((project) => project.path) },
});

const restartPiHost = async () => {
  if (!server) return;
  await scheduledTasksRuntime.pause();
  await piHost?.shutdown(); desktopWork.changed();
  piHost = createHost(server); desktopWork.changed();
  await scheduledTasksRuntime.resume();
};

async function main(options: WebUiServerOptions = {}) {
  applyOutboundProxyFromEnv();
  const port = isNumber(options.port) && Number.isFinite(options.port) && options.port >= 0 ? Math.trunc(options.port) : DEFAULT_PORT;
  const host = isString(options.host) && options.host.length > 0 ? options.host : undefined;
  const effectiveBindHost = host
    || (isString(process.env.PIALO_HOST) && process.env.PIALO_HOST.trim().length > 0
      ? process.env.PIALO_HOST.trim()
      : '127.0.0.1');
  try {
    await fsPromises.mkdir(PIALO_CHATS_DIR, { recursive: true });
  } catch (error) {
    console.warn('[data-dir] Could not create the chats folder:', error);
  }

  const pairingTransportRuntime = createPairingTransportRuntime({
    os,
    port,
    advertisedLanUrl: readAdvertisedLanUrl(),
    effectiveBindHost,
    getActivePort: () => tunnelRuntimeContext.getActivePort(),
  });
  const uiPassword = await resolveStartupUiPassword({ uiPassword: options.uiPassword, uiPasswordFile: options.uiPasswordFile ?? process.env.PIALO_UI_PASSWORD_FILE }, process.env.PIALO_UI_PASSWORD);
  if (
    isNetworkExposedBindHost(effectiveBindHost)
    && !(isString(uiPassword) && uiPassword.trim().length > 0)
    && !isUnsafeUnauthenticatedLanAllowed(process.env)
  ) {
    throw new Error(getUnauthenticatedLanErrorMessage(effectiveBindHost));
  }
  const tryCfTunnel = options.tryCfTunnel === true;
  const apiOnly = options.apiOnly === true || isEnvFlagEnabled(process.env.PIALO_API_ONLY);
  const shouldUseCanonicalTunnelConfig = isString(options.tunnelMode)
    || isString(options.tunnelProvider)
    || options.tunnelConfigPath === null
    || isString(options.tunnelConfigPath)
    || isString(options.tunnelToken)
    || isString(options.tunnelHostname);
  const startupTunnelRequest = shouldUseCanonicalTunnelConfig
    ? normalizeTunnelStartRequest({
        provider: normalizeTunnelProvider(options.tunnelProvider),
        mode: options.tunnelMode,
        configPath: normalizeOptionalPath(options.tunnelConfigPath),
        token: isString(options.tunnelToken) ? options.tunnelToken.trim() : '',
        hostname: normalizeManagedRemoteTunnelHostname(options.tunnelHostname),
      })
    : (tryCfTunnel
      ? {
          provider: TUNNEL_PROVIDER_CLOUDFLARE,
          mode: TUNNEL_MODE_QUICK,
          configPath: undefined,
          token: '',
          hostname: undefined,
        }
      : null);
  const attachSignals = options.attachSignals !== false;
  const onTunnelReady = isCallback(options.onTunnelReady) ? options.onTunnelReady : null;
  if (isBoolean(options.exitOnShutdown)) {
    exitOnShutdown = options.exitOnShutdown;
  }
  if (isCallback(options.onDesktopNotification)) {
    notificationEmitterRuntime.setOnDesktopNotification(options.onDesktopNotification);
  }
  if (isCallback(options.getIsWindowFocused)) {
    notificationTriggerRuntime.setGetIsWindowFocused(options.getIsWindowFocused);
  }
  const getDesktopRuntimeConfig = isCallback(options.getDesktopRuntimeConfig)
    ? options.getDesktopRuntimeConfig
    : null;
  const desktopUpdater = options.desktopUpdater
    && isCallback(options.desktopUpdater.check)
    && isCallback(options.desktopUpdater.install)
    && isCallback(options.desktopUpdater.restart)
    ? options.desktopUpdater
    : null;

  console.log(`Starting Pialo on port ${port === 0 ? 'auto' : port}`);

  const sayTTSCapability = detectSayTtsCapability(process);

  const app = express();
  const serverStartedAt = new Date().toISOString();
  const allowLocalDevOrigins = allowsLocalDevOrigins(process.env);
  const frameAncestorsPolicy = buildFrameAncestorsPolicy({
    allowLocalDevOrigins,
    extra: process.env.PIALO_FRAME_ANCESTORS,
  });
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use((req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!req.path.startsWith('/api/preview/proxy/')) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('Content-Security-Policy', frameAncestorsPolicy);
    }
    next();
  });
  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });
  app.use((req, res, next) => {
    const corsHeaders = resolveClientCorsHeaders(req, { allowLocalDevOrigins });
    if (corsHeaders) {
      for (const [name, value] of Object.entries(corsHeaders)) {
        res.setHeader(name, value);
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });
  app.use(compression({
    filter: (req: Request, res: Response) => {
      if (shouldSkipCompression(req, res)) return false;
      return compression.filter(req, res);
    },
    threshold: 1024,
  }));
  server = requestSecurityRuntime.guardPasswordlessHosts(http.createServer(app), () => uiAuthController?.enabled === true, () => tunnelAuthController.getActiveTunnelOrigin());
  server.keepAliveTimeout = 125_000;
  server.headersTimeout = 126_000;
  gracefulShutdownRuntime.trackServerConnections(server); const containerInstanceId = publishDockerHealthTarget(server, process.env.PIALO_CONTAINER_HEALTH_FILE);
  let tunnelRuntimeContextHolder: ReturnType<typeof tunnelWiringRuntime.initialize> | null = null;

  const bootstrapResult = bootstrapRuntime.setupBaseRoutes(app, {
    process,
    pialoVersion: PIALO_VERSION,
    runtimeName: process.env.PIALO_RUNTIME || 'web',
    serverStartedAt,
    gracefulShutdown,
    getHealthSnapshot: () => ({
      piProtocolVersion: PROTOCOL_VERSION,
      piHostReady: Boolean(piHost),
      desktopNotifyEnabled: ENV_DESKTOP_NOTIFY,
      apiOnly, containerInstanceId,
    }),
    getServerPort: () => {
      const activePort = tunnelRuntimeContextHolder?.getActivePort?.();
      if (isNumber(activePort) && Number.isFinite(activePort) && activePort > 0) return activePort;
      return Number.isFinite(port) && port > 0 ? port : null;
    },
    getTunnelUrl: () => tunnelRuntimeContextHolder?.tunnelService?.getPublicUrl?.() ?? null,
    verboseRequestLogs: PIALO_VERBOSE_REQUEST_LOGS,
    uiPassword,
    tunnelAuthController,
    remoteClientAuthRuntime,
    clientPairingRuntime,
    getRelayPairingCandidate: (options) => {
      if (!relayServiceInstance) return null;
      return options?.ensureEnabled
        ? relayServiceInstance.ensureEnabledForPairing()
        : relayServiceInstance.getPairingCandidate();
    },
    reconcileRelay: () => (relayServiceInstance ? relayServiceInstance.reconcile() : Promise.resolve()),
    removeClientPushDevices: clientPushAccess.removeDevicesOfClients,
    getPairingTransports: pairingTransportRuntime.resolvePairingTransports,
    getDirectCandidateUrls: pairingTransportRuntime.resolveDirectLanUrls,
    getServerId: () => (relayServiceInstance ? relayServiceInstance.getServerId() : Promise.resolve(null)),
    getServerLabel: () => {
      try {
        const name = os.hostname();
        return isString(name) && name.trim().length > 0 ? name.trim() : 'Pialo';
      } catch {
        return 'Pialo';
      }
    },
    readSettingsFromDiskMigrated,
    normalizeTunnelSessionTtlMs,
    sayTTSCapability,
    resolveApiKey: async () => {
      const explicit = readVoiceKey('openai');
      if (explicit) return explicit;
      if (isString(process.env.OPENAI_API_KEY) && process.env.OPENAI_API_KEY.trim().length > 0) {
        return process.env.OPENAI_API_KEY.trim();
      }
      return piHost ? piHost.getProviderApiKey('openai') : null;
    },
    ensurePushInitialized,
    getOrCreateVapidKeys,
    getUiSessionTokenFromRequest,
    writeSettingsToDisk,
    addOrUpdatePushSubscription,
    removePushSubscription,
    addOrUpdateApnsToken,
    removeApnsToken,
    updateUiVisibility,
    clearPendingPushBadge: () => clearPendingPushBadge(),
    clearSessionPushNotifications: (sessionId, options) => notificationTriggerRuntime.clearSessionPushNotifications(sessionId, options),
    isUiVisible,
    getUiNotificationClients: () => uiNotificationClients,
    writeSseEvent,
    setPushInitialized,
    fs,
    os,
    path,
    server,
    cliEntry: fileURLToPath(new URL('../bin/cli.js', import.meta.url)),
    pialoDataDir: PIALO_DATA_DIR,
    readModelsMetadata: async () => {
      if (!piHost) return {};
      const generation = await piHost.generation.getGeneration();
      const providers: Record<string, { id: string; name: string; models: Record<string, JsonValue> }> = {};
      for (const model of generation.runtime.getAvailableSnapshot()) {
        const provider = providers[model.provider] ?? { id: model.provider, name: model.provider, models: {} };
        provider.models[model.id] = {
          id: model.id,
          name: model.name,
          reasoning: model.reasoning,
          attachment: model.input.includes('image'),
          modalities: { input: [...model.input], output: ['text'] },
          cost: {
            input: model.cost.input,
            output: model.cost.output,
            cache_read: model.cost.cacheRead,
            cache_write: model.cost.cacheWrite,
          },
          limit: { context: model.contextWindow, output: model.maxTokens },
        };
        providers[model.provider] = provider;
      }
      return providers;
    },
    isLocalOnlyPushRequest: (req, uiSessionToken) => clientPushAccess.isLocalOnlyRequest(req, uiSessionToken),
    desktopUpdater,
  });
  uiAuthController = bootstrapResult.uiAuthController; desktopWork.registerRoute(app, { hasDesktopRuntimeConfig: Boolean(getDesktopRuntimeConfig), isAuthorized: (req, res) => isRequestAuthorized(req, res, { tunnelAuthController, uiAuthController }) });
  piHostTrashFile = isCallback(options.trashFile) ? options.trashFile : null;
  piHost = createHost(server);
  realtimeProxyRuntime = attachRealtimeProxy({
    app,
    server,
    getDesktopRuntimeConfig,
    getUiAuthController: () => uiAuthController,
    getTunnelAuthController: () => tunnelAuthController,
    isRequestOriginAllowed,
  });

  const tunnelRuntimeContext = tunnelWiringRuntime.initialize(app, port, Boolean(uiPassword?.trim()));
  const { tunnelService, startTunnelWithNormalizedRequest } = tunnelRuntimeContext;
  tunnelRuntimeContextHolder = tunnelRuntimeContext;

  const relayService = createRelayService({
    crypto,
    readSettingsFromDiskMigrated,
    writeSettingsToDisk,
    relayKeyStore,
    getLocalPort: () => tunnelRuntimeContext.getActivePort(),
    hostLock: createRelayHostLock({
      lockFilePath: path.join(PIALO_DATA_DIR, 'relay-host.lock'),
      fs,
      process,
    }),
    allowPassiveHost: process.env.PIALO_RELAY_HOST === 'on'
      || (process.env.PIALO_RELAY_HOST !== 'off' && process.env.PIALO_ELECTRON_DEV !== '1'),
    hasRelayDemand: async () => {
      const [pendingRelay, deviceRelay] = await Promise.allSettled([
        clientPairingRuntime.hasActiveRelaySession(),
        remoteClientAuthRuntime.hasActiveRelayClients(),
      ]);
      if (pendingRelay.status === 'fulfilled' && pendingRelay.value) return true;
      if (deviceRelay.status === 'fulfilled' && deviceRelay.value) return true;
      if (pendingRelay.status === 'rejected') throw pendingRelay.reason;
      if (deviceRelay.status === 'rejected') throw deviceRelay.reason;
      return false;
    },
  });
  relayServiceInstance = relayService;
  relayService.registerRoutes(app, server);
  registerSessionProjectRoutes(app, {
    validateDirectoryPath,
    registerSessionProject: settingsRuntime.registerSessionProject,
    resolveSessionDirectory: async (sessionID, directoryHint) => piHost
      ? (piHost.stateStore.get(sessionID)?.directory
        ?? (directoryHint ? await piHost.sessionManager.directoryOf(sessionID, directoryHint) : null)
        ?? await piHost.sessionManager.directoryOf(sessionID))
      : null,
    emitWorktreeChanged: ({ directories, at }) => emitPialoEvent('pialo:worktree-changed', { directories, at }),
  });
  await featureRoutesRuntime.registerRoutes(app, {
    clientReloadDelayMs: CLIENT_RELOAD_DELAY_MS,
    environmentStore,
    environmentRuntime,
    listConfiguredProjects,
    scheduledWorktreeBridge,
    crypto,
    fs,
    os,
    path,
    fsPromises,
    spawn,
    resolveGitBinaryForSpawn,
    createFsSearchRuntime: createFsSearchRuntimeFactory,
    pialoDataDir: PIALO_DATA_DIR,
    pialoUserConfigRoot: PIALO_USER_CONFIG_ROOT,
    managedChatsRoot: PIALO_CHATS_DIR,
    normalizeDirectoryPath,
    resolveProjectDirectory,
    resolveOptionalProjectDirectory,
    validateDirectoryPath,
    customThemesDir: PIALO_USER_THEMES_DIR,
    readCustomThemesFromDisk,
    saveImportedTheme,
    deleteImportedTheme,
    refreshRuntimeConfiguration: async () => ({ external: false }),
    formatSettingsResponse,
    readSettingsFromDisk,
    readSettingsFromDiskMigrated,
    persistSettings,
    persistResolvedSettings: (...args) => settingsRuntime.persistResolvedSettings(...args),
    integrateSessions: piHost ? piHost.sessionManager : null, generateCommitMessage: createHostCommitMessageGenerator(() => piHost), isCheckoutBusy: (directory, excludeSessionIds) => piHost?.isCheckoutBusy(directory, excludeSessionIds) ?? false,
    takeSetAsideSettingsFiles: () => settingsRuntime.takeSetAsideSettingsFiles(),
    sanitizeProjects: sanitizeProjectList,
    buildAugmentedPath,
    projectConfigRuntime,
    scheduledTasksRuntime,
    scheduledTaskService,
    getPialoEventClients: () => uiPialoEventClients,
    writeSseEvent,
    worktreeBootstrapStore,
    disposeDirectoryTree: async (directory) => {
      if (piHost) await piHost.sessionManager.disposeDirectoryTree(directory, { timeoutMs: 4000 });
    },
    readMessageByEntryId: (directory, sessionId, entryId) => (piHost ? piHost.sessionManager.readMessageByEntryId(directory, sessionId, entryId) : Promise.resolve(null)), sessionSearchIndex: sessionSearchRuntime.index, visualizations: () => piHost?.visualizations ?? null,
    usageStatsService: createUsageStatsRuntime({ dataDir: PIALO_DATA_DIR, listProjects: async () => (await listConfiguredProjects()).map((project) => ({ id: project.id, path: project.path })), resolvePrimaryWorktreeRoot: async (directory) => (await resolvePrimaryWorktreeRoot(directory)).root }),
    registerPiImageRoutes: (app) => {
      const serveImage = (req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        const sessionId = req.params.sessionId;
        const hash = req.params.hash;
        const served = sessionId && hash ? piHost?.images.serve(sessionId, hash) : undefined;
        if (!served) {
          res.status(404).send('not found');
          return;
        }
        res.setHeader('Content-Type', served.mimeType);
        res.setHeader('Content-Length', String(served.bytes.byteLength));
        if (req.method === 'HEAD') {
          res.status(200).end();
          return;
        }
        res.status(200).end(served.bytes);
      };
      app.get('/api/pi/images/:sessionId/:hash', serveImage);
      app.head('/api/pi/images/:sessionId/:hash', serveImage);
    },
  });
  const startupPipelineResult = await startupPipelineRuntime.run({
    app,
    server,
    express,
    fs,
    path,
    uiAuthController, hasUiPassword: () => Boolean(isString(uiPassword) && uiPassword.trim().length > 0),
    buildAugmentedPath,
    searchPathFor,
    isExecutable,
    probeExecutable: probeWindowsAppsExecutable,
    isRequestOriginAllowed,
    rejectWebSocketUpgrade,
    terminalHeartbeatIntervalMs: TERMINAL_INPUT_WS_HEARTBEAT_INTERVAL_MS,
    terminalRebindWindowMs: TERMINAL_INPUT_WS_REBIND_WINDOW_MS,
    terminalMaxRebindsPerWindow: TERMINAL_INPUT_WS_MAX_REBINDS_PER_WINDOW,
    environmentRuntime,
    // SAFETY: both signatures carry a JSON object under `properties`; the pipeline only emits wire values.
    broadcastUiEvent: (event) => broadcastPialoUiEvent(event as Parameters<typeof broadcastPialoUiEvent>[0]),
    staticRoutesRuntime,
    process,
    crypto,
    normalizeTunnelBootstrapTtlMs,
    readSettingsFromDiskMigrated,
    tunnelAuthController,
    startTunnelWithNormalizedRequest,
    gracefulShutdown,
    getSignalsAttached: () => signalsAttached,
    setSignalsAttached: (value) => {
      signalsAttached = value;
    },
    syncToHmrState: () => {},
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
    dictationModelsDir: path.join(PIALO_USER_CONFIG_ROOT, 'speech-models'),
    attachPiWebSocket: () => {
      if (piHost && server) piHost.attachWebSocket(server);
    },
  });
  terminalRuntime = startupPipelineResult.terminalRuntime;
  dictationRuntime = startupPipelineResult.dictationRuntime;

  try {
    await scheduledTasksRuntime.start();
  } catch (error) {
    console.warn('[ScheduledTasks] Failed to start runtime:', (isRecord(error) && error.message) || error);
  }

  void relayService.reconcile();

  relayReconcileTimer = setInterval(() => {
    void relayService.reconcile();
  }, 60_000);
  relayReconcileTimer.unref?.();

  return {
    expressApp: app,
    httpServer: server,
    getPort: () => tunnelRuntimeContext.getActivePort(),
    getTunnelUrl: () => tunnelService.getPublicUrl(),
    getQuitRiskStatus: () => ({
      tunnel: {
        active: Boolean(tunnelService.getPublicUrl()),
      },
      scheduledTasks: scheduledTasksRuntime.getStatus(),
    }), getUpdateIdleStatus: desktopWork.getUpdateIdleStatus, subscribeLocalWork: desktopWork.subscribe,
    stop: (shutdownOptions: { exitProcess?: boolean } = {}) => gracefulShutdown({ exitProcess: shutdownOptions.exitProcess ?? false }),
  };
}

runCliEntryIfMain({
  process,
  currentFilename: fileURLToPath(new URL('./index.js', import.meta.url)),
  parseServeCliOptions,
  defaultPort: DEFAULT_PORT,
  cloudflareProvider: TUNNEL_PROVIDER_CLOUDFLARE,
  managedLocalMode: TUNNEL_MODE_MANAGED_LOCAL,
  setExitOnShutdown: (value) => {
    exitOnShutdown = value;
  },
  startServer: main,
});
export {
  gracefulShutdown,
  restartPiHost,
  main as startWebUiServer,
  parseServeCliOptions as parseArgs,
};
