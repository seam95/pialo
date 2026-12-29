import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, net as electronNet, Notification, powerMonitor, powerSaveBlocker, protocol, session, shell, systemPreferences, webContents } from 'electron';
import contextMenu from 'electron-context-menu';
import log from 'electron-log/main.js';
import dgram from 'node:dgram';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import updaterPkg from 'electron-updater';
import { z } from 'zod';
import { ElectronSshManager } from './ssh-manager.mjs';
import { collectLocalFileDiagnostics, collectSshBufferDiagnostics } from '@pialo/web/server/lib/diagnostics/local-files.js';
import { mutateJsonFileLocked, persistSettingRootQuietly, writeFileAtomicWithRetry } from './windows-file-replace.mjs';
import { COMMANDS_SAFE_FOR_REMOTE, createLocalSender } from './local-sender.mjs';
import { createRendererDiagnosticsHost } from './renderer-diagnostics-host.mjs';
import { persistMainWindowState, recordWindowedBounds } from './window-state.mjs';
import { createWindowGeometryState } from './window-geometry-state.mjs';
import { createClientTokenSharing } from './client-token-sharing.mjs';
import { keepCameraFromAppWindows } from './app-permissions.mjs';
import { attachWindowEvents, handleWindowTransparencyCommand, isNativeWindowVisible } from './window-events.mjs';
import { createTrayController } from './tray.mjs';
import { buildDockMenuTemplate, buildUnreadJumpList, isJumpListSessionId } from './dock-menu.mjs';
import { createSessionLinkGate } from './session-link-gate.mjs';
import { applyDevDockIdentity, applyDockBadge } from './dev-dock-identity.mjs';
import { attachDevWindowTape } from './dev-window-tape.mjs';
import { stopEmbeddedServer } from './server-shutdown.mjs';
import { describeStartupEnvironmentOverrides, resolveStartupUrlProbePlan } from './startup-url-selection.mjs';
import { clearAppCache } from './app-cache.mjs';
import { hideWindow, isWindowHidePending, showWindow } from './window-hide.mjs';
import { parseExternalUrl } from './external-url-policy.mjs';
import { createWindowNavigationGuards } from './window-navigation-guards.mjs';
import { createWindowsStayAwake } from './windows-stay-awake.mjs';
import { createKeepAwake, watchLocalWork } from './keep-awake.mjs';
import { attachMacTrafficLightRefreshers, setMacTrafficLightHeaderHeight } from './window-traffic-lights.mjs';
import { shouldBlockPreviewFrameNavigation } from './preview-frame-navigation.mjs';
import {
  BACKGROUND_START_ARG,
  DEEP_LINK_PROTOCOL,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  UI_PROTOCOL,
  buildMainWindowOptions,
  buildRendererAdditionalArguments,
  buildStartupSplashUrl,
  isStartupSplashUrl,
  getLoginItemOptions,
  getWindowIconPath,
  installPackagedUiRequestHandler,
  installStartupMarkSink,
  isDev,
  macosMajorVersion,
  readLoginItemSettings,
  readSettingsRoot,
  readSettingsRootStrict,
  readPreferredLocale,
  readThemeSource,
  resolveMainWindowBounds,
  resolveSplashBackgroundColor,
  settingsFilePath,
  shellEnvironmentAbort,
  shouldStartInBackground,
  shouldUsePackagedUi,
  startShellEnvironmentProbe,
  startupStartedAt,
  takeDeferredAppEvents,
  takeEarlyWindow,
  wasEarlyWindowClosed,
} from './early-startup.mjs';
import { sanitizeRuntimeRequestHeaders } from './runtime-request-headers.mjs';
import {
  LOCAL_HOST_ID,
  buildStoredHostEntry,
  normalizeHostUrl,
  sanitizeClientTokenForStorage,
  sanitizeHostRelayForStorage,
} from './desktop-hosts-storage.mjs';
import { isSplashColor, redactHostsConfigForRemote } from './remote-page-policy.mjs';
import { connectDefaultSshInstanceAtStartup, resolveDefaultSshInstanceId } from './startup-ssh.mjs';
import { findReusableHostWindowIndex, normalizeNotificationInput, notificationOpenSessionPayload, parseSessionRoute, readTrimmedString, resolveHostEntryForRuntimeKey, resolveSenderHostId, runtimeKeyForDeepLinkHost, stampForwardedNotification } from './notification-host-routing.mjs';
import { isPackagedUiRuntimeRequest } from './packaged-ui-routing.mjs';
import { RUNTIME_CONFIG_SCRIPT, RUNTIME_CONFIG_SCRIPT_PATHNAME, bootRuntimeForWindow, createRuntimeConfigGate, injectRuntimeConfig, readPackagedWindowRuntimeConfig, recordWindowRuntimeKey, windowCredentials } from './packaged-runtime-config.mjs';
import { settleMainProcessCompileCache } from './compile-cache.mjs';
import { probeDirectHostWithRetry } from './host-probe-policy.mjs';
import { probeElectronHostWithDeadline } from './electron-host-probe.mjs';
import { requestRemoteHostUpdate } from './remote-host-update.mjs';
import { assertUpdaterCapability, enableMacosDirectContentsUpdates, inspectMacCodeSignature, readLinuxPackageType } from './updater-capability.mjs';
import { makeAppImageInstallAtomic } from './appimage-install.mjs';
import { relaunchInstalledApp, runsFromAppImage } from './linux-relaunch.mjs';
import { installDownloadedDesktopUpdate } from './update-install.mjs';
import { buildDesktopUpdateCheckResult, checkForDesktopUpdate, formatDesktopReleaseNotes } from './updater-check.mjs';
import { createSystemShutdownTracker, downloadDesktopUpdateWithProgress, handleDesktopUpdatePreferenceCommand, isAutoUpdateSupported, planQuitUpdate, readAutoUpdateEnabled, startBackgroundDesktopUpdateDownload, tryInstallUpdateOnQuit } from './auto-update.mjs';
import { createUpdateTransfer } from './update-transfer.mjs';
import { createIdleUpdateQueue } from './idle-update.mjs';
import { resolveUpdaterChannel } from './updater-channel.mjs';
import { createContextMenuLabels, menuLabel, normalizeMenuLocale, roleMenuItem } from './menu-locales.mjs';
import { menuAccelerator, normalizeMenuShortcuts } from './menu-shortcuts.mjs';
import { contextMenuItems, createCopyLinkMenuHook } from './context-menu-clipboard.mjs';
import { cancelInterruptedDownloads } from './download-interrupt.mjs';
import { createCopyMenuAction } from './menu-copy-action.mjs';
import {
  buildGitHubReleaseUrl,
  describeDisabledUpdaterReason,
  describeUpdaterFeedTarget,
  isCanaryVersion,
  isUpdateChannel,
  normalizeUpdateChannel,
  resolveUpdaterFeed,
} from './updater-feed.mjs';
import {
  buildLinuxInstalledApps,
  buildLinuxOpenSpecs,
  runLinuxSpecChain,
  fetchLinuxAppIcons,
  filterLinuxInstalledApps,
  readLinuxDesktopEntries,
} from './linux-app-discovery.mjs';
import { createWindowsAppDiscovery } from './windows-app-discovery.mjs';
import { buildMacOpenFileSpecs, buildMacOpenProjectSpecs } from './macos-app-discovery.mjs';
import {
  readLinuxAutostartEnabled,
  setLinuxAutostartEnabled,
} from './linux-autostart.mjs';
import { reconcileAppImageDesktopEntry } from './linux-desktop-entry.mjs';
import { unsupportedAppSpecificOpenError, validateLocalPath } from './path-open-utils.mjs';
import { parsePairingDeepLink } from './pairing-deep-link.mjs';
import { attachRendererRecovery, takeSafeStart } from './renderer-recovery.mjs';
import { createLoadFailureWarningFilter } from './load-failure-warnings.mjs';
import { mintOutsideFileGrant } from '@pialo/web/server/lib/fs/routes.js';
import { openWindowsShellTarget } from '@pialo/web/server/lib/fs/windows-shell-open.js';
import { fetchUpdateNotes } from '@pialo/web/server/lib/changelog/update-notes.js';
import { compareVersions } from '@pialo/web/server/lib/version-order.js';
import { applyConnectAttemptTimeout } from '@pialo/web/server/lib/network-defaults.js';
import { builtInSkillsDirFor } from './desktop-server-env.mjs';
import { applyLocalServerEnv, chooseLocalServerPort, lanBlockedWarning, resolveLocalServerConfig } from './local-server-config.mjs';
import { createBackgroundServer, createServerServiceCommands } from './server-service/background.mjs';
import { createDesktopServerService, isServerServiceEnabled, resolveServiceEntry, serverServiceSwitch, serviceAnswers, serviceBuildId, stopRunningService } from './server-service/desktop.mjs';
import { installLinuxPackage } from './linux-package-install.mjs';
import { createMacLoginAgent, reconcileMacLoginItems } from './server-service/login-agent.mjs';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// external: #3399 Increase Node auto-family connection timeout because 250 ms aborts handshakes to distant providers.
applyConnectAttemptTimeout();

try {
  process.chdir(os.homedir());
} catch {
}

log.initialize();
log.transports.file.maxSize = 5 * 1024 * 1024;
log.transports.file.level = 'info';
log.transports.console.level = isDev ? 'debug' : 'warn';

Object.assign(console, log.functions);

const printProcessWarning = process.listeners('warning').find((listener) => listener.name === 'onWarning');
if (printProcessWarning) {
  const shouldReportWarning = createLoadFailureWarningFilter();
  process.off('warning', printProcessWarning);
  process.on('warning', (warning) => {
    if (shouldReportWarning(warning)) printProcessWarning(warning);
    else log.debug(`electron: ${warning.message}`);
  });
}

const STARTUP_PERF_ENABLED_VALUES = new Set(['1', 'true']);
const ELECTRON_STARTUP_PERF_PHASES = new Set([
  'electron.entry',
  'electron.app.ready',
  'electron.window.created',
  'electron.main.loaded',
  'electron.server.start',
  'electron.server.ready',
  'electron.navigation.start',
  'electron.navigation.ready',
  'electron.renderer.dom-ready',
  'electron.renderer.loaded',
  'electron.window.ready-to-show',
]);
const ELECTRON_STARTUP_DOCUMENT_CLASSES = new Set(['splash', 'application']);
const logElectronStartupEvent = ({ phase, at, totalDurationMs, durationMs, documentClass }) => {
  const enabled = STARTUP_PERF_ENABLED_VALUES.has(String(process.env.PIALO_STARTUP_PERF ?? '').toLowerCase());
  if (!enabled || !ELECTRON_STARTUP_PERF_PHASES.has(phase)) return;
  const event = { phase, at, totalDurationMs };
  if (Number.isFinite(durationMs) && durationMs >= 0) event.durationMs = durationMs;
  if (ELECTRON_STARTUP_DOCUMENT_CLASSES.has(documentClass)) event.documentClass = documentClass;
  log.info('[startup-performance]', event);
};
const recordElectronStartupPerformance = (phase, details = {}) => {
  logElectronStartupEvent({
    phase,
    at: Date.now(),
    totalDurationMs: Math.max(0, performance.now() - startupStartedAt),
    durationMs: details.durationMs,
    documentClass: details.documentClass,
  });
};
installStartupMarkSink(logElectronStartupEvent);
recordElectronStartupPerformance('electron.main.loaded');
const classifyStartupDocument = (url) => String(url || '').startsWith('data:') ? 'splash' : 'application';

const LOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
try {
  const logPath = log.transports.file.getFile().path;
  const logDir = path.dirname(logPath);
  const cutoff = Date.now() - LOG_MAX_AGE_MS;
  for (const entry of fs.readdirSync(logDir)) {
    const candidate = path.join(logDir, entry);
    try {
      const info = fs.statSync(candidate);
      if (info.isFile() && info.mtimeMs < cutoff) {
        fs.unlinkSync(candidate);
      }
    } catch {
    }
  }
} catch {
}

try {
  if (!app.isDefaultProtocolClient(DEEP_LINK_PROTOCOL) && !app.setAsDefaultProtocolClient(DEEP_LINK_PROTOCOL)) {
    console.warn('[electron] deep-link protocol registration was refused');
  }
} catch (error) {
  console.warn('[electron] failed to register deep-link protocol:', error);
}

const readAppMetadata = () => {
  const candidates = [
    path.join(__dirname, 'package.json'),
    path.join(__dirname, '..', 'package.json'),
    path.join(app.getAppPath?.() || '', 'package.json'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed?.name === '@pialo/electron' && typeof parsed.version === 'string') {
        return { name: parsed.name, version: parsed.version };
      }
    } catch {
    }
  }
  return { name: '@pialo/electron', version: app.getVersion() };
};

const APP_METADATA = readAppMetadata();
const APP_VERSION = APP_METADATA.version;

const LOCAL_DESKTOP_CLIENT_KIND = 'desktop-local';
const LOCAL_DESKTOP_CLIENT_DEDUPE_KEY = 'desktop-local';
const REMOTE_DESKTOP_CLIENT_KIND = 'desktop';
const ENV_OVERRIDE_HOST_ID = '__env';
const ISSUES_URL = process.env.PIALO_ISSUES_URL?.trim() || '';
const GITHUB_BUG_REPORT_URL = ISSUES_URL ? `${ISSUES_URL}/new?template=bug_report.yml` : '';
const GITHUB_FEATURE_REQUEST_URL = ISSUES_URL ? `${ISSUES_URL}/new?template=feature_request.yml` : '';
const DISCORD_INVITE_URL = process.env.PIALO_DISCORD_URL?.trim() || '';
const INSTALLED_APPS_CACHE_TTL_SECS = 60 * 60 * 24;
const INSTALLED_APPS_CACHE_FILE = 'discovered-apps.json';
const INSTALLED_APPS_CACHE_VERSION = 5;
const LINUX_DESKTOP_ENTRIES_CACHE_TTL_MS = 30_000;
const { autoUpdater } = updaterPkg;

const state = {
  serverHandle: null,
  sidecarUrl: null,
  localUiUrl: null,
  localOrigin: null,
  apiBaseUrl: null,
  clientToken: null,
  requestHeaders: {},
  bootOutcome: null,
  startupResolved: false,
  initScript: null,
  earlyNavigation: null,
  mainWindow: null,
  quitRequested: false,
  quitConfirmed: false,
  quitInProgress: false,
  quitConfirmationPending: false,
  stopServerOnQuit: false,
  startingServer: null,
  backgroundShutdownComplete: false,
  backgroundShutdownPromise: null,
  sshShutdownPromise: null,
  installingUpdate: false,
  updateInstallPending: false,
  pendingUpdate: null,
  updaterChannel: null,
  updaterSource: null,
  updaterDisabled: true,
  macUpdateSignature: null,
  updateCheck: null,
  updateDownloadPromise: null,
  updateDownloadVersion: null,
  unreachableHosts: new Set(),
  windowCounter: 1,
  focusedWindowIds: new Set(),
  sshStatuses: new Map(),
  sshLogs: new Map(),
  trayController: null,
  trayFocusListener: null,
  lastFocusedWindowId: null,
};

const keepAwakeBlocker = process.platform === 'win32' ? createWindowsStayAwake({ log }) : powerSaveBlocker;
const keepAwake = createKeepAwake({
  blocker: keepAwakeBlocker,
  power: powerMonitor,
  watch: (report) => (typeof state.serverHandle?.subscribeLocalWork === 'function'
    ? state.serverHandle.subscribeLocalWork(report)
    : watchLocalWork(() => state.sidecarUrl, readDesktopLocalClientToken, report)),
  save: (mutate) => mutateSettingsRoot(mutate),
});

const readDesktopMinimizeToTrayStatus = () => {
  const supported = process.platform === 'win32' || process.platform === 'linux';
  return {
    supported,
    enabled: supported && readSettingsRoot().desktopMinimizeToTrayEnabled === true,
  };
};

const shouldHideMainWindowToTray = (browserWindow) => {
  if (process.platform !== 'win32' && process.platform !== 'linux') return false;
  if (!state.trayController) return false;
  if (!browserWindow || browserWindow.isDestroyed()) return false;
  return readSettingsRoot().desktopMinimizeToTrayEnabled === true;
};

const quitRisk = {
  hasActiveTunnel: false,
  hasRunningScheduledTasks: false,
  hasEnabledScheduledTasks: false,
  runningScheduledTasksCount: 0,
  enabledScheduledTasksCount: 0,
};

const shouldRequireQuitConfirmation = () =>
  quitRisk.hasActiveTunnel
  || quitRisk.hasRunningScheduledTasks
  || quitRisk.hasEnabledScheduledTasks;

const quitConfirmationMessage = () => {
  const reasons = [];
  if (quitRisk.hasActiveTunnel) {
    reasons.push('an active tunnel');
  }
  if (quitRisk.runningScheduledTasksCount > 0) {
    reasons.push(`${quitRisk.runningScheduledTasksCount} running scheduled task${quitRisk.runningScheduledTasksCount === 1 ? '' : 's'}`);
  }
  if (quitRisk.enabledScheduledTasksCount > 0) {
    reasons.push(`${quitRisk.enabledScheduledTasksCount} enabled scheduled task${quitRisk.enabledScheduledTasksCount === 1 ? '' : 's'}`);
  }
  if (reasons.length === 0) {
    return 'Background processes (sidecar, SSH sessions) will be stopped.';
  }
  return `Pialo detected ${reasons.join(', ')}. Quitting now will stop sidecar/background processes and may interrupt pending work.`;
};

const shutdownBackgroundServices = () => {
  if (!state.backgroundShutdownPromise) {
    keepAwake.dispose();
    shellEnvironmentAbort.abort();
    state.backgroundShutdownPromise = Promise.all([
      startShellEnvironmentProbe().catch(() => {}),
      killSidecar(),
      shutdownSshSessions(),
      rendererDiagnosticsHost.stop(),
    ]).finally(() => {
      state.backgroundShutdownComplete = true;
    });
  }
  return state.backgroundShutdownPromise;
};

const shutdownSshSessions = async () => {
  if (state.sshShutdownPromise) {
    await state.sshShutdownPromise;
    return;
  }

  state.sshShutdownPromise = sshManager.shutdownAll().catch((error) => {
    log.warn('[electron] failed to stop SSH sessions:', error);
  }).finally(() => {
    state.sshShutdownPromise = null;
  });

  await state.sshShutdownPromise;
};

const RENDERER_STORAGE_FLUSH_TIMEOUT_MS = 500;

const flushRendererStorage = async () => {
  const pages = BrowserWindow.getAllWindows()
    .filter((window) => !window.isDestroyed())
    .map((window) => window.webContents
      .executeJavaScript("window.dispatchEvent(new Event('pialo:flush-persisted-state'))", true)
      .catch(() => undefined));
  await Promise.race([
    Promise.all(pages),
    new Promise((resolve) => setTimeout(resolve, RENDERER_STORAGE_FLUSH_TIMEOUT_MS)),
  ]);
  try {
    session.defaultSession.flushStorageData();
  } catch (error) {
    log.warn('[electron] storage flush before quit failed:', error);
  }
};

const prepareForQuit = () => {
  state.quitRequested = true;
  state.quitConfirmed = true;
  state.installingUpdate = false;
  state.quitConfirmationPending = false;

  if (state.trayController) {
    try {
      state.trayController.destroy();
    } catch {
    }
    state.trayController = null;
  }
  if (state.trayFocusListener) {
    app.removeListener('browser-window-focus', state.trayFocusListener);
    state.trayFocusListener = null;
  }

  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    try {
      debounceWindowStatePersist(state.mainWindow, true);
    } catch {
    }
  }

  keepAwake.dispose();
  idleUpdateQueue.stop();

  return Promise.all([flushRendererStorage(), shutdownBackgroundServices(), windowGeometryState.settled()]);
};

const isLinuxPackageInstall = () => process.platform === 'linux'
  && app.isPackaged
  && ['deb', 'rpm'].includes(readLinuxPackageType());

const devRelaunchExitCode = Number(process.env.PIALO_ELECTRON_DEV_RELAUNCH_EXIT_CODE) || null;

const relaunchApp = () => devRelaunchExitCode || relaunchInstalledApp({ app, isLinuxPackageInstall });

const systemShutdown = createSystemShutdownTracker({ log, onCommitted: () => { state.quitRequested = true; } });
const deferredUpdateFile = () => path.join(app.getPath('userData'), 'deferred-update');
const clearDeferredUpdateFile = () => { try { fs.rmSync(deferredUpdateFile(), { force: true }); } catch {} };
const wasDeferredUpdate = (version) => { try { return fs.readFileSync(deferredUpdateFile(), 'utf8').trim() === updateReleaseKey(version); } catch { return false; } };
const queueIfDeferred = (release) => { if (release && keepsServerAfterQuit() && isDesktopAutoUpdateEnabled() && isDesktopAutoUpdateSupported() && wasDeferredUpdate(release.version)) void idleUpdateQueue.queue(release); };
const updateReleaseKey = (version) => `${APP_VERSION}:${state.updaterChannel}:${version}`;
const isDesktopAutoUpdateEnabled = () => readAutoUpdateEnabled(readSettingsRoot);
const isDesktopAutoUpdateSupported = () => isAutoUpdateSupported({ app, isLinuxPackageInstall, isMacSignatureSupported: () => getMacUpdateSignature().supported });
const quitUpdateCandidate = () => (state.pendingUpdate?.downloaded && isDesktopAutoUpdateEnabled() && isDesktopAutoUpdateSupported() ? state.pendingUpdate : null);

