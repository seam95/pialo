import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServiceConnection } from './client.mjs';
import { endpointAnswers } from './control-server.mjs';
import { INHERITED_DESCRIPTORS_ENV, listInheritableDescriptors } from './inherited-descriptors.mjs';
import { buildServiceLaunchEnv, launchKeyFor } from './launch.mjs';
import { writeAgentLaunch } from './login-agent.mjs';
import { wrapInOwnScope } from './oom-scope.mjs';
import { controlEndpoint, ensureRunDirectory } from './protocol.mjs';

const SERVER_LOG_MAX_BYTES = 5 * 1024 * 1024;
const SERVICE_NODE_ARGS = ['--max-semi-space-size=4', '--heap-growing-percent=50'];
const RESTART_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];
const RESTART_WINDOW_MS = 5 * 60_000;
const RESTARTS_PER_WINDOW = 5;
const RECOVERY_WAIT_MS = 60_000;

export { serviceBuildId } from './build-id.mjs';

export const serverServiceSwitch = (env = process.env) => {
  if (env.PIALO_DESKTOP_SERVICE === '0') return 'off';
  return env.PIALO_DESKTOP_SERVICE === '1' ? 'on' : 'default';
};

export const isServerServiceEnabled = ({ env = process.env, packaged, platform = process.platform }) => {
  const choice = serverServiceSwitch(env);
  if (choice !== 'default') return choice === 'on';
  return Boolean(packaged) && !(platform === 'linux' && env.APPIMAGE);
};

export const stopRunningService = ({ userDataDir, log }) => createServiceConnection({
  userDataDir,
  buildId: '',
  launchKey: '',
  spawnService: () => {
    throw new Error('only stops a running server');
  },
  handlers: {},
  onNotification: () => {},
  log,
}).stopIfRunning();

export const serviceAnswers = (userDataDir) => endpointAnswers(controlEndpoint(userDataDir), { timeoutMs: 300 });

export const resolveServiceEntry = (mainDirectory) => {
  const bundled = path.join(mainDirectory, 'service.mjs');
  return fs.existsSync(bundled) ? bundled : path.join(mainDirectory, 'server-service', 'service.mjs');
};

const requireBuiltin = createRequire(import.meta.url);

const physicalFs = (() => {
  try {
    return requireBuiltin('original-fs');
  } catch {
    return fs;
  }
})();

const fileIdentity = (targetPath, statSync = physicalFs.statSync) => {
  if (!targetPath) return null;
  try {
    const stat = statSync(targetPath);
    return `${stat.dev}:${stat.ino}:${stat.mtimeMs}`;
  } catch {
    return null;
  }
};

export const installedAppIdentity = (resourcesPath, execPath = process.execPath, statSync = physicalFs.statSync) => {
  if (!resourcesPath) return null;
  const asar = fileIdentity(path.join(resourcesPath, 'app.asar'), statSync);
  if (!asar) return null;
  const executable = fileIdentity(execPath, statSync);
  return executable ? `${asar}|${executable}` : asar;
};

export const serviceBuildIdForInstall = (buildId, installIdentity) => {
  if (!installIdentity) return buildId;
  const digest = crypto.createHash('sha256').update(installIdentity).digest('hex').slice(0, 12);
  return `${buildId}@${digest}`;
};

const openServerLog = (logsDir) => {
  fs.mkdirSync(logsDir, { recursive: true });
  const logPath = path.join(logsDir, 'server.log');
  if ((fs.statSync(logPath, { throwIfNoEntry: false })?.size ?? 0) > SERVER_LOG_MAX_BYTES) {
    fs.renameSync(logPath, path.join(logsDir, 'server.old.log'));
  }
  return fs.openSync(logPath, 'a');
};

export const spawnServiceProcess = async ({ execPath, entryPath, env, logsDir }) => {
  const launch = await wrapInOwnScope({
    command: execPath,
    args: [...SERVICE_NODE_ARGS, entryPath],
    env,
  });
  const logFd = openServerLog(logsDir);
  try {
    const child = spawn(launch.command, launch.args, {
      env: { ...env, [INHERITED_DESCRIPTORS_ENV]: listInheritableDescriptors().join(',') },
      detached: true,
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
    });
    child.unref();
    return child;
  } finally {
    fs.closeSync(logFd);
  }
};

export const createRequestGate = (webRequest, port) => {
  const origin = `http://127.0.0.1:${port}`;
  let state = 'holding';
  let settle = () => {};
  const verdict = new Promise((resolve) => {
    settle = resolve;
  });
  webRequest.onBeforeRequest({ urls: [`${origin}/*`, `${origin.replace(/^http/, 'ws')}/*`] }, (_details, callback) => {
    if (state === 'closed') return callback({ cancel: true });
    void verdict.then((allow) => callback(allow ? {} : { cancel: true }));
    return undefined;
  });
  return {
    open: () => {
      if (state !== 'holding') return;
      state = 'open';
      settle(true);
      webRequest.onBeforeRequest(null);
    },
    close: () => {
      if (state === 'closed') return;
      state = 'closed';
      settle(false);
      webRequest.onBeforeRequest(null);
    },
  };
};

