import { readInjectedRuntimeApiBaseUrl, refreshRuntimeUrlAuthToken, setRuntimeAuthEndpoint } from '@/lib/runtime-auth';
import { reportDesktopRendererDiagnosticsTarget, revokeDesktopRendererDiagnostics } from '@/lib/desktopDiagnosticsBridge';
import { configureRuntimeUrlResolver } from '@/lib/runtime-url';
import {
  activateRelayTunnel,
  deactivateRelayTunnel,
  isRelayModeActive,
  type RelayRuntimeDescriptor,
} from '@/lib/relay/runtime-tunnel';

export type RuntimeEndpointChangedDetail = {
  apiBaseUrl: string;
  previousApiBaseUrl: string;
  runtimeKey: string;
  previousRuntimeKey: string;
  privateRelay: boolean;
};

const RUNTIME_ENDPOINT_CHANGED_EVENT = 'pialo:runtime-endpoint-changed';
const RUNTIME_ENDPOINT_WILL_CHANGE_EVENT = 'pialo:runtime-endpoint-will-change';

let activeApiBaseUrl = '';
let activeRuntimeKey = '';
let instanceGeneration = 0;
let endpointGeneration = 0;
let activeSshForwarded: boolean | null = null;

const setWindowRuntimeValue = <K extends '__PIALO_API_BASE_URL__' | '__PIALO_CLIENT_TOKEN__' | '__PIALO_RUNTIME_HEADERS__'>(
  runtimeWindow: typeof window & {
    __PIALO_API_BASE_URL__?: string;
    __PIALO_CLIENT_TOKEN__?: string;
    __PIALO_RUNTIME_HEADERS__?: Record<string, string>;
  },
  key: K,
  value: (typeof runtimeWindow)[K],
): void => {
  try {
    runtimeWindow[key] = value;
  } catch {
    // Electron preload exposes some initial globals through contextBridge, which
    // makes them read-only. Runtime switching must still update in-memory state.
  }
};

const normalizeRuntimeUrlKey = (value: string): string => {
  try {
    const url = new URL(value);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return `url:${url.toString().replace(/\/+$/, '')}`;
  } catch {
    return `url:${value.trim().replace(/\/+$/, '') || 'default'}`;
  }
};

const MOBILE_DISCONNECTED_RUNTIME_KEY = 'mobile-disconnected';
const UNINITIALIZED_RUNTIME_KEY = 'url:default';

export const isTransientRuntimeKey = (runtimeKey: string): boolean =>
  runtimeKey === ''
  || runtimeKey === MOBILE_DISCONNECTED_RUNTIME_KEY
  || runtimeKey === UNINITIALIZED_RUNTIME_KEY;

const readInjectedApiBaseUrl = (): string => readInjectedRuntimeApiBaseUrl();

const readInjectedLocalOrigin = (): string => {
  if (typeof window === 'undefined') return '';
  const injected = (window as typeof window & { __PIALO_LOCAL_ORIGIN__?: string }).__PIALO_LOCAL_ORIGIN__;
  return typeof injected === 'string' ? injected.trim() : '';
};

const sameOrigin = (left: string, right: string): boolean => {
  if (!left || !right) return false;
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
};

export const getRuntimeApiBaseUrl = (): string => (activeApiBaseUrl || activeRuntimeKey ? activeApiBaseUrl : readInjectedApiBaseUrl());

export const isSshForwardedRuntime = (): boolean => {
  if (activeSshForwarded !== null) return activeSshForwarded;
  const apiBaseUrl = getRuntimeApiBaseUrl();
  return Boolean(apiBaseUrl && apiBaseUrl === globalThis.window?.__PIALO_SSH_FORWARD_API_URL__);
};

let cachedRuntimeKey = '';
let cachedActiveApiBaseUrl: string | null = null;
let cachedRawApiBaseUrl: string | undefined;
let cachedRawLocalOrigin: string | undefined;

const readRawRuntimeGlobal = (key: '__PIALO_API_BASE_URL__' | '__PIALO_LOCAL_ORIGIN__'): string | undefined => {
  if (typeof window === 'undefined') return undefined;
  const value = (window as typeof window & {
    __PIALO_API_BASE_URL__?: string;
    __PIALO_LOCAL_ORIGIN__?: string;
  })[key];
  return typeof value === 'string' ? value : undefined;
};

export const getRuntimeKey = (): string => {
  if (activeRuntimeKey) return activeRuntimeKey;

  const rawApiBaseUrl = readRawRuntimeGlobal('__PIALO_API_BASE_URL__');
  const rawLocalOrigin = readRawRuntimeGlobal('__PIALO_LOCAL_ORIGIN__');
  if (
    cachedActiveApiBaseUrl === activeApiBaseUrl
    && cachedRawApiBaseUrl === rawApiBaseUrl
    && cachedRawLocalOrigin === rawLocalOrigin
  ) {
    return cachedRuntimeKey;
  }

  const apiBaseUrl = getRuntimeApiBaseUrl();
  cachedRuntimeKey = sameOrigin(apiBaseUrl, readInjectedLocalOrigin())
    ? 'local'
    : normalizeRuntimeUrlKey(apiBaseUrl);
  cachedActiveApiBaseUrl = activeApiBaseUrl;
  cachedRawApiBaseUrl = rawApiBaseUrl;
  cachedRawLocalOrigin = rawLocalOrigin;
  return cachedRuntimeKey;
};

export const captureRuntimeInstance = (): (() => boolean) => {
  const generation = instanceGeneration;
  const runtimeKey = getRuntimeKey();
  return () => generation === instanceGeneration && runtimeKey === getRuntimeKey();
};