const performConfirmedQuit = async ({ relaunch = false, installOnQuit = true, candidate = quitUpdateCandidate(), deferred = false } = {}) => {
  if (state.updateInstallPending) { log.info('[electron] quit suppressed: update install owns the exit'); return; }
  if (state.quitInProgress) return;
  state.quitInProgress = true;
  const osShuttingDown = systemShutdown.isActive();
  const release = !relaunch && installOnQuit && !osShuttingDown && candidate === quitUpdateCandidate() ? candidate : null;
  const plan = deferred && release ? 'defer' : await planQuitUpdate({ release, keepRunning: keepsServerAfterQuit(), server: state.serverHandle });
  const installAfterQuit = plan === 'install' && release === quitUpdateCandidate() && !systemShutdown.isActive();
  if (plan === 'defer') {
    log.info('[electron] update deferred on quit: background server not confirmed idle');
    try { fs.writeFileSync(deferredUpdateFile(), updateReleaseKey(release.version)); } catch (error) { log.warn('[electron] could not save update deferral', error); }
  }
  if (installAfterQuit) state.stopServerOnQuit = true;
  try { await prepareForQuit(); } catch (error) { log.warn('[electron] background shutdown failed:', error); } finally {
    if (installAfterQuit) {
      if (release === state.pendingUpdate && !systemShutdown.isActive()) {
        clearDeferredUpdateFile();
        if (tryInstallUpdateOnQuit({ app, autoUpdater, state, log, readAutoUpdateEnabled: isDesktopAutoUpdateEnabled, isLinuxPackageInstall, isMacSignatureSupported: () => getMacUpdateSignature().supported, onFallbackExit: () => app.exit(0) })) return;
      } else log.warn('[electron] skipped install-on-quit', { releaseChanged: release !== state.pendingUpdate, osShuttingDown: systemShutdown.isActive() });
    }
    app.exit(relaunch ? relaunchApp() : 0);
  }
};

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => void performConfirmedQuit({ installOnQuit: false }));
}

const macLoginAgent = process.platform === 'darwin' && app.isPackaged
  ? createMacLoginAgent({ app, mainExecutable: process.execPath })
  : { available: false, enabled: () => false, set: () => false };
let attachedToRunningService = false;
let macAgentAtStart;
const serverServiceEnabled = () => (
  attachedToRunningService
  || isServerServiceEnabled({ packaged: app.isPackaged })
  || (macAgentAtStart ??= macLoginAgent.available && macLoginAgent.enabled())
);
const backgroundServer = createBackgroundServer({
  isServiceEnabled: serverServiceEnabled,
  readSettingsRoot,
  mutateSettingsRoot: (mutator) => mutateSettingsRoot(mutator),
});
const keepsServerAfterQuit = () => backgroundServer.keepsRunning() && !state.stopServerOnQuit && !state.updateInstallPending;
const reconcileMacLoginItem = () => reconcileMacLoginItems({
  app,
  agent: macLoginAgent,
  wantsAgent: macLoginAgent.available && serverServiceEnabled() && backgroundServer.keepsRunning(),
  backgroundArg: BACKGROUND_START_ARG,
  log,
});
const quitAndStopServer = () => { state.stopServerOnQuit = true; void requestQuitWithConfirmation({ stopServer: true }); };
const serverServiceCommands = createServerServiceCommands({
  background: backgroundServer, getHandle: () => state.serverHandle,
  onKeepRunningChanged: () => {
    const keepRunning = backgroundServer.keepsRunning();
    applyApplicationMenu();
    state.trayController?.refresh({ keepServerRunning: keepRunning, locale: readPreferredLocale() });
    if (!keepRunning) { clearDeferredUpdateFile(); idleUpdateQueue.cancel(); }
    reconcileMacLoginItem();
  },
});

const requestQuitWithConfirmation = async ({ stopServer = false, relaunch = false, installOnQuit = true } = {}) => {
  const candidate = !relaunch && installOnQuit ? quitUpdateCandidate() : null;
  const plan = await planQuitUpdate({ release: candidate, keepRunning: !stopServer && keepsServerAfterQuit(), server: state.serverHandle });
  if (!stopServer && plan !== 'install' && keepsServerAfterQuit()) {
    await performConfirmedQuit({ relaunch, installOnQuit, candidate, deferred: plan === 'defer' });
    return;
  }
  await refreshQuitRiskFlags();

  if (!shouldRequireQuitConfirmation()) {
    await performConfirmedQuit({ relaunch, installOnQuit, candidate, deferred: plan === 'defer' });
    return;
  }

  if (state.quitConfirmationPending) {
    return;
  }
  state.quitConfirmationPending = true;

  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const visible = windows.find((window) => window.isVisible());
  if (!visible) {
    const hidden = windows.find((window) => !window.isVisible());
    if (hidden) {
      showWindow(hidden);
      hidden.focus();
    }
  }

  try {
    const result = await dialog.showMessageBox({
      type: 'warning', title: 'Quit Pialo?', message: 'Quit Pialo?', detail: quitConfirmationMessage(),
      buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1,
    });
    state.quitConfirmationPending = false;
    if (result.response === 0) await performConfirmedQuit({ relaunch, installOnQuit, candidate, deferred: plan === 'defer' });
    else { state.quitRequested = false; if (stopServer) state.stopServerOnQuit = false; }
  } catch (error) {
    state.quitConfirmationPending = false;
    state.quitRequested = false;
    if (stopServer) state.stopServerOnQuit = false;
    log.warn('[electron] quit confirmation dialog failed:', error);
  }
};

const refreshQuitRiskFlags = async () => {
  if (state.serverHandle && typeof state.serverHandle.getQuitRiskStatus === 'function') {
    try {
      const status = await state.serverHandle.getQuitRiskStatus();
      const scheduled = status?.scheduledTasks;
      if (scheduled && typeof scheduled === 'object') {
        const enabledCount = Number(scheduled.enabledScheduledTasksCount ?? 0);
        const runningCount = Number(scheduled.runningScheduledTasksCount ?? 0);
        quitRisk.enabledScheduledTasksCount = Number.isFinite(enabledCount) ? enabledCount : 0;
        quitRisk.runningScheduledTasksCount = Number.isFinite(runningCount) ? runningCount : 0;
        quitRisk.hasEnabledScheduledTasks = Boolean(scheduled.hasEnabledScheduledTasks) || quitRisk.enabledScheduledTasksCount > 0;
        quitRisk.hasRunningScheduledTasks = Boolean(scheduled.hasRunningScheduledTasks) || quitRisk.runningScheduledTasksCount > 0;
      }
      quitRisk.hasActiveTunnel = Boolean(status?.tunnel?.active);
      return;
    } catch {
    }
  }

  const base = typeof state.sidecarUrl === 'string' ? state.sidecarUrl.trim().replace(/\/$/, '') : '';
  if (!base) return;

  const scheduledUrl = `${base}/api/pialo/scheduled-tasks/status`;
  const tunnelUrl = `${base}/api/pialo/tunnel/status`;

  const fetchJson = async (url) => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  };

  const [scheduled, tunnel] = await Promise.all([fetchJson(scheduledUrl), fetchJson(tunnelUrl)]);

  if (scheduled && typeof scheduled === 'object') {
    const enabledCount = Number(scheduled.enabledScheduledTasksCount ?? 0);
    const runningCount = Number(scheduled.runningScheduledTasksCount ?? 0);
    quitRisk.enabledScheduledTasksCount = Number.isFinite(enabledCount) ? enabledCount : 0;
    quitRisk.runningScheduledTasksCount = Number.isFinite(runningCount) ? runningCount : 0;
    quitRisk.hasEnabledScheduledTasks = Boolean(scheduled.hasEnabledScheduledTasks) || quitRisk.enabledScheduledTasksCount > 0;
    quitRisk.hasRunningScheduledTasks = Boolean(scheduled.hasRunningScheduledTasks) || quitRisk.runningScheduledTasksCount > 0;
  }

  if (tunnel && typeof tunnel === 'object') {
    quitRisk.hasActiveTunnel = Boolean(tunnel.active);
  }
};

const sshManager = new ElectronSshManager({
  settingsFilePath: settingsFilePath(),
  appVersion: APP_VERSION,
  emit: (event, detail) => emitToAllWindows(event, detail),
});

const writeJsonFile = async (filePath, data) => {
  await writeFileAtomicWithRetry(filePath, JSON.stringify(data, null, 2));
};

let settingsMutationChain = Promise.resolve();
const mutateSettingsRoot = (mutator) => {
  const filePath = settingsFilePath();
  const next = settingsMutationChain.then(() => (
    mutateJsonFileLocked(filePath, readSettingsRootStrict, (nextRoot) => writeJsonFile(filePath, nextRoot), mutator)
  ));
  settingsMutationChain = next.catch(() => {});
  return next;
};

const desktopDeviceMetadata = () => {
  const platformMap = { darwin: 'macos', win32: 'windows', linux: 'linux' };
  const devicePlatform = platformMap[process.platform];
  let appVersion;
  try {
    appVersion = app.getVersion();
  } catch {
    appVersion = undefined;
  }
  return {
    ...(devicePlatform ? { devicePlatform } : {}),
    ...(appVersion ? { appVersion } : {}),
  };
};

const getOrCreateDesktopInstallId = async () => {
  const existing = readSettingsRoot().desktopInstallId;
  if (typeof existing === 'string' && existing.trim()) return existing.trim();
  const generated = globalThis.crypto.randomUUID();
  await persistSettingRootQuietly(mutateSettingsRoot, log.warn.bind(log), '[electron] failed to persist desktopInstallId:', (root) => {
    if (typeof root.desktopInstallId === 'string' && root.desktopInstallId.trim()) return root;
    root.desktopInstallId = generated;
    return root;
  });
  const after = readSettingsRoot().desktopInstallId;
  return typeof after === 'string' && after.trim() ? after.trim() : generated;
};

const sameOrigin = (left, right) => {
  if (!left || !right) return false;
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
};

const shouldUseSameOriginDevProxy = (uiUrl, apiBaseUrl) => (
  isDev
  && uiUrl
  && apiBaseUrl
  && !shouldUsePackagedUi()
  && !sameOrigin(uiUrl, apiBaseUrl)
  && isLocalRuntimeUrl(apiBaseUrl)
);

const buildRendererRuntimeConfig = (uiUrl, runtimeConfig = {}) => {
  const apiBaseUrl = typeof runtimeConfig.apiBaseUrl === 'string' ? runtimeConfig.apiBaseUrl : (state.apiBaseUrl || '');
  const { clientToken, requestHeaders } = windowCredentials(runtimeConfig, state);
  const relayHostId = typeof runtimeConfig.relayHostId === 'string' ? runtimeConfig.relayHostId : '';
  const explicitRuntime = runtimeConfig.explicitRuntime === true;
  const runtimeKey = typeof runtimeConfig.runtimeKey === 'string' ? runtimeConfig.runtimeKey : '';
  if (shouldUseSameOriginDevProxy(uiUrl, apiBaseUrl)) {
    return { apiBaseUrl: '', clientToken: '', requestHeaders: {}, relayHostId, explicitRuntime, runtimeKey };
  }
  return { apiBaseUrl, clientToken, requestHeaders, relayHostId, explicitRuntime, runtimeKey };
};

const hostRoutingContext = () => ({
  hosts: readDesktopHostsConfig()?.hosts || [],
  localUrl: state.sidecarUrl || state.localOrigin || '',
  localClientToken: readDesktopLocalClientToken(),
});

const readDesktopLocalClientToken = () => {
  return sanitizeClientTokenForStorage(readSettingsRoot().desktopLocalClientToken) || '';
};

const isMachineLocalHostname = (hostname) => {
  const clean = String(hostname || '').replace(/^\[|\]$/g, '');
  if (!clean) return false;
  if (clean === 'localhost' || clean === '127.0.0.1' || clean === '::1' || clean === '0.0.0.0' || clean === '::') {
    return true;
  }
  try {
    return Object.values(os.networkInterfaces()).some((entries) =>
      (entries || []).some((entry) => entry?.address === clean));
  } catch {
    return false;
  }
};

const isLocalRuntimeUrl = (targetUrl) => {
  const localUrl = state.sidecarUrl || state.localOrigin || '';
  if (!localUrl) return false;
  if (sameOrigin(targetUrl, localUrl)) return true;
  try {
    const target = new URL(targetUrl);
    const local = new URL(localUrl);
    const portOf = (url) => url.port || (url.protocol === 'https:' ? '443' : '80');
    return portOf(target) === portOf(local) && isMachineLocalHostname(target.hostname);
  } catch {
    return false;
  }
};

const readDesktopHostsConfig = () => {
  const root = readSettingsRoot();
  const hostsRaw = Array.isArray(root.desktopHosts) ? root.desktopHosts : [];
  const hosts = hostsRaw
    .map(buildStoredHostEntry)
    .filter(Boolean);

  return {
    hosts,
    defaultHostId: typeof root.desktopDefaultHostId === 'string' && root.desktopDefaultHostId.trim()
      ? root.desktopDefaultHostId.trim()
      : null,
    initialHostChoiceCompleted: root.desktopInitialHostChoiceCompleted === true,
  };
};

const writeDesktopHostsConfig = async (config) => {
  await mutateSettingsRoot((root) => {
    root.desktopHosts = Array.isArray(config?.hosts)
      ? config.hosts
          .map(buildStoredHostEntry)
          .filter(Boolean)
      : [];
    root.desktopDefaultHostId = typeof config?.defaultHostId === 'string' && config.defaultHostId.trim()
      ? config.defaultHostId.trim()
      : null;
    if (typeof config?.initialHostChoiceCompleted === 'boolean') {
      root.desktopInitialHostChoiceCompleted = config.initialHostChoiceCompleted;
    }
    if (Object.prototype.hasOwnProperty.call(config || {}, 'localClientToken')) {
      const localClientToken = sanitizeClientTokenForStorage(config.localClientToken);
      if (localClientToken) {
        root.desktopLocalClientToken = localClientToken;
      } else {
        delete root.desktopLocalClientToken;
      }
    }
  });
};

const rendererDiagnosticsHost = createRendererDiagnosticsHost({
  appUserDataDir: app.getPath('userData'),
  writeJsonFile,
  readHostsConfig: readDesktopHostsConfig,
  resolveHostEntryForRuntimeKey,
  readLocalClientToken: readDesktopLocalClientToken,
  readSshInstances: () => sshManager.readInstances().instances,
  isLocalRuntimeUrl,
  getStartupState: () => state,
  getAppMetrics: () => app.getAppMetrics(),
  getHmrPort: () => process.env.PIALO_HMR_UI_PORT || '5280',
  isDev,
  log,
  fromWebContents: (webContents) => BrowserWindow.fromWebContents(webContents),
  powerMonitor,
  getWindows: () => BrowserWindow.getAllWindows(),
  getLogsDir: () => path.dirname(log.transports.file.getFile().path),
  isolatedUserData: isDev || Boolean(String(process.env.PIALO_DESKTOP_USER_DATA_DIR || '').trim()),
  openPath: (target) => shell.openPath(target),
});

const writeWindowState = async (browserWindow) => {
  await persistMainWindowState({
    browserWindow,
    mainWindowId: state.mainWindow?.id,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    mutateSettingsRoot,
  });
};

const windowGeometryState = createWindowGeometryState({ persist: writeWindowState });
const debounceWindowStatePersist = (browserWindow, immediate = false) => {
  recordWindowedBounds(browserWindow);
  return windowGeometryState.schedule(browserWindow, immediate);
};

const buildHealthUrl = (url) => {
  try {
    const parsed = new URL(url);
    parsed.pathname = `${parsed.pathname.replace(/\/$/, '') || ''}/health`;
    return parsed.toString();
  } catch {
    return null;
  }
};

const probeHostWithTimeout = async (url, timeoutMs, clientToken = '', requestHeaders = {}, expectedServerId = '') => {
  return probeElectronHostWithDeadline({
    url,
    timeoutMs,
    clientToken,
    requestHeaders,
    expectedServerId,
    chromiumFetch: (requestUrl, options) => electronNet.fetch(requestUrl, options),
    isReady: () => app.isReady(),
  });
};

const resolveStoredClientTokenForUrl = (targetUrl, config = readDesktopHostsConfig()) => {
  const normalizedTarget = normalizeHostUrl(targetUrl);
  if (!normalizedTarget) return '';
  if (isLocalRuntimeUrl(normalizedTarget)) {
    return readDesktopLocalClientToken();
  }
  for (const host of config.hosts || []) {
    const hostUrl = normalizeHostUrl(host?.url || '');
    const apiUrl = normalizeHostUrl(host?.apiUrl || host?.url || '');
    if (normalizedTarget === hostUrl || normalizedTarget === apiUrl) {
      return sanitizeClientTokenForStorage(host?.clientToken) || '';
    }
  }
  return '';
};

const waitForHealth = async (url, timeoutMs = 20_000, initialPollMs = 250, maxPollMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  let pollMs = initialPollMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(buildHealthUrl(url), { signal: AbortSignal.timeout(Math.min(pollMs * 4, 1500)) });
      if (response.ok) {
        return true;
      }
    } catch {
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    pollMs = Math.min(pollMs * 2, maxPollMs);
  }
  return false;
};

