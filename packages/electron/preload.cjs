const { contextBridge, ipcRenderer, webUtils } = require('electron');

const eventListeners = new Map();

const readArgValue = (name) => {
  const prefix = `${name}=`;
  const entry = process.argv.find((value) => typeof value === 'string' && value.startsWith(prefix));
  if (!entry) {
    return '';
  }
  return entry.slice(prefix.length);
};

const localOrigin = readArgValue('--pialo-local-origin');
const devUiOrigin = readArgValue('--pialo-dev-ui-origin');
const apiBaseUrl = readArgValue('--pialo-api-base-url');
const clientToken = readArgValue('--pialo-client-token');
const runtimeHeadersRaw = readArgValue('--pialo-runtime-headers');
const homeDirectory = readArgValue('--pialo-home');
const macosMajorRaw = readArgValue('--pialo-macos-major');
const macosMajor = Number.parseInt(macosMajorRaw, 10);
const nativeFrame = readArgValue('--pialo-native-frame') === '1';
const acrylic = readArgValue('--pialo-acrylic') === '1';
const initialTransparency = readArgValue('--pialo-window-transparency');
const hasBackdrop = initialTransparency === '0' || initialTransparency === '1';
let transparentWorkspace = initialTransparency === '1';

const currentOrigin = (() => {
  try {
    return typeof location !== 'undefined' ? location.origin : '';
  } catch {
    return '';
  }
})();
const isLocalPage = currentOrigin !== 'null'
  && (currentOrigin === 'pialo-ui://app'
  || (localOrigin && currentOrigin === localOrigin)
  || (devUiOrigin && currentOrigin === devUiOrigin));

if (localOrigin) {
  contextBridge.exposeInMainWorld('__PIALO_LOCAL_ORIGIN__', localOrigin);
}

if (apiBaseUrl) {
  contextBridge.exposeInMainWorld('__PIALO_API_BASE_URL__', apiBaseUrl);
}

if (clientToken && isLocalPage) {
  contextBridge.exposeInMainWorld('__PIALO_CLIENT_TOKEN__', clientToken);
}

if (isLocalPage) {
  contextBridge.exposeInMainWorld('__PIALO_READ_RUNTIME_CONFIG__', () => ipcRenderer.sendSync('pialo:read-runtime-config'));
}

const relayHostId = readArgValue('--pialo-relay-host-id');
if (relayHostId && isLocalPage) {
  contextBridge.exposeInMainWorld('__PIALO_RELAY_HOST_ID__', relayHostId);
}

if (readArgValue('--pialo-explicit-runtime') === '1') {
  contextBridge.exposeInMainWorld('__PIALO_EXPLICIT_RUNTIME__', true);
}

if (runtimeHeadersRaw && isLocalPage) {
  try {
    const runtimeHeaders = JSON.parse(runtimeHeadersRaw);
    if (runtimeHeaders && typeof runtimeHeaders === 'object' && Object.keys(runtimeHeaders).length > 0) {
      contextBridge.exposeInMainWorld('__PIALO_RUNTIME_HEADERS__', runtimeHeaders);
    }
  } catch {
  }
}

if (isLocalPage && homeDirectory) {
  contextBridge.exposeInMainWorld('__PIALO_HOME__', homeDirectory);
}

if (Number.isFinite(macosMajor) && macosMajor > 0) {
  contextBridge.exposeInMainWorld('__PIALO_MACOS_MAJOR__', macosMajor);
}

contextBridge.exposeInMainWorld('__PIALO_ELECTRON__', {
  runtime: 'electron',
  arch: process.arch,
  nativeFrame,
  ...(acrylic && { acrylic: true }),
  ...(hasBackdrop && { windowTransparency: () => transparentWorkspace }),
});

contextBridge.exposeInMainWorld('__PIALO_PLATFORM__', process.platform);

const isStartupSplash = (() => {
  try {
    return location.protocol === 'data:' || location.pathname === '/__splash';
  } catch {
    return false;
  }
})();
if (!isStartupSplash && ipcRenderer.sendSync('pialo:take-safe-start') === true) {
  contextBridge.exposeInMainWorld('__PIALO_SAFE_START__', true);
}


const addListener = (event, handler) => {
  const listeners = eventListeners.get(event) || new Set();
  listeners.add(handler);
  eventListeners.set(event, listeners);

  return () => {
    const current = eventListeners.get(event);
    if (!current) {
      return;
    }
    current.delete(handler);
    if (current.size === 0) {
      eventListeners.delete(event);
    }
  };
};

const dispatchNativeEvent = (event, detail) => {
  if (event === 'pialo:window-transparency' && (detail === true || detail === false)) {
    transparentWorkspace = detail;
  }
  const listeners = eventListeners.get(event);
  if (listeners) {
    for (const listener of listeners) {
      try {
        listener({ payload: detail });
      } catch (error) {
        console.error(`[electron:preload] listener failed for ${event}:`, error);
      }
    }
  }

  try {
    const domEvent = detail === undefined
      ? new Event(event)
      : new CustomEvent(event, { detail });
    window.dispatchEvent(domEvent);
  } catch (error) {
    console.error(`[electron:preload] failed to dispatch DOM event ${event}:`, error);
  }
};

ipcRenderer.on('pialo:emit', (_evt, payload) => {
  if (!payload || typeof payload !== 'object') {
    return;
  }

  const event = typeof payload.event === 'string' ? payload.event : '';
  if (!event) {
    return;
  }

  dispatchNativeEvent(event, payload.detail);
});

const desktopBridge = {
  invoke: (cmd, args) => ipcRenderer.invoke('pialo:invoke', cmd, args || {}),
  openDialog: (options) => ipcRenderer.invoke('pialo:dialog:open', options || {}),
  grantFileAccess: (filePath) => ipcRenderer.invoke('pialo:file:grant-existing', filePath),
  openExternal: (url) => ipcRenderer.invoke('pialo:invoke', 'desktop_open_external_url', { url }),
  listen: async (event, handler) => addListener(event, handler),
  pathForFile: (file) => webUtils.getPathForFile(file),
};

if (isLocalPage) {
  desktopBridge.revokeRendererDiagnostics = (payload) => ipcRenderer.sendSync('pialo:renderer-diagnostics:revoke', payload || {});
  desktopBridge.pickThemeFile = () => ipcRenderer.invoke('pialo:invoke', 'desktop_pick_theme_file', {});
  if (process.platform === 'linux') {
    desktopBridge.clipboard = {
      readSelection: () => ipcRenderer.invoke('pialo:invoke', 'desktop_clipboard_read_selection', {}),
      writeSelection: (text) => ipcRenderer.invoke('pialo:invoke', 'desktop_clipboard_write_selection', { text }),
    };
  }
}

contextBridge.exposeInMainWorld('__PIALO_DESKTOP__', desktopBridge);
