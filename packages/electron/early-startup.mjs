
import { app, BrowserWindow, nativeTheme, protocol, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createShellEnvironmentLoader } from './shell-environment.mjs';
import { savedWindowBoundsAreNormal } from './window-state.mjs';
import { parseJsonFileText, readJsonFileWithRetry } from './windows-file-replace.mjs';
import { isSplashColor } from './remote-page-policy.mjs';
import { clearAppImageArgv0FromProcessEnv } from '@pialo/web/server/lib/inherited-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const isDev = process.env.PIALO_ELECTRON_DEV === '1' || !app.isPackaged;

export const DEEP_LINK_PROTOCOL = 'pialo';
export const UI_PROTOCOL = 'pialo-ui';
const PACKAGED_APP_USER_MODEL_ID = 'dev.pialo.desktop';
const DEV_APP_USER_MODEL_ID = 'dev.pialo.desktop.dev';
export const APP_USER_MODEL_ID = app.isPackaged ? PACKAGED_APP_USER_MODEL_ID : DEV_APP_USER_MODEL_ID;
export const BACKGROUND_START_ARG = '--background';

export const getLoginItemOptions = () => {
  if (process.platform === 'win32') {
    return {
      path: process.execPath,
      args: [BACKGROUND_START_ARG],
      name: APP_USER_MODEL_ID,
    };
  }
  return {};
};

export const readLoginItemSettings = () => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  try {
    return app.getLoginItemSettings(getLoginItemOptions());
  } catch {
    return null;
  }
};

export const shouldStartInBackground = (loginItemSettings = readLoginItemSettings()) => {
  return (
    process.argv.includes(BACKGROUND_START_ARG) ||
    loginItemSettings?.wasOpenedAtLogin === true
  );
};

export const startupStartedAt = performance.now();

const pendingStartupMarks = [];
let startupMarkSink = null;
export const recordEarlyStartupMark = (phase, details = {}) => {
  const mark = {
    phase,
    at: Date.now(),
    totalDurationMs: Math.max(0, performance.now() - startupStartedAt),
    ...details,
  };
  if (startupMarkSink) startupMarkSink(mark);
  else pendingStartupMarks.push(mark);
};
export const installStartupMarkSink = (sink) => {
  startupMarkSink = sink;
  for (const mark of pendingStartupMarks.splice(0)) sink(mark);
};

export const MIN_WINDOW_WIDTH = 800;
export const MIN_WINDOW_HEIGHT = 520;
const MIN_RESTORE_WINDOW_WIDTH = 900;
const MIN_RESTORE_WINDOW_HEIGHT = 560;
const DEFAULT_WINDOW_WIDTH = 1280;
const DEFAULT_WINDOW_HEIGHT = 800;

export const settingsFilePath = () => {
  if (typeof process.env.PIALO_DATA_DIR === 'string' && process.env.PIALO_DATA_DIR.trim()) {
    return path.join(process.env.PIALO_DATA_DIR.trim(), 'settings.json');
  }
  return path.join(os.homedir(), '.config', app.isPackaged ? 'pialo' : 'pialo-dev', 'settings.json');
};

