import fs from 'node:fs';
import v8 from 'node:v8';
import { z } from 'zod';
import { enableMainProcessCompileCache } from '../compile-cache.mjs';
import { startIdleHeapTrim } from '../idle-heap-trim.mjs';
import {
  applyLocalServerEnv,
  chooseLocalServerPort,
  lanBlockedWarning,
  resolveLocalServerConfig,
} from '../local-server-config.mjs';
import { ServiceAlreadyRunning, startControlServer } from './control-server.mjs';
import { PROTOCOL_VERSION } from './protocol.mjs';
import { launchKeyFor, readServiceLaunch } from './launch.mjs';
import { backgroundServerBlockedReason } from './background.mjs';
import { checkDetachedDesktopUpdate } from './detached-update.mjs';
import { closeInheritedDescriptors } from './inherited-descriptors.mjs';
import { mutateJsonFileLocked, readJsonFileWithRetry, writeFileAtomicWithRetry } from '../windows-file-replace.mjs';
import { mintOutsideFileGrant } from '@pialo/web/server/lib/fs/routes.js';
import { defaultTrashFile } from '@pialo/web/server/lib/pi/trash.js';

closeInheritedDescriptors();
v8.setFlagsFromString('--no-sparkplug');
startIdleHeapTrim();

const settingsRootSchema = z.looseObject({});
const launch = readServiceLaunch(process.env);
const log = {
  info: (...args) => console.log(...args),
  warn: (...args) => console.warn(...args),
};

if (!process.resourcesPath && launch.resourcesPath) {
  process.resourcesPath = launch.resourcesPath;
}
enableMainProcessCompileCache({ packaged: launch.packaged, userDataDir: launch.userDataDir });

const { provideLoginShellEnvSnapshot } = await import('@pialo/web/server/lib/environment/login-shell-env.js');
provideLoginShellEnvSnapshot(launch.loginShellEnv);

const readSettings = () => {
  try {
    const parsed = settingsRootSchema.safeParse(JSON.parse(fs.readFileSync(launch.settingsPath, 'utf8')));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
};

const readSettingsStrict = () => {
  const parsed = settingsRootSchema.safeParse(readJsonFileWithRetry(launch.settingsPath));
  if (!parsed.success) {
    throw new Error('settings.json does not contain a JSON object');
  }
  return parsed.data;
};

const writePortToSettings = async (nextPort) => mutateJsonFileLocked(
  launch.settingsPath,
  readSettingsStrict,
  (nextRoot) => writeFileAtomicWithRetry(launch.settingsPath, JSON.stringify(nextRoot, null, 2)),
  (root) => {
    root.desktopLocalPort = nextPort;
    return root;
  },
);

const config = resolveLocalServerConfig(readSettings());
const generation = `${process.pid}-${Date.now().toString(36)}`;
const startedAt = Date.now();
let state = 'starting';
let port = null;
let startError = null;
let handle = null;
let control = null;
let stopping = null;
let leaseTimer = null;
const hostState = { focused: false, runtimeConfig: { apiBaseUrl: '', requestHeaders: {} } };

const info = () => ({
  protocol: PROTOCOL_VERSION,
  appVersion: launch.appVersion,
  buildId: launch.buildId,
  launchKey: launchKeyFor(launch.settingsPath, config),
  generation,
  pid: process.pid,
  startedAt,
  state,
  port,
  error: startError,
});

const publishState = () => control?.broadcast('state', info());

const requireHandle = () => {
  if (!handle) throw new Error('the server is still starting');
  return handle;
};

const keepsRunningWithoutWindow = () => (
  launch.keepRunning
  || (
    backgroundServerBlockedReason({ serviceEnabled: true }) === null
    && readSettings().desktopKeepServerRunning === true
  )
);

const stop = (reason) => {
  if (stopping) return stopping;
  log.info(`[service] stopping: ${reason}`);
  state = 'stopping';
  publishState();
  stopping = (async () => {
    try {
      await handle?.stop({ exitProcess: false });
    } catch (error) {
      log.warn('[service] server shutdown failed:', error?.message || error);
    }
    await control?.close().catch(() => {});
  })().finally(() => process.exit(0));
  return stopping;
};

const handlers = {
  setHostState: ({ focused, runtimeConfig }) => {
    hostState.focused = focused === true;
    if (runtimeConfig) hostState.runtimeConfig = runtimeConfig;
    return true;
  },
  getQuitRiskStatus: () => requireHandle().getQuitRiskStatus(),
  getUpdateIdleStatus: () => requireHandle().getUpdateIdleStatus(),
  mintOutsideFileGrant: ({ filePath, scopes }) => mintOutsideFileGrant(filePath, { scopes }),
  getServiceStatus: () => ({ pid: process.pid, startedAt }),
  keepsRunning: () => keepsRunningWithoutWindow(),
  shutdown: () => {
    setImmediate(() => void stop('requested by the desktop app'));
    return true;
  },
};

const stopWithoutMainLater = () => {
  clearTimeout(leaseTimer);
  leaseTimer = setTimeout(() => {
    if (control?.hasMain()) return;
    if (!keepsRunningWithoutWindow()) {
      void stop('no desktop app is attached');
    }
  }, launch.leaseGraceMs);
};

const onMainDetached = (_session, remaining) => {
  hostState.focused = false;
  if (remaining === 0) stopWithoutMainLater();
};

try {
  control = await startControlServer({
    userDataDir: launch.userDataDir,
    getInfo: info,
    handlers,
    onMainAttached: () => clearTimeout(leaseTimer),
    onMainDetached,
    log,
  });
} catch (error) {
  if (error instanceof ServiceAlreadyRunning) {
    log.info('[service] another server already runs for this profile; exiting');
    process.exit(0);
  }
  throw error;
}

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(signal, () => void stop(signal));
}
stopWithoutMainLater();