export const createDesktopServerService = ({
  app,
  BrowserWindow,
  webRequest,
  launch,
  logsDir,
  getRuntimeConfig,
  onNotification,
  trashFile,
  updater,
  onPortChanged,
  onInstallChanged = () => {},
  onGaveUp,
  log,
}) => {
  let current = null;
  let port = null;
  let ending = null;
  let connecting = null;
  let recovery = null;
  let gate = null;
  const restarts = [];
  const installedAtStart = launch.packaged ? installedAppIdentity(launch.resourcesPath, process.execPath) : null;
  const effectiveBuildId = serviceBuildIdForInstall(launch.buildId, installedAtStart);

  const pushHostState = () => current?.setHostState({
    focused: BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()),
    runtimeConfig: getRuntimeConfig(),
  });

  const finishEnding = (connection) => (ending === 'stop' ? connection.stop() : Promise.resolve(connection.detach()));

  const connect = () => {
    const connection = createServiceConnection({
      userDataDir: launch.userDataDir,
      buildId: effectiveBuildId,
      launchKey: launchKeyFor(launch.settingsPath, launch.serverConfig),
      spawnService: () => {
        const serviceEnv = buildServiceLaunchEnv(process.env, { ...launch, buildId: effectiveBuildId }, ensureRunDirectory(launch.userDataDir));
        return spawnServiceProcess({
          execPath: process.execPath,
          entryPath: launch.entryPath,
          env: serviceEnv,
          logsDir,
        }).catch((error) => {
          const snapshotPath = serviceEnv.PIALO_SERVICE_LOGIN_SHELL_ENV;
          if (snapshotPath) fs.rmSync(snapshotPath, { force: true });
          throw error;
        });
      },
      handlers: {
        'updater.check': () => updater.check(),
        'updater.install': () => updater.install(),
        'updater.restart': () => updater.restart(),
        'shell.trashItem': async (params) => {
          if (typeof trashFile !== 'function') throw new Error('trashItem is not available');
          if (typeof params?.targetPath !== 'string' || !params.targetPath) throw new Error('Invalid trash target');
          return trashFile(params.targetPath);
        },
      },
      onNotification,
      onClosed: () => onLost(connection),
      log,
    });
    connecting = (async () => {
      const info = await connection.connectOrStart();
      if (ending) {
        await finishEnding(connection);
        throw new Error('the app is quitting');
      }
      current = connection;
      await pushHostState();
      return { info };
    })().finally(() => {
      connecting = null;
    });
    return connecting;
  };

  const recover = async () => {
    for (let attempt = 0; !ending; attempt += 1) {
      const now = Date.now();
      while (restarts.length && now - restarts[0] > RESTART_WINDOW_MS) restarts.shift();
      if (restarts.length >= RESTARTS_PER_WINDOW) {
        log.warn('[service] the Pialo server keeps stopping; giving up');
        gate?.close();
        onGaveUp();
        return false;
      }
      restarts.push(now);
      await delay(RESTART_DELAYS_MS[Math.min(attempt, RESTART_DELAYS_MS.length - 1)]);
      if (ending) return false;
      if (installedAtStart && installedAppIdentity(launch.resourcesPath, process.execPath) !== installedAtStart) {
        log.warn('[service] the installed app changed under the running one; restarting the app instead of the server');
        gate?.close();
        onInstallChanged();
        return false;
      }
      try {
        const { info } = await connect();
        log.info(`[service] reattached to the Pialo server (pid ${info.pid})`);
        if (info.port !== port) {
          gate?.close();
          onPortChanged(info.port);
          return false;
        }
        gate?.open();
        gate = null;
        return true;
      } catch (error) {
        log.warn('[service] could not restart the Pialo server:', error?.message || error);
      }
    }
    return false;
  };

  const onLost = (connection) => {
    if (connection !== current || ending) return;
    current = null;
    if (recovery) return;
    log.warn('[service] lost the Pialo server; restarting it');
    gate ??= createRequestGate(webRequest, port);
    recovery = recover().finally(() => {
      recovery = null;
    });
  };

  const waitForRecovery = async () => {
    const started = Date.now();
    while (!recovery && current && Date.now() - started < RECOVERY_WAIT_MS) await delay(50);
    return recovery ? recovery : Boolean(current);
  };

  const end = async (mode) => {
    ending = mode;
    gate?.close();
    await Promise.allSettled([connecting, recovery]);
    const connection = current;
    current = null;
    if (connection) await finishEnding(connection);
  };

  const handle = {
    getPort: () => port,
    getQuitRiskStatus: async () => {
      if (!current) throw new Error('the Pialo server is restarting');
      return current.getQuitRiskStatus();
    },
    getUpdateIdleStatus: () => (current ? current.getUpdateIdleStatus() : Promise.resolve({ state: 'busy', reasons: ['restarting'] })),
    mintOutsideFileGrant: async (filePath, scopes) => {
      if (!current) throw new Error('the Pialo server is restarting');
      return current.mintOutsideFileGrant(filePath, scopes);
    },
    getServiceStatus: async () => (current ? current.getServiceStatus() : null),
    restart: async () => {
      if (!current) return Boolean(await recovery);
      await current.requestShutdown();
      return waitForRecovery();
    },
    detach: () => end('detach'),
    stop: () => end('stop'),
  };

  app.on('browser-window-focus', () => void pushHostState());
  app.on('browser-window-blur', () => void pushHostState());

  return {
    handle,
    pushHostState,
    start: async () => {
      const { info } = await connect();
      port = info.port;
      if (launch.packaged && process.platform === 'darwin') {
        try {
          writeAgentLaunch({ mainExecutable: process.execPath, launch, logsDir });
        } catch (error) {
          log.warn('[service] could not save the login agent launch:', error?.message || error);
        }
      }
      return { port };
    },
  };
};