const readJsonFile = (filePath) => {
  try {
    return parseJsonFileText(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return {};
    console.warn('[electron] failed to read JSON file', filePath, error);
    return {};
  }
};

export const readSettingsRootStrict = () => {
  const root = readJsonFileWithRetry(settingsFilePath());
  return root && typeof root === 'object' && !Array.isArray(root) ? root : {};
};

export const readSettingsRoot = () => {
  const root = readJsonFile(settingsFilePath());
  return root && typeof root === 'object' && !Array.isArray(root) ? root : {};
};

const readPreferencesValues = () => {
  const root = readJsonFile(path.join(path.dirname(settingsFilePath()), 'preferences.json'));
  const fields = root && typeof root === 'object' && root.version === 1 && root.fields && typeof root.fields === 'object'
    ? root.fields
    : {};
  const values = {};
  for (const [key, entry] of Object.entries(fields)) {
    if (!entry || typeof entry !== 'object') continue;
    const own = entry.surfaces && typeof entry.surfaces === 'object' ? entry.surfaces.desktop : undefined;
    if (own && typeof own === 'object' && 'value' in own) {
      values[key] = own.value;
    } else if ('value' in entry) {
      values[key] = entry.value;
    }
  }
  return values;
};

export const readThemeSource = () => {
  const settings = { ...readSettingsRoot(), ...readPreferencesValues() };
  if (settings.themeMode === 'system' || settings.useSystemTheme === true) return 'system';
  if (settings.themeMode === 'light') return 'light';
  if (settings.themeMode === 'dark') return 'dark';
  if (settings.themeVariant === 'light') return 'light';
  if (settings.themeVariant === 'dark') return 'dark';
  return 'system';
};

export const readPreferredLocale = () => {
  const settings = { ...readSettingsRoot(), ...readPreferencesValues() };
  return typeof settings.locale === 'string' ? settings.locale : 'en';
};

export const getWindowIconPath = () => {
  if (process.platform !== 'win32' && process.platform !== 'linux') return undefined;
  const devWindowsIcon = isDev && process.platform === 'win32';
  const iconFileName = devWindowsIcon ? 'dev-icon.ico' : process.platform === 'linux' ? 'icon.png' : 'icon.ico';
  const iconPath = isDev
    ? path.join(__dirname, 'resources', 'icons', iconFileName)
    : path.join(process.resourcesPath, 'icons', iconFileName);
  return fs.existsSync(iconPath) ? iconPath : undefined;
};

const readWindowState = () => {
  const stateValue = readSettingsRoot().desktopWindowState;
  return stateValue && typeof stateValue === 'object' ? stateValue : null;
};

const clampWindowBoundsToVisibleWorkArea = (bounds, displayBounds = bounds) => {
  const width = Math.max(MIN_RESTORE_WINDOW_WIDTH, Math.round(Number(bounds?.width) || 0));
  const height = Math.max(MIN_RESTORE_WINDOW_HEIGHT, Math.round(Number(bounds?.height) || 0));
  const x = Math.round(Number(bounds?.x));
  const y = Math.round(Number(bounds?.y));

  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { width, height };
  }

  try {
    const display = screen.getDisplayMatching(displayBounds === bounds ? { x, y, width, height } : {
      x,
      y,
      width: Math.max(1, Math.round(Number(displayBounds.width) || 0)),
      height: Math.max(1, Math.round(Number(displayBounds.height) || 0)),
    }) || screen.getPrimaryDisplay();
    const workArea = display.workArea;
    const clampedWidth = Math.min(width, Math.max(MIN_WINDOW_WIDTH, workArea.width));
    const clampedHeight = Math.min(height, Math.max(MIN_WINDOW_HEIGHT, workArea.height));
    const maxX = workArea.x + workArea.width - clampedWidth;
    const maxY = workArea.y + workArea.height - clampedHeight;

    return {
      x: clampedWidth >= workArea.width ? workArea.x : Math.min(Math.max(x, workArea.x), maxX),
      y: clampedHeight >= workArea.height ? workArea.y : Math.min(Math.max(y, workArea.y), maxY),
      width: clampedWidth,
      height: clampedHeight,
    };
  } catch {
    return { x, y, width, height };
  }
};

let cachedMacosMajorVersion = null;

export const macosMajorVersion = () => {
  if (process.platform !== 'darwin') return 0;
  if (cachedMacosMajorVersion !== null) return cachedMacosMajorVersion;
  const raw = typeof process.getSystemVersion === 'function'
    ? process.getSystemVersion()
    : (spawnSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).stdout || '').trim();
  const [majorRaw, minorRaw] = raw.split('.');
  const major = Number.parseInt(majorRaw || '0', 10);
  const minor = Number.parseInt(minorRaw || '0', 10);
  cachedMacosMajorVersion = major === 10 ? minor : major;
  return cachedMacosMajorVersion;
};

let cachedMacTrafficLightPosition = null;

export const macTrafficLightPosition = () => {
  if (!cachedMacTrafficLightPosition) {
    cachedMacTrafficLightPosition = Object.freeze(macosMajorVersion() >= 26 ? { x: 14, y: 15 } : { x: 16, y: 17 });
  }
  return cachedMacTrafficLightPosition;
};