export const getRuntimeEndpointGeneration = (): number => endpointGeneration;

export const initializeRuntimeEndpoint = (options: { apiBaseUrl?: string | null; runtimeKey?: string | null } = {}): void => {
  if (activeApiBaseUrl || activeRuntimeKey) {
    return;
  }

  const explicitRuntimeKey = options.runtimeKey?.trim() || '';
  const hasExplicitEmptyBase = options.apiBaseUrl === '' && Boolean(explicitRuntimeKey);
  const apiBaseUrl = hasExplicitEmptyBase ? '' : (options.apiBaseUrl?.trim() || readInjectedApiBaseUrl());
  const pageOrigin = globalThis.window?.location?.origin ?? '';
  const sameOriginBaseUrl = /^https?:\/\//.test(pageOrigin) ? pageOrigin : '';
  if (!apiBaseUrl && !sameOriginBaseUrl && !explicitRuntimeKey) {
    return;
  }

  const localOrigin = readInjectedLocalOrigin();
  const isLocal = localOrigin && (!apiBaseUrl || sameOrigin(apiBaseUrl, localOrigin));
  activeApiBaseUrl = apiBaseUrl;
  activeRuntimeKey = explicitRuntimeKey || (isLocal ? 'local' : normalizeRuntimeUrlKey(apiBaseUrl || sameOriginBaseUrl));
  reportDesktopRendererDiagnosticsTarget(activeRuntimeKey);
};

export const switchRuntimeEndpoint = (options: { apiBaseUrl: string; clientToken?: string | null; runtimeKey?: string | null; requestHeaders?: Record<string, string> | null; relay?: RelayRuntimeDescriptor | null; keepRelay?: boolean; sshForwarded?: boolean }): void => {
  const apiBaseUrl = options.apiBaseUrl.trim();
  const previousApiBaseUrl = getRuntimeApiBaseUrl();
  const previousRuntimeKey = getRuntimeKey();
  const runtimeKey = options.runtimeKey?.trim() || normalizeRuntimeUrlKey(apiBaseUrl);
  const sameEndpoint = apiBaseUrl === previousApiBaseUrl && runtimeKey === previousRuntimeKey;
  const sshForwarded = options.sshForwarded ?? (sameEndpoint && isSshForwardedRuntime());
  const keepRelay = options.keepRelay === true && !options.relay && sameEndpoint && isRelayModeActive();
  const privateRelay = Boolean(options.relay) || keepRelay;
  const detail = { apiBaseUrl, previousApiBaseUrl, runtimeKey, previousRuntimeKey, privateRelay };
  revokeDesktopRendererDiagnostics(runtimeKey, apiBaseUrl);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<RuntimeEndpointChangedDetail>(RUNTIME_ENDPOINT_WILL_CHANGE_EVENT, { detail }));
  }
  activeApiBaseUrl = apiBaseUrl;
  activeRuntimeKey = runtimeKey;
  if (runtimeKey !== previousRuntimeKey) instanceGeneration += 1;
  if (runtimeKey !== previousRuntimeKey || apiBaseUrl !== previousApiBaseUrl) endpointGeneration += 1;
  activeSshForwarded = sshForwarded;
  if (typeof window !== 'undefined') {
    const runtimeWindow = window as typeof window & {
      __PIALO_API_BASE_URL__?: string;
      __PIALO_CLIENT_TOKEN__?: string;
      __PIALO_RUNTIME_HEADERS__?: Record<string, string>;
    };
    setWindowRuntimeValue(runtimeWindow, '__PIALO_API_BASE_URL__', apiBaseUrl);
    setWindowRuntimeValue(runtimeWindow, '__PIALO_CLIENT_TOKEN__', options.clientToken || undefined);
    setWindowRuntimeValue(runtimeWindow, '__PIALO_RUNTIME_HEADERS__', options.requestHeaders || undefined);
  }
  configureRuntimeUrlResolver({ apiBaseUrl, realtimeBaseUrl: apiBaseUrl });
  const relayPending = !options.relay && !keepRelay && !apiBaseUrl && runtimeKey.startsWith('host:');
  setRuntimeAuthEndpoint({
    apiBaseUrl,
    clientToken: options.clientToken,
    requestHeaders: options.requestHeaders,
    relayPending,
  });
  if (options.relay) {
    activateRelayTunnel(options.relay);
  } else if (!keepRelay) {
    deactivateRelayTunnel();
  }
  void refreshRuntimeUrlAuthToken().catch(() => {});
  reportDesktopRendererDiagnosticsTarget(runtimeKey, privateRelay);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<RuntimeEndpointChangedDetail>(RUNTIME_ENDPOINT_CHANGED_EVENT, {
      detail,
    }));
  }
};

export const subscribeRuntimeEndpointWillChange = (callback: (detail: RuntimeEndpointChangedDetail) => void): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => {
    callback((event as CustomEvent<RuntimeEndpointChangedDetail>).detail);
  };
  window.addEventListener(RUNTIME_ENDPOINT_WILL_CHANGE_EVENT, listener);
  return () => window.removeEventListener(RUNTIME_ENDPOINT_WILL_CHANGE_EVENT, listener);
};

export const subscribeRuntimeEndpointChanged = (callback: (detail: RuntimeEndpointChangedDetail) => void): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => {
    callback((event as CustomEvent<RuntimeEndpointChangedDetail>).detail);
  };
  window.addEventListener(RUNTIME_ENDPOINT_CHANGED_EVENT, listener);
  return () => window.removeEventListener(RUNTIME_ENDPOINT_CHANGED_EVENT, listener);
};