const detectLanIPv4Address = async () => {
  const ip = await new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const finish = (value) => {
      try { socket.close(); } catch {}
      resolve(value);
    };
    socket.once('error', () => finish(null));
    try {
      socket.connect(80, '8.8.8.8', (error) => {
        if (error) return finish(null);
        try {
          const addr = socket.address();
          finish(addr && typeof addr.address === 'string' ? addr.address : null);
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
  if (ip && ip !== '0.0.0.0' && !ip.startsWith('127.')) return ip;

  for (const entries of Object.values(os.networkInterfaces() || {})) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) {
        return entry.address;
      }
    }
  }
  return null;
};

const buildLocalUrl = (port) => `http://127.0.0.1:${port}`;

const resourceRoot = () => isDev ? path.join(__dirname, 'resources') : process.resourcesPath;
const resolveWebDistDir = () => path.join(resourceRoot(), 'web-dist');
const packagedUiOrigin = () => `${UI_PROTOCOL}://app`;
const buildPackagedUiUrl = (pathname = '/index.html') => new URL(pathname, `${packagedUiOrigin()}/`).toString();

const runtimeConfigGate = createRuntimeConfigGate();

const initialStartup = Promise.withResolvers();

const injectRuntimeConfigIntoHtml = (html) => injectRuntimeConfig(html, { pending: runtimeConfigGate.isHeld() });

const registerPackagedUiProtocol = () => {
  if (!shouldUsePackagedUi()) return;
  installPackagedUiRequestHandler(async (request) => {
    if (isPackagedUiRuntimeRequest(request.url)) {
      return Response.json(
        { error: { code: 'runtime_unavailable' } },
        { status: 503, headers: { 'x-pialo-error': 'runtime-unavailable' } },
      );
    }

    if (new URL(request.url).pathname === RUNTIME_CONFIG_SCRIPT_PATHNAME) {
      await runtimeConfigGate.whenReleased();
      return new Response(RUNTIME_CONFIG_SCRIPT, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    const distPath = resolveWebDistDir();
    let requestedPath = '/index.html';
    try {
      const url = new URL(request.url);
      requestedPath = decodeURIComponent(url.pathname || '/index.html');
    } catch {
      requestedPath = '/index.html';
    }
    const normalized = path.normalize(requestedPath).replace(/^([/\\])+/, '');
    const candidate = path.join(distPath, normalized || 'index.html');
    const relative = path.relative(distPath, candidate);
    const isInsideDist = relative && !relative.startsWith('..') && !path.isAbsolute(relative);
    const filePath = isInsideDist ? candidate : path.join(distPath, 'index.html');
    try {
      const info = await fsp.stat(filePath);
      if (info.isFile()) {
        if (filePath.endsWith('.html')) {
          const html = await fsp.readFile(filePath, 'utf8');
          const body = injectRuntimeConfigIntoHtml(html);
          return new Response(body, {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          });
        }
        return electronNet.fetch(pathToFileURL(filePath).toString());
      }
    } catch {
    }
    const indexPath = path.join(distPath, 'index.html');
    const html = await fsp.readFile(indexPath, 'utf8');
    const body = injectRuntimeConfigIntoHtml(html);
    return new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  });
};

const isAnyWindowFocused = () =>
  BrowserWindow.getAllWindows().some(
    (window) => !window.isDestroyed() && window.isFocused(),
  );

const focusForegroundWindow = () => {
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  if (windows.length === 0) return;
  const target = state.mainWindow && !state.mainWindow.isDestroyed()
    ? state.mainWindow
    : windows.find((window) => window.isVisible()) || windows[0];
  if (process.platform === 'darwin') app.focus({ steal: true });
  if (target.isMinimized()) target.restore();
  showWindow(target);
  target.focus();
  if (typeof target.moveTop === 'function') target.moveTop();
};

// external: https://blog.bloomca.me/2025/02/22/electron-mac-notifications Keep notifications referenced until click or close so macOS click events survive garbage collection.
const activeNotifications = new Set();
const nativeNotificationClaims = new Map();
const NATIVE_NOTIFICATION_DEDUPE_TTL_MS = 5000;
const deliveredNotificationIdsBySession = new Map();

const clearSessionNotifications = (sessionId) => {
  const ids = deliveredNotificationIdsBySession.get(sessionId);
  if (!ids) return;
  deliveredNotificationIdsBySession.delete(sessionId);
  Notification.remove(ids);
};

const getNativeNotificationClaimKey = (payload) => {
  const tag = typeof payload?.tag === 'string' ? payload.tag.trim() : '';
  if (tag) return tag;
  return [payload?.sessionId, payload?.kind, payload?.title, payload?.body]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim())
    .join('|');
};

const claimNativeNotification = (payload) => {
  const key = getNativeNotificationClaimKey(payload);
  if (!key) return true;

  const now = Date.now();
  for (const [claimKey, claimedAt] of nativeNotificationClaims) {
    if (now - claimedAt > NATIVE_NOTIFICATION_DEDUPE_TTL_MS) {
      nativeNotificationClaims.delete(claimKey);
    }
  }

  const claimedAt = nativeNotificationClaims.get(key) ?? 0;
  if (now - claimedAt < NATIVE_NOTIFICATION_DEDUPE_TTL_MS) {
    return false;
  }

  nativeNotificationClaims.set(key, now);
  return true;
};

const maybeShowNativeNotification = (rawInput) => {
  const payload = normalizeNotificationInput(rawInput);
  const requireHidden = Boolean(payload.requireHidden ?? payload.require_hidden);

  if (requireHidden && isAnyWindowFocused()) {
    return;
  }

  if (!Notification.isSupported()) {
    return;
  }

  if (!claimNativeNotification(payload)) {
    return;
  }

  const title = typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim()
    : 'Pialo';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const sessionId = typeof payload.sessionId === 'string' && payload.sessionId.trim()
    ? payload.sessionId.trim()
    : null;
  const runtimeKey = readTrimmedString(payload.runtimeKey) || null;

  const notificationId = globalThis.crypto.randomUUID();
  const notification = new Notification({
    id: notificationId,
    title,
    body,
    silent: false,
    ...(process.platform === 'darwin' ? { sound: 'Glass' } : {}),
  });
  if (process.platform === 'darwin' && sessionId) {
    const ids = deliveredNotificationIdsBySession.get(sessionId) ?? [];
    ids.push(notificationId);
    deliveredNotificationIdsBySession.set(sessionId, ids);
  }

  activeNotifications.add(notification);
  const release = () => { activeNotifications.delete(notification); };

  notification.on('click', () => {
    const receivingKey = readTrimmedString(primaryEventWindow()?.__ocRuntimeKey);
    if (!runtimeKey || !receivingKey || runtimeKey === receivingKey) {
      focusForegroundWindow();
    } else if (process.platform === 'darwin') {
      app.focus({ steal: true });
    }
    const sessionTarget = notificationOpenSessionPayload(payload);
    if (sessionTarget) emitToPrimaryWindow('pialo:open-session', sessionTarget);
    release();
  });
  notification.on('close', release);
  notification.on('failed', release);

  notification.show();
};

const mapUpdaterProgressEvent = (payload) => ({
  event: payload.event,
  data: payload.data,
});

import { pathLooksUserConfigured, mergePathValues } from '@pialo/web/server/lib/shared/path-utils.js';
import { provideLoginShellEnvSnapshot } from '@pialo/web/server/lib/environment/login-shell-env.js';

const inheritUserShellEnv = async () => {
  const shellEnv = await startShellEnvironmentProbe();
  if (process.platform !== 'win32') provideLoginShellEnvSnapshot(shellEnv);
  if (!shellEnv) return;

  const homeDir = os.homedir();
  const currentPath = process.env.PATH || '';
  const delimiter = process.platform === 'win32' ? ';' : ':';
  const currentPathLooksUserConfigured = pathLooksUserConfigured(currentPath, homeDir, delimiter);

  for (const [key, value] of Object.entries(shellEnv)) {
    if (key === 'PATH' || key === 'ARGV0') continue;
    if (typeof process.env[key] === 'undefined') {
      process.env[key] = value;
    }
  }

  const shellPath = typeof shellEnv.PATH === 'string' ? shellEnv.PATH : '';
  if ((process.platform === 'win32' || !currentPathLooksUserConfigured) && shellPath) {
    process.env.PATH = mergePathValues(shellPath, currentPath, delimiter);
  }
};

const shouldSkipLocalServer = async () => {
  await inheritUserShellEnv();
  return process.env.PIALO_SKIP_LOCAL_SERVER === '1';
};

const localDesktopUpdater = {
  check: async () => {
    const updateInfo = await handleInvoke(null, 'desktop_check_for_updates');
    return updateInfo.installBlocked || !isLinuxPackageInstall()
      ? updateInfo
      : { ...updateInfo, installBlocked: 'desktop-host' };
  },
  install: async () => {
    const updateInfo = await handleInvoke(null, 'desktop_check_for_updates');
    if (!updateInfo.available || updateInfo.installBlocked) return updateInfo;
    if (isLinuxPackageInstall()) return { ...updateInfo, installBlocked: 'desktop-host' };
    await handleInvoke(null, 'desktop_download_and_install_update');
    return updateInfo;
  },
  restart: () => handleInvoke(null, 'desktop_restart'),
};

const startEmbeddedServer = async (config) => {
  applyLocalServerEnv(process.env, config, {
    webDistDir: resolveWebDistDir(),
    builtInSkillsDir: builtInSkillsDirFor({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }),
  });
  const chosenPort = await chooseLocalServerPort(config.storedPort, config.bindHost);
  const { startWebUiServer } = await import('@pialo/web/server/index.js');
  const handle = await startWebUiServer({
    port: chosenPort,
    host: config.bindHost,
    uiPassword: config.uiPassword,
    attachSignals: false,
    exitOnShutdown: false,
    apiOnly: false,
    trashFile: (targetPath) => shell.trashItem(targetPath),
    onDesktopNotification: (payload) => maybeShowNativeNotification({ ...payload, runtimeKey: 'local' }),
    getIsWindowFocused: isAnyWindowFocused,
    getDesktopRuntimeConfig: () => ({
      apiBaseUrl: state.apiBaseUrl || '',
      requestHeaders: sanitizeRuntimeRequestHeaders(state.requestHeaders || {}),
    }),
    desktopUpdater: localDesktopUpdater,
  });
  const port = handle.getPort();
  await persistSettingRootQuietly(mutateSettingsRoot, log.warn.bind(log), '[electron] failed to persist desktopLocalPort:', (root) => { root.desktopLocalPort = port; });
  return handle;
};

const startServerService = async (config) => {
  const entryPath = resolveServiceEntry(__dirname);
  const service = createDesktopServerService({
    app,
    BrowserWindow,
    webRequest: session.defaultSession.webRequest,
    launch: {
      userDataDir: app.getPath('userData'),
      settingsPath: settingsFilePath(),
      appVersion: APP_VERSION,
      buildId: serviceBuildId(APP_VERSION, entryPath),
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      webDistDir: resolveWebDistDir(),
      builtInSkillsDir: builtInSkillsDirFor({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }) || '',
      loginShellEnv: await startShellEnvironmentProbe().catch(() => null),
      keepRunning: false,
      entryPath,
      serverConfig: config,
    },
    logsDir: app.getPath('logs'),
    getRuntimeConfig: () => ({
      apiBaseUrl: state.apiBaseUrl || '',
      requestHeaders: sanitizeRuntimeRequestHeaders(state.requestHeaders || {}),
    }),
    onNotification: (payload) => maybeShowNativeNotification({ ...payload, runtimeKey: 'local' }),
    trashFile: (targetPath) => shell.trashItem(targetPath),
    updater: localDesktopUpdater,
    onPortChanged: () => void performConfirmedQuit({ relaunch: true, installOnQuit: false }),
    onInstallChanged: () => void performConfirmedQuit({ relaunch: true }),
    onGaveUp: () => log.warn('[service] the Pialo server could not be restarted'),
    log,
  });
  state.startingServer = service.handle;
  await service.start().finally(() => { state.startingServer = null; });
  return service.handle;
};

const spawnLocalServer = async () => {
  const serverStartedAt = performance.now();
  recordElectronStartupPerformance('electron.server.start');
  await inheritUserShellEnv();
  const config = resolveLocalServerConfig(readSettingsRoot());
  const warning = lanBlockedWarning(config.lanBlockedReason);
  if (warning) log.warn(warning);
  const userDataDir = app.getPath('userData');
  const appImageKeepsServerInMain = process.platform === 'linux' && Boolean(process.env.APPIMAGE) && serverServiceSwitch() !== 'on';
  if (serverServiceSwitch() === 'off' || appImageKeepsServerInMain) {
    await stopRunningService({ userDataDir, log });
  } else if (!serverServiceEnabled() && await serviceAnswers(userDataDir)) {
    attachedToRunningService = true;
    applyApplicationMenu();
  }
  const handle = serverServiceEnabled() ? await startServerService(config) : await startEmbeddedServer(config);
  reconcileMacLoginItem();
  const url = buildLocalUrl(handle.getPort());
  state.serverHandle = handle;
  state.sidecarUrl = url;
  recordElectronStartupPerformance('electron.server.ready', { durationMs: performance.now() - serverStartedAt });
  return url;
};

const STARTING_SERVER_STOP_LIMIT_MS = 15_000;

const killSidecar = async () => {
  const handle = state.serverHandle;
  state.serverHandle = null;
  state.sidecarUrl = null;
  const starting = state.startingServer;
  const stopAsked = state.stopServerOnQuit || state.updateInstallPending;
  if (!handle && serverServiceEnabled() && (stopAsked || (!keepsServerAfterQuit() && process.env.PIALO_SKIP_LOCAL_SERVER !== '1'))) {
    const stopping = starting ? starting.stop() : stopRunningService({ userDataDir: app.getPath('userData'), log });
    await Promise.race([stopping, new Promise((resolve) => setTimeout(resolve, STARTING_SERVER_STOP_LIMIT_MS))])
      .catch((error) => log.warn('[service] could not stop the starting server:', error?.message || error));
  }
  if (!handle) return;
  if (handle.detach && keepsServerAfterQuit()) return handle.detach();
  await stopEmbeddedServer(handle, {
    warn: (error) => log.warn('[electron] embedded server shutdown failed:', error),
  });
};

const mintLocalOutsideFileGrant = async (filePath) => (
  state.serverHandle?.mintOutsideFileGrant
    ? state.serverHandle.mintOutsideFileGrant(filePath, ['stat', 'read', 'raw'])
    : mintOutsideFileGrant(filePath, { scopes: ['stat', 'read', 'raw'], fsPromises: fsp, path })
);

const buildInitScript = (localOrigin, bootOutcome, apiBaseUrl = '', clientToken = '', requestHeaders = {}) => {
  const home = JSON.stringify(os.homedir() || '');
  const local = JSON.stringify(localOrigin || '');
  const apiBase = JSON.stringify(apiBaseUrl || '');
  const token = JSON.stringify(clientToken || '');
  const headers = JSON.stringify(sanitizeRuntimeRequestHeaders(requestHeaders));
  const packagedOrigin = JSON.stringify(packagedUiOrigin());
  const macVersion = macosMajorVersion();
  const outcome = JSON.stringify(bootOutcome ?? null);
  const sshForwardedApiUrl = JSON.stringify(sshManager.isForwardedApiUrl(apiBaseUrl) ? apiBaseUrl : '');
  return [
    '(function(){',
    `try{var __tr_local=${local};var __tr_api=${apiBase};var __tr_headers=${headers};var __tr_packaged=${packagedOrigin};var __tr_origin=window.location&&window.location.origin||'';var __tr_is_packaged=__tr_origin===__tr_packaged;var __tr_is_local=__tr_local&&__tr_origin===new URL(__tr_local).origin;window.__PIALO_MACOS_MAJOR__=${macVersion};window.__PIALO_LOCAL_ORIGIN__=__tr_local;window.__PIALO_API_BASE_URL__=__tr_api;window.__PIALO_SSH_FORWARD_API_URL__=${sshForwardedApiUrl};if(__tr_is_local||__tr_is_packaged){window.__PIALO_HOME__=${home};window.__PIALO_RUNTIME_HEADERS__=__tr_headers;}if((__tr_is_local||__tr_is_packaged)&&${token}){window.__PIALO_CLIENT_TOKEN__=${token};}var __tr_bo=${outcome};if(__tr_bo){window.__PIALO_DESKTOP_BOOT_OUTCOME__=__tr_bo;}}catch(_e){}`,
    '}())',
  ].join('');
};

const syncMainWindowInitScript = (initScript = state.initScript) => {
  if (!initScript) return;
  const mainWindow = state.mainWindow;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.__ocInitScript = initScript;
  }
};

const computeBootOutcome = ({ envTargetUrl, probe, config, localAvailable }) => {
  const availability = { localAvailable };
  if (envTargetUrl) {
    const status = probe?.status === 'unreachable'
      ? 'unreachable'
      : probe?.status === 'incompatible'
        ? 'incompatible'
        : probe?.status === 'wrong-service'
          ? 'wrong-service'
          : 'ok';
    return { target: 'remote', status, hostId: ENV_OVERRIDE_HOST_ID, url: envTargetUrl, ...availability };
  }

  const defaultId = config.defaultHostId || '';
  if (!defaultId) {
    return { target: null, status: 'not-configured', ...availability };
  }

  if (defaultId === LOCAL_HOST_ID) {
    return localAvailable
      ? { target: 'local', status: 'ok', ...availability }
      : { target: 'local', status: 'unreachable', ...availability };
  }

  const host = config.hosts.find((entry) => entry.id === defaultId);
  if (!host) {
    return { target: 'remote', status: 'missing', hostId: defaultId, ...availability };
  }

  const status = probe?.status === 'unreachable'
    ? 'unreachable'
    : probe?.status === 'incompatible'
      ? 'incompatible'
      : probe?.status === 'wrong-service'
        ? 'wrong-service'
        : 'ok';
  if (status !== 'ok' && sanitizeHostRelayForStorage(host.relay)) {
    return { target: 'remote', status: 'ok', hostId: host.id, url: host.apiUrl || host.url, ...availability };
  }
  return { target: 'remote', status, hostId: host.id, url: host.apiUrl || host.url, ...availability };
};

const isBenignNavigationAbort = (error) => {
  if (!error || typeof error !== 'object') {
    return false;
  }

  if (error.errno === -3) {
    return true;
  }

  const message = typeof error.message === 'string' ? error.message : '';
  return message.includes('ERR_ABORTED') || message.includes(' (-3) loading ');
};

const navigateWindow = async (browserWindow, url, { allowAbort = false } = {}) => {
  const navigationStartedAt = performance.now();
  const documentClass = classifyStartupDocument(url);
  if (browserWindow.__ocLabel === 'main') {
    recordElectronStartupPerformance('electron.navigation.start', { documentClass });
  }
  try {
    await browserWindow.loadURL(url);
    if (browserWindow.__ocLabel === 'main') {
      recordElectronStartupPerformance('electron.navigation.ready', {
        documentClass,
        durationMs: performance.now() - navigationStartedAt,
      });
    }
  } catch (error) {
    if (allowAbort && isBenignNavigationAbort(error)) {
      return;
    }
    throw error;
  }
};

const extractCookieHeader = (response) => {
  const getSetCookie = typeof response.headers?.getSetCookie === 'function'
    ? response.headers.getSetCookie.bind(response.headers)
    : null;
  const cookies = getSetCookie ? getSetCookie() : [];
  const rawCookies = cookies.length > 0
    ? cookies
    : String(response.headers?.get?.('set-cookie') || '').split(/,(?=\s*[^;,=]+=[^;,]+)/);
  return rawCookies
    .map((cookie) => String(cookie || '').split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
};

const loginRemoteAndIssueClientToken = async ({ url, password, trustDevice, requestHeaders }) => {
  const baseUrl = normalizeHostUrl(String(url || ''));
  const candidatePassword = typeof password === 'string' ? password : '';
  const safeRequestHeaders = sanitizeRuntimeRequestHeaders(requestHeaders || {});
  if (!baseUrl) throw new Error('Invalid URL');
  if (!candidatePassword) throw new Error('Password is required');

  const clientIdentity = isLocalRuntimeUrl(baseUrl)
    ? { clientKind: LOCAL_DESKTOP_CLIENT_KIND, dedupeKey: LOCAL_DESKTOP_CLIENT_DEDUPE_KEY, ...desktopDeviceMetadata() }
    : { clientKind: REMOTE_DESKTOP_CLIENT_KIND, dedupeKey: `desktop:${await getOrCreateDesktopInstallId()}`, ...desktopDeviceMetadata() };

  const loginUrl = new URL(baseUrl);
  loginUrl.pathname = `${loginUrl.pathname.replace(/\/+$/, '')}/auth/session`;
  loginUrl.search = '';
  const loginResponse = await fetch(loginUrl.toString(), {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: {
      ...safeRequestHeaders,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      password: candidatePassword,
      trustDevice: trustDevice === true,
      issueClientToken: true,
      clientLabel: 'Pialo Desktop',
      ...clientIdentity,
    }),
  });
  if (!loginResponse.ok) {
    return { ok: false, status: loginResponse.status };
  }

  const loginPayload = await loginResponse.json().catch(() => null);
  if (typeof loginPayload?.clientToken === 'string' && loginPayload.clientToken.trim()) {
    return { ok: true, token: loginPayload.clientToken.trim() };
  }

  const cookie = extractCookieHeader(loginResponse);
  if (!cookie) {
    return { ok: false, status: 401 };
  }

  const tokenResponse = await fetch(new URL('/api/client-auth/clients', `${baseUrl}/`).toString(), {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: {
      ...safeRequestHeaders,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Cookie: cookie,
    },
    body: JSON.stringify({
      label: 'Pialo Desktop',
      ...clientIdentity,
    }),
  });
  if (!tokenResponse.ok) {
    return { ok: false, status: tokenResponse.status };
  }
  const tokenPayload = await tokenResponse.json().catch(() => null);
  const token = typeof tokenPayload?.token === 'string' ? tokenPayload.token.trim() : '';
  return token ? { ok: true, token } : { ok: false, status: 500 };
};

const emitToWindow = (browserWindow, event, detail) => {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  browserWindow.webContents.send('pialo:emit', { event, detail });
};

const emitToAllWindows = (event, detail) => {
  for (const browserWindow of BrowserWindow.getAllWindows()) {
    emitToWindow(browserWindow, event, detail);
  }
};

const primaryEventWindow = () => {
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  if (windows.length === 0) return null;
  return (state.mainWindow && !state.mainWindow.isDestroyed())
    ? state.mainWindow
    : windows.find((window) => window.isFocused()) || windows.find((window) => window.isVisible()) || windows[0];
};

const emitToPrimaryWindow = (event, detail) => {
  emitToWindow(primaryEventWindow(), event, detail);
};

const setTaskbarProgress = (value) => {
  if (process.platform !== 'win32') return;
  for (const browserWindow of BrowserWindow.getAllWindows()) {
    if (!browserWindow.isDestroyed()) {
      browserWindow.setProgressBar(value);
    }
  }
};

const pendingDeepLinks = [];
let pendingMarkAllRead = process.platform === 'win32' && process.argv.includes('--mark-all-read');
let mainWindowTrayActionsReady = false;
let lastJumpListKey = '';
const PENDING_SESSION_LINK_FALLBACK_MS = 10_000;

const sessionDeepLinkTarget = (link) => {
  const target = { sessionId: link.value };
  if (readDeepLinkQueryParam(link.raw, 'source') === 'jump-list') target.requireKnownSession = true;
  const messageId = readDeepLinkQueryParam(link.raw, 'message');
  if (messageId) target.messageId = messageId;
  const runtimeKey = runtimeKeyForDeepLinkHost(readDeepLinkQueryParam(link.raw, 'host'));
  if (runtimeKey) target.runtimeKey = runtimeKey;
  return target;
};

const takePendingSessionDeepLinks = () => {
  const taken = [];
  for (let index = pendingDeepLinks.length - 1; index >= 0; index -= 1) {
    const link = pendingDeepLinks[index];
    if (link.type !== 'session' || !link.value) continue;
    pendingDeepLinks.splice(index, 1);
    taken.unshift(sessionDeepLinkTarget(link));
  }
  return taken;
};

const parseDeepLink = (raw) => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== `${DEEP_LINK_PROTOCOL}:`) return null;
    const type = url.hostname;
    if (!type || type === 'extensions') return null;
    const segments = url.pathname.split('/').filter(Boolean);
    const value = segments.length > 0
      ? decodeURIComponent(segments.join('/'))
      : '';
    if (url.searchParams.get('source') === 'jump-list'
      && (type !== 'session' || !isJumpListSessionId(value) || segments.length !== 1)) return null;
    return { type, value, raw: trimmed };
  } catch {
    return null;
  }
};

const readDeepLinkQueryParam = (raw, name) => {
  if (typeof raw !== 'string') return null;
  try {
    const value = new URL(raw).searchParams.get(name);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
};

const pendingHostActions = [];

const queueHostAction = (action) => {
  pendingHostActions.push(action);
  emitToWindow(state.mainWindow, 'pialo:host-actions-ready');
};

const switchToHostById = async (rawId) => {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id) return;
  const config = readDesktopHostsConfig();
  let targetUrl = null;
  let apiBaseUrl = null;
  let clientToken = '';
  let requestHeaders = {};
  if (id === LOCAL_HOST_ID) {
    targetUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : (state.sidecarUrl || state.localOrigin);
    apiBaseUrl = state.sidecarUrl;
    clientToken = readDesktopLocalClientToken();
    requestHeaders = {};
  } else {
    const host = config.hosts.find((entry) => entry.id === id);
    if (!host) {
      log.warn('[electron] deep-link host not found:', id);
      return;
    }
    if (sanitizeHostRelayForStorage(host.relay)) {
      log.info('[electron] activating relay-capable host in renderer', { id });
      queueHostAction({ type: 'host', hostId: id });
      return;
    }
    targetUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : host.url;
    apiBaseUrl = host.apiUrl || host.url;
    clientToken = host.clientToken || '';
    requestHeaders = sanitizeRuntimeRequestHeaders(host.requestHeaders || {});
  }
  if (!targetUrl || !apiBaseUrl) {
    log.warn('[electron] deep-link host has no target URL:', id);
    return;
  }
  const bootOutcome = id === LOCAL_HOST_ID
    ? { target: 'local', status: 'ok' }
    : { target: 'remote', status: 'ok', hostId: id, url: apiBaseUrl };
  log.info('[electron] switching to host', { id, bootOutcome });
  await activateMainWindow(targetUrl, state.localOrigin, bootOutcome, { apiBaseUrl, clientToken, requestHeaders });
};