const SPLASH_DEFAULTS = { bgLight: '#fcfcfb', fgLight: '#161616', bgDark: '#151515', fgDark: '#f2f2f2' };

const readSplashColor = (settings, key, fallback) => {
  const owned = settings.desktopSplashColors && typeof settings.desktopSplashColors === 'object'
    ? settings.desktopSplashColors[key]
    : undefined;
  const legacy = settings[`splash${key.charAt(0).toUpperCase()}${key.slice(1)}`];
  const value = typeof owned === 'string' ? owned : legacy;
  return isSplashColor(value) ? value : fallback;
};

const buildStartupSplashHtml = () => {
  const settings = readSettingsRoot();
  const splashBgLight = readSplashColor(settings, 'bgLight', SPLASH_DEFAULTS.bgLight);
  const splashFgLight = readSplashColor(settings, 'fgLight', SPLASH_DEFAULTS.fgLight);
  const splashBgDark = readSplashColor(settings, 'bgDark', SPLASH_DEFAULTS.bgDark);
  const splashFgDark = readSplashColor(settings, 'fgDark', SPLASH_DEFAULTS.fgDark);

  return `<!doctype html>
  <html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      :root { color-scheme: light dark; }
      :root {
        --splash-background: ${splashBgLight};
        --splash-stroke: ${splashFgLight};
      }
      body {
        margin: 0;
        font-family: "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        display: grid;
        place-items: center;
        height: 100vh;
        background: var(--splash-background);
        color: var(--splash-stroke);
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --splash-background: ${splashBgDark};
          --splash-stroke: ${splashFgDark};
        }
      }
      .stack {
        display: grid;
        justify-items: center;
        /* The window is on screen in the theme colour before this document
           paints; the logo eases in over the same 0.3s the application's own
           splash takes to ease out. */
        animation: splash-logo-in 0.3s ease-out both;
      }
      @keyframes splash-logo-in {
        from { opacity: 0; }
        to { opacity: 1; }
      }
    </style>
  </head>
  <body>
    <div class="stack">
      <svg width="120" height="120" viewBox="-50 -50 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Pialo loading icon">
        <!-- brand:flat-logo:start --><image x="-50" y="-50" width="100" height="100" href="data:image/png;base64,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"/><!-- brand:flat-logo:end -->
      </svg>
    </div>
  </body>
  </html>`;
};


const resolveRestoredWindowBounds = (saved) => {
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') return null;
  if (savedWindowBoundsAreNormal(saved)) return clampWindowBoundsToVisibleWorkArea(saved);

  const fallback = { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };
  if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    fallback.x = saved.x;
    fallback.y = saved.y;
  }
  return clampWindowBoundsToVisibleWorkArea(fallback, saved);
};

export const resolveMainWindowBounds = () => {
  const saved = readWindowState();
  return {
    bounds: resolveRestoredWindowBounds(saved),
    maximized: saved?.maximized === true,
  };
};

export const resolveSplashBackgroundColor = (themeSource = nativeTheme.themeSource) => {
  const settings = readSettingsRoot();
  const dark = themeSource === 'dark' || (themeSource !== 'light' && nativeTheme.shouldUseDarkColors);
  return dark
    ? readSplashColor(settings, 'bgDark', SPLASH_DEFAULTS.bgDark)
    : readSplashColor(settings, 'bgLight', SPLASH_DEFAULTS.bgLight);
};

const resolvePreloadPath = () => (
  isDev ? path.join(__dirname, 'preload.mjs') : path.join(app.getAppPath(), 'preload.mjs')
);

const resolveDevUiOrigin = () => (
  isDev ? `http://127.0.0.1:${process.env.PIALO_HMR_UI_PORT || '5280'}` : ''
);

