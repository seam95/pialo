
import { app, BrowserWindow, nativeTheme, protocol, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { macTrafficLightPosition, macosMajorVersion } from './macos-titlebar.mjs';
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

export { macosMajorVersion, macTrafficLightPosition };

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
  isDev ? path.join(__dirname, 'preload.cjs') : path.join(app.getAppPath(), 'preload.cjs')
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
      sandbox: true,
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