const confirmConnectDeepLink = async (payload) => {
  const visible = BrowserWindow.getAllWindows().find((window) => !window.isDestroyed() && window.isVisible());
  if (visible) {
    showWindow(visible);
    visible.focus();
  }
  const options = {
    type: 'warning',
    title: 'Connect to Pialo server?',
    message: `Connect to "${payload.label}"?`,
    detail:
      `This will add ${payload.serverUrl} as a remote instance and route this app's activity ` +
      'through it. Only continue if you trust this server and started the connection yourself.',
    buttons: ['Connect', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  };
  try {
    const result = visible
      ? await dialog.showMessageBox(visible, options)
      : await dialog.showMessageBox(options);
    return result.response === 0;
  } catch (error) {
    log.warn('[electron] connect deep-link confirmation failed:', error);
    return false;
  }
};

const dispatchDeepLink = (link) => {
  if (!link) return;
  log.info('[electron] dispatching deep-link', { type: link.type, valueLen: link.value?.length || 0 });
  if (link.type === 'connect') {
    const pairing = parsePairingDeepLink(link.raw, { protocol: DEEP_LINK_PROTOCOL });
    if (pairing) {
      void confirmConnectDeepLink({
        serverUrl: pairing.target,
        label: pairing.fingerprint ? `${pairing.label} (${pairing.fingerprint})` : pairing.label,
      }).then((confirmed) => {
        if (!confirmed) {
          log.info('[electron] connect pairing deep-link declined by user');
          return;
        }
        queueHostAction({ type: 'pairing', link: link.raw.trim() });
      });
      return;
    }
    log.warn('[electron] invalid connect deep-link payload');
    return;
  }
  if (link.type === 'focus') {
    const target = state.mainWindow && !state.mainWindow.isDestroyed()
      ? state.mainWindow
      : BrowserWindow.getAllWindows().find((window) => !window.isDestroyed());
    if (target) {
      if (target.isMinimized()) target.restore();
      showWindow(target);
      target.focus();
    }
    emitToAllWindows('pialo:deep-link-focus', { reason: link.value || null });
    return;
  }

  if (link.type === 'session' && link.value) {
    focusForegroundWindow();
    emitToPrimaryWindow('pialo:open-session', sessionDeepLinkTarget(link));
    return;
  }
  if (link.type === 'host' && link.value) {
    void switchToHostById(link.value);
    return;
  }
  log.warn('[electron] unknown deep-link action:', link.type);
};

const flushPendingDeepLinks = ({ includeSessions }) => {
  const kept = [];
  while (pendingDeepLinks.length > 0) {
    const link = pendingDeepLinks.shift();
    if (link.type === 'session' && !includeSessions) {
      kept.push(link);
      continue;
    }
    dispatchDeepLink(link);
  }
  pendingDeepLinks.push(...kept);
};

const mainWindowSessionLinkGate = createSessionLinkGate({
  fallbackMs: PENDING_SESSION_LINK_FALLBACK_MS,
  onFallback: () => flushPendingDeepLinks({ includeSessions: true }),
});

const isMainWindowReadyForDeepLink = () =>
  Boolean(state.mainWindow)
  && !state.mainWindow.isDestroyed()
  && !state.mainWindow.webContents.isLoading();

const handleDeepLinks = (urls) => {
  for (const raw of urls) {
    const parsed = parseDeepLink(raw);
    if (!parsed) continue;
    if (isMainWindowReadyForDeepLink() && (parsed.type !== 'session' || mainWindowSessionLinkGate.isListening())) {
      dispatchDeepLink(parsed);
    } else {
      pendingDeepLinks.push(parsed);
    }
  }
};

const extractInitialDeepLinks = () =>
  process.argv.filter((arg) => typeof arg === 'string' && arg.startsWith(`${DEEP_LINK_PROTOCOL}://`));

const dispatchDomEventToWindow = (browserWindow, event, detail) => {
  if (!browserWindow || browserWindow.isDestroyed()) return;

  const eventLiteral = JSON.stringify(event);
  const script = detail === undefined
    ? `window.dispatchEvent(new Event(${eventLiteral}));`
    : `window.dispatchEvent(new CustomEvent(${eventLiteral}, { detail: ${JSON.stringify(detail)} }));`;

  void browserWindow.webContents.executeJavaScript(script, true).catch(() => {});
};

const closeTabTargets = new WeakSet();
const closeTabWatched = new WeakSet();

const closeTabOrWindow = () => {
  const target = BrowserWindow.getFocusedWindow();
  if (!target || target.isDestroyed()) return;
  if (closeTabTargets.has(target.webContents)) {
    dispatchDomEventToWindow(target, 'pialo:close-tab');
    return;
  }
  target.close();
};

let menuShortcuts = {};
let appMenuLocale = 'en';
const menuKey = (id, fallback) => menuAccelerator(menuShortcuts, id, fallback);

const applyApplicationMenu = () => {
  Menu.setApplicationMenu(process.platform === 'darwin' ? buildMacMenu(appMenuLocale) : buildAutoHiddenMenu());
  state.trayController?.refresh({ locale: appMenuLocale });
};

const getMenuTargetWindow = () => {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  if (state.mainWindow && !state.mainWindow.isDestroyed()) return state.mainWindow;
  const [firstWindow] = BrowserWindow.getAllWindows();
  return firstWindow && !firstWindow.isDestroyed() ? firstWindow : null;
};

const dispatchMenuAction = (action) => {
  const target = getMenuTargetWindow();
  if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-reset') {
    dispatchDomEventToWindow(target, 'pialo:zoom', action);
    return;
  }
  dispatchDomEventToWindow(target, 'pialo:menu-action', action);
};

const dispatchAddSelectionToChat = () => dispatchMenuAction('add-selection-to-chat');

const handleCopyAction = createCopyMenuAction({
  getFocusedWebContents: () => webContents.getFocusedWebContents(),
  getAppWindows: () => BrowserWindow.getAllWindows().filter(
    (window) => !window.isDestroyed(),
  ),
  dispatchAppCopy: (window) => dispatchDomEventToWindow(window, 'pialo:menu-action', 'copy'),
});

const dispatchCheckForUpdates = () => {
  emitToAllWindows('pialo:check-for-updates');
};

const reloadMenuTargetWindow = () => {
  const target = getMenuTargetWindow();
  if (!target || target.isDestroyed()) return;
  target.webContents.reload();
};

const openDevToolsForMenuTarget = () => {
  const target = getMenuTargetWindow();
  if (!target || target.isDestroyed()) return;
  target.webContents.toggleDevTools();
};

const relaunchFromMenu = () => {
  void performConfirmedQuit({ relaunch: true });
};

const nextWindowLabel = () => {
  const value = state.windowCounter++;
  return value === 1 ? 'main' : `main-${value}`;
};

const canUseTitleBarOverlay = (browserWindow) => (
  process.platform === 'win32' &&
  Boolean(browserWindow?.__ocTitleBarOverlayEnabled) &&
  typeof browserWindow.setTitleBarOverlay === 'function' &&
  !browserWindow.isDestroyed()
);

const isAppUiNavigationTarget = (raw) => {
  if (!raw) return false;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === `${UI_PROTOCOL}:`) return true;
  for (const base of [state.localUiUrl, state.localOrigin, state.sidecarUrl]) {
    if (!base) continue;
    try {
      if (new URL(base).origin === url.origin) return true;
    } catch {
      // A malformed configured base cannot match anything.
    }
  }
  return false;
};

const createBrowserWindow = ({ label, restoreGeometry, url, runtimeConfig = {}, adopt = null }) => {
  const { bounds, maximized } = adopt
    ? { bounds: null, maximized: adopt.maximized }
    : restoreGeometry ? resolveMainWindowBounds() : { bounds: null, maximized: false };
  const desktopLocalOrigin = state.localOrigin || state.sidecarUrl || '';
  const rendererRuntimeConfig = buildRendererRuntimeConfig(url, runtimeConfig);
  const desktopApiBaseUrl = rendererRuntimeConfig.apiBaseUrl;
  const desktopClientToken = rendererRuntimeConfig.clientToken;
  const desktopRequestHeaders = rendererRuntimeConfig.requestHeaders || {};
  const titleBarOverlayEnabled = false;

  const browserWindow = adopt?.browserWindow ?? new BrowserWindow(buildMainWindowOptions({
    bounds,
    backgroundColor: resolveSplashBackgroundColor(),
    additionalArguments: buildRendererAdditionalArguments({
      localOrigin: desktopLocalOrigin,
      apiBaseUrl: desktopApiBaseUrl,
      clientToken: desktopClientToken,
      requestHeaders: desktopRequestHeaders,
      relayHostId: rendererRuntimeConfig.relayHostId || '',
      explicitRuntime: runtimeConfig.explicitRuntime === true,
    }),
  }));
  browserWindow.__ocLabel = label || nextWindowLabel();
  const initialRuntimeKey = rendererRuntimeConfig.runtimeKey
    || (label === 'main' && !isLocalRuntimeUrl(desktopApiBaseUrl || state.sidecarUrl) && state.bootOutcome?.hostId ? `host:${state.bootOutcome.hostId}` : '');
  browserWindow.__ocRuntimeConfig = {
    apiBaseUrl: desktopApiBaseUrl,
    clientToken: desktopClientToken,
    requestHeaders: desktopRequestHeaders,
    relayHostId: rendererRuntimeConfig.relayHostId || '',
    explicitRuntime: rendererRuntimeConfig.explicitRuntime === true,
    runtimeKey: initialRuntimeKey,
  };
  rendererDiagnosticsHost.attachWindow(browserWindow, browserWindow.__ocRuntimeConfig);
  browserWindow.__ocInitScript = buildInitScript(desktopLocalOrigin, state.bootOutcome, desktopApiBaseUrl, desktopClientToken, desktopRequestHeaders);
  browserWindow.__ocTitleBarOverlayEnabled = titleBarOverlayEnabled;
  browserWindow.on('app-command', (event, command) => {
    if (command === 'browser-backward') event.preventDefault();
  });

  if (!adopt && maximized) {
    browserWindow.maximize();
  }

  browserWindow.on('focus', () => {
    state.focusedWindowIds.add(browserWindow.id);
  });
  browserWindow.on('blur', () => {
    state.focusedWindowIds.delete(browserWindow.id);
  });
  attachWindowEvents(browserWindow, emitToWindow, process.platform, { readSettingsRoot, resolveOpaqueBackground: () => resolveSplashBackgroundColor() });

  attachMacTrafficLightRefreshers(browserWindow, { restore: true });

  browserWindow.on('resize', () => {
    debounceWindowStatePersist(browserWindow, false);
  });
  browserWindow.on('maximize', () => {
    emitToWindow(browserWindow, 'pialo:window-maximized-changed', { maximized: true });
    debounceWindowStatePersist(browserWindow, false);
  });
  browserWindow.on('unmaximize', () => {
    emitToWindow(browserWindow, 'pialo:window-maximized-changed', { maximized: false });
    debounceWindowStatePersist(browserWindow, false);
  });
  browserWindow.on('move', () => {
    debounceWindowStatePersist(browserWindow, false);
  });
  browserWindow.on('close', (event) => {
    if (!state.quitRequested && shouldHideMainWindowToTray(browserWindow)) {
      debounceWindowStatePersist(browserWindow, true);
      event.preventDefault();
      hideWindow(browserWindow, process.platform, { restoreFullScreen: false });
      return;
    }

    if (process.platform === 'darwin' && !state.quitRequested) {
      const remainingVisible = BrowserWindow.getAllWindows().filter(
        (window) => !window.isDestroyed() && window.isVisible(),
      ).length;

      if (remainingVisible <= 1) {
        debounceWindowStatePersist(browserWindow, true);
        event.preventDefault();
        hideWindow(browserWindow, process.platform, { restoreFullScreen: false });
        return;
      }
    }

    debounceWindowStatePersist(browserWindow, true);
  });
  browserWindow.on('closed', () => {
    windowGeometryState.cancel(browserWindow);
    state.focusedWindowIds.delete(browserWindow.id);
    if (state.mainWindow && browserWindow.id === state.mainWindow.id) {
      mainWindowTrayActionsReady = false;
      mainWindowSessionLinkGate.documentReplaced();
      state.mainWindow = null;
    }
    if (BrowserWindow.getAllWindows().length === 0) {
      if (process.platform !== 'darwin') {
        if (state.updateInstallPending) {
          log.info('[electron] last window closed while an update install is pending; leaving the exit to the installer');
        } else if (state.installingUpdate) {
          log.info('[electron] last window closed after the installer took over; quitting');
          app.quit();
        } else {
          performConfirmedQuit();
        }
      }
    }
  });

  const isAllowedNavigationUrl = (raw, { includeHosts = true } = {}) => {
    try {
      const url = new URL(raw);
      if (url.protocol === 'devtools:') return true;
      if (url.protocol === `${UI_PROTOCOL}:`) return true;
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      try {
        if (new URL(browserWindow.webContents.getURL()).origin === url.origin) return true;
      } catch {
      }
      if (state.localOrigin) {
        try {
          if (new URL(state.localOrigin).origin === url.origin) return true;
        } catch {
        }
      }
      if (state.sidecarUrl) {
        try {
          if (new URL(state.sidecarUrl).origin === url.origin) return true;
        } catch {
        }
      }
      return includeHosts && findConfiguredHostForUrl(raw) !== null;
    } catch {
      return false;
    }
  };

  createWindowNavigationGuards({
    webContents: browserWindow.webContents,
    isAllowedNavigationUrl,
    openExternal: (url) => shell.openExternal(url),
    resolveHost: findConfiguredHostForUrl,
    openHostWindow: (host, route) => openHostWindow(host, route, { reuseOpenWindow: true }).catch((error) => {
      log.warn('[electron] failed to open host window from link:', error);
    }),
    routeFromUrl: sessionRouteFromUrl,
    emitSessionRoute: (route) => emitToWindow(browserWindow, 'pialo:open-session', route),
  });

  browserWindow.webContents.on('will-frame-navigate', (details) => {
    let frameOrigin;
    try {
      frameOrigin = details.frame?.origin;
    } catch {
      return;
    }
    if (shouldBlockPreviewFrameNavigation({
      isMainFrame: details.isMainFrame,
      frameOrigin,
      frame: details.frame,
      initiator: details.initiator,
      mainFrame: browserWindow.webContents.mainFrame,
      url: details.url,
      isAppOrigin: isAllowedNavigationUrl,
    })) details.preventDefault();
  });

  browserWindow.webContents.on('did-navigate', (_event, url) => {
    if (!isAppUiNavigationTarget(url)) browserWindow.__ocRuntimeKey = null;
    if (browserWindow === state.mainWindow) mainWindowSessionLinkGate.documentReplaced();
  });
  browserWindow.webContents.on('did-start-navigation', (details) => {
    if (browserWindow === state.mainWindow && details.isMainFrame && !details.isSameDocument) {
      mainWindowTrayActionsReady = false;
    }
  });

  browserWindow.webContents.setZoomMode('disabled');
  attachRendererRecovery(browserWindow, { log, label: 'window' });
  attachDevWindowTape(app, browserWindow);

  browserWindow.webContents.on('dom-ready', () => {
    if (browserWindow.__ocLabel === 'main') {
      recordElectronStartupPerformance('electron.renderer.dom-ready', {
        documentClass: classifyStartupDocument(browserWindow.webContents.getURL()),
      });
    }
    const initScript = browserWindow.__ocInitScript;
    if (initScript) {
      void browserWindow.webContents.executeJavaScript(initScript).catch(() => {});
    }
  });

  browserWindow.webContents.on('did-finish-load', () => {
    if (browserWindow.__ocLabel === 'main') {
      recordElectronStartupPerformance('electron.renderer.loaded', {
        documentClass: classifyStartupDocument(browserWindow.webContents.getURL()),
      });
    }
    if (state.mainWindow && browserWindow.id === state.mainWindow.id) {
      if (pendingDeepLinks.length > 0) {
        const timer = setTimeout(() => flushPendingDeepLinks({ includeSessions: mainWindowSessionLinkGate.isListening() }), 400);
        if (typeof timer?.unref === 'function') timer.unref();
      }
      if (!isStartupSplashUrl(browserWindow.webContents.getURL())) mainWindowSessionLinkGate.applicationDocumentLoaded();
    }
  });

  if (!adopt) {
    browserWindow.once('ready-to-show', () => {
      if (browserWindow.__ocLabel === 'main') {
        recordElectronStartupPerformance('electron.window.ready-to-show', {
          documentClass: classifyStartupDocument(browserWindow.webContents.getURL()),
        });
      }
      showWindow(browserWindow);
      browserWindow.focus();
    });
  }

  if (url) {
    void navigateWindow(browserWindow, url);
  } else if (!adopt) {
    void navigateWindow(browserWindow, buildStartupSplashUrl(), { allowAbort: true });
  }

  return browserWindow;
};

const startEarlyMainNavigation = (url) => {
  const mainWindow = state.mainWindow;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  runtimeConfigGate.hold();
  const loaded = navigateWindow(mainWindow, url, { allowAbort: true });
  loaded.catch(() => {});
  state.earlyNavigation = { window: mainWindow, url, loaded };
};

const SPLASH_SHOW_WAIT_MS = 500;

const showMainWindowWithSplash = () => {
  const early = takeEarlyWindow();
  const browserWindow = createBrowserWindow({
    label: 'main',
    restoreGeometry: true,
    url: null,
    adopt: early,
  });
  state.mainWindow = browserWindow;
  if (early) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, SPLASH_SHOW_WAIT_MS);
    browserWindow.once('ready-to-show', () => {
      clearTimeout(timer);
      resolve();
    });
  });
};

const activateMainWindow = async (url, localOrigin, bootOutcome, runtimeConfig = {}) => {
  state.startupResolved = true;
  state.localOrigin = localOrigin;
  state.apiBaseUrl = typeof runtimeConfig.apiBaseUrl === 'string' ? runtimeConfig.apiBaseUrl : state.apiBaseUrl;
  state.clientToken = typeof runtimeConfig.clientToken === 'string' ? runtimeConfig.clientToken : '';
  state.requestHeaders = sanitizeRuntimeRequestHeaders(runtimeConfig.requestHeaders || {});
  state.bootOutcome = bootOutcome ?? null;
  const rendererRuntimeConfig = buildRendererRuntimeConfig(url, {
    apiBaseUrl: state.apiBaseUrl || '',
    clientToken: state.clientToken || '',
    requestHeaders: state.requestHeaders || {},
    relayHostId: typeof runtimeConfig.relayHostId === 'string' ? runtimeConfig.relayHostId : '',
    explicitRuntime: runtimeConfig.explicitRuntime === true,
    runtimeKey: typeof runtimeConfig.runtimeKey === 'string' ? runtimeConfig.runtimeKey : '',
  });
  state.initScript = buildInitScript(
    localOrigin,
    state.bootOutcome,
    rendererRuntimeConfig.apiBaseUrl,
    rendererRuntimeConfig.clientToken,
    rendererRuntimeConfig.requestHeaders,
  );
  syncMainWindowInitScript(state.initScript);

  const mainWindow = state.mainWindow;
  const earlyNavigation = state.earlyNavigation;
  state.earlyNavigation = null;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.__ocRuntimeConfig = rendererRuntimeConfig;
    rendererDiagnosticsHost.initializeWindow(mainWindow, rendererRuntimeConfig);
    mainWindow.__ocInitScript = state.initScript;
  }
  runtimeConfigGate.release();
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (earlyNavigation?.window === mainWindow && earlyNavigation.url === url) {
      await earlyNavigation.loaded;
    } else {
      await navigateWindow(mainWindow, url, { allowAbort: true });
    }
    showWindow(mainWindow);
    mainWindow.focus();
    return mainWindow;
  }

  state.mainWindow = createBrowserWindow({
    label: 'main',
    restoreGeometry: true,
    url,
    runtimeConfig,
  });
  return state.mainWindow;
};

const openMainWindow = async () => {
  if (!state.startupResolved) {
    await initialStartup.promise;
    if (state.mainWindow && !state.mainWindow.isDestroyed()) return state.mainWindow;
  }

  if (!state.startupResolved) {
    const { initialUrl, localOrigin, bootOutcome, apiBaseUrl, clientToken, requestHeaders } = await resolveInitialUrl();
    return activateMainWindow(initialUrl, localOrigin, bootOutcome, { apiBaseUrl, clientToken, requestHeaders });
  }

  const config = readDesktopHostsConfig();
  const localUiUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : (state.sidecarUrl || state.localOrigin);
  const host = config.defaultHostId && config.defaultHostId !== LOCAL_HOST_ID
    ? config.hosts.find((entry) => entry.id === config.defaultHostId)
    : null;
  if (host && state.bootOutcome?.sshStartupFallbackHostId === host.id) {
    return activateMainWindow(localUiUrl, state.localOrigin, state.bootOutcome, {
      apiBaseUrl: state.sidecarUrl || state.localOrigin || '',
      clientToken: readDesktopLocalClientToken(),
      requestHeaders: {},
    });
  }
  const relayHost = host && host.relay && typeof host.relay === 'object' ? host : null;
  if (relayHost) {
    const localApiBaseUrl = state.sidecarUrl || state.apiBaseUrl || state.localOrigin || '';
    const localToken = resolveStoredClientTokenForUrl(localApiBaseUrl, config);
    return activateMainWindow(localUiUrl, state.localOrigin, state.bootOutcome, {
      apiBaseUrl: localApiBaseUrl,
      clientToken: localToken,
      requestHeaders: {},
    });
  }
  const apiBaseUrl = host?.apiUrl || host?.url || state.sidecarUrl || state.apiBaseUrl || '';
  const clientToken = host ? sanitizeClientTokenForStorage(host.clientToken) || '' : resolveStoredClientTokenForUrl(apiBaseUrl, config);
  const requestHeaders = sanitizeRuntimeRequestHeaders(host?.requestHeaders || {});
  const targetUrl = host?.url && apiBaseUrl && !state.unreachableHosts.has(apiBaseUrl)
    ? (shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : host.url)
    : localUiUrl;
  return activateMainWindow(targetUrl, state.localOrigin, state.bootOutcome, { apiBaseUrl, clientToken, requestHeaders });
};

