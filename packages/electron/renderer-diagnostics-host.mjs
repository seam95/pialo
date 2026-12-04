import path from 'node:path';
import { z } from 'zod';
import { createRendererDiagnosticDumps } from './renderer-diagnostic-dumps.mjs';
import { createRendererDiagnosticsAccess } from './renderer-diagnostics-access.mjs';
import { createRendererDiagnosticsSettingsStore, resolveRendererDiagnosticsDirectory, resolveRendererDiagnosticsSettingsPath } from './renderer-diagnostics-settings.mjs';
import { createRendererWatchdog, createRendererWatchdogLog } from './renderer-watchdog.mjs';
import { readTrimmedString } from './notification-host-routing.mjs';

const APP_ORIGIN = 'pialo-ui://app';
const RENDERER_DIAGNOSTICS_ENABLED = false;
const UNKNOWN_TARGET = Object.freeze({ kind: 'unknown' });
const LOCAL_MAIN_FRAME_COMMANDS = new Set([
  'desktop_get_renderer_diagnostics',
  'desktop_set_renderer_diagnostics',
  'desktop_report_renderer_heartbeat',
  'desktop_open_renderer_diagnostics_folder',
]);
const heartbeatSchema = z.object({
  visible: z.boolean(),
  viewType: z.literal('app'),
  usedJSHeapSize: z.number().int().nonnegative().optional(),
  jsHeapSizeLimit: z.number().int().nonnegative().optional(),
}).strict();

