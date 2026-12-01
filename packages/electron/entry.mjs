
import { app, crashReporter, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import v8 from 'node:v8';
import { enableMainProcessCompileCache } from './compile-cache.mjs';
import { startIdleHeapTrim } from './idle-heap-trim.mjs';
import { shouldIgnoreLoopbackConnectionLimit } from './startup-url-selection.mjs';
import { configureDevDataDir } from './dev-data-dir.mjs';
import { assignInjectedEnv } from '@pialo/web/server/lib/injected-env.js';
import { widenThreadPool } from '@pialo/web/server/lib/directory-reachability/thread-pool.js';
import { createProjectTrustRuntime } from '@pialo/web/server/lib/pi/project-trust.js';
import { registerPackagedExtensionHooks } from './packaged-extension-hooks.mjs';
import {
  APP_USER_MODEL_ID,
  UI_PROTOCOL,
  createEarlyWindow,
  deferAppEventsUntilMainLoads,
  isDev,
  recordEarlyStartupMark,
  settingsFilePath,
  shellEnvironmentProbeDelaysWindow,
  shouldStartInBackground,
  startShellEnvironmentProbe,
} from './early-startup.mjs';

const plainChromeUserAgent = (userAgent) => String(userAgent || '')
  .replace(/\s(?:Electron|Pialo)\/\S+/gi, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

widenThreadPool();
recordEarlyStartupMark('electron.entry');
v8.setFlagsFromString('--no-sparkplug');
startIdleHeapTrim();

if (app.isPackaged) {
  registerPackagedExtensionHooks({
    isProjectTrusted: (directory) => createProjectTrustRuntime({ dataDir: path.dirname(settingsFilePath()) })
      .isPiResourceTrusted(directory),
  });
}

const versionBeforeRename = app.getVersion();
app.setName('Pialo');
// external: https://github.com/electron/electron/blob/main/default_app/main.ts Preserve the version before renaming an unpackaged app; Electron default_app uses setVersion for package versions.
if (app.getVersion() !== versionBeforeRename) {
  app.setVersion(versionBeforeRename);
}
if (process.platform === 'linux') {
  app.setDesktopName('pialo.desktop');
  // external: https://www.electronjs.org/docs/latest/api/command-line-switches#enable-speech-dispatcher-linux Linux speech synthesis requires the opt-in speech-dispatcher backend.
  app.commandLine.appendSwitch('enable-speech-dispatcher');
}
// external: https://www.electronjs.org/docs/latest/api/app#appuseragentfallback Set the user agent before any window or worker loads.
app.userAgentFallback = plainChromeUserAgent(app.userAgentFallback);
if (isDev) {
  app.setPath('userData', path.join(app.getPath('appData'), 'Pialo Dev'));
}
const userDataOverride = String(process.env.PIALO_DESKTOP_USER_DATA_DIR || '').trim();
if (userDataOverride) {
  app.setPath('userData', userDataOverride);
}
enableMainProcessCompileCache({ packaged: app.isPackaged, userDataDir: app.getPath('userData') });
app.setAppUserModelId(APP_USER_MODEL_ID);
app.commandLine.appendSwitch('proxy-bypass-list', '<-loopback>;pialo-preview.localhost');
// external: https://www.electronjs.org/docs/latest/api/command-line-switches#ignore-connections-limitdomains Lift connection limits only for bundled UI; uncapped Vite requests overwhelm transforms, and localhost also matches preview subdomains.
if (shouldIgnoreLoopbackConnectionLimit({
  development: isDev,
  packagedUi: process.env.PIALO_ELECTRON_USE_BUNDLED_UI === '1',
})) {
  app.commandLine.appendSwitch('ignore-connections-limit', '127.0.0.1');
}
// external: https://www.electronjs.org/docs/latest/api/command-line-switches#disable-renderer-backgrounding Keep agent tabs at foreground renderer priority while user tabs retain timer throttling.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
if (!app.commandLine.hasSwitch('js-flags')) {
  app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=4 --heap-growing-percent=50');
}
const devRemoteDebuggingPort = String(process.env.PIALO_ELECTRON_REMOTE_DEBUGGING_PORT || '').trim();
if (isDev && /^\d+$/.test(devRemoteDebuggingPort)) {
  app.commandLine.appendSwitch('remote-debugging-port', devRemoteDebuggingPort);
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: UI_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
  process.exit(0);
}

crashReporter.start({ uploadToServer: false, compress: true });
app.on('child-process-gone', (_event, details) => {
  if (details.reason === 'clean-exit') return;
  console.error('[electron] child process gone:', {
    type: details.type,
    reason: details.reason,
    exitCode: details.exitCode,
    serviceName: details.serviceName,
  });
});

deferAppEventsUntilMainLoads();

app.whenReady().then(async () => {
  recordEarlyStartupMark('electron.app.ready');
  if (!shellEnvironmentProbeDelaysWindow) void startShellEnvironmentProbe().catch(() => {});
  if (!shouldStartInBackground()) {
    await createEarlyWindow().whenShown;
  }
  if (shellEnvironmentProbeDelaysWindow) void startShellEnvironmentProbe().catch(() => {});
  const hmrStartFile = process.env.PIALO_ELECTRON_HMR_START_FILE;
  if (!app.isPackaged && hmrStartFile) {
    const deadline = Date.now() + 75_000;
    while (!fs.existsSync(hmrStartFile)) {
      if (Date.now() >= deadline) throw new Error('Timed out waiting for the HMR server to start');
      await delay(50);
    }
    const data = JSON.parse(fs.readFileSync(hmrStartFile, 'utf8'));
    if (!data.directory?.trim()) throw new Error('Invalid HMR data directory');
    if (data.injected) assignInjectedEnv(process.env, { PIALO_DATA_DIR: data.directory });
    else process.env.PIALO_DATA_DIR = data.directory;
    delete process.env.PIALO_ELECTRON_HMR_START_FILE;
  }
  if (!app.isPackaged && !process.env.PIALO_DATA_DIR?.trim()) {
    const shellEnv = await startShellEnvironmentProbe();
    if (shellEnv?.PIALO_DATA_DIR?.trim()) {
      process.env.PIALO_DATA_DIR = shellEnv.PIALO_DATA_DIR;
    }
    configureDevDataDir(process.env, false);
  }
  return import('./main.mjs');
}).catch((error) => {
  console.error('[electron] startup failed before the main module loaded:', error);
  app.exit(1);
});
