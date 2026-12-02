import { getActiveRelayTunnel } from '@/lib/relay/runtime-tunnel';
import { z } from 'zod';

type RuntimeAuthCredential =
  | { type: 'bearer'; token: string }
  | null;

type RuntimeAuthCredentialProvider = () => RuntimeAuthCredential | Promise<RuntimeAuthCredential>;

let credentialProvider: RuntimeAuthCredentialProvider = () => null;
let runtimeBearerToken = '';
let runtimeExtraHeaders: Record<string, string> = {};
let runtimeUrlAuthToken = '';
let runtimeUrlAuthTokenExpiresAt = 0;
let runtimeUrlAuthRefreshPromise: Promise<string> | null = null;
let localRuntimeUrlAuthToken = '';
let localRuntimeUrlAuthTokenExpiresAt = 0;
let localRuntimeUrlAuthOrigin = '';
let localRuntimeUrlAuthRefreshPromise: Promise<string> | null = null;
let localRuntimeUrlAuthRefreshOrigin = '';
let localRuntimeUrlAuthGeneration = 0;
let runtimeAuthGeneration = 0;

const URL_AUTH_REFRESH_SKEW_MS = 10_000;
const TUNNEL_SESSION_PROBE_TIMEOUT_MS = 1_500;

const tunnelSessionPayloadSchema = z.object({
  authenticated: z.boolean().optional(),
  scope: z.string().optional(),
});

const localUrlAuthPayloadSchema = z.object({
  token: z.string().optional(),
  expiresAt: z.number().optional(),
});

const resolveTunnelSessionProbeUrl = (targetOrBaseUrl: string | null | undefined): string => {
  const raw = typeof targetOrBaseUrl === 'string' ? targetOrBaseUrl.trim() : '';
  if (!raw) return buildAuthUrl(undefined, '/auth/session');
  try {
    const parsed = new URL(raw, window.location.href);
    if (parsed.pathname === '/auth/session' || parsed.pathname.endsWith('/auth/session')) {
      return parsed.toString();
    }
  } catch {
    return buildAuthUrl(raw, '/auth/session');
  }
  return buildAuthUrl(raw, '/auth/session');
};

export const hasSameOriginTunnelSession = async (apiBaseUrl?: string | null): Promise<boolean> => {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  if (!/^https?:$/.test(window.location?.protocol ?? '')) return false;
  if (getActiveRelayTunnel()) return false;
  if (Object.keys(getRuntimeExtraHeadersSync()).length > 0) return false;
  if (getRuntimeBearerTokenSync()) return false;
  const credential = await Promise.resolve(credentialProvider()).catch(() => null);
  if (credential?.type === 'bearer' && normalizeBearerToken(credential.token)) return false;

  const target = resolveTunnelSessionProbeUrl(apiBaseUrl);
  try {
    const resolvedOrigin = new URL(target, window.location.href).origin;
    if (resolvedOrigin !== window.location.origin) return false;
  } catch {
    return false;
  }

  const generation = runtimeAuthGeneration;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TUNNEL_SESSION_PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(target, {
      method: 'GET',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok || generation !== runtimeAuthGeneration) return false;
    const raw: unknown = await response.json().catch(() => null);
    if (generation !== runtimeAuthGeneration) return false;
    const parsed = tunnelSessionPayloadSchema.safeParse(raw);
    return parsed.success && parsed.data.authenticated === true && parsed.data.scope === 'tunnel';
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
};

type RuntimeExtraHeaders = Record<string, string>;

const isReservedRuntimeExtraHeaderName = (name: string): boolean => name.toLowerCase() === 'authorization';

const sanitizeRuntimeExtraHeaders = (headers: RuntimeExtraHeaders | null | undefined): RuntimeExtraHeaders => {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(headers || {})) {
    const name = key.trim();
    const headerValue = value.trim();
    if (name && headerValue && !isReservedRuntimeExtraHeaderName(name)) entries.push([name, headerValue]);
  }
  return Object.fromEntries(entries);
};

const runtimeExtraHeadersEqual = (left: Record<string, string>, right: Record<string, string>): boolean => {
  const leftEntries = Object.entries(left);
  if (leftEntries.length !== Object.keys(right).length) return false;
  return leftEntries.every(([key, value]) => right[key] === value);
};

const normalizeBearerToken = (token: string | null | undefined): string => {
  if (typeof token !== 'string') return '';
  return token.trim();
};