export const buildRendererAdditionalArguments = ({
  localOrigin = '',
  devUiOrigin = resolveDevUiOrigin(),
  apiBaseUrl = '',
  clientToken = '',
  requestHeaders = {},
  relayHostId = '',
  explicitRuntime = false,
  nativeFrame = usesLinuxNativeFrame(),
} = {}) => [
  `--pialo-local-origin=${localOrigin}`,
  `--pialo-dev-ui-origin=${devUiOrigin}`,
  `--pialo-api-base-url=${apiBaseUrl}`,
  `--pialo-client-token=${clientToken}`,
  `--pialo-runtime-headers=${JSON.stringify(requestHeaders)}`,
  `--pialo-home=${os.homedir() || ''}`,
  `--pialo-macos-major=${String(macosMajorVersion())}`,
  `--pialo-relay-host-id=${relayHostId}`,
  `--pialo-explicit-runtime=${explicitRuntime ? '1' : '0'}`,
  `--pialo-native-frame=${nativeFrame ? '1' : '0'}`,
];

const usesLinuxNativeFrame = () => (
  process.platform === 'linux' && readSettingsRoot().desktopLinuxNativeFrame === true
);

const usesFramelessChrome = () => (
  process.platform === 'win32' || (process.platform === 'linux' && !usesLinuxNativeFrame())
);

