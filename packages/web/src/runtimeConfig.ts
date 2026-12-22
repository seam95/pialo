import { getRuntimeExtraHeadersSync, refreshLocalRuntimeUrlAuthToken, refreshRuntimeUrlAuthToken, setRuntimeAuthEndpoint, setRuntimeBearerToken, setRuntimeExtraHeaders } from '@pialo/ui/lib/runtime-auth';
import { installRuntimeFetchBridge } from '@pialo/ui/lib/runtime-fetch';
import { getRuntimeKey, initializeRuntimeEndpoint, subscribeRuntimeEndpointChanged } from '@pialo/ui/lib/runtime-switch';
import { warmDesktopHostStatuses } from '@pialo/ui/lib/desktopHostStatus';
import { restoreDesktopRelayRuntime } from '@pialo/ui/lib/desktopRelayRestore';
import { getInjectedBootOutcome } from '@pialo/ui/lib/desktopBoot';
import { configureRuntimeUrlResolver } from '@pialo/ui/lib/runtime-url';
import { piClient } from '@pialo/ui/lib/pi/client';
import { createWebAPIs } from './api';


const HOST_STATUS_WARMUP_DELAY_MS = 3_000;

const sameOrigin = (left: string, right: string): boolean => {
  if (!left || !right) return false;
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
};

declare global {
  interface Window {
    __PIALO_API_BASE_URL__?: string;
    __PIALO_CLIENT_TOKEN__?: string;
    __PIALO_RUNTIME_HEADERS__?: Record<string, string>;
    __PIALO_LOCAL_ORIGIN__?: string;
    __PIALO_RELAY_HOST_ID__?: string;
    __PIALO_EXPLICIT_RUNTIME__?: boolean;
    __PIALO_WINDOW_RUNTIME__?: Omit<RuntimeBootstrapConfig, 'runtimeHeaders'> & { requestHeaders?: Record<string, string> };
    __PIALO_READ_RUNTIME_CONFIG__?: () => (Omit<RuntimeBootstrapConfig, 'runtimeHeaders'> & { requestHeaders?: Record<string, string> }) | null;

    __PIALO_DESKTOP__?: {
      invoke?: (cmd: string, args?: Record<string, string | boolean>) => Promise<void>;
    };
  }
}

type RuntimeBootstrapConfig = {
  apiBaseUrl: string;
  clientToken: string;
  localOrigin: string;
  runtimeHeaders?: Record<string, string>;
  relayHostId: string;
  explicitRuntime: boolean;
  runtimeKey?: string;
};

const readWindowRuntimeSnapshot = () => {
  if (window.__PIALO_WINDOW_RUNTIME__) return window.__PIALO_WINDOW_RUNTIME__;
  const reader = window.__PIALO_READ_RUNTIME_CONFIG__;
  if (!reader) return null;
  try {
    const snapshot = reader();
    if (!snapshot) return null;
    window.__PIALO_WINDOW_RUNTIME__ = snapshot;
    return snapshot;
  } catch {
    return null;
  }
};

export const readRuntimeBootstrapConfig = (): RuntimeBootstrapConfig => {
  const packaged = readWindowRuntimeSnapshot();
  if (packaged) return { ...packaged, runtimeHeaders: packaged.requestHeaders };
  const readString = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

  return {
    apiBaseUrl: readString(window.__PIALO_API_BASE_URL__),
    clientToken: readString(window.__PIALO_CLIENT_TOKEN__),
    localOrigin: readString(window.__PIALO_LOCAL_ORIGIN__),
    runtimeHeaders: window.__PIALO_RUNTIME_HEADERS__,
    relayHostId: readString(window.__PIALO_RELAY_HOST_ID__),
    explicitRuntime: window.__PIALO_EXPLICIT_RUNTIME__ === true,
  };
};



let desktopRelayRestoreReady: Promise<void> = Promise.resolve();
export const getDesktopRelayRestoreReady = (): Promise<void> => desktopRelayRestoreReady;