const readInjectedBearerToken = (): string => {
  if (typeof window === 'undefined') return '';
  // SAFETY: window hosts optional server-injected runtime globals in pre-rendered HTML.
  const injected = (window as typeof window & { __PIALO_CLIENT_TOKEN__?: string }).__PIALO_CLIENT_TOKEN__;
  return normalizeBearerToken(injected);
};

const readInjectedApiBaseUrl = (): string => {
  if (typeof window === 'undefined') return '';
  // SAFETY: window hosts optional server-injected runtime globals in pre-rendered HTML.
  const injected = (window as typeof window & { __PIALO_API_BASE_URL__?: string }).__PIALO_API_BASE_URL__;
  return typeof injected === 'string' ? injected.trim() : '';
};

const buildAuthUrl = (apiBaseUrl: string | null | undefined, path: string): string => {
  const base = typeof apiBaseUrl === 'string' && apiBaseUrl.trim()
    ? apiBaseUrl.trim()
    : readInjectedApiBaseUrl();
  if (!base) return path;
  try {
    return new URL(path, `${base.replace(/\/+$/, '')}/`).toString();
  } catch {
    return path;
  }
};

const normalizeOrigin = (value: string): string => {
  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
};

const clearLocalRuntimeUrlAuthToken = (): void => {
  localRuntimeUrlAuthToken = '';
  localRuntimeUrlAuthTokenExpiresAt = 0;
  localRuntimeUrlAuthOrigin = '';
  localRuntimeUrlAuthRefreshPromise = null;
  localRuntimeUrlAuthRefreshOrigin = '';
  localRuntimeUrlAuthGeneration += 1;
};

export const clearRuntimeUrlAuthToken = (): void => {
  runtimeUrlAuthToken = '';
  runtimeUrlAuthTokenExpiresAt = 0;
  clearLocalRuntimeUrlAuthToken();
};

const resetRuntimeAuthGeneration = (): void => {
  runtimeAuthGeneration += 1;
  runtimeUrlAuthRefreshPromise = null;
  clearRuntimeUrlAuthToken();
};

export const setRuntimeAuthCredentialProvider = (provider: RuntimeAuthCredentialProvider): void => {
  runtimeBearerToken = '';
  resetRuntimeAuthGeneration();
  credentialProvider = provider;
};

export const clearRuntimeAuthCredentialProvider = (): void => {
  runtimeBearerToken = '';
  resetRuntimeAuthGeneration();
  credentialProvider = () => null;
};

export const setRuntimeBearerToken = (token: string | null | undefined): void => {
  const normalized = normalizeBearerToken(token);
  runtimeBearerToken = normalized;
  resetRuntimeAuthGeneration();
  credentialProvider = () => normalized ? { type: 'bearer', token: normalized } : null;
};

export const setRuntimeExtraHeaders = (headers: Record<string, string> | null | undefined): void => {
  const next = sanitizeRuntimeExtraHeaders(headers);
  if (runtimeExtraHeadersEqual(runtimeExtraHeaders, next)) return;
  runtimeExtraHeaders = next;
  resetRuntimeAuthGeneration();
};

export const getRuntimeExtraHeadersSync = (): RuntimeExtraHeaders => {
  if (Object.keys(runtimeExtraHeaders).length > 0) return runtimeExtraHeaders;
  if (typeof window === 'undefined') return {};
  // SAFETY: window hosts optional server-injected runtime globals in pre-rendered HTML.
  const injected = (window as typeof window & { __PIALO_RUNTIME_HEADERS__?: RuntimeExtraHeaders }).__PIALO_RUNTIME_HEADERS__;
  return injected && typeof injected === 'object' ? sanitizeRuntimeExtraHeaders(injected) : {};
};

export const getRuntimeBearerTokenSync = (): string => runtimeBearerToken || readInjectedBearerToken();

export const setRuntimeUrlAuthToken = (token: string | null | undefined, expiresAt: number | null | undefined): void => {
  const normalized = normalizeBearerToken(token);
  if (!normalized || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) {
    clearRuntimeUrlAuthToken();
    return;
  }
  runtimeUrlAuthToken = normalized;
  runtimeUrlAuthTokenExpiresAt = expiresAt;
};

