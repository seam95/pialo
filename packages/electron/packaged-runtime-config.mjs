import { sanitizeRuntimeRequestHeaders } from './runtime-request-headers.mjs';
import { readTrimmedString, resolveHostEntryForRuntimeKey } from './notification-host-routing.mjs';

export const RUNTIME_CONFIG_SCRIPT_PATHNAME = '/__runtime-config.js';
const PACKAGED_UI_ORIGIN = 'pialo-ui://app';

export const RUNTIME_CONFIG_SCRIPT = '(function(){var read=window.__PIALO_READ_RUNTIME_CONFIG__;var c=read&&read();if(!c)return;if(window.__PIALO_WINDOW_RUNTIME__===undefined){window.__PIALO_WINDOW_RUNTIME__=c;}if(window.__PIALO_LOCAL_ORIGIN__===undefined){window.__PIALO_LOCAL_ORIGIN__=c.localOrigin;}if(window.__PIALO_API_BASE_URL__===undefined){window.__PIALO_API_BASE_URL__=c.apiBaseUrl;}if(window.__PIALO_CLIENT_TOKEN__===undefined&&c.clientToken){window.__PIALO_CLIENT_TOKEN__=c.clientToken;}if(window.__PIALO_RUNTIME_HEADERS__===undefined&&c.requestHeaders&&Object.keys(c.requestHeaders).length>0){window.__PIALO_RUNTIME_HEADERS__=c.requestHeaders;}}())';

export const windowCredentials = (config, defaults) => {
  const inherit = !config?.relayHostId && !config?.explicitRuntime
    && (config?.apiBaseUrl === undefined || config.apiBaseUrl === defaults.apiBaseUrl);
  const token = inherit && config?.clientToken === undefined ? defaults.clientToken : config?.clientToken;
  return {
    clientToken: typeof token === 'string' ? token : '',
    requestHeaders: sanitizeRuntimeRequestHeaders(config?.requestHeaders ?? (inherit ? defaults.requestHeaders : {})),
  };
};

export const injectRuntimeConfig = (html, { pending }) => {
  if (pending) {
    const tag = `<script src="${RUNTIME_CONFIG_SCRIPT_PATHNAME}"></script>`;
    return html.includes('</body>') ? html.replace('</body>', `${tag}</body>`) : `${html}${tag}`;
  }
  const tag = `<script>${RUNTIME_CONFIG_SCRIPT}</script>`;
  if (html.includes('<head>')) return html.replace('<head>', `<head>${tag}`);
  if (html.includes('</head>')) return html.replace('</head>', `${tag}</head>`);
  return `${tag}${html}`;
};

export const createRuntimeConfigGate = () => {
  let held = null;
  let release = null;
  return {
    hold() {
      if (held) return;
      held = new Promise((resolve) => {
        release = resolve;
      });
    },
    release() {
      release?.();
      held = null;
      release = null;
    },
    isHeld: () => held !== null,
    whenReleased: () => held ?? Promise.resolve(),
  };
};

const toOrigin = (value) => {
  if (!value) return '';
  try {
    return new URL(String(value)).origin;
  } catch {
    return '';
  }
};

export const isRuntimeConfigFrame = (frame, allowedOrigins = []) => {
  try {
    if (!frame || frame.parent !== null) return false;
    if (frame.origin === PACKAGED_UI_ORIGIN) return true;
    if (!frame.origin || frame.origin === 'null') return false;
    return allowedOrigins.some((candidate) => {
      const origin = toOrigin(candidate);
      return Boolean(origin) && origin === frame.origin;
    });
  } catch {
    return false;
  }
};