export const createConfiguredWebAPIs = () => {
  const { apiBaseUrl, clientToken, localOrigin, runtimeHeaders, relayHostId, explicitRuntime, runtimeKey: bootstrapRuntimeKey } = readRuntimeBootstrapConfig();
  const bootOutcome = getInjectedBootOutcome();
  const desktopHostId = relayHostId || (bootOutcome?.target === 'remote' ? bootOutcome.hostId : '');
  const effectiveApiBaseUrl = relayHostId ? '' : apiBaseUrl;
  const isLocal = !relayHostId && Boolean(localOrigin) && (!apiBaseUrl || sameOrigin(apiBaseUrl, localOrigin));
  const resolvedRuntimeKey = bootstrapRuntimeKey || (isLocal ? 'local' : (desktopHostId ? `host:${desktopHostId}` : null));
  const urls = configureRuntimeUrlResolver({
    apiBaseUrl: relayHostId ? '' : (apiBaseUrl || undefined),
    realtimeBaseUrl: relayHostId ? '' : (apiBaseUrl || undefined),
  });
  initializeRuntimeEndpoint({
    apiBaseUrl: effectiveApiBaseUrl,
    runtimeKey: resolvedRuntimeKey,
  });

  const reportWindowRuntimeKey = (runtimeKey: string, privateRelay = false): void => {
    const key = runtimeKey.trim();
    const invoke = window.__PIALO_DESKTOP__?.invoke;
    if (!key || !invoke) return;
    void invoke('desktop_set_window_runtime_key', privateRelay ? { runtimeKey: key, privateRelay } : { runtimeKey: key }).catch(() => {});
  };
  reportWindowRuntimeKey(getRuntimeKey(), Boolean(relayHostId));
  subscribeRuntimeEndpointChanged((detail) => reportWindowRuntimeKey(detail.runtimeKey, detail.privateRelay));
  if (window.__PIALO_WINDOW_RUNTIME__ || relayHostId) {
    const authEndpoint: Parameters<typeof setRuntimeAuthEndpoint>[0] = {
      apiBaseUrl: effectiveApiBaseUrl,
      clientToken: relayHostId ? '' : clientToken,
      requestHeaders: relayHostId ? {} : runtimeHeaders,
      runtimeChanged: false,
    };
    if (relayHostId) authEndpoint.relayPending = true;
    setRuntimeAuthEndpoint(authEndpoint);
  } else {
    setRuntimeBearerToken(clientToken || null);
    setRuntimeExtraHeaders(runtimeHeaders || null);
  }

  if (!relayHostId) {
    piClient.reconnectToRuntimeBaseUrl();
    void refreshRuntimeUrlAuthToken(effectiveApiBaseUrl || undefined).catch(() => {});
    if (localOrigin && !sameOrigin(effectiveApiBaseUrl, localOrigin) && Object.keys(getRuntimeExtraHeadersSync()).length > 0) {
      void refreshLocalRuntimeUrlAuthToken(localOrigin).catch(() => {});
    }
  }
  installRuntimeFetchBridge();





  const restoreRelayRuntime = (): Promise<void> => {


    if (relayHostId) return restoreDesktopRelayRuntime(relayHostId, { reconnectActive: true });

    if (explicitRuntime) return Promise.resolve();

    return restoreDesktopRelayRuntime();
  };
  desktopRelayRestoreReady = Promise.race([
    restoreRelayRuntime().catch(() => {}),

    new Promise<void>((resolve) => { window.setTimeout(resolve, 10_000); }),
  ]).then(() => {


    piClient.reconnectToRuntimeBaseUrl();
  });




  void desktopRelayRestoreReady.then(() => {
    window.setTimeout(() => { void warmDesktopHostStatuses().catch(() => {}); }, HOST_STATUS_WARMUP_DELAY_MS);
  });
  return createWebAPIs({ urls });
};