export const setLocalRuntimeUrlAuthToken = (
  token: string | null | undefined,
  expiresAt: number | null | undefined,
  localOrigin?: string | null,
): void => {
  const normalized = normalizeBearerToken(token);
  const origin = typeof localOrigin === 'string' ? normalizeOrigin(localOrigin) : '';
  if (!normalized || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || !origin) {
    clearLocalRuntimeUrlAuthToken();
    return;
  }
  localRuntimeUrlAuthToken = normalized;
  localRuntimeUrlAuthTokenExpiresAt = expiresAt;
  localRuntimeUrlAuthOrigin = origin;
};

const readValidRuntimeUrlAuthTokenSync = (): string => {
  if (!runtimeUrlAuthToken || runtimeUrlAuthTokenExpiresAt <= Date.now() + URL_AUTH_REFRESH_SKEW_MS) {
    clearRuntimeUrlAuthToken();
    return '';
  }
  return runtimeUrlAuthToken;
};

const readValidLocalRuntimeUrlAuthTokenSync = (localOrigin: string): string => {
  const origin = normalizeOrigin(localOrigin);
  if (!origin || localRuntimeUrlAuthOrigin !== origin) return '';
  if (!localRuntimeUrlAuthToken || localRuntimeUrlAuthTokenExpiresAt <= Date.now() + URL_AUTH_REFRESH_SKEW_MS) {
    localRuntimeUrlAuthToken = '';
    localRuntimeUrlAuthTokenExpiresAt = 0;
    localRuntimeUrlAuthOrigin = '';
    return '';
  }
  return localRuntimeUrlAuthToken;
};

export const getRuntimeUrlAuthTokenSync = (): string => {
  const token = readValidRuntimeUrlAuthTokenSync();
  if (!token && (getRuntimeBearerTokenSync() || typeof window !== 'undefined')) {
    void refreshRuntimeUrlAuthToken().catch(() => {});
  }
  return token;
};

export const getLocalRuntimeUrlAuthTokenSync = (localOrigin?: string | null): string => {
  const token = localOrigin ? readValidLocalRuntimeUrlAuthTokenSync(localOrigin) : '';
  if (!token && localOrigin && typeof window !== 'undefined') {
    void refreshLocalRuntimeUrlAuthToken(localOrigin).catch(() => {});
  }
  return token;
};

const getRuntimeAuthCredential = async (): Promise<RuntimeAuthCredential> => {
  const credential = await credentialProvider();
  const token = credential?.type === 'bearer'
    ? normalizeBearerToken(credential.token)
    : getRuntimeBearerTokenSync();
  return token ? { type: 'bearer', token } : null;
};

type MintedUrlAuthToken = { token: string; expiresAt: number };

const mintedUrlAuthTokenSchema = z.object({ token: z.string(), expiresAt: z.number(), expiresIn: z.number().optional() });

const postUrlAuthTokenMint = async (apiBaseUrl: string | null | undefined): Promise<MintedUrlAuthToken> => {
  const credential = await getRuntimeAuthCredential();
  const headers = new Headers();
  for (const [key, value] of Object.entries(getRuntimeExtraHeadersSync())) {
    headers.set(key, value);
  }
  if (credential?.type === 'bearer') {
    headers.set('Authorization', `Bearer ${credential.token}`);
  }
  const route = '/auth/url-token';
  const relay = getActiveRelayTunnel();
  const response = relay
    ? await relay.fetch(route, { method: 'POST', headers })
    : await fetch(buildAuthUrl(apiBaseUrl, route), {
        method: 'POST',
        headers,
        credentials: 'include',
      });
  if (!response.ok) {
    throw new Error(`Failed to mint runtime URL auth token (${response.status})`);
  }
  const parsed = mintedUrlAuthTokenSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return { token: '', expiresAt: 0 };
  const { token, expiresAt, expiresIn } = parsed.data;
  return { token: token.trim(), expiresAt: expiresIn === undefined ? expiresAt : Date.now() + expiresIn };
};

const mintRuntimeUrlAuthToken = (apiBaseUrl?: string | null): Promise<string> => {
  if (runtimeUrlAuthRefreshPromise) return runtimeUrlAuthRefreshPromise;
  const generation = runtimeAuthGeneration;

  const refreshPromise = (async () => {
    let minted: MintedUrlAuthToken;
    try {
      minted = await postUrlAuthTokenMint(apiBaseUrl);
    } catch (error) {
      if (generation === runtimeAuthGeneration) {
        clearRuntimeUrlAuthToken();
      }
      throw error;
    }
    if (generation !== runtimeAuthGeneration) {
      throw new Error('Runtime URL auth token response is stale');
    }
    setRuntimeUrlAuthToken(minted.token, minted.expiresAt);
    if (!runtimeUrlAuthToken) {
      throw new Error('Runtime URL auth token response was invalid');
    }
    return runtimeUrlAuthToken;
  })();
  const trackedPromise = refreshPromise.finally(() => {
    if (runtimeUrlAuthRefreshPromise === trackedPromise) {
      runtimeUrlAuthRefreshPromise = null;
    }
  });
  runtimeUrlAuthRefreshPromise = trackedPromise;

  return runtimeUrlAuthRefreshPromise;
};