export const readPackagedWindowRuntimeConfig = (frame, senderWindow, state, windowConfig = senderWindow?.__ocRuntimeConfig) => {
  if (!isRuntimeConfigFrame(frame, [state?.localUiUrl, state?.localOrigin, state?.sidecarUrl])) return null;
  const relayHostId = windowConfig?.relayHostId || '';
  const localOrigins = [state.localOrigin, state.sidecarUrl].map(toOrigin);
  const devProxyPage = frame.origin !== PACKAGED_UI_ORIGIN && !localOrigins.includes(frame.origin);
  const apiBaseUrl = devProxyPage && windowConfig?.apiBaseUrl === ''
    ? ''
    : (windowConfig && windowConfig.apiBaseUrl !== undefined ? windowConfig.apiBaseUrl : (state.apiBaseUrl || state.sidecarUrl || ''));
  const withoutEndpoint = Boolean(relayHostId)
    || (devProxyPage && (!apiBaseUrl || localOrigins.includes(toOrigin(apiBaseUrl))));
  return {
    localOrigin: state.localOrigin || state.sidecarUrl || '',
    apiBaseUrl: withoutEndpoint ? '' : apiBaseUrl,
    clientToken: withoutEndpoint ? '' : (windowConfig ? (typeof windowConfig.clientToken === 'string' ? windowConfig.clientToken : '') : (state.clientToken || '')),
    requestHeaders: withoutEndpoint ? {} : sanitizeRuntimeRequestHeaders(windowConfig?.requestHeaders || {}),
    runtimeKey: windowConfig?.runtimeKey || '',
    explicitRuntime: windowConfig?.explicitRuntime === true,
    relayHostId,
  };
};

const httpAddress = (value) => {
  const trimmed = readTrimmedString(value);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : '';
  } catch {
    return '';
  }
};

const sameAddress = (left, right) => (left || '').replace(/\/+$/, '') === (right || '').replace(/\/+$/, '');

const resolveWindowHostRuntime = (browserWindow, context) => {
  const runtimeKey = readTrimmedString(browserWindow?.__ocRuntimeKey);
  if (!runtimeKey) return null;
  const host = resolveHostEntryForRuntimeKey(runtimeKey, context);
  if (!host) return null;
  if (host.id === 'local') {
    return { host, relayHostId: '', apiBaseUrl: httpAddress(host.url), runtimeKey };
  }
  const directUrl = httpAddress(host.apiUrl) || httpAddress(host.url);
  const relayHostId = host.relay && (browserWindow.__ocPrivateRelay !== false || !directUrl) ? host.id : '';
  const apiBaseUrl = relayHostId ? '' : directUrl;
  return { host, relayHostId, apiBaseUrl, runtimeKey };
};

const stayedOnCreationRuntime = (created, { relayHostId, apiBaseUrl, runtimeKey }) => {
  const createdRuntimeKey = created?.runtimeKey || (created?.relayHostId ? `host:${created.relayHostId}` : '');
  if (runtimeKey && createdRuntimeKey && runtimeKey !== createdRuntimeKey) return false;
  if (runtimeKey === 'local' && !created?.relayHostId && created?.apiBaseUrl === '') return true;
  return relayHostId
    ? relayHostId === created?.relayHostId
    : !created?.relayHostId && sameAddress(apiBaseUrl, created?.apiBaseUrl);
};

export const recordWindowRuntimeKey = (browserWindow, args, context) => {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  browserWindow.__ocRuntimeKey = readTrimmedString(args?.runtimeKey);
  browserWindow.__ocPrivateRelay = args?.privateRelay === true;
  const resolved = resolveWindowHostRuntime(browserWindow, context);
  if (resolved && !stayedOnCreationRuntime(browserWindow.__ocRuntimeConfig, resolved)) {
    browserWindow.__ocRuntimeSwitched = true;
  }
};

export const bootRuntimeForWindow = (browserWindow, context) => {
  const created = browserWindow?.__ocRuntimeConfig;
  const runtimeKey = readTrimmedString(browserWindow?.__ocRuntimeKey);
  const resolved = resolveWindowHostRuntime(browserWindow, context);
  if (!resolved) {
    if (runtimeKey.startsWith('host:') && (browserWindow?.__ocRuntimeSwitched || created?.runtimeKey === runtimeKey || created?.relayHostId === runtimeKey.slice('host:'.length))) {
      return { apiBaseUrl: '', clientToken: '', requestHeaders: {}, relayHostId: '', explicitRuntime: true, runtimeKey: '' };
    }
    return created;
  }
  const { host, relayHostId, apiBaseUrl } = resolved;
  if (stayedOnCreationRuntime(created, resolved)) {
    return browserWindow.__ocRuntimeSwitched
      ? { ...created, explicitRuntime: true, runtimeKey: runtimeKey || created?.runtimeKey || '' }
      : created;
  }
  return {
    apiBaseUrl,
    clientToken: relayHostId ? '' : (typeof host.clientToken === 'string' ? host.clientToken : ''),
    requestHeaders: relayHostId ? {} : sanitizeRuntimeRequestHeaders(host.requestHeaders || {}),
    relayHostId,
    explicitRuntime: true,
    runtimeKey,
  };
};