export const createRendererDiagnosticsHost = ({
  appUserDataDir,
  writeJsonFile,
  readHostsConfig,
  resolveHostEntryForRuntimeKey,
  readLocalClientToken,
  readSshInstances,
  isLocalRuntimeUrl,
  getStartupState,
  getAppMetrics,
  getHmrPort,
  isDev,
  log,
  fromWebContents,
  powerMonitor,
  getWindows,
  getLogsDir,
  isolatedUserData,
  requestSystemSample,
  openPath,
}) => {
  const settings = createRendererDiagnosticsSettingsStore({
    filePath: resolveRendererDiagnosticsSettingsPath(appUserDataDir),
    writeJsonFile,
  });

  const appOrigins = () => {
    const origins = new Set([APP_ORIGIN]);
    const state = getStartupState();
    for (const raw of [state.localUiUrl, state.localOrigin, state.sidecarUrl]) {
      if (!raw) continue;
      try {
        origins.add(new URL(raw).origin);
      } catch {
        continue;
      }
    }
    if (isDev) origins.add(`http://127.0.0.1:${getHmrPort()}`);
    return [...origins];
  };

  const readSshInstanceIds = () => {
    try {
      return new Set((readSshInstances() ?? []).map((instance) => instance?.id).filter(Boolean));
    } catch {
      return new Set();
    }
  };

  const buildTarget = ({ apiBaseUrl, hostEntry = null, relayHostId = '' }) => {
    const apiUrl = String(apiBaseUrl ?? '').trim();
    const host = hostEntry ?? null;
    if (relayHostId || host?.relay) {
      return {
        kind: 'relay',
        transport: 'relay',
        hostId: host?.id || relayHostId || null,
        apiBaseUrl: apiUrl || host?.apiUrl || host?.url || '',
      };
    }
    if (!apiUrl) return UNKNOWN_TARGET;
    if (isLocalRuntimeUrl(apiUrl)) {
      return { kind: 'local', transport: 'local', hostId: host?.id || null, apiBaseUrl: apiUrl };
    }
    const sshInstanceIds = readSshInstanceIds();
    const overSsh = Boolean(host?.id) && sshInstanceIds.has(host.id);
    return overSsh
      ? { kind: 'ssh', transport: 'ssh', hostId: host.id, apiBaseUrl: apiUrl }
      : { kind: 'remote', transport: 'direct', hostId: host?.id || null, apiBaseUrl: apiUrl };
  };

  const resolveStoredTarget = (runtimeKey) => {
    const key = readTrimmedString(runtimeKey);
    if (!key) return UNKNOWN_TARGET;
    const state = getStartupState();
    const hostEntry = resolveHostEntryForRuntimeKey(key, {
      hosts: readHostsConfig().hosts,
      localUrl: state.sidecarUrl || state.localOrigin || '',
      localClientToken: readLocalClientToken(),
    });
    if (hostEntry) return buildTarget({ apiBaseUrl: hostEntry.apiUrl || hostEntry.url, hostEntry });
    if (key.startsWith('url:')) {
      try {
        const url = new URL(key.slice(4));
        const apiLocal = !readTrimmedString(state.apiBaseUrl) || isLocalRuntimeUrl(state.apiBaseUrl);
        const appOrigin = url.protocol === 'pialo-ui:' || appOrigins().includes(url.origin);
        if (appOrigin && apiLocal) {
          return buildTarget({ apiBaseUrl: state.apiBaseUrl || state.sidecarUrl || state.localOrigin });
        }
        if (!appOrigin) {
          return { kind: 'remote', transport: 'direct', hostId: null, apiBaseUrl: url.toString() };
        }
      } catch {
        return UNKNOWN_TARGET;
      }
    }
    return UNKNOWN_TARGET;
  };

  const resolveInitialTarget = (runtimeConfig) => {
    const relayHostId = readTrimmedString(runtimeConfig?.relayHostId);
    if (relayHostId) {
      const host = readHostsConfig().hosts.find((entry) => entry.id === relayHostId) || null;
      return buildTarget({ apiBaseUrl: host?.apiUrl || host?.url || '', hostEntry: host, relayHostId });
    }
    const state = getStartupState();
    const apiBaseUrl = readTrimmedString(runtimeConfig?.apiBaseUrl)
      || readTrimmedString(state.apiBaseUrl)
      || readTrimmedString(state.sidecarUrl)
      || readTrimmedString(state.localOrigin);
    return buildTarget({ apiBaseUrl });
  };

  const targets = new Map();
  const setTarget = (browserWindow, target) => {
    const webContentsId = browserWindow?.webContents?.id;
    if (webContentsId == null) return;
    targets.set(webContentsId, target);
  };
  const resolveTarget = (browserWindow) => {
    const webContentsId = browserWindow?.webContents?.id;
    if (webContentsId == null) return UNKNOWN_TARGET;
    return targets.get(webContentsId) ?? UNKNOWN_TARGET;
  };

  const processIdentity = (contents) => {
    const pid = contents.getOSProcessId?.() ?? null;
    if (!Number.isInteger(pid)) return null;
    let creationTime = null;
    try {
      const metric = getAppMetrics().find((entry) => entry.pid === pid);
      creationTime = Number.isFinite(metric?.creationTime) ? metric.creationTime : null;
    } catch {
      return null;
    }
    return { pid, creationTime };
  };

  const access = createRendererDiagnosticsAccess({
    resolveTarget,
    getAllowedOrigins: appOrigins,
    resolveProcessIdentity: processIdentity,
    onRemoteExposure: ({ pid, webContentsId }) => {
      log.info('[renderer-diagnostics] remote renderer process recorded', { pid, webContentsId });
    },
  });

  const initializeWindow = (browserWindow, runtimeConfig) => {
    const target = resolveInitialTarget(runtimeConfig);
    setTarget(browserWindow, target);
    access.noteTarget(browserWindow, target);
  };

  const transientRuntimeKeys = new Set(['', 'url:default', 'mobile-disconnected']);

  const sameOrigin = (left, right) => {
    try {
      return Boolean(left && right) && new URL(left).origin === new URL(right).origin;
    } catch {
      return false;
    }
  };

  const sameTarget = (left, right) => {
    if (!left || !right || left.kind === 'unknown' || right.kind === 'unknown') return false;
    if (left.kind === 'local' || right.kind === 'local') return left.kind === right.kind;
    if (left.hostId && right.hostId) return left.hostId === right.hostId;
    return left.kind === right.kind && sameOrigin(left.apiBaseUrl, right.apiBaseUrl);
  };

  const resolveSwitchTarget = (runtimeKey, apiBaseUrl) => {
    const keyTarget = resolveStoredTarget(runtimeKey);
    const hostEntry = keyTarget.hostId ? { id: keyTarget.hostId, relay: false } : null;
    const urlTarget = apiBaseUrl ? buildTarget({ apiBaseUrl, hostEntry }) : UNKNOWN_TARGET;
    if (transientRuntimeKeys.has(runtimeKey)) return urlTarget;
    if (keyTarget.kind === 'unknown') return urlTarget;
    if (urlTarget.kind === 'unknown') return keyTarget;
    if (keyTarget.kind === 'relay' && urlTarget.kind === 'local') return keyTarget;
    return sameTarget(keyTarget, urlTarget) ? keyTarget : UNKNOWN_TARGET;
  };

  const reportRuntimeKey = (browserWindow, rawKey) => {
    if (!browserWindow || browserWindow.isDestroyed()) return;
    const runtimeKey = readTrimmedString(rawKey);
    if (transientRuntimeKeys.has(runtimeKey)) {
      setTarget(browserWindow, UNKNOWN_TARGET);
      access.noteTarget(browserWindow, UNKNOWN_TARGET);
      watchdog.resetDocument(browserWindow);
      browserWindow.__ocRuntimeKey = '';
      return;
    }
    const target = resolveStoredTarget(runtimeKey);
    const current = resolveTarget(browserWindow);
    const next = current.kind !== 'unknown' && sameTarget(current, target) ? current : UNKNOWN_TARGET;
    setTarget(browserWindow, next);
    access.noteTarget(browserWindow, next);
    watchdog.resetDocument(browserWindow);
    browserWindow.__ocRuntimeKey = runtimeKey;
  };

  const revokeForSwitch = (browserWindow, payload) => {
    const target = resolveSwitchTarget(
      readTrimmedString(payload?.runtimeKey),
      readTrimmedString(payload?.apiBaseUrl),
    );
    setTarget(browserWindow, target);
    access.noteTarget(browserWindow, target);
    watchdog.resetDocument(browserWindow);
    return true;
  };

  const isAppUiDocument = (rawUrl) => {
    try {
      const url = new URL(rawUrl);
      if (url.protocol === 'pialo-ui:') return true;
      return appOrigins().includes(url.origin);
    } catch {
      return false;
    }
  };

  const onNavigation = (browserWindow, url) => {
    dumps?.disarmStack(browserWindow);
    dumps?.cancelForWindow(browserWindow);
    watchdog.resetDocument(browserWindow);
    const target = isAppUiDocument(url)
      ? resolveInitialTarget(browserWindow.__ocRuntimeConfig)
      : UNKNOWN_TARGET;
    setTarget(browserWindow, target);
    access.noteTarget(browserWindow, target);
  };

  const onProcessGone = (browserWindow) => {
    dumps?.disarmStack(browserWindow);
    access.revoke(browserWindow, 'process-gone');
    dumps?.cancelForWindow(browserWindow);
    watchdog.resetDocument(browserWindow);
    setTarget(browserWindow, UNKNOWN_TARGET);
  };

  const onWindowClosed = (browserWindow) => {
    dumps?.disarmStack(browserWindow);
    access.revoke(browserWindow, 'window-closed');
    access.forgetWindow(browserWindow);
    dumps?.cancelForWindow(browserWindow);
    const webContentsId = browserWindow?.webContents?.id;
    if (webContentsId != null) targets.delete(webContentsId);
  };

  const canAccessSettings = ({ senderIsLocal, senderFrame, browserWindow }) => (
    access.canAccessSettings({
      senderIsLocal,
      frame: senderFrame,
      target: resolveTarget(browserWindow),
    })
  );

  const isLocalMainFrameCommand = (command) => LOCAL_MAIN_FRAME_COMMANDS.has(command);

  const isWindowVisible = (browserWindow) => Boolean(
    browserWindow
    && !browserWindow.isDestroyed()
    && browserWindow.isVisible()
    && !browserWindow.isMinimized(),
  );

  const storedSettings = settings.read();
  const watchdogSettings = {
    enabled: RENDERER_DIAGNOSTICS_ENABLED && storedSettings.enabled,
    autoHeapSnapshots: RENDERER_DIAGNOSTICS_ENABLED && storedSettings.autoHeapSnapshots,
  };
  let dumps = null;
  const diagnosticsDirectory = () => resolveRendererDiagnosticsDirectory({
    userDataDir: appUserDataDir,
    logsDir: isolatedUserData ? '' : getLogsDir(),
    isolated: isolatedUserData,
  });
  const getDumps = () => {
    dumps ??= createRendererDiagnosticDumps({
      dumpsDir: path.join(diagnosticsDirectory(), 'dumps'),
      platform: process.platform,
      isGrantCurrent: (browserWindow, grant) => access.isGrantCurrent(browserWindow, grant),
      getSettings: () => {
        const current = settings.read();
        return { enabled: current.enabled, autoHeapSnapshots: current.autoHeapSnapshots };
      },
      log,
    });
    return dumps;
  };
  let lastLogFailureAt = 0;
  let watchdogLog = null;
  const writeWatchdogLog = (entry, options) => {
    try {
      watchdogLog ??= createRendererWatchdogLog({
        dir: diagnosticsDirectory(),
        onFailure: (error) => {
          const at = Date.now();
          if (at - lastLogFailureAt < 60_000) return;
          lastLogFailureAt = at;
          log.warn('[renderer-diagnostics] log write failed', { code: error?.code ?? 'failed' });
        },
      });
      return watchdogLog.write(entry, options);
    } catch (error) {
      const at = Date.now();
      if (at - lastLogFailureAt >= 60_000) {
        lastLogFailureAt = at;
        log.warn('[renderer-diagnostics] log unavailable', { code: error?.code ?? 'failed' });
      }
      return false;
    }
  };
  access.subscribeRevoked(({ webContentsId }) => {
    if (webContentsId != null) dumps?.cancelForWebContentsId(webContentsId);
    const browserWindow = getWindows().find((entry) => entry.webContents?.id === webContentsId);
    if (browserWindow) dumps?.disarmStack(browserWindow);
  });
  const watchdog = createRendererWatchdog({
    settings: watchdogSettings,
    listWindows: getWindows,
    getGrant: (browserWindow) => access.currentGrant(browserWindow),
    isWindowVisible,
    getAppMetrics,
    getMainPid: () => process.pid,
    write: writeWatchdogLog,
    requestSystemSample: async (input) => {
      try {
        return await getDumps().requestSystemSample(input);
      } catch (error) {
        return { status: 'failed', code: error?.code ?? 'failed' };
      }
    },
    requestAutoHeapSnapshot: async (input) => {
      try {
        return await getDumps().requestAutoHeapSnapshot(input);
      } catch (error) {
        return { status: 'failed', code: error?.code ?? 'failed' };
      }
    },
  });

  const attachWindow = (browserWindow, runtimeConfig) => {
    initializeWindow(browserWindow, runtimeConfig);
    const contents = browserWindow.webContents;
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) onNavigation(browserWindow, details.url);
    });
    contents.on('render-process-gone', () => onProcessGone(browserWindow));
    contents.on('unresponsive', () => watchdog.handleUnresponsive(browserWindow));
    contents.on('responsive', () => watchdog.handleResponsive(browserWindow));
    contents.on('devtools-opened', () => dumps?.disarmStack(browserWindow));
    browserWindow.on('closed', () => {
      watchdog.untrackWindow(browserWindow);
      onWindowClosed(browserWindow);
    });
    for (const event of ['show', 'hide', 'minimize', 'restore']) {
      browserWindow.on(event, () => watchdog.handleVisibility(browserWindow, isWindowVisible(browserWindow)));
    }
    watchdog.trackWindow(browserWindow);
  };

  const reportHeartbeat = (browserWindow, senderFrame, payload) => {
    if (!access.isLocalDocument({ frame: senderFrame, target: resolveTarget(browserWindow) })) {
      return { ok: false, reason: 'not-local' };
    }
    const parsed = heartbeatSchema.safeParse(payload);
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    if (!access.noteLocalDocument(browserWindow)) return { ok: false, reason: 'not-local' };
    const grant = access.currentGrant(browserWindow);
    if (watchdogSettings.enabled && grant) getDumps().armStack(browserWindow, grant);
    watchdog.handleHeartbeat(browserWindow, parsed.data);
    return { ok: true };
  };

  const readSettings = () => settings.read();

  const handleSettings = (command, args) => (
    command === 'desktop_get_renderer_diagnostics' ? readSettings() : writeSettings(args)
  );

  const openDiagnosticsFolder = async () => {
    if (!RENDERER_DIAGNOSTICS_ENABLED) return false;
    try {
      await getDumps().ensureDirectory();
      const error = await openPath(diagnosticsDirectory());
      return !error;
    } catch {
      return false;
    }
  };

  const createHeapSnapshot = async (browserWindow, senderFrame) => {
    if (!RENDERER_DIAGNOSTICS_ENABLED) return { status: 'disabled' };
    const authorization = access.authorize(browserWindow, { senderFrame });
    if (!authorization.eligible) return { status: 'denied', reason: authorization.reason };
    try {
      return await getDumps().requestHeapSnapshot({
        browserWindow,
        grant: authorization.grant,
        trigger: 'manual',
      });
    } catch (error) {
      return { status: 'failed', code: error?.code ?? 'failed' };
    }
  };

  const writeSettings = async (patch) => {
    try {
      const wasEnabled = watchdogSettings.enabled;
      const next = await settings.update(patch);
      watchdogSettings.enabled = RENDERER_DIAGNOSTICS_ENABLED && next.enabled;
      watchdogSettings.autoHeapSnapshots = RENDERER_DIAGNOSTICS_ENABLED && next.autoHeapSnapshots;
      watchdog.applySettings();
      if (!watchdogSettings.enabled) dumps?.cancelAutomatic();
      if (!watchdogSettings.enabled) for (const browserWindow of getWindows()) dumps?.disarmStack(browserWindow);
      if (watchdogSettings.enabled && !wasEnabled) {
        try {
          void getDumps().cleanupOnStartup().catch(() => {});
        } catch {
          return { ok: true, settings: next };
        }
      }
      return { ok: true, settings: next };
    } catch (error) {
      const reason = error?.code === 'invalid' || error?.code === 'auto-requires-enabled'
        ? error.code
        : 'write-failed';
      log.warn('[renderer-diagnostics] settings write failed', { reason });
      return { ok: false, reason, settings: settings.read() };
    }
  };

  const attachIpc = ({ ipcMain, isLocalSender }) => {
    ipcMain.on('pialo:renderer-diagnostics:revoke', (event, payload) => {
      if (!isLocalSender(event.sender)) {
        event.returnValue = false;
        return;
      }
      const browserWindow = fromWebContents(event.sender);
      if (!browserWindow || browserWindow.isDestroyed()) {
        event.returnValue = false;
        return;
      }
      try {
        event.returnValue = revokeForSwitch(browserWindow, payload);
      } catch {
        event.returnValue = false;
      }
    });
  };

  if (powerMonitor?.on) {
    powerMonitor.on('suspend', () => watchdog.handleSuspend());
    powerMonitor.on('resume', () => watchdog.handleResume());
  }
  watchdog.start();
  if (watchdogSettings.enabled) {
    try {
      void getDumps().cleanupOnStartup().catch(() => {});
    } catch {
      dumps = null;
    }
  }

  const stop = async () => {
    dumps?.cancelAll();
    for (const browserWindow of getWindows()) dumps?.disarmStack(browserWindow);
    watchdog.stop();
    if (!watchdogLog) return;
    await Promise.race([
      watchdogLog.flush(),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
  };

  return {
    access,
    appOrigins,
    attachIpc,
    attachWindow,
    canAccessSettings,
    createHeapSnapshot,
    diagnosticsDirectory,
    handleSettings,
    initializeWindow,
    isLocalMainFrameCommand,
    onNavigation,
    onProcessGone,
    onWindowClosed,
    openDiagnosticsFolder,
    readSettings,
    reportHeartbeat,
    reportRuntimeKey,
    resolveInitialTarget,
    revokeForSwitch,
    resolveStoredTarget,
    resolveTarget,
    stop,
    writeSettings,
  };
};