const mintLocalRuntimeUrlAuthToken = (localOrigin: string): Promise<string> => {
  const origin = normalizeOrigin(localOrigin);
  if (!origin) return Promise.reject(new Error('Local runtime URL auth origin was invalid'));
  if (localRuntimeUrlAuthRefreshPromise && localRuntimeUrlAuthRefreshOrigin === origin) {
    return localRuntimeUrlAuthRefreshPromise;
  }
  const generation = localRuntimeUrlAuthGeneration;
  const refreshPromise = (async () => {
    const response = await fetch(buildAuthUrl(origin, '/auth/url-token'), {
      method: 'POST',
      credentials: 'include',
    });
    if (!response.ok) {
      if (generation === localRuntimeUrlAuthGeneration && origin === localRuntimeUrlAuthRefreshOrigin) {
        localRuntimeUrlAuthToken = '';
        localRuntimeUrlAuthTokenExpiresAt = 0;
        localRuntimeUrlAuthOrigin = '';
      }
      throw new Error(`Failed to mint local runtime URL auth token (${response.status})`);
    }
    const raw: unknown = await response.json().catch(() => null);
    const parsed = localUrlAuthPayloadSchema.safeParse(raw);
    const token = parsed.success && typeof parsed.data.token === 'string' ? parsed.data.token.trim() : '';
    const expiresAt = parsed.success && typeof parsed.data.expiresAt === 'number' ? parsed.data.expiresAt : 0;
    if (!token || !Number.isFinite(expiresAt)) {
      throw new Error('Local runtime URL auth token response was invalid');
    }
    if (generation !== localRuntimeUrlAuthGeneration || origin !== localRuntimeUrlAuthRefreshOrigin) {
      throw new Error('Local runtime URL auth token response is stale');
    }
    localRuntimeUrlAuthToken = token;
    localRuntimeUrlAuthTokenExpiresAt = expiresAt;
    localRuntimeUrlAuthOrigin = origin;
    return token;
  })();
  const trackedPromise = refreshPromise.finally(() => {
    if (localRuntimeUrlAuthRefreshPromise === trackedPromise) {
      localRuntimeUrlAuthRefreshPromise = null;
      localRuntimeUrlAuthRefreshOrigin = '';
    }
  });
  localRuntimeUrlAuthRefreshPromise = trackedPromise;
  localRuntimeUrlAuthRefreshOrigin = origin;
  return localRuntimeUrlAuthRefreshPromise;
};

export const refreshRuntimeUrlAuthToken = async (apiBaseUrl?: string | null): Promise<string> => {
  const existing = readValidRuntimeUrlAuthTokenSync();
  if (existing) return existing;
  return mintRuntimeUrlAuthToken(apiBaseUrl);
};

export const refreshLocalRuntimeUrlAuthToken = async (localOrigin: string): Promise<string> => {
  const origin = normalizeOrigin(localOrigin);
  if (!origin) throw new Error('Local runtime URL auth origin was invalid');
  const existing = readValidLocalRuntimeUrlAuthTokenSync(origin);
  if (existing) return existing;
  if (
    (localRuntimeUrlAuthOrigin && localRuntimeUrlAuthOrigin !== origin)
    || (localRuntimeUrlAuthRefreshOrigin && localRuntimeUrlAuthRefreshOrigin !== origin)
  ) {
    clearLocalRuntimeUrlAuthToken();
  }
  return mintLocalRuntimeUrlAuthToken(origin);
};

export const buildRuntimeAuthHeaders = async (headers?: HeadersInit): Promise<Headers> => {
  const next = new Headers(headers);
  for (const [key, value] of Object.entries(getRuntimeExtraHeadersSync())) {
    if (!next.has(key)) next.set(key, value);
  }
  if (next.has('Authorization')) {
    return next;
  }

  const credential = await getRuntimeAuthCredential();
  if (credential?.type === 'bearer') {
    next.set('Authorization', `Bearer ${credential.token}`);
  }
  return next;
};