export const buildMainWindowOptions = ({ bounds, backgroundColor, additionalArguments }) => {
  const usesCustomTitleBar = process.platform === 'darwin' || usesFramelessChrome();
  const options = {
    title: 'Pialo',
    width: bounds?.width ?? DEFAULT_WINDOW_WIDTH,
    height: bounds?.height ?? DEFAULT_WINDOW_HEIGHT,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    icon: getWindowIconPath(),
    show: false,
    backgroundColor,
    frame: usesLinuxNativeFrame(),
    autoHideMenuBar: process.platform !== 'darwin',
    titleBarStyle: usesCustomTitleBar ? 'hidden' : 'default',
    titleBarOverlay: false,
    trafficLightPosition: process.platform === 'darwin' ? macTrafficLightPosition() : undefined,
    acceptFirstMouse: true,
    webPreferences: {
      additionalArguments,
      preload: resolvePreloadPath(),
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
  if (Number.isFinite(bounds?.x) && Number.isFinite(bounds?.y)) {
    options.x = bounds.x;
    options.y = bounds.y;
  }
  return options;
};

export const shouldUsePackagedUi = () => {
  if (process.env.PIALO_ELECTRON_LOAD_SERVER_UI === '1') return false;
  if (process.env.PIALO_ELECTRON_USE_BUNDLED_UI === '1') return true;
  return app.isPackaged;
};

const SPLASH_PATHNAME = '/__splash';
let packagedUiRequestHandler = null;
let packagedUiSchemeRegistered = false;

const registerPackagedUiScheme = () => {
  if (packagedUiSchemeRegistered) return;
  packagedUiSchemeRegistered = true;
  protocol.handle(UI_PROTOCOL, (request) => {
    if (new URL(request.url).pathname === SPLASH_PATHNAME) {
      return new Response(buildStartupSplashHtml(), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (!packagedUiRequestHandler) return new Response('', { status: 503 });
    return packagedUiRequestHandler(request);
  });
};

export const installPackagedUiRequestHandler = (handler) => {
  packagedUiRequestHandler = handler;
  registerPackagedUiScheme();
};

export const buildStartupSplashUrl = () => (
  shouldUsePackagedUi()
    ? `${UI_PROTOCOL}://app${SPLASH_PATHNAME}`
    : `data:text/html;charset=utf-8,${encodeURIComponent(buildStartupSplashHtml())}`
);

export const isStartupSplashUrl = (url) => url.startsWith('data:') || url.endsWith(SPLASH_PATHNAME);

const EARLY_WINDOW_SHOW_WAIT_MS = 500;
let pendingEarlyWindow = null;
let earlyWindowClosed = false;

export const wasEarlyWindowClosed = () => earlyWindowClosed;

export const createEarlyWindow = () => {
  nativeTheme.themeSource = readThemeSource();
  if (shouldUsePackagedUi()) registerPackagedUiScheme();
  const { bounds, maximized } = resolveMainWindowBounds();
  const browserWindow = new BrowserWindow(buildMainWindowOptions({
    bounds,
    backgroundColor: resolveSplashBackgroundColor(),
    additionalArguments: buildRendererAdditionalArguments(),
  }));
  recordEarlyStartupMark('electron.window.created');
  if (maximized) browserWindow.maximize();
  browserWindow.show();
  browserWindow.focus();
  let markShown;
  const early = {
    browserWindow,
    maximized,
    whenShown: new Promise((resolve) => {
      const timer = setTimeout(resolve, EARLY_WINDOW_SHOW_WAIT_MS);
      markShown = () => {
        clearTimeout(timer);
        resolve();
      };
    }),
  };
  browserWindow.once('ready-to-show', () => {
    recordEarlyStartupMark('electron.window.ready-to-show', { documentClass: 'splash' });
    markShown();
  });
  browserWindow.once('closed', () => {
    if (pendingEarlyWindow !== early) return;
    pendingEarlyWindow = null;
    earlyWindowClosed = true;
    app.quit();
  });
  recordEarlyStartupMark('electron.navigation.start', { documentClass: 'splash' });
  browserWindow.loadURL(buildStartupSplashUrl()).then(() => {
    recordEarlyStartupMark('electron.navigation.ready', { documentClass: 'splash' });
  }).catch(() => {
    // The main module navigates the window to the application as soon as the
    // backend resolves, which aborts a splash still loading.
  });
  pendingEarlyWindow = early;
  return early;
};

export const takeEarlyWindow = () => {
  const early = pendingEarlyWindow;
  pendingEarlyWindow = null;
  return early && !early.browserWindow.isDestroyed() ? early : null;
};

const deferredAppEvents = [];
const onEarlyOpenUrl = (event, url) => {
  event.preventDefault();
  deferredAppEvents.push({ type: 'open-url', url });
};
const onEarlySecondInstance = (_event, argv) => {
  deferredAppEvents.push({ type: 'second-instance', argv });
};

export const deferAppEventsUntilMainLoads = () => {
  app.on('open-url', onEarlyOpenUrl);
  app.on('second-instance', onEarlySecondInstance);
};

export const takeDeferredAppEvents = () => {
  app.off('open-url', onEarlyOpenUrl);
  app.off('second-instance', onEarlySecondInstance);
  return deferredAppEvents.splice(0);
};

const queryWindowsRegistryValue = (key, name, signal) => new Promise((resolve) => {
  execFile('reg.exe', ['query', key, '/v', name], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
    signal,
  }, (error, stdout) => {
    if (error) {
      resolve('');
      return;
    }
    const line = String(stdout || '')
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .find((entry) => entry.toLowerCase().startsWith(name.toLowerCase()));
    if (!line) {
      resolve('');
      return;
    }
    const match = line.match(/^\S+\s+REG_\S+\s+(.+)$/);
    resolve(match?.[1]?.trim() || '');
  });
});

const expandWindowsEnvRefs = (value) => String(value || '').replace(/%([^%]+)%/g, (_match, key) => process.env[key] || '');

const loadWindowsEnv = async (signal = shellEnvironmentAbort.signal) => {
  signal?.throwIfAborted();
  const [machinePath, userPath] = await Promise.all([
    queryWindowsRegistryValue('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'Path', signal),
    queryWindowsRegistryValue('HKCU\\Environment', 'Path', signal),
  ]);
  signal?.throwIfAborted();
  const homeDir = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  const commonPaths = [
    path.join(homeDir, '.bun', 'bin'),
    path.join(homeDir, '.local', 'bin'),
    path.join(localAppData, 'Programs', 'Microsoft VS Code', 'bin'),
    path.join(localAppData, 'Programs', 'Cursor', 'resources', 'app', 'bin'),
    path.join(appData, 'npm'),
  ];
  return {
    PATH: [machinePath, userPath, process.env.PATH, ...commonPaths]
      .map(expandWindowsEnvRefs)
      .filter(Boolean)
      .join(path.delimiter),
  };
};

export const shellEnvironmentAbort = new AbortController();
const loadShellEnv = createShellEnvironmentLoader({ loadWindowsEnv, signal: shellEnvironmentAbort.signal });

export const shellEnvironmentProbeDelaysWindow = process.platform === 'win32';

// external: #2588 Clear AppImage ARGV0 before shell discovery because zsh applies it to child argv[0].
export const startShellEnvironmentProbe = () => {
  clearAppImageArgv0FromProcessEnv();
  return loadShellEnv();
};