const sessionRouteFromUrl = (raw) => {
  try {
    const url = new URL(raw);
    return parseSessionRoute(url.searchParams.get('session'), url.searchParams.get('message'));
  } catch {
    return null;
  }
};

const withSessionRoute = (windowUrl, route) => {
  if (!route) return windowUrl;
  try {
    const url = new URL(windowUrl);
    url.searchParams.set('session', route.sessionId);
    if (route.messageId) url.searchParams.set('message', route.messageId);
    return url.toString();
  } catch {
    return windowUrl;
  }
};

const findConfiguredHostForUrl = (raw) => {
  let origin;
  try {
    origin = new URL(raw).origin;
  } catch {
    return null;
  }
  if (origin === 'null') return null;
  const hosts = readDesktopHostsConfig()?.hosts || [];
  return hosts.find((entry) => [entry?.url, entry?.apiUrl].some((candidate) => {
    if (typeof candidate !== 'string' || !candidate) return false;
    try {
      return new URL(candidate).origin === origin;
    } catch {
      return false;
    }
  })) || null;
};

const openHostWindow = async (host, route = null, { reuseOpenWindow = false } = {}) => {
  const allWindows = reuseOpenWindow ? BrowserWindow.getAllWindows() : [];
  const reusableIndex = reuseOpenWindow
    ? findReusableHostWindowIndex(
      allWindows.map((window) => (window.isDestroyed() ? null : {
        runtimeKey: window.__ocRuntimeKey,
        hostWindowId: window.__ocHostWindowId,
      })),
      host.id,
      {
        hosts: readDesktopHostsConfig()?.hosts || [],
        localUrl: state.sidecarUrl || null,
        localClientToken: readDesktopLocalClientToken(),
      },
    )
    : -1;
  const existing = reusableIndex >= 0 ? allWindows[reusableIndex] : null;
  if (existing) {
    if (process.platform === 'darwin') app.focus({ steal: true });
    if (existing.isMinimized()) existing.restore();
    showWindow(existing);
    existing.focus();
    if (!route) return;
    if (existing.webContents.isLoading() && existing.__ocHostWindowBaseUrl) {
      await navigateWindow(existing, withSessionRoute(existing.__ocHostWindowBaseUrl, route), { allowAbort: true });
      return;
    }
    emitToWindow(existing, 'pialo:open-session', route);
    return;
  }

  let windowUrl;
  let runtimeConfig;
  if (host.relay) {
    windowUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : (state.sidecarUrl || state.localOrigin);
    runtimeConfig = {
      apiBaseUrl: '',
      clientToken: '',
      requestHeaders: {},
      relayHostId: host.id,
    };
  } else {
    const targetUrl = normalizeHostUrl(host.apiUrl || host.url);
    if (!targetUrl) throw new Error('Invalid URL');
    windowUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : targetUrl;
    runtimeConfig = {
      apiBaseUrl: targetUrl,
      clientToken: host.clientToken || '',
      requestHeaders: sanitizeRuntimeRequestHeaders(host.requestHeaders || {}),
    };
  }
  const browserWindow = await createAdditionalWindow(withSessionRoute(windowUrl, route), { ...runtimeConfig, explicitRuntime: true });
  if (browserWindow) {
    browserWindow.__ocHostWindowId = host.id;
    browserWindow.__ocHostWindowBaseUrl = windowUrl;
  }
};

const createAdditionalWindow = async (url, runtimeConfig = {}) => {
  if (!state.startupResolved || !url) {
    return null;
  }
  const browserWindow = createBrowserWindow({
    label: nextWindowLabel(),
    restoreGeometry: false,
    url,
    runtimeConfig,
  });
  return browserWindow;
};

const showSplashStatus = (text) => {
  const mainWindow = state.mainWindow;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!isStartupSplashUrl(mainWindow.webContents.getURL())) return;
  const script = `(() => {
    const show = () => {
    const stack = document.querySelector('.stack');
    if (!stack) return;
    let line = document.getElementById('tr-splash-status');
    if (!line) {
      line = document.createElement('div');
      line.id = 'tr-splash-status';
      line.style.cssText = 'margin-top:16px;font-size:13px;opacity:0.7;max-width:80vw;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      stack.appendChild(line);
    }
    line.textContent = ${JSON.stringify(text)};
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show, { once: true });
    else show();
  })();`;
  mainWindow.webContents.executeJavaScript(script).catch(() => {});
};

const showSplashConnecting = (hostLabel) => {
  showSplashStatus(menuLabel(normalizeMenuLocale(readPreferredLocale()), 'splash.connectingTo').replace('{host}', hostLabel));
};

const isPlainLocalBoot = () => {
  if (normalizeHostUrl(process.env.PIALO_SERVER_URL || '')) return false;
  const { defaultHostId } = readDesktopHostsConfig();
  return !defaultHostId || defaultHostId === LOCAL_HOST_ID;
};

const resolveInitialUrl = async ({ onPlainLocalBoot = null } = {}) => {
  const hmrApiPort = process.env.PIALO_HMR_API_PORT || '3901';
  const hmrUiPort = process.env.PIALO_HMR_UI_PORT || '5173';
  const hmrApiUrl = `http://127.0.0.1:${hmrApiPort}`;
  const hmrUiUrl = `http://127.0.0.1:${hmrUiPort}`;
  const usePackagedUi = shouldUsePackagedUi();
  const skipLocalServer = await shouldSkipLocalServer();
  for (const line of describeStartupEnvironmentOverrides({
    skipLocalServer,
    serverUrl: process.env.PIALO_SERVER_URL,
  })) {
    log.warn(`[startup] ${line}`);
  }
  const startupProbePlan = resolveStartupUrlProbePlan({
    development: isDev,
    packagedUi: usePackagedUi,
    skipLocalServer,
  });
  if (onPlainLocalBoot && usePackagedUi && !skipLocalServer && isPlainLocalBoot()) {
    onPlainLocalBoot(buildPackagedUiUrl('/index.html'));
  }
  const localUrl = skipLocalServer
    ? null
    : startupProbePlan.probeHmrApi && await waitForHealth(hmrApiUrl, 5_000, 100)
      ? hmrApiUrl
      : await spawnLocalServer();

  const localUiUrl = usePackagedUi
    ? buildPackagedUiUrl('/index.html')
    : startupProbePlan.probeHmrUi && await waitForHealth(hmrUiUrl, 8_000, 100)
    ? hmrUiUrl
    : localUrl;

  if (localUiUrl === hmrUiUrl) {
    await session.defaultSession.clearCache();
  }

  state.sidecarUrl = localUrl;
  keepAwake.start(readSettingsRoot());
  state.localUiUrl = localUiUrl;
  const localAvailable = Boolean(localUrl);

  const localOrigin = localUrl ? new URL(localUrl).origin : null;
  let initialUrl = localUiUrl;
  let apiBaseUrl = localUrl || '';
  let clientToken = localUrl ? readDesktopLocalClientToken() : '';
  let requestHeaders = {};
  let remoteProbe = null;

  const envTarget = normalizeHostUrl(process.env.PIALO_SERVER_URL || '');
  let config = readDesktopHostsConfig();
  let sshStartupFallbackHostId = null;
  const defaultSshInstanceId = envTarget
    ? null
    : resolveDefaultSshInstanceId(config.defaultHostId, sshManager.readInstances().instances);
  if (defaultSshInstanceId) {
    const sshHostLabel = config.hosts.find((entry) => entry.id === defaultSshInstanceId)?.label
      || sshManager.readInstances().instances.find((entry) => entry?.id === defaultSshInstanceId)?.nickname
      || defaultSshInstanceId;
    showSplashConnecting(sshHostLabel);
    const connected = await connectDefaultSshInstanceAtStartup({ sshManager, instanceId: defaultSshInstanceId });
    if (connected.ok) {
      config = readDesktopHostsConfig();
    } else if (localAvailable) {
      console.warn(`[startup] default SSH instance did not connect (${connected.reason}); opening Local`);
      sshStartupFallbackHostId = defaultSshInstanceId;
    }
  }
  if (envTarget) {
    apiBaseUrl = envTarget;
    clientToken = '';
    requestHeaders = {};
    initialUrl = usePackagedUi ? localUiUrl : envTarget;
  } else if (config.defaultHostId && config.defaultHostId !== LOCAL_HOST_ID && !sshStartupFallbackHostId) {
    const host = config.hosts.find((entry) => entry.id === config.defaultHostId);
    if (host?.url) {
      apiBaseUrl = host.apiUrl || host.url;
      clientToken = host.clientToken || '';
      requestHeaders = sanitizeRuntimeRequestHeaders(host.requestHeaders || {});
      initialUrl = usePackagedUi ? localUiUrl : host.url;
    }
  }

  const defaultHostRelay = config.defaultHostId && config.defaultHostId !== LOCAL_HOST_ID
    ? sanitizeHostRelayForStorage(config.hosts.find((entry) => entry.id === config.defaultHostId)?.relay)
    : null;
  const expectedServerId = envTarget ? '' : defaultHostRelay?.serverId;
  if (apiBaseUrl && apiBaseUrl !== localUrl) {
    const remoteLabel = envTarget
      ? null
      : config.hosts.find((entry) => entry.id === config.defaultHostId)?.label;
    let remoteHostName = '';
    try {
      remoteHostName = new URL(apiBaseUrl).host;
    } catch {
      // A malformed stored URL fails the probe below; the label is cosmetic.
    }
    showSplashConnecting(remoteLabel || remoteHostName || apiBaseUrl);
    remoteProbe = await probeHostWithTimeout(apiBaseUrl, 2_000, clientToken, requestHeaders, expectedServerId);
    if (remoteProbe.status === 'unreachable' && !defaultHostRelay) {
      remoteProbe = await probeHostWithTimeout(apiBaseUrl, 10_000, clientToken, requestHeaders);
    }
    if (remoteProbe.status !== 'ok' && defaultHostRelay) {
      apiBaseUrl = localUrl || '';
      clientToken = localUrl ? readDesktopLocalClientToken() : '';
      requestHeaders = {};
      initialUrl = localUiUrl;
    } else if (remoteProbe.status === 'unreachable') {
      state.unreachableHosts.add(apiBaseUrl);
      apiBaseUrl = localUrl || '';
      clientToken = localUrl ? readDesktopLocalClientToken() : '';
      requestHeaders = {};
      initialUrl = localUiUrl;
    }
  }

  if (!initialUrl && apiBaseUrl && remoteProbe?.status !== 'unreachable') {
    initialUrl = apiBaseUrl;
  }
  if (!initialUrl) {
    throw new Error(
      'PIALO_SKIP_LOCAL_SERVER=1 requires bundled UI, a running desktop HMR UI, or a reachable remote instance.',
    );
  }

  const bootOutcome = sshStartupFallbackHostId
    ? { target: 'local', status: 'ok', localAvailable, sshStartupFallbackHostId }
    : computeBootOutcome({
      envTargetUrl: envTarget || null,
      probe: remoteProbe,
      config,
      localAvailable,
    });

  return { initialUrl, localOrigin, localUiUrl, bootOutcome, apiBaseUrl, clientToken, requestHeaders };
};

const UPDATER_E2E_BUILD = typeof __PIALO_UPDATER_E2E_BUILD__ !== 'undefined'
  && __PIALO_UPDATER_E2E_BUILD__ === true;

const readUpdateChannel = () => normalizeUpdateChannel(readSettingsRoot().desktopUpdateChannel, APP_VERSION);

const getMacUpdateSignature = () => (state.macUpdateSignature ??= inspectMacCodeSignature({ packaged: app.isPackaged }));

const backgroundTransfer = createUpdateTransfer({ state, emitToAllWindows });
const idleUpdateQueue = createIdleUpdateQueue({
  readIdle: () => (BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible()) ? Promise.resolve({ state: 'busy', reasons: ['visible-window'] }) : (state.serverHandle?.getUpdateIdleStatus?.() ?? Promise.resolve({ state: 'busy' }))),
  onChange: (snapshot) => emitToAllWindows('pialo:idle-update-state', snapshot),
  install: () => installDownloadedUpdate(),
});
const maybeDownloadUpdateInBackground = () => {
  void startBackgroundDesktopUpdateDownload({
    app, autoUpdater, state, log, readAutoUpdateEnabled: isDesktopAutoUpdateEnabled,
    isLinuxPackageInstall, isMacSignatureSupported: () => getMacUpdateSignature().supported,
    onTransfer: backgroundTransfer.publish,
  });
};

const applyUpdaterChannel = (channel) => {
  if (state.updaterChannel !== null && state.updaterChannel !== channel) {
    backgroundTransfer.reset();
    state.pendingUpdate = null;
    clearDeferredUpdateFile();
    void idleUpdateQueue.noteRelease(null);
  }
  const feed = resolveUpdaterFeed({ testBuild: UPDATER_E2E_BUILD, channel });
  state.updaterChannel = channel;
  state.updaterSource = feed ? feed.provider : 'none';
  if (!feed) {
    state.updaterDisabled = true;
    log.info(`[electron] updater disabled: ${describeDisabledUpdaterReason()}`);
    return null;
  }
  state.updaterDisabled = false;
  autoUpdater.channel = resolveUpdaterChannel({ platform: process.platform, architecture: process.arch });
  autoUpdater.allowPrerelease = false;
  autoUpdater.setFeedURL(feed);
  autoUpdater.allowDowngrade = channel === 'stable' && isCanaryVersion(APP_VERSION);
  log.info('[electron] updater feed configured', {
    channel,
    provider: feed.provider,
    target: describeUpdaterFeedTarget(feed),
    manifest: autoUpdater.channel,
    allowDowngrade: autoUpdater.allowDowngrade,
  });
  return feed;
};

const setupAutoUpdater = () => {
  if (!app.isPackaged) return;
  enableMacosDirectContentsUpdates({ app, systemPreferences });
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.fullChangelog = true;
  autoUpdater.disableWebInstaller = false;
  autoUpdater.logger = log;
  if (runsFromAppImage({ app, isLinuxPackageInstall })) makeAppImageInstallAtomic({ updater: autoUpdater, log });
  if (!applyUpdaterChannel(readUpdateChannel())) return;
  backgroundTransfer.attach({ autoUpdater, log, setTaskbarProgress, mapUpdaterProgressEvent, idleUpdateController: idleUpdateQueue, onDownloaded: queueIfDeferred });
};

const installDownloadedUpdate = () => {
  clearDeferredUpdateFile();
  return installDownloadedDesktopUpdate({
    state, autoUpdater, log, shutdownBackgroundServices,
    isLinuxPackageInstall, installLinuxPackage, readLinuxPackageType, performConfirmedQuit,
  });
};

const parseRelevantChangelogNotes = (fromVersion, toVersion) => fetchUpdateNotes(fromVersion, toVersion, compareVersions);

const buildInstalledAppsCachePath = () => path.join(path.dirname(settingsFilePath()), INSTALLED_APPS_CACHE_FILE);

let installedAppsRefresh = null;

const pathExists = async (candidate) => {
  try {
    await fsp.access(candidate);
    return true;
  } catch {
    return false;
  }
};

const resolveAppBundlePath = async (appName) => {
  if (process.platform !== 'darwin') return null;
  const bundleName = appName.endsWith('.app') ? appName : `${appName}.app`;
  const candidates = [
    `/Applications/${bundleName}`,
    `/System/Applications/${bundleName}`,
    `/System/Applications/Utilities/${bundleName}`,
    path.join(os.homedir(), 'Applications', bundleName),
  ];
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate;
  }
  try {
    const { stdout } = await execFileAsync('mdfind', ['-name', bundleName], { encoding: 'utf8' });
    const first = (stdout || '').split('\n').map((line) => line.trim()).find(Boolean);
    return first || null;
  } catch {
    return null;
  }
};

const isAppBundleInstalled = async (appName) => Boolean(await resolveAppBundlePath(appName));

const iconToDataUrl = async (iconPath, appName) => {
  if (!iconPath || !(await pathExists(iconPath))) return null;
  const safeName = String(appName || 'app').replace(/[^a-z0-9]/gi, '_');
  const tempPath = path.join(os.tmpdir(), `pialo-icon-${safeName}-${Date.now()}.png`);
  try {
    await execFileAsync('sips', ['-s', 'format', 'png', '-Z', '32', iconPath, '--out', tempPath], { stdio: 'ignore' });
  } catch {
    return null;
  }
  if (!(await pathExists(tempPath))) return null;
  try {
    const bytes = await fsp.readFile(tempPath);
    return `data:image/png;base64,${bytes.toString('base64')}`;
  } finally {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
  }
};

const resolveAppIconPath = async (appPath) => {
  if (!appPath || !(await pathExists(appPath))) return null;
  const resourcesPath = path.join(appPath, 'Contents', 'Resources');
  if (!(await pathExists(resourcesPath))) return null;
  let entries;
  try {
    entries = await fsp.readdir(resourcesPath);
  } catch {
    return null;
  }
  const icon = entries.find((entry) => entry.toLowerCase().endsWith('.icns'));
  return icon ? path.join(resourcesPath, icon) : null;
};

const buildInstalledApps = async (apps) => {
  const seen = new Set();
  const names = apps
    .map((raw) => String(raw || '').trim())
    .filter((raw) => raw && !seen.has(raw) && seen.add(raw));
  const results = [];
  for (const name of names) {
    const appPath = await resolveAppBundlePath(name);
    if (!appPath) continue;
    const iconDataUrl = await iconToDataUrl(await resolveAppIconPath(appPath), name);
    results.push({ name, iconDataUrl });
  }
  return results;
};

let linuxDesktopEntriesCache = { expiresAt: 0, entries: null };

const getLinuxDesktopEntries = async () => {
  const now = Date.now();
  if (linuxDesktopEntriesCache.entries && linuxDesktopEntriesCache.expiresAt > now) {
    return linuxDesktopEntriesCache.entries;
  }
  const entries = await readLinuxDesktopEntries();
  linuxDesktopEntriesCache = { entries, expiresAt: now + LINUX_DESKTOP_ENTRIES_CACHE_TTL_MS };
  return entries;
};

const buildPlatformInstalledApps = async (apps) => {
  if (process.platform === 'linux') {
    return buildLinuxInstalledApps(apps);
  }
  if (process.platform === 'win32') {
    return buildWindowsInstalledApps(apps);
  }
  return buildInstalledApps(apps);
};

const parseSshConfigImports = () => {
  const sshConfigPath = path.join(os.homedir(), '.ssh', 'config');
  if (!fs.existsSync(sshConfigPath)) return [];
  const lines = fs.readFileSync(sshConfigPath, 'utf8').split(/\r?\n/);
  const results = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.toLowerCase().startsWith('host ')) {
      continue;
    }
    const hosts = trimmed.slice(5).trim().split(/\s+/).filter(Boolean);
    for (const host of hosts) {
      results.push({
        host,
        pattern: /[*?]/.test(host),
        source: sshConfigPath,
        sshCommand: `ssh ${host}`,
      });
    }
  }
  return results;
};

const readDesktopSshInstances = () => {
  const root = readSettingsRoot();
  return { instances: Array.isArray(root.desktopSshInstances) ? root.desktopSshInstances : [] };
};

const writeDesktopSshInstances = async (config) => {
  const nextInstances = Array.isArray(config?.instances) ? config.instances : [];
  await mutateSettingsRoot((root) => {
    root.desktopSshInstances = nextInstances;
  });
  return { instances: nextInstances };
};

const updateHostUrlForSshInstance = async (id, label, localUrl) => {
  const config = readDesktopHostsConfig();
  const nextHosts = config.hosts.filter((entry) => entry.id !== id);
  nextHosts.push({ id, label, url: localUrl });
  await writeDesktopHostsConfig({ hosts: nextHosts, defaultHostId: config.defaultHostId });
};

const {
  runWhere,
  buildWindowsInstalledApps,
  fetchWindowsAppIcons,
  buildWindowsOpenProjectSpecs,
  buildWindowsOpenFileSpecs,
} = createWindowsAppDiscovery({ getFileIcon: (filePath, options) => app.getFileIcon(filePath, options) });

const quoteWindowsCommandArg = (value) => `"${String(value).replace(/"/g, '""')}"`;

const resolveWindowsLaunchProgram = async (program) => {
  if (path.isAbsolute(program)) {
    return fs.existsSync(program) ? program : null;
  }
  return runWhere(program);
};

const launchWindowsCommandScript = (spec, program) => {
  const commandLine = ['call', quoteWindowsCommandArg(program), ...spec.args.map(quoteWindowsCommandArg)].join(' ');
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', commandLine], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    windowsVerbatimArguments: true,
  });
  child.unref();
};

const launchWindowsSpec = async (spec) => {
  const program = await resolveWindowsLaunchProgram(spec.program);
  if (!program) {
    throw new Error('program not found');
  }

  if (spec.shellStart) {
    const commandLine = ['start', '""', quoteWindowsCommandArg(program), ...spec.args.map(quoteWindowsCommandArg)].join(' ');
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', commandLine], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      windowsVerbatimArguments: true,
    });
    child.unref();
    return;
  }

  if (/\.(cmd|bat)$/i.test(program)) {
    launchWindowsCommandScript(spec, program);
    return;
  }

  const child = spawn(program, spec.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
};