const askMain = (method, fallback, params = null) => (
  control.hasMain()
    ? control.requestMain(method, params, { timeoutMs: 10 * 60_000 })
    : fallback()
);

try {
  const warning = lanBlockedWarning(config.lanBlockedReason);
  if (warning) log.warn(warning);
  applyLocalServerEnv(process.env, config, {
    webDistDir: launch.webDistDir,
    builtInSkillsDir: launch.builtInSkillsDir || undefined,
  });
  const chosenPort = await chooseLocalServerPort(config.storedPort, config.bindHost);
  const { startWebUiServer } = await import('@pialo/web/server/index.js');
  handle = await startWebUiServer({
    port: chosenPort,
    host: config.bindHost,
    uiPassword: config.uiPassword,
    attachSignals: false,
    exitOnShutdown: false,
    apiOnly: false,
    onDesktopNotification: (payload) => {
      if (control.hasMain()) control.broadcast('notification', payload);
    },
    getIsWindowFocused: () => hostState.focused,
    getDesktopRuntimeConfig: () => hostState.runtimeConfig,
    trashFile: (targetPath) => (
      control.hasMain()
        ? control.requestMain('shell.trashItem', { targetPath }, { timeoutMs: 10 * 60_000 })
          .catch((error) => (!control.hasMain() ? defaultTrashFile(targetPath) : Promise.reject(error)))
        : defaultTrashFile(targetPath)
    ),
    desktopUpdater: {
      check: () => askMain('updater.check', () => checkDetachedDesktopUpdate({
        currentVersion: launch.appVersion,
        savedChannel: readSettings().desktopUpdateChannel,
      })),
      install: () => askMain('updater.install', async () => ({ available: false, installBlocked: 'desktop-host' })),
      restart: () => askMain('updater.restart', async () => {}),
    },
  });
  port = handle.getPort();
  state = 'ready';
  publishState();
  log.info(`[service] ready on port ${port}`);
  await writePortToSettings(port).catch((error) => {
    log.warn('[service] could not save the local server port:', error?.message || error);
  });
} catch (error) {
  startError = error instanceof Error ? error.message : String(error);
  log.warn('[service] the server failed to start:', error);
  publishState();
  await stop('start failed');
}