const runSpecChain = async (specs, appName) => {
  if (!Array.isArray(specs) || specs.length === 0) {
    throw new Error(`Failed to open in ${appName}: no launch candidates`);
  }

  if (process.platform === 'win32') {
    const failures = [];
    for (const spec of specs) {
      try {
        await launchWindowsSpec(spec);
        return;
      } catch (error) {
        failures.push(`${spec.program}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(`Failed to open in ${appName}: ${failures.join('; ')}`);
  }

  const failures = [];
  for (const spec of specs) {
    const result = spawnSync(spec.program, spec.args, { stdio: 'ignore', windowsHide: true });
    if (result.error) {
      failures.push(`${spec.program}: ${result.error.message}`);
      continue;
    }
    if (result.status === 0) {
      return;
    }
    failures.push(`${spec.program} exited ${result.status}`);
  }
  throw new Error(`Failed to open in ${appName}: ${failures.join('; ')}`);
};

const clientTokenSharing = createClientTokenSharing({
  readLocalServer: () => ({ url: state.localOrigin || state.sidecarUrl || '', clientToken: readDesktopLocalClientToken() }),
  readHostsConfig: readDesktopHostsConfig,
  writeHostsConfig: writeDesktopHostsConfig,
  appWindows: () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed() && isLocalSender(window.webContents)),
  emitToWindow,
});

const handleInvoke = async (browserWindow, command, args = {}, senderFrame = null) => {
  switch (command) {
    case 'desktop_collect_local_diagnostics':
      {
        const ssh = collectSshBufferDiagnostics(sshManager.diagnosticLogSnapshots());
        let files;
        try {
          files = await collectLocalFileDiagnostics({ electronLogPath: log.transports.file.getFile().path });
        } catch {
          files = { events: [], coverage: [{ source: 'local files', status: 'unavailable' }] };
        }
        return { events: [...files.events, ...ssh.events], coverage: [...files.coverage, ...ssh.coverage] };
      }
    case 'desktop_get_renderer_diagnostics':
    case 'desktop_set_renderer_diagnostics':
      return rendererDiagnosticsHost.handleSettings(command, args);
    case 'desktop_report_renderer_heartbeat':
      return rendererDiagnosticsHost.reportHeartbeat(browserWindow, senderFrame, args);
    case 'desktop_create_renderer_heap_snapshot':
      return rendererDiagnosticsHost.createHeapSnapshot(browserWindow, senderFrame);
    case 'desktop_open_renderer_diagnostics_folder':
      return rendererDiagnosticsHost.openDiagnosticsFolder();
    case 'desktop_set_close_tab_target': {
      const contents = browserWindow && !browserWindow.isDestroyed() ? browserWindow.webContents : null;
      if (!contents) return null;
      if (args?.active === true) {
        closeTabTargets.add(contents);
        if (!closeTabWatched.has(contents)) {
          closeTabWatched.add(contents);
          const forget = () => closeTabTargets.delete(contents);
          contents.on('did-navigate', forget);
          contents.on('render-process-gone', forget);
        }
      } else {
        closeTabTargets.delete(contents);
      }
      return null;
    }
    case 'desktop_pick_theme_file': {
      const { pickThemeFile } = await import('./theme-file-picker.mjs');
      return pickThemeFile({ showDialog: (options) => dialog.showOpenDialog(browserWindow || undefined, options) });
    }
    case 'desktop_start_window_drag':
      return null;

    case 'desktop_focus_window': {
      const target = browserWindow && !browserWindow.isDestroyed()
        ? browserWindow
        : (state.mainWindow && !state.mainWindow.isDestroyed() ? state.mainWindow : null);
      if (!target) return false;
      if (target.isMinimized()) target.restore();
      showWindow(target);
      target.focus();
      app.focus?.({ steal: true });
      return true;
    }

    case 'desktop_is_window_fullscreen':
      return Boolean(browserWindow?.isFullScreen());

    case 'desktop_set_window_title':
      if (browserWindow && typeof args.title === 'string') {
        browserWindow.setTitle(args.title);
      }
      return null;

    case 'desktop_get_app_version':
      return APP_VERSION;

    case 'desktop_get_launch_at_login': {
      if (process.platform === 'linux') {
        return { supported: true, enabled: await readLinuxAutostartEnabled() };
      }
      if (process.platform !== 'darwin' && process.platform !== 'win32') return { supported: false, enabled: false };
      const settings = app.getLoginItemSettings(getLoginItemOptions());
      return { supported: true, enabled: settings.openAtLogin === true || (macLoginAgent.available && macLoginAgent.enabled()) };
    }

    case 'desktop_set_launch_at_login': {
      if (process.platform === 'linux') {
        const enabled = args.enabled === true;
        return setLinuxAutostartEnabled({
          enabled,
          appName: app.getName(),
          backgroundArg: BACKGROUND_START_ARG,
        });
      }
      if (process.platform !== 'darwin' && process.platform !== 'win32') return { supported: false, enabled: false };
      const enabled = args.enabled === true;
      if (macLoginAgent.available && serverServiceEnabled() && backgroundServer.keepsRunning()) {
        return { supported: true, enabled: macLoginAgent.set(enabled) };
      }
      if (macLoginAgent.available && macLoginAgent.enabled()) macLoginAgent.set(false);
      const settingsArgs = {
        openAtLogin: enabled,
        ...(process.platform === 'win32' ? getLoginItemOptions() : { args: enabled ? [BACKGROUND_START_ARG] : [] }),
        ...(process.platform === 'win32' ? { enabled } : {}),
      };
      app.setLoginItemSettings(settingsArgs);
      const settings = app.getLoginItemSettings(getLoginItemOptions());
      return { supported: true, enabled: settings.openAtLogin === true };
    }

    case 'desktop_server_service_status':
    case 'desktop_server_set_keep_running':
      return serverServiceCommands(command, args);

    case 'desktop_get_minimize_to_tray': {
      return readDesktopMinimizeToTrayStatus();
    }

    case 'desktop_set_minimize_to_tray': {
      if (process.platform !== 'win32' && process.platform !== 'linux') return { supported: false, enabled: false };
      const enabled = args.enabled === true;
      await mutateSettingsRoot((root) => {
        root.desktopMinimizeToTrayEnabled = enabled;
      });
      setupTray();
      return readDesktopMinimizeToTrayStatus();
    }

    case 'desktop_get_keep_awake': {
      return keepAwake.status();
    }

    case 'desktop_set_keep_awake': {
      return keepAwake.set(args.mode);
    }

    case 'desktop_get_window_transparency':
    case 'desktop_set_window_transparency':
      return handleWindowTransparencyCommand({ command, args, readSettingsRoot, mutateSettingsRoot });

    case 'desktop_save_markdown_file': {
      const defaultPath = typeof args.defaultFileName === 'string' ? args.defaultFileName.trim() : '';
      if (!defaultPath) {
        throw new Error('Default file name is required');
      }

      const content = typeof args.content === 'string' ? args.content : '';
      const result = await dialog.showSaveDialog(browserWindow || undefined, {
        defaultPath,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (result.canceled || !result.filePath) {
        return null;
      }

      await fsp.writeFile(result.filePath, content, 'utf8');
      return result.filePath;
    }

    case 'desktop_notify': {
      const senderHostId = browserWindow && !browserWindow.isDestroyed()
        ? resolveSenderHostId(
          { runtimeKey: browserWindow.__ocRuntimeKey, hostWindowId: browserWindow.__ocHostWindowId },
          {
            hosts: readDesktopHostsConfig()?.hosts || [],
            localUrl: state.sidecarUrl || null,
            localClientToken: readDesktopLocalClientToken(),
          },
        )
        : null;
      maybeShowNativeNotification(stampForwardedNotification(args, senderHostId));
      return null;
    }

    case 'desktop_set_window_runtime_key': {
      if (browserWindow && !browserWindow.isDestroyed()) {
        recordWindowRuntimeKey(browserWindow, args, hostRoutingContext());
        rendererDiagnosticsHost.reportRuntimeKey(browserWindow, args.runtimeKey);
      }
      return null;
    }

    case 'desktop_clear_session_notifications': {
      const sessionId = readTrimmedString(args?.sessionId);
      if (sessionId) clearSessionNotifications(sessionId);
      return null;
    }

    case 'desktop_clipboard_read_selection':
      if (process.platform !== 'linux' || !clipboard.selection) return '';
      return clipboard.selection.readText();

    case 'desktop_clipboard_write_selection': {
      if (process.platform !== 'linux' || !clipboard.selection) return false;
      const text = z.string().safeParse(args?.text);
      if (!text.success) return false;
      await clipboard.selection.writeText(text.data);
      return true;
    }

    case 'desktop_tray_actions_ready':
      if (browserWindow !== state.mainWindow) return null;
      mainWindowTrayActionsReady = true;
      if (pendingMarkAllRead) {
        pendingMarkAllRead = false;
        void dispatchTrayAction({ type: 'mark-all-read' });
      }
      return null;

    case 'desktop_tray_update':
      if (state.trayController) {
        try {
          state.trayController.update({ ...(args || {}), keepServerRunning: backgroundServer.keepsRunning(), locale: readPreferredLocale() });
        } catch (error) {
          log.warn('[electron] tray update failed', error);
        }
      }
      try {
        const rawCount = args && typeof args.dockBadgeCount === 'number' ? args.dockBadgeCount : 0;
        const badgeCount = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;
        applyDockBadge(app, badgeCount);
        if (process.platform === 'darwin' && app.dock) {
          const template = buildDockMenuTemplate(args, {
            locale: normalizeMenuLocale(readPreferredLocale()),
            onAction: (action) => { void dispatchTrayAction(action); },
          });
          // external: https://www.electronjs.org/docs/latest/api/dock#docksetmenumenu Use an empty menu to clear it; Electron 45 rejects null.
          app.dock.setMenu(Menu.buildFromTemplate(template));
        }
        if (process.platform === 'win32' && app.isPackaged) {
          const jumpList = buildUnreadJumpList(args, {
            execPath: process.execPath, locale: normalizeMenuLocale(readPreferredLocale()),
            removedItems: app.getJumpListSettings().removedItems,
          });
          const key = JSON.stringify(jumpList);
          if (key !== lastJumpListKey) {
            const result = app.setJumpList(jumpList);
            if (result === 'ok') lastJumpListKey = key;
            else log.warn('[electron] unread jump list update failed', { result });
          }
        }
      } catch (error) {
        log.warn('[electron] dock badge update failed', error);
      }
      return null;

    case 'desktop_clear_cache':
      await clearAppCache({ session: session.defaultSession, windows: BrowserWindow.getAllWindows() });
      return null;

    case 'desktop_open_path': {
      const targetPath = typeof args.path === 'string' ? args.path.trim() : '';
      const appName = typeof args.app === 'string' ? args.app.trim() : '';
      const validated = await validateLocalPath(targetPath);
      if (process.platform === 'darwin') {
        const openArgs = appName ? ['-a', appName, validated.path] : [validated.path];
        spawn('open', openArgs, { detached: true, stdio: 'ignore' }).unref();
        return null;
      }
      if (appName && process.platform !== 'linux' && process.platform !== 'win32') {
        throw new Error(unsupportedAppSpecificOpenError('paths'));
      }
      const errorMessage = await shell.openPath(validated.path);
      if (errorMessage) {
        throw new Error(`Failed to open path: ${errorMessage}`);
      }
      return null;
    }

    case 'desktop_open_external_url': {
      const target = typeof args.url === 'string' ? args.url.trim() : '';
      if (!target) throw new Error('URL is required');

      const parsed = parseExternalUrl(target);

      const host = findConfiguredHostForUrl(parsed.toString());
      if (host) {
        await openHostWindow(host, sessionRouteFromUrl(parsed.toString()), { reuseOpenWindow: true });
        return null;
      }

      await shell.openExternal(parsed.toString());
      return null;
    }

    case 'desktop_reveal_path': {
      const validated = await validateLocalPath(typeof args.path === 'string' ? args.path.trim() : '');
      if (validated.stats.isDirectory()) {
        const errorMessage = await shell.openPath(validated.path);
        if (errorMessage) {
          throw new Error(`Failed to reveal path: ${errorMessage}`);
        }
        return null;
      }

      shell.showItemInFolder(validated.path);
      return null;
    }

    case 'desktop_open_in_app': {
      const projectPath = typeof args.projectPath === 'string' ? args.projectPath.trim() : '';
      const appId = typeof args.appId === 'string' ? args.appId.trim().toLowerCase() : '';
      const appName = typeof args.appName === 'string' ? args.appName.trim() : '';
      if (!projectPath || !appId || !appName) {
        throw new Error('Project path, app id, and app name are required');
      }
      const validated = await validateLocalPath(projectPath, 'Project path');
      if (process.platform === 'win32') {
        if (appId === 'finder') {
          await openWindowsShellTarget({ targetPath: validated.path, mode: 'open', spawn });
          return null;
        }
        await runSpecChain(await buildWindowsOpenProjectSpecs({ projectPath: validated.path, appId, appName }), appName);
        return null;
      }
      if (process.platform === 'linux') {
        const entries = await getLinuxDesktopEntries();
        await runLinuxSpecChain(buildLinuxOpenSpecs({
          targetPath: validated.path,
          appId,
          appName,
          targetKind: 'project',
          entries,
        }), appName, { shell });
        return null;
      }
      if (process.platform !== 'darwin') {
        throw new Error(unsupportedAppSpecificOpenError('projects'));
      }
      await runSpecChain(buildMacOpenProjectSpecs({ projectPath: validated.path, appId, appName }), appName);
      return null;
    }

    case 'desktop_open_file_in_app': {
      const filePath = typeof args.filePath === 'string' ? args.filePath.trim() : '';
      const appId = typeof args.appId === 'string' ? args.appId.trim().toLowerCase() : '';
      const appName = typeof args.appName === 'string' ? args.appName.trim() : '';
      if (!filePath || !appId || !appName) {
        throw new Error('File path, app id, and app name are required');
      }
      const validated = await validateLocalPath(filePath, 'File path');
      if (process.platform === 'win32') {
        if (appId === 'finder') {
          await openWindowsShellTarget({ targetPath: validated.path, mode: 'reveal', spawn });
          return null;
        }
        await runSpecChain(await buildWindowsOpenFileSpecs({ filePath: validated.path, appId, appName }), appName);
        return null;
      }
      if (process.platform === 'linux') {
        const entries = await getLinuxDesktopEntries();
        await runLinuxSpecChain(buildLinuxOpenSpecs({
          targetPath: validated.path,
          appId,
          appName,
          targetKind: 'file',
          entries,
        }), appName, { shell });
        return null;
      }
      if (process.platform !== 'darwin') {
        throw new Error(unsupportedAppSpecificOpenError('files'));
      }
      await runSpecChain(buildMacOpenFileSpecs({ filePath: validated.path, appId, appName }), appName);
      return null;
    }

    case 'desktop_filter_installed_apps': {
      if (process.platform === 'win32') {
        return (await buildWindowsInstalledApps(args.apps)).map((app) => app.name);
      }
      if (process.platform === 'linux') {
        return filterLinuxInstalledApps(args.apps);
      }
      if (process.platform !== 'darwin') {
        throw new Error('desktop_filter_installed_apps is only supported on macOS, Windows, and Linux');
      }
      if (!Array.isArray(args.apps)) return [];
      const results = await Promise.all(
        args.apps.map(async (appName) => (await isAppBundleInstalled(String(appName))) ? String(appName) : null)
      );
      return results.filter(Boolean);
    }

    case 'desktop_fetch_app_icons': {
      if (process.platform === 'win32') {
        return fetchWindowsAppIcons(args.apps);
      }
      if (process.platform === 'linux') {
        return fetchLinuxAppIcons(Array.isArray(args.apps) ? args.apps : []);
      }
      if (process.platform !== 'darwin') {
        throw new Error('desktop_fetch_app_icons is only supported on macOS, Windows, and Linux');
      }
      const names = Array.isArray(args.apps) ? args.apps : [];
      const results = [];
      for (const name of names) {
        const appPath = await resolveAppBundlePath(String(name));
        if (!appPath) continue;
        const dataUrl = await iconToDataUrl(await resolveAppIconPath(appPath), String(name));
        if (dataUrl) results.push({ app: String(name), dataUrl });
      }
      return results;
    }

    case 'desktop_get_installed_apps': {
      const cachePath = buildInstalledAppsCachePath();
      const now = Math.floor(Date.now() / 1000);
      let cache = null;
      try {
        cache = JSON.parse(await fsp.readFile(cachePath, 'utf8'));
      } catch {
      }
      const cachedApps = Array.isArray(cache?.apps) ? cache.apps : [];
      const hasCache = Boolean(cache);
      const isCacheStale = !cache
        || cache.version !== INSTALLED_APPS_CACHE_VERSION
        || (now - Number(cache.updatedAt || 0)) > INSTALLED_APPS_CACHE_TTL_SECS;
      const refresh = async () => {
        const apps = await buildPlatformInstalledApps(Array.isArray(args.apps) ? args.apps : []);
        await fsp.mkdir(path.dirname(cachePath), { recursive: true });
        await fsp.writeFile(cachePath, JSON.stringify({ version: INSTALLED_APPS_CACHE_VERSION, updatedAt: now, apps }, null, 2));
        emitToAllWindows('pialo:installed-apps-updated', apps);
      };
      if (process.platform !== 'darwin' && process.platform !== 'win32' && process.platform !== 'linux') {
        return { apps: [], hasCache: false, isCacheStale: false, supported: false };
      }
      if (!hasCache || isCacheStale || args.force === true) {
        installedAppsRefresh ??= refresh().finally(() => {
          installedAppsRefresh = null;
        });
      }
      return { apps: cachedApps, hasCache, isCacheStale };
    }

    case 'desktop_hosts_get': {
      const config = readDesktopHostsConfig();
      return {
        ...config,
        hosts: config.hosts.map((host) => sshManager.isForwardedApiUrl(host.apiUrl || host.url, host.id)
          ? { ...host, sshForwarded: true }
          : host),
        localOrigin: state.localOrigin || state.sidecarUrl || null,
      };
    }

    case 'desktop_hosts_set': {
      const { input: nextConfigInput, config: updatedConfig } = await clientTokenSharing.writeHostsConfig(args, browserWindow);
      const envTarget = normalizeHostUrl(process.env.PIALO_SERVER_URL || '');
      if (Object.prototype.hasOwnProperty.call(nextConfigInput, 'localClientToken') && isLocalRuntimeUrl(state.apiBaseUrl || state.sidecarUrl || state.localOrigin || '')) {
        state.clientToken = readDesktopLocalClientToken();
      }
      state.bootOutcome = computeBootOutcome({
        envTargetUrl: envTarget || null,
        probe: null,
        config: updatedConfig,
        localAvailable: Boolean(state.sidecarUrl || state.localOrigin),
      });
      state.initScript = buildInitScript(state.localOrigin, state.bootOutcome, state.apiBaseUrl, state.clientToken, state.requestHeaders || {});
      syncMainWindowInitScript(state.initScript);
      return null;
    }

    case 'desktop_local_client_token_get':
      return readDesktopLocalClientToken();

    case 'desktop_switch_to_local': {
      if (!browserWindow || browserWindow.id !== state.mainWindow?.id) return false;
      if (!state.sidecarUrl || isLocalSender(browserWindow.webContents)) return false;
      void switchToHostById(LOCAL_HOST_ID).catch((error) => {
        log.warn('[electron] failed to switch the main window to Local:', error);
      });
      return true;
    }

    case 'desktop_install_id_get':
      return getOrCreateDesktopInstallId();

    case 'desktop_host_probe':
      return probeDirectHostWithRetry((timeoutMs) => probeHostWithTimeout(
        String(args.url || ''),
        timeoutMs,
        String(args.clientToken || ''),
        args.requestHeaders || {},
        String(args.expectedServerId || ''),
      ));

    case 'desktop_host_update_server': {
      const hostId = String(args.hostId || '');
      const host = (readDesktopHostsConfig().hosts || []).find((entry) => entry?.id === hostId);
      const url = normalizeHostUrl(host?.apiUrl || host?.url || '');
      if (!host || !url) return { status: 'failed', error: null };
      return requestRemoteHostUpdate({
        url,
        clientToken: sanitizeClientTokenForStorage(host.clientToken) || '',
        requestHeaders: host.requestHeaders || {},
        chromiumFetch: (requestUrl, options) => electronNet.fetch(requestUrl, options),
      });
    }

    case 'desktop_remote_password_login':
      return loginRemoteAndIssueClientToken({
        url: args.url,
        password: args.password,
        trustDevice: args.trustDevice === true,
        requestHeaders: args.requestHeaders || {},
      });

    case 'desktop_set_window_theme': {
      const mode = typeof args.themeMode === 'string' ? args.themeMode : '';
      const variant = typeof args.themeVariant === 'string' ? args.themeVariant : '';
      const splash = args.splash && typeof args.splash === 'object' ? args.splash : null;
      if (splash) {
        const colors = {};
        for (const key of ['bgLight', 'fgLight', 'bgDark', 'fgDark']) {
          if (isSplashColor(splash[key])) colors[key] = splash[key];
        }
        if (Object.keys(colors).length === 4) {
          const current = readSettingsRoot().desktopSplashColors;
          const unchanged = current && typeof current === 'object'
            && ['bgLight', 'fgLight', 'bgDark', 'fgDark'].every((key) => current[key] === colors[key]);
          if (!unchanged) {
            void mutateSettingsRoot((root) => ({ ...root, desktopSplashColors: colors })).catch((error) => {
              log.warn('[electron] failed to persist desktopSplashColors:', error);
            });
          }
        }
      }
      if (mode === 'system') {
        nativeTheme.themeSource = 'system';
      } else if (mode === 'light') {
        nativeTheme.themeSource = 'light';
      } else if (mode === 'dark') {
        nativeTheme.themeSource = 'dark';
      } else if (variant === 'light') {
        nativeTheme.themeSource = 'light';
      } else if (variant === 'dark') {
        nativeTheme.themeSource = 'dark';
      } else {
        nativeTheme.themeSource = 'system';
      }
      if (canUseTitleBarOverlay(browserWindow)) {
        const useDark = nativeTheme.shouldUseDarkColors;
        browserWindow.setTitleBarOverlay({ color: useDark ? '#120f0e' : '#f7f6f4', symbolColor: useDark ? '#ebe7dc' : '#262521', height: 48 });
      }
      return null;
    }

    case 'desktop_get_update_channel':
    case 'desktop_set_update_channel':
    case 'desktop_get_auto_update':
    case 'desktop_set_auto_update':
      return handleDesktopUpdatePreferenceCommand({
        command,
        args,
        readUpdateChannel,
        isUpdateChannel,
        readAutoUpdateEnabled: isDesktopAutoUpdateEnabled,
        isSupported: isDesktopAutoUpdateSupported,
        mutateSettingsRoot,
        onChannelChanged: () => { clearDeferredUpdateFile(); idleUpdateQueue.cancel(); },
        onAutoUpdateEnabled: maybeDownloadUpdateInBackground,
        onAutoUpdateDisabled: () => { clearDeferredUpdateFile(); idleUpdateQueue.cancel(); },
      });

    case 'desktop_check_for_updates': {
      if (state.updaterDisabled) return { available: false, currentVersion: APP_VERSION, disabled: true };
      assertUpdaterCapability({ packaged: app.isPackaged });
      if (state.updateCheck && readUpdateChannel() !== state.updaterChannel) await state.updateCheck.catch(() => null);
      if (!applyUpdaterChannel(readUpdateChannel())) return { available: false, currentVersion: APP_VERSION, disabled: true };
      const currentVersion = APP_VERSION;
      const check = checkForDesktopUpdate({ autoUpdater, currentVersion, pendingUpdate: state.pendingUpdate });
      state.updateCheck = check;
      let result;
      try { result = await check; } finally { if (state.updateCheck === check) state.updateCheck = null; }
      const { available, updateInfo, nextVersion, pendingUpdate } = result;
      state.pendingUpdate = pendingUpdate;
      const manualInstallRequired = !getMacUpdateSignature().supported;
      if (available && !manualInstallRequired) {
        if (state.pendingUpdate?.downloaded) queueIfDeferred({ version: state.pendingUpdate.version, channel: state.updaterChannel });
        else maybeDownloadUpdateInBackground();
      }
      const body = formatDesktopReleaseNotes(updateInfo?.releaseNotes) || await parseRelevantChangelogNotes(currentVersion, nextVersion);
      return buildDesktopUpdateCheckResult({ available, currentVersion, nextVersion, updateInfo, body, releaseUrl: buildGitHubReleaseUrl(nextVersion, process.env, { testBuild: UPDATER_E2E_BUILD }), manualInstallRequired });
    }

    case 'desktop_download_and_install_update':
      if (state.updaterDisabled) throw new Error('Updates are not configured for this installation');
      if (!getMacUpdateSignature().supported) throw new Error('This macOS build uses an ad-hoc or missing code signature and cannot install updates in place. Download the latest release from GitHub.');
      return downloadDesktopUpdateWithProgress({ app, autoUpdater, state, assertUpdaterCapability, setTaskbarProgress, emitToAllWindows, mapUpdaterProgressEvent });

    case 'desktop_restart': {
      const applyUpdate = Boolean(state.pendingUpdate?.downloaded && app.isPackaged && !state.updaterDisabled);
      if (applyUpdate) assertUpdaterCapability({ packaged: app.isPackaged });
      log.info(`[electron] desktop_restart applyUpdate=${applyUpdate} packaged=${app.isPackaged}`);
      if (applyUpdate) {
        if (state.updateInstallPending || state.installingUpdate) {
          log.info('[electron] desktop_restart ignored, update install already in flight');
          return null;
        }
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          try {
            debounceWindowStatePersist(state.mainWindow, true);
          } catch {
          }
        }
        return await installDownloadedUpdate();
      }
      setImmediate(() => {
        void performConfirmedQuit({ relaunch: true });
      });
      return null;
    }

    case 'desktop_get_lan_address':
      return await detectLanIPv4Address();

    case 'desktop_new_window': {
      const config = readDesktopHostsConfig();
      const localUiUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : (state.sidecarUrl || state.localOrigin);
      let targetUrl = localUiUrl;
      let runtimeConfig = {
        apiBaseUrl: state.sidecarUrl || state.localOrigin || '',
        clientToken: readDesktopLocalClientToken(),
        requestHeaders: {},
      };
      if (config.defaultHostId && config.defaultHostId !== LOCAL_HOST_ID) {
        const host = config.hosts.find((entry) => entry.id === config.defaultHostId);
        const apiUrl = host?.apiUrl || host?.url;
        if (host?.url && apiUrl && !state.unreachableHosts.has(apiUrl)
          && state.bootOutcome?.sshStartupFallbackHostId !== host.id) {
          targetUrl = shouldUsePackagedUi() ? buildPackagedUiUrl('/index.html') : host.url;
          runtimeConfig = {
            apiBaseUrl: normalizeHostUrl(apiUrl),
            clientToken: sanitizeClientTokenForStorage(host.clientToken) || '',
            requestHeaders: sanitizeRuntimeRequestHeaders(host.requestHeaders),
          };
        }
      }
      await createAdditionalWindow(targetUrl, runtimeConfig);
      return null;
    }

    case 'desktop_new_window_for_host': {
      const hostId = typeof args.hostId === 'string' ? args.hostId.trim() : '';
      const config = readDesktopHostsConfig();
      const host = config.hosts.find((entry) => entry.id === hostId);
      if (!host) throw new Error('Host not found');
      await openHostWindow(host);
      return null;
    }

    case 'desktop_new_window_at_url': {
      const targetUrl = normalizeHostUrl(String(args.url || ''));
      if (!targetUrl) {
        throw new Error('Invalid URL');
      }
      const config = readDesktopHostsConfig();
      const clientToken = args.clientToken === undefined
        ? resolveStoredClientTokenForUrl(targetUrl, config)
        : sanitizeClientTokenForStorage(args.clientToken) || '';
      const hostForUrl = config.hosts.find((host) => normalizeHostUrl(host.apiUrl || host.url) === targetUrl);
      const requestHeaders = sanitizeRuntimeRequestHeaders(args.requestHeaders || hostForUrl?.requestHeaders || {});
      let windowUrl = targetUrl;
      const runtimeConfig = { apiBaseUrl: targetUrl, clientToken, requestHeaders };
      if (shouldUsePackagedUi()) {
        windowUrl = buildPackagedUiUrl('/index.html');
      }
      const browserWindow = await createAdditionalWindow(windowUrl, { ...runtimeConfig, explicitRuntime: true });
      if (browserWindow && hostForUrl) {
        browserWindow.__ocHostWindowId = hostForUrl.id;
        browserWindow.__ocHostWindowBaseUrl = windowUrl;
      }
      return null;
    }

    case 'desktop_take_pending_host_actions':
      if (!browserWindow || !state.mainWindow || browserWindow.id !== state.mainWindow.id) return [];
      return pendingHostActions.splice(0, pendingHostActions.length);

    case 'desktop_take_pending_session_links':
      if (!browserWindow || !state.mainWindow || browserWindow.id !== state.mainWindow.id) return [];
      mainWindowSessionLinkGate.documentAsked();
      return takePendingSessionDeepLinks();

    case 'desktop_open_host_session': {
      const runtimeKey = readTrimmedString(args.runtimeKey);
      const sessionId = readTrimmedString(args.sessionId);
      const messageId = readTrimmedString(args.messageId);
      if (!runtimeKey || !sessionId) throw new Error('runtimeKey and sessionId are required');
      const host = resolveHostEntryForRuntimeKey(runtimeKey, {
        hosts: readDesktopHostsConfig()?.hosts || [],
        localUrl: state.sidecarUrl || null,
        localClientToken: readDesktopLocalClientToken(),
      });
      if (!host) {
        log.warn('[electron] open-host-session: no host for runtime key', { runtimeKey });
        return { opened: false };
      }
      await openHostWindow(host, parseSessionRoute(sessionId, messageId || null), { reuseOpenWindow: true });
      return { opened: true };
    }

    case 'desktop_focus_main_window': {
      const sessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';
      const directory = typeof args.directory === 'string' ? args.directory.trim() : '';
      const mode = typeof args.mode === 'string' ? args.mode.trim() : '';
      const projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
      const hasMainWindow = state.mainWindow && !state.mainWindow.isDestroyed();

      if (!hasMainWindow) {
        if (sessionId) pendingDeepLinks.push({ type: 'session', value: sessionId });
        await openMainWindow();
        return { focused: true };
      }

      if (state.mainWindow.isMinimized()) state.mainWindow.restore();
      showWindow(state.mainWindow);
      state.mainWindow.focus();
      if (sessionId) {
        emitToWindow(state.mainWindow, 'pialo:open-session', { sessionId, directory });
      } else if (mode === 'draft') {
        emitToWindow(state.mainWindow, 'pialo:open-draft-session', { directory, projectId });
      }
      return { focused: true };
    }

    case 'desktop_close_current_window':
      if (browserWindow && !browserWindow.isDestroyed()) {
        browserWindow.close();
      }
      return null;

    case 'desktop_minimize_current_window':
      if (browserWindow && !browserWindow.isDestroyed()) {
        browserWindow.minimize();
      }
      return null;

    case 'desktop_toggle_current_window_maximized':
      if (browserWindow && !browserWindow.isDestroyed()) {
        if (browserWindow.isMaximized()) {
          browserWindow.unmaximize();
        } else {
          browserWindow.maximize();
        }
        return { maximized: browserWindow.isMaximized() };
      }
      return { maximized: false };

    case 'desktop_get_current_window_state':
      return {
        maximized: Boolean(browserWindow && !browserWindow.isDestroyed() && browserWindow.isMaximized()),
        visible: isNativeWindowVisible(browserWindow),
      };

    case 'desktop_set_locale': {
      if (typeof args.locale === 'string') {
        setContextMenuLocale(args.locale);
        if (process.platform === 'darwin') {
          appMenuLocale = normalizeMenuLocale(args.locale);
          applyApplicationMenu();
        }
      }
      return null;
    }

    case 'desktop_set_menu_shortcuts': {
      const next = normalizeMenuShortcuts(args.shortcuts);
      if (JSON.stringify(next) !== JSON.stringify(menuShortcuts)) {
        menuShortcuts = next;
        applyApplicationMenu();
      }
      return null;
    }

    case 'desktop_show_app_menu': {
      if (!browserWindow || browserWindow.isDestroyed()) {
        return null;
      }

      const locale = typeof args.locale === 'string' ? args.locale : 'en';
      const menu = buildAutoHiddenMenu(locale);
      const x = Number.isFinite(Number(args.x)) ? Math.max(0, Math.round(Number(args.x))) : undefined;
      const y = Number.isFinite(Number(args.y)) ? Math.max(0, Math.round(Number(args.y))) : undefined;
      menu.popup({ window: browserWindow, x, y });
      return null;
    }

    case 'desktop_ssh_instances_get':
      return sshManager.readInstances();

    case 'desktop_ssh_instances_set':
      await sshManager.setInstances(args.config || {});
      return null;

    case 'desktop_ssh_import_hosts':
      return await sshManager.importHosts();

    case 'desktop_ssh_connect': {
      const id = String(args.id || '').trim();
      await sshManager.connect(id);
      return null;
    }

    case 'desktop_ssh_disconnect': {
      const id = String(args.id || '').trim();
      await sshManager.disconnect(id);
      return null;
    }

    case 'desktop_ssh_status': {
      const id = String(args.id || '').trim();
      return await sshManager.statusesWithDefaults(id || undefined);
    }

    case 'desktop_ssh_logs':
      return sshManager.logsForInstance(String(args.id || '').trim(), Number(args.limit) || 200);

    case 'desktop_ssh_logs_clear':
      sshManager.clearLogsForInstance(String(args.id || '').trim());
      return null;

    default:
      throw new Error(`Unknown desktop command: ${command}`);
  }
};

const quitMenuItems = (t, roleItem, macAccelerator = false) => {
  if (!backgroundServer.keepsRunning()) return [roleItem('quit', 'quit')];
  const keepItem = { label: t('quitKeepServer'), click: () => app.quit() };
  if (macAccelerator) keepItem.accelerator = 'Cmd+Q';
  return [keepItem, { label: t('quitAndStopServer'), click: () => quitAndStopServer() }];
};

const restartServerFromMenu = async (locale) => {
  let restarted = false;
  try {
    restarted = state.serverHandle?.restart ? await state.serverHandle.restart() : false;
  } catch (error) {
    log.warn('[electron] failed to restart the background server:', error?.message || error);
  }
  if (restarted) return;
  try {
    await dialog.showMessageBox({
      type: 'error',
      title: menuLabel(locale, 'restartServer'),
      message: menuLabel(locale, 'restartServerFailed'),
    });
  } catch (error) {
    log.warn('[electron] failed to show restart error dialog:', error?.message || error);
  }
};

const buildMacMenu = (locale = 'en') => {
  const dispatchAction = (action) => dispatchMenuAction(action);
  const t = (key) => menuLabel(locale, key);
  const roleItem = (role, key) => roleMenuItem(locale, role, key);

  return Menu.buildFromTemplate([
    {
      label: t('app.name'),
      submenu: [
        { label: t('about'), click: () => dispatchAction('about') },
        {
          label: t('checkForUpdates'),
          click: () => dispatchCheckForUpdates(),
        },
        { type: 'separator' },
        { label: t('settings'), accelerator: 'Cmd+,', click: () => dispatchAction('settings') },
        { label: t('reloadWebview'), click: () => reloadMenuTargetWindow() },
        { label: t('restart'), click: () => relaunchFromMenu() },
        { label: t('commandPalette'), accelerator: 'Cmd+P', click: () => dispatchAction('command-palette') },
        { type: 'separator' },
        roleItem('services', 'services'),
        { type: 'separator' },
        roleItem('hide', 'hide'),
        roleItem('hideOthers', 'hideOthers'),
        { type: 'separator' },
        ...quitMenuItems(t, roleItem, true),
      ],
    },
    {
      label: t('file'),
      submenu: [
        { label: t('newWindow'), accelerator: menuKey('new_window', 'Cmd+Shift+Alt+N'), click: () => void handleInvoke(null, 'desktop_new_window') },
        { type: 'separator' },
        { label: t('newSession'), accelerator: 'Cmd+N', click: () => dispatchAction('new-session') },
        { label: t('newWorktree'), accelerator: 'Cmd+Shift+N', click: () => dispatchAction('new-worktree-session') },
        { type: 'separator' },
        { label: t('addWorkspace'), click: () => dispatchAction('change-workspace') },
        { type: 'separator' },
        { label: t('close'), accelerator: 'CmdOrCtrl+W', click: closeTabOrWindow },
      ],
    },
    {
      label: t('edit'),
      submenu: [
        roleItem('undo', 'undo'),
        roleItem('redo', 'redo'),
        { type: 'separator' },
        roleItem('cut', 'cut'),
        { label: t('copy'), accelerator: 'Cmd+C', click: () => handleCopyAction() },
        { label: t('addSelectionToChat'), accelerator: 'Cmd+L', registerAccelerator: false, click: () => dispatchAddSelectionToChat() },
        roleItem('paste', 'paste'),
        roleItem('selectAll', 'selectAll'),
      ],
    },
    {
      label: t('view'),
      submenu: [
        { label: t('toggleRightSidebar'), accelerator: menuKey('toggle_tools_panel', 'Cmd+Shift+B'), click: () => dispatchAction('toggle-right-sidebar') },
        { label: t('openGitSidebar'), accelerator: menuKey('open_git_panel', 'Cmd+Shift+G'), click: () => dispatchAction('open-right-sidebar-git') },
        { label: t('openFilesSidebar'), click: () => dispatchAction('open-right-sidebar-files') },
        { type: 'separator' },
        { label: t('toggleTerminalDock'), accelerator: 'Cmd+J', click: () => dispatchAction('toggle-terminal') },
        { label: t('toggleContextPanelExpanded'), accelerator: 'Cmd+Shift+F', click: () => dispatchAction('toggle-context-panel-expanded') },
        { type: 'separator' },
        { label: t('lightTheme'), click: () => dispatchAction('theme-light') },
        { label: t('darkTheme'), click: () => dispatchAction('theme-dark') },
        { label: t('systemTheme'), click: () => dispatchAction('theme-system') },
        { type: 'separator' },
        { label: t('toggleSessionSidebar'), accelerator: menuKey('toggle_sidebar', 'Cmd+B'), click: () => dispatchAction('toggle-sidebar') },
        { label: t('toggleMemoryDebug'), accelerator: menuKey('toggle_memory_debug', 'Cmd+Shift+D'), click: () => dispatchAction('toggle-memory-debug') },
        { type: 'separator' },
        roleItem('togglefullscreen', 'toggleFullScreen'),
      ],
    },
    {
      label: t('window'),
      submenu: [
        roleItem('minimize', 'minimize'),
        roleItem('zoom', 'zoom'),
        { type: 'separator' },
        { label: t('zoomIn'), accelerator: menuKey('zoom_in', 'CmdOrCtrl+='), click: () => dispatchAction('zoom-in') },
        { label: t('zoomOut'), accelerator: menuKey('zoom_out', 'CmdOrCtrl+-'), click: () => dispatchAction('zoom-out') },
        { label: t('resetZoom'), accelerator: menuKey('zoom_reset', 'CmdOrCtrl+0'), click: () => dispatchAction('zoom-reset') },
        { type: 'separator' },
        { label: t('close'), accelerator: 'CmdOrCtrl+W', click: closeTabOrWindow },
      ],
    },
    {
      label: t('help'),
      submenu: [
        { label: t('keyboardShortcuts'), accelerator: 'Cmd+.', click: () => dispatchAction('help-dialog') },
        { label: t('showDiagnostics'), accelerator: menuKey('show_diagnostics', 'Cmd+Shift+L'), click: () => dispatchAction('download-logs') },
        { label: t('toggleDeveloperTools'), accelerator: menuKey('toggle_developer_tools', 'Cmd+Alt+I'), click: () => openDevToolsForMenuTarget() },
        { type: 'separator' },
        { label: t('clearCache'), click: () => void handleInvoke(null, 'desktop_clear_cache') },
        ...(serverServiceEnabled() ? [
          { label: t('restartServer'), click: () => { void restartServerFromMenu(locale); } },
        ] : []),
        ...(GITHUB_BUG_REPORT_URL ? [
          { type: 'separator' },
          { label: t('reportABug'), click: () => shell.openExternal(GITHUB_BUG_REPORT_URL) },
          { label: t('suggestFeature'), click: () => shell.openExternal(GITHUB_FEATURE_REQUEST_URL) },
        ] : []),
        ...(DISCORD_INVITE_URL ? [
          { type: 'separator' },
          { label: t('joinDiscord'), click: () => shell.openExternal(DISCORD_INVITE_URL) },
        ] : []),
      ],
    },
  ]);
};

const buildAutoHiddenMenu = (locale = 'en') => {
  const dispatchAction = (action) => dispatchMenuAction(action);
  const t = (key) => menuLabel(locale, key);
  const roleItem = (role, key) => roleMenuItem(locale, role, key);

  return Menu.buildFromTemplate([
    {
      label: t('app.name'),
      submenu: [
        { label: t('about'), click: () => dispatchAction('about') },
        {
          label: t('checkForUpdates'),
          click: () => dispatchCheckForUpdates(),
        },
        { type: 'separator' },
        { label: t('settings'), accelerator: 'Ctrl+,', click: () => dispatchAction('settings') },
        { label: t('reloadWebview'), click: () => reloadMenuTargetWindow() },
        { label: t('restart'), click: () => relaunchFromMenu() },
        { label: t('commandPalette'), accelerator: 'Ctrl+P', click: () => dispatchAction('command-palette') },
        { type: 'separator' },
        ...quitMenuItems(t, roleItem),
      ],
    },
    {
      label: t('file'),
      submenu: [
        { label: t('newWindow'), accelerator: menuKey('new_window', 'Ctrl+Shift+Alt+N'), click: () => void handleInvoke(null, 'desktop_new_window') },
        { type: 'separator' },
        { label: t('newSession'), accelerator: 'Ctrl+N', click: () => dispatchAction('new-session') },
        { label: t('newWorktree'), accelerator: 'Ctrl+Shift+N', click: () => dispatchAction('new-worktree-session') },
        { type: 'separator' },
        { label: t('addWorkspace'), click: () => dispatchAction('change-workspace') },
        { type: 'separator' },
        ...quitMenuItems(t, roleItem),
      ],
    },
    {
      label: t('edit'),
      submenu: [
        roleItem('undo', 'undo'),
        roleItem('redo', 'redo'),
        { type: 'separator' },
        roleItem('cut', 'cut'),
        { label: t('copy'), accelerator: 'Ctrl+C', click: () => handleCopyAction() },
        { label: t('addSelectionToChat'), accelerator: 'Ctrl+L', registerAccelerator: false, click: () => dispatchAddSelectionToChat() },
        roleItem('paste', 'paste'),
        roleItem('selectAll', 'selectAll'),
      ],
    },
    {
      label: t('view'),
      submenu: [
        roleItem('reload', 'reload'),
        roleItem('forceReload', 'forceReload'),
        { label: t('toggleDeveloperTools'), accelerator: menuKey('toggle_developer_tools', 'Ctrl+Alt+I'), click: () => openDevToolsForMenuTarget() },
        { type: 'separator' },
        { label: t('toggleRightSidebar'), accelerator: menuKey('toggle_tools_panel', 'Ctrl+Shift+B'), click: () => dispatchAction('toggle-right-sidebar') },
        { label: t('openGitSidebar'), accelerator: menuKey('open_git_panel', 'Ctrl+Shift+G'), click: () => dispatchAction('open-right-sidebar-git') },
        { label: t('openFilesSidebar'), click: () => dispatchAction('open-right-sidebar-files') },
        { type: 'separator' },
        { label: t('toggleTerminalDock'), accelerator: 'Ctrl+J', click: () => dispatchAction('toggle-terminal') },
        { label: t('toggleContextPanelExpanded'), accelerator: 'Ctrl+Shift+F', click: () => dispatchAction('toggle-context-panel-expanded') },
        { type: 'separator' },
        { label: t('lightTheme'), click: () => dispatchAction('theme-light') },
        { label: t('darkTheme'), click: () => dispatchAction('theme-dark') },
        { label: t('systemTheme'), click: () => dispatchAction('theme-system') },
        { type: 'separator' },
        { label: t('toggleSessionSidebar'), accelerator: menuKey('toggle_sidebar', 'Ctrl+B'), click: () => dispatchAction('toggle-sidebar') },
        { label: t('toggleMemoryDebug'), accelerator: menuKey('toggle_memory_debug', 'Ctrl+Shift+D'), click: () => dispatchAction('toggle-memory-debug') },
        { type: 'separator' },
        roleItem('togglefullscreen', 'toggleFullScreen'),
      ],
    },
    {
      label: t('go'),
      submenu: [
        { label: t('back'), accelerator: 'Ctrl+[', click: () => dispatchAction('go-back') },
        { label: t('forward'), accelerator: 'Ctrl+]', click: () => dispatchAction('go-forward') },
        { type: 'separator' },
        { label: t('previousSession'), click: () => dispatchAction('previous-session') },
        { label: t('nextSession'), click: () => dispatchAction('next-session') },
        { type: 'separator' },
        { label: t('previousProject'), accelerator: menuKey('previous_project', 'Ctrl+Alt+Up'), click: () => dispatchAction('previous-project') },
        { label: t('nextProject'), accelerator: menuKey('next_project', 'Ctrl+Alt+Down'), click: () => dispatchAction('next-project') },
      ],
    },
    {
      label: t('window'),
      submenu: [
        roleItem('minimize', 'minimize'),
        { label: t('zoomIn'), accelerator: menuKey('zoom_in', 'Ctrl+='), click: () => dispatchAction('zoom-in') },
        { label: t('zoomOut'), accelerator: menuKey('zoom_out', 'Ctrl+-'), click: () => dispatchAction('zoom-out') },
        { label: t('resetZoom'), accelerator: menuKey('zoom_reset', 'Ctrl+0'), click: () => dispatchAction('zoom-reset') },
        roleItem('togglefullscreen', 'toggleFullScreen'),
        { type: 'separator' },
        { label: t('close'), accelerator: 'CmdOrCtrl+W', click: closeTabOrWindow },
      ],
    },
    {
      label: t('help'),
      submenu: [
        { label: t('keyboardShortcuts'), accelerator: 'Ctrl+.', click: () => dispatchAction('help-dialog') },
        { label: t('showDiagnostics'), accelerator: menuKey('show_diagnostics', 'Ctrl+Shift+L'), click: () => dispatchAction('download-logs') },
        { type: 'separator' },
        { label: t('clearCache'), click: () => void handleInvoke(null, 'desktop_clear_cache') },
        ...(serverServiceEnabled() ? [
          { label: t('restartServer'), click: () => { void restartServerFromMenu(locale); } },
        ] : []),
        ...(GITHUB_BUG_REPORT_URL ? [
          { type: 'separator' },
          { label: t('reportABug'), click: () => shell.openExternal(GITHUB_BUG_REPORT_URL) },
          { label: t('suggestFeature'), click: () => shell.openExternal(GITHUB_FEATURE_REQUEST_URL) },
        ] : []),
        ...(DISCORD_INVITE_URL ? [
          { type: 'separator' },
          { label: t('joinDiscord'), click: () => shell.openExternal(DISCORD_INVITE_URL) },
        ] : []),
      ],
    },
  ]);
};

const { labels: contextMenuLabels, apply: setContextMenuLocale } = createContextMenuLabels();

contextMenu({
  labels: contextMenuLabels,
  prepend: createCopyLinkMenuHook({
    clipboard,
    ClipboardItem,
    onError: () => log.warn('[context-menu] Failed to copy link to clipboard'),
  }),
  showInspectElement: isDev,
  ...contextMenuItems,
});
cancelInterruptedDownloads(app, session);

const isLocalSender = createLocalSender({
  getStartupState: () => state,
  isDev,
  uiProtocol: UI_PROTOCOL,
  devUiPort: () => process.env.PIALO_HMR_UI_PORT || '5173',
});

rendererDiagnosticsHost.attachIpc({ ipcMain, isLocalSender });

const appDocumentUrls = (browserWindow) => [
  buildPackagedUiUrl('/index.html'),
  state.localUiUrl,
  state.localOrigin,
  state.sidecarUrl,
  browserWindow?.__ocRuntimeConfig?.apiBaseUrl,
  ...(readDesktopHostsConfig()?.hosts || []).flatMap((host) => [host.url, host.apiUrl]),
];

ipcMain.handle('pialo:invoke', async (event, command, args) => {
  if (command === 'desktop_set_traffic_light_header_height') {
    const ownWindow = BrowserWindow.fromWebContents(event.sender);
    return setMacTrafficLightHeaderHeight(ownWindow, event.senderFrame, args?.height, () => appDocumentUrls(ownWindow));
  }
  if (rendererDiagnosticsHost.isLocalMainFrameCommand(command) && !rendererDiagnosticsHost.canAccessSettings({
    senderIsLocal: isLocalSender(event.sender),
    senderFrame: event.senderFrame,
    browserWindow: BrowserWindow.fromWebContents(event.sender),
  })) {
    log.warn(`[ipc] rejected ${command} from a non-local renderer diagnostics sender`);
    throw new Error('IPC not available for this origin');
  }
  if (!isLocalSender(event.sender) && !COMMANDS_SAFE_FOR_REMOTE.has(command)) {
    log.warn(`[ipc] rejected ${command} from non-local origin: ${event.sender?.getURL?.() || '(unknown)'}`);
    throw new Error('IPC not available for this origin');
  }
  const local = isLocalSender(event.sender);
  const browserWindow = BrowserWindow.fromWebContents(event.sender);
  const result = await handleInvoke(browserWindow, command, args, event.senderFrame);
  return !local && command === 'desktop_hosts_get' ? redactHostsConfigForRemote(result) : result;
});

ipcMain.on('pialo:take-safe-start', (event) => {
  event.returnValue = takeSafeStart(event.sender);
});

ipcMain.on('pialo:read-runtime-config', (event) => {
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  event.returnValue = readPackagedWindowRuntimeConfig(event.senderFrame, senderWindow, state, bootRuntimeForWindow(senderWindow, hostRoutingContext()));
});

ipcMain.handle('pialo:dialog:open', async (event, options) => {
  if (!isLocalSender(event.sender)) {
    log.warn(`[ipc] rejected dialog:open from non-local origin: ${event.sender?.getURL?.() || '(unknown)'}`);
    throw new Error('IPC not available for this origin');
  }
  const browserWindow = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(browserWindow || undefined, {
    title: typeof options?.title === 'string' ? options.title : undefined,
    defaultPath: typeof options?.defaultPath === 'string' && options.defaultPath.trim().length > 0
      ? options.defaultPath.trim()
      : undefined,
    filters: Array.isArray(options?.filters)
      ? options.filters
          .filter((filter) => filter && typeof filter === 'object')
          .map((filter) => ({
            name: typeof filter.name === 'string' && filter.name.trim().length > 0 ? filter.name : 'Files',
            extensions: Array.isArray(filter.extensions)
              ? filter.extensions.filter((extension) => typeof extension === 'string' && extension.trim().length > 0)
              : [],
          }))
      : undefined,
    properties: [
      options?.directory ? 'openDirectory' : 'openFile',
      options?.multiple ? 'multiSelections' : null,
      'createDirectory',
    ].filter(Boolean),
  });
  if (result.canceled) return null;
  const grantFilePath = async (filePath) => {
    if (options?.directory) return { path: filePath };
    try {
      const grant = await mintLocalOutsideFileGrant(filePath);
      return { path: grant.path, outsideFileGrant: grant.outsideFileGrant, expiresAt: grant.expiresAt };
    } catch (error) {
      log.warn(`[ipc] failed to mint outside file grant: ${error?.message || error}`);
      return { path: filePath };
    }
  };
  if (options?.returnGrant) {
    if (options?.multiple) {
      return Promise.all(result.filePaths.map((filePath) => grantFilePath(filePath)));
    }
    return result.filePaths[0] ? grantFilePath(result.filePaths[0]) : null;
  }
  if (options?.multiple) return result.filePaths;
  return result.filePaths[0] || null;
});

ipcMain.handle('pialo:file:grant-existing', async (event, filePath) => {
  if (!isLocalSender(event.sender)) {
    log.warn(`[ipc] rejected file:grant-existing from non-local origin: ${event.sender?.getURL?.() || '(unknown)'}`);
    throw new Error('IPC not available for this origin');
  }

  const targetPath = typeof filePath === 'string' ? filePath.trim() : '';
  if (!targetPath) {
    throw new Error('Path is required');
  }

  const grant = await mintLocalOutsideFileGrant(targetPath);
  return {
    path: grant.path,
    outsideFileGrant: grant.outsideFileGrant,
    expiresAt: grant.expiresAt,
  };
});


const resolveTraySurface = () => {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  if (state.lastFocusedWindowId != null) {
    const remembered = BrowserWindow.fromId(state.lastFocusedWindowId);
    if (remembered && !remembered.isDestroyed()) return remembered;
  }
  return null;
};

const trayIconAssets = () => {
  const dir = path.join(resourceRoot(), 'icons', 'tray');
  const statusDir = path.join(dir, 'status');
  if (process.platform === 'win32' || process.platform === 'linux') {
    const iconPath = process.platform === 'linux'
      ? (getWindowIconPath() || path.join(resourceRoot(), 'icons', 'icon.png'))
      : (getWindowIconPath() || path.join(resourceRoot(), 'icons', 'icon.ico'));
    return {
      idleIconPath: iconPath,
      unseenIconPath: iconPath,
      statusIconPaths: {
        busy: path.join(statusDir, 'busy.png'),
        retry: path.join(statusDir, 'retry.png'),
        error: path.join(statusDir, 'error.png'),
        unseen: path.join(statusDir, 'unseen.png'),
        blank: path.join(statusDir, 'blank.png'),
      },
    };
  }
  return {
    idleIconPath: path.join(dir, 'trayTemplate-idle.png'),
    unseenIconPath: path.join(dir, 'trayTemplate-unseen.png'),
    statusIconPaths: {
      busy: path.join(statusDir, 'busy.png'),
      retry: path.join(statusDir, 'retry.png'),
      error: path.join(statusDir, 'error.png'),
      unseen: path.join(statusDir, 'unseen.png'),
      blank: path.join(statusDir, 'blank.png'),
    },
  };
};

const setupTray = () => {
  if (!['darwin', 'win32', 'linux'].includes(process.platform) || state.trayController) return;
  const assets = trayIconAssets();
  if (!fs.existsSync(assets.idleIconPath)) {
    log.warn('[electron] tray icon missing, skipping tray setup', { iconPath: assets.idleIconPath });
    return;
  }
  try {
    state.trayController = createTrayController({
      ...assets,
      onAction: (action) => { void dispatchTrayAction(action); },
    });
    state.trayController.update({ sessions: [], approvals: [], keepServerRunning: backgroundServer.keepsRunning(), locale: readPreferredLocale() });
    if (!state.trayFocusListener) {
      state.trayFocusListener = (_event, browserWindow) => {
        if (browserWindow && !browserWindow.isDestroyed()) {
          state.lastFocusedWindowId = browserWindow.id;
        }
      };
      app.on('browser-window-focus', state.trayFocusListener);
    }
  } catch (error) {
    log.warn('[electron] failed to set up tray', error);
    state.trayController = null;
  }
};

const revealMainWindow = async () => {
  let target = state.mainWindow;
  if (!target || target.isDestroyed()) {
    target = await openMainWindow().catch(() => null) || state.mainWindow;
  }
  if (target && !target.isDestroyed()) {
    if (target.isMinimized()) target.restore();
    showWindow(target);
    target.focus();
  }
  return target;
};

const focusMainWindowWithSession = async (sessionId, directory) => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    if (state.mainWindow.isMinimized()) state.mainWindow.restore();
    showWindow(state.mainWindow);
    state.mainWindow.focus();
    if (sessionId) {
      emitToWindow(state.mainWindow, 'pialo:open-session', { sessionId, directory: directory || '' });
    }
    return;
  }
  if (sessionId) pendingDeepLinks.push({ type: 'session', value: sessionId });
  await openMainWindow();
};

const dispatchTrayAction = async (action) => {
  if (!action || typeof action !== 'object') return;

  if (action.type === 'menu-opened') {
    const target = state.mainWindow;
    if (target && !target.isDestroyed()) emitToWindow(target, 'pialo:tray-action', action);
    return;
  }

  if (action.type === 'quit') {
    app.quit();
    return;
  }

  if (action.type === 'quit-and-stop') {
    quitAndStopServer();
    return;
  }

  if (action.type === 'hide-main-window') {
    const target = (state.mainWindow && !state.mainWindow.isDestroyed())
      ? state.mainWindow
      : BrowserWindow.getFocusedWindow();
    if (target && !target.isDestroyed() && target.isVisible()) {
      debounceWindowStatePersist(target, true);
      hideWindow(target);
    }
    return;
  }

  if (action.type === 'toggle-main-window') {
    const target = (state.mainWindow && !state.mainWindow.isDestroyed())
      ? state.mainWindow
      : null;
    if (target && target.isVisible() && !target.isMinimized() && !isWindowHidePending(target)) {
      debounceWindowStatePersist(target, true);
      hideWindow(target);
      return;
    }
    await revealMainWindow();
    return;
  }

  if (action.type === 'respond-permission' || action.type === 'mark-all-read') {
    const target = (state.mainWindow && !state.mainWindow.isDestroyed())
      ? state.mainWindow
      : await revealMainWindow();
    emitToWindow(target, 'pialo:tray-action', action);
    return;
  }

  if (action.type === 'focus-session') {
    await focusMainWindowWithSession(action.sessionId, action.directory || '');
    return;
  }

  const target = await revealMainWindow();
  if (!target || target.isDestroyed()) return;

  if (action.type === 'new-session') {
    emitToWindow(target, 'pialo:open-draft-session', { directory: '', projectId: '' });
  }
};

app.on('window-all-closed', () => {
  if (process.platform === 'darwin' && !state.quitRequested) {
    return;
  }

  if (process.platform !== 'darwin') {
    if (state.updateInstallPending) {
      log.info('[electron] window-all-closed while an update install is pending; leaving the exit to the installer');
      return;
    }
    if (state.installingUpdate) {
      log.info('[electron] window-all-closed after the installer took over; quitting');
      app.quit();
    } else {
      performConfirmedQuit();
    }
  }
});

app.on('before-quit', (event) => {
  state.quitRequested = true;

  if (state.installingUpdate) {
    return;
  }

  if (!state.quitConfirmed && !systemShutdown.isActive()) {
    event.preventDefault();
    void requestQuitWithConfirmation();
    return;
  }

  if (!state.backgroundShutdownComplete) {
    event.preventDefault();
    performConfirmedQuit();
  }
});

const handleSecondInstance = (argv) => {
  if (process.platform === 'win32' && Array.isArray(argv) && argv.includes('--mark-all-read')) {
    pendingMarkAllRead = true;
    if (mainWindowTrayActionsReady) {
      pendingMarkAllRead = false;
      void dispatchTrayAction({ type: 'mark-all-read' });
    }
  }
  const urls = Array.isArray(argv)
    ? argv.filter((arg) => typeof arg === 'string' && arg.startsWith(`${DEEP_LINK_PROTOCOL}://`))
    : [];
  if (urls.length > 0) handleDeepLinks(urls);
  if (BrowserWindow.getAllWindows().length > 0) {
    focusForegroundWindow();
  } else {
    void openMainWindow();
  }
};

const handleOpenUrl = (url) => {
  handleDeepLinks([url]);
  if (BrowserWindow.getAllWindows().length === 0) {
    void openMainWindow();
  }
};

app.on('second-instance', (_event, argv) => {
  handleSecondInstance(argv);
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleOpenUrl(url);
});

const replayDeferredAppEvents = () => {
  for (const event of takeDeferredAppEvents()) {
    if (event.type === 'open-url') handleOpenUrl(event.url);
    else if (event.type === 'second-instance') handleSecondInstance(event.argv);
  }
};

app.on('activate', async () => {
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  if (windows.length === 0) {
    await openMainWindow();
    return;
  }

  const remembered = resolveTraySurface();
  const targetWindow = (remembered && !remembered.isDestroyed())
    ? remembered
    : (windows.find((window) => window.isVisible() && !window.isMinimized()) || windows[0]);
  if (targetWindow.isMinimized()) targetWindow.restore();
  showWindow(targetWindow);
  targetWindow.focus();
});

const COMPILE_CACHE_SETTLE_DELAY_MS = 5_000;
const scheduleCompileCacheSettle = () => {
  const timer = setTimeout(() => {
    void settleMainProcessCompileCache({ userDataDir: app.getPath('userData') });
  }, COMPILE_CACHE_SETTLE_DELAY_MS);
  timer.unref?.();
};

app.whenReady().then(async () => {
  if (wasEarlyWindowClosed()) return;
  const loginItemSettings = readLoginItemSettings();
  const isBackgroundStart = shouldStartInBackground(loginItemSettings);
  const mainWindowShown = isBackgroundStart ? null : showMainWindowWithSplash();
  log.info('[electron] app starting', {
    version: APP_VERSION,
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    argv: process.argv,
    isBackgroundStart,
    loginItemSettings,
  });
  nativeTheme.themeSource = readThemeSource();
  registerPackagedUiProtocol();
  keepCameraFromAppWindows({ session: session.defaultSession, log });
  setupAutoUpdater();
  systemShutdown.attachApp({ app, BrowserWindow, powerMonitor });

  applyApplicationMenu();
  if (process.platform === 'darwin') {
    void applyDevDockIdentity({ app, electronDir: __dirname, log });
  }
  setupTray();

  if ((process.platform === 'darwin' || process.platform === 'win32') && app.isPackaged) {
    const openAtLogin = loginItemSettings?.openAtLogin === true;
    app.setLoginItemSettings({
      openAtLogin,
      ...(process.platform === 'darwin' ? { args: openAtLogin ? [BACKGROUND_START_ARG] : [] } : {}),
      ...(process.platform === 'win32' ? { ...getLoginItemOptions(), enabled: openAtLogin } : {}),
    });
  }

  if (process.platform === 'linux' && app.isPackaged) {
    try {
      const enabled = await readLinuxAutostartEnabled();
      if (enabled) {
        await setLinuxAutostartEnabled({
          enabled: true,
          appName: app.getName(),
          backgroundArg: BACKGROUND_START_ARG,
        });
      }
    } catch (error) {
      log.warn('[electron] failed to reconcile Linux autostart entry', error);
    }
    void reconcileAppImageDesktopEntry()
      .then((result) => log.info('[electron] AppImage launcher entry', result))
      .catch((error) => log.warn('[electron] failed to reconcile AppImage launcher entry', error));
  }

  if (isBackgroundStart) {
    const { localOrigin, bootOutcome, apiBaseUrl, clientToken, requestHeaders } = await resolveInitialUrl();
    state.localOrigin = localOrigin;
    state.apiBaseUrl = apiBaseUrl;
    state.clientToken = clientToken;
    state.bootOutcome = bootOutcome ?? null;
    state.requestHeaders = sanitizeRuntimeRequestHeaders(requestHeaders || {});
    state.startupResolved = !(await shouldSkipLocalServer());
    state.initScript = buildInitScript(localOrigin, state.bootOutcome, apiBaseUrl, clientToken, state.requestHeaders);
    log.info('[electron] started in background without window');
    initialStartup.resolve();
    replayDeferredAppEvents();
    scheduleCompileCacheSettle();
    return;
  }

  const initial = extractInitialDeepLinks();
  if (initial.length > 0) handleDeepLinks(initial);

  await mainWindowShown;
  const { initialUrl, localOrigin, bootOutcome, apiBaseUrl, clientToken, requestHeaders } = await resolveInitialUrl({
    onPlainLocalBoot: startEarlyMainNavigation,
  });
  await activateMainWindow(initialUrl, localOrigin, bootOutcome, { apiBaseUrl, clientToken, requestHeaders });
  initialStartup.resolve();
  replayDeferredAppEvents();
  scheduleCompileCacheSettle();

  powerMonitor.on('suspend', () => {
    void idleUpdateQueue.noteSuspend();
  });
  powerMonitor.on('resume', () => {
    void idleUpdateQueue.noteResume();
    emitToAllWindows('pialo:system-resume', { timestamp: Date.now() });
  });
}).catch((error) => {
  if (state.quitInProgress) return;
  log.error('[electron] startup failed:', error);
  app.exit(1);
});
