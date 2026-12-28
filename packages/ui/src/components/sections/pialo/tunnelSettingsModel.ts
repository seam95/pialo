export type TunnelState =
  | 'checking'
  | 'not-available'
  | 'idle'
  | 'starting'
  | 'active'
  | 'stopping'
  | 'error';

export type CachedTunnelState = 'idle' | 'active' | 'not-available';

export type TtlOption = { value: string; label: string; ms: number | null };
export type TunnelMode = 'quick' | 'managed-remote' | 'managed-local' | 'serve' | 'funnel';
export type ApiTunnelMode = TunnelMode;

export interface ManagedRemoteTunnelPreset {
  id: string;
  name: string;
  hostname: string;
}

export const TUNNEL_STATUS_CACHE_KEY = 'remote:tunnel-status';

export const BOOTSTRAP_TTL_OPTIONS: TtlOption[] = [
  { value: '180000', label: '3m', ms: 3 * 60 * 1000 },
  { value: '1800000', label: '30m', ms: 30 * 60 * 1000 },
  { value: '7200000', label: '2h', ms: 2 * 60 * 60 * 1000 },
  { value: '28800000', label: '8h', ms: 8 * 60 * 60 * 1000 },
  { value: '86400000', label: '24h', ms: 24 * 60 * 60 * 1000 },
];

export const SESSION_TTL_OPTIONS: TtlOption[] = [
  { value: '3600000', label: '1h', ms: 60 * 60 * 1000 },
  { value: '28800000', label: '8h', ms: 8 * 60 * 60 * 1000 },
  { value: '43200000', label: '12h', ms: 12 * 60 * 60 * 1000 },
  { value: '86400000', label: '24h', ms: 24 * 60 * 60 * 1000 },
  { value: '604800000', label: '1w', ms: 7 * 24 * 60 * 60 * 1000 },
  { value: '2592000000', label: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
];

export const MANAGED_REMOTE_TUNNEL_DOC_URL = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/';
export const MANAGED_LOCAL_TUNNEL_DOC_URL = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/';

export const TUNNEL_MODE_OPTIONS: Array<{ value: TunnelMode; labelKey: string; tooltipKey: string }> = [
  {
    value: 'quick',
    labelKey: 'settings.pialo.tunnel.option.mode.quick.label',
    tooltipKey: 'settings.pialo.tunnel.option.mode.quick.tooltip',
  },
  {
    value: 'managed-remote',
    labelKey: 'settings.pialo.tunnel.option.mode.managedRemote.label',
    tooltipKey: 'settings.pialo.tunnel.option.mode.managedRemote.tooltip',
  },
  {
    value: 'managed-local',
    labelKey: 'settings.pialo.tunnel.option.mode.managedLocal.label',
    tooltipKey: 'settings.pialo.tunnel.option.mode.managedLocal.tooltip',
  },
  {
    value: 'serve',
    labelKey: 'settings.pialo.tunnel.option.mode.serve.label',
    tooltipKey: 'settings.pialo.tunnel.option.mode.serve.tooltip',
  },
  {
    value: 'funnel',
    labelKey: 'settings.pialo.tunnel.option.mode.funnel.label',
    tooltipKey: 'settings.pialo.tunnel.option.mode.funnel.tooltip',
  },
];

export const FALLBACK_TUNNEL_MODES: TunnelMode[] = ['quick', 'managed-remote', 'managed-local'];

export const BADGE_TONE_CLASSES = {
  warning: {
    badge: 'border-[var(--status-warning-border)] bg-[var(--status-warning-background)] text-[var(--status-warning)]',
    dot: 'text-[var(--status-warning)]',
  },
  info: {
    badge: 'border-[var(--status-info-border)] bg-[var(--status-info-background)] text-[var(--status-info)]',
    dot: 'text-[var(--status-info)]',
  },
  success: {
    badge: 'border-[var(--status-success-border)] bg-[var(--status-success-background)] text-[var(--status-success)]',
    dot: 'text-[var(--status-success)]',
  },
};

export const SESSION_BADGES = {
  quick: { labelKey: 'settings.pialo.tunnel.badge.quick', tone: 'warning' },
  'managed-remote': { labelKey: 'settings.pialo.tunnel.badge.remote', tone: 'info' },
  'managed-local': { labelKey: 'settings.pialo.tunnel.badge.local', tone: 'success' },
  serve: { labelKey: 'settings.pialo.tunnel.badge.serve', tone: 'success' },
  funnel: { labelKey: 'settings.pialo.tunnel.badge.funnel', tone: 'warning' },
} as const satisfies Record<TunnelMode, { labelKey: string; tone: keyof typeof BADGE_TONE_CLASSES }>;

export const isTunnelMode = (value: string): value is TunnelMode => TUNNEL_MODE_OPTIONS.some((option) => option.value === value);

export const isCachedTunnelState = (value: TunnelState): value is CachedTunnelState => (
  value === 'idle' || value === 'active' || value === 'not-available'
);

const MANAGED_LOCAL_CONFIG_ALLOWED_EXTENSIONS = ['.yml', '.yaml', '.json'];
export const MANAGED_LOCAL_CONFIG_EXTENSION_ERROR_KEY = 'settings.pialo.tunnel.error.invalidConfigExtension';

export const hasAllowedManagedLocalConfigExtension = (filePath: string): boolean => {
  const normalized = filePath.trim().toLowerCase();
  return MANAGED_LOCAL_CONFIG_ALLOWED_EXTENSIONS.some((extension) => normalized.endsWith(extension));
};

export interface TunnelInfo {
  url: string;
  connectUrl: string | null;
  bootstrapExpiresAt: number | null;
}

export interface TunnelSessionRecord {
  sessionId: string;
  mode: TunnelMode | null;
  status: 'active' | 'inactive';
  inactiveReason?: string | null;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  publicUrl?: string | null;
}

export interface TunnelStatusResponse {
  active: boolean;
  enterpriseMode?: boolean;
  url: string | null;
  mode?: ApiTunnelMode;
  hasManagedRemoteTunnelToken?: boolean;
  managedRemoteTunnelHostname?: string | null;
  hasBootstrapToken?: boolean;
  bootstrapExpiresAt?: number | null;
  managedRemoteTunnelTokenPresetIds?: string[];
  managedRemoteTunnelPresets?: ManagedRemoteTunnelPreset[];
  activeTunnelMode?: ApiTunnelMode | null;
  providerMetadata?: {
    configPath?: string | null;
    resolvedHostname?: string | null;
  };
  activeSessions?: TunnelSessionRecord[];
  localPort?: number;
  policy?: string;
  ttlConfig?: {
    bootstrapTtlMs?: number | null;
    sessionTtlMs?: number;
  };
}

export interface TunnelStartResponse {
  ok?: boolean;
  error?: string;
  url?: string;
  connectUrl?: string | null;
  bootstrapExpiresAt?: number | null;
  activeTunnelMode?: ApiTunnelMode | null;
  mode?: ApiTunnelMode;
  activeSessions?: TunnelSessionRecord[];
  managedRemoteTunnelTokenPresetIds?: string[];
  localPort?: number;
  replacedTunnel?: boolean;
  revokedBootstrapCount?: number;
  invalidatedSessionCount?: number;
  approvalUrl?: string;
}

interface TunnelProviderModeDescriptor {
  key: TunnelMode;
  label: string;
  httpsPorts?: number[];
}

export interface TunnelProviderCapability {
  provider: string;
  modes?: TunnelProviderModeDescriptor[];
}

export interface TunnelCheckResponse {
  available?: boolean;
  provider?: string | null;
  version?: string | null;
  dependency?: string | null;
  installCommand?: string | null;
  platform?: string | null;
}

export interface TunnelDependencyInstallInfo {
  provider: string;
  dependency: string;
  installCommand: string;
}

export interface CachedTunnelSnapshot {
  state: CachedTunnelState;
  enterpriseLocked: boolean;
  tunnelInfo: TunnelInfo | null;
  activeTunnelMode: TunnelMode | null;
  tunnelProvider: string;
  dependencyInstallInfo: TunnelDependencyInstallInfo;
  providerCapabilities: TunnelProviderCapability[];
  tunnelMode: TunnelMode;
  httpsPort: number | null;
  managedLocalConfigPath: string | null;
  managedRemoteTunnelPresets: ManagedRemoteTunnelPreset[];
  selectedPresetId: string;
  savedTokenPresetIds: string[];
  bootstrapTtlMs: number | null;
  sessionTtlMs: number;
  sessionRecords: TunnelSessionRecord[];
  localPort: number | null;
}

const getProviderDependencyName = (provider: string): string => {
  if (provider === 'ngrok' || provider === 'tailscale') {
    return provider;
  }
  return 'cloudflared';
};

const getClientInstallPlatform = (): string => {
  if (typeof window !== 'undefined' && typeof window.__PIALO_PLATFORM__ === 'string') {
    const platform = window.__PIALO_PLATFORM__;
    if (platform === 'win32' || platform === 'darwin' || platform === 'linux') {
      return platform;
    }
  }

  const browserPlatform = typeof navigator !== 'undefined'
    ? `${navigator.platform || ''} ${navigator.userAgent || ''}`.toLowerCase()
    : '';
  if (browserPlatform.includes('win')) {
    return 'win32';
  }
  if (browserPlatform.includes('mac')) {
    return 'darwin';
  }
  return 'linux';
};

const getFallbackInstallCommand = (provider: string, platform = getClientInstallPlatform()): string => {
  if (provider === 'ngrok') {
    if (platform === 'win32') {
      return 'winget install ngrok -s msstore';
    }
    if (platform === 'darwin') {
      return 'brew install ngrok';
    }
    return 'https://ngrok.com/download';
  }

  if (provider === 'tailscale') {
    return 'https://tailscale.com/download';
  }

  if (platform === 'win32') {
    return 'winget install --id Cloudflare.cloudflared';
  }
  if (platform === 'darwin') {
    return 'brew install cloudflared';
  }
  return 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/';
};

export const createTunnelDependencyInstallInfo = (
  provider: string,
  checkData?: TunnelCheckResponse,
): TunnelDependencyInstallInfo => {
  const responseProvider = typeof checkData?.provider === 'string' && checkData.provider.trim().length > 0
    ? checkData.provider.trim().toLowerCase()
    : provider;
  const dependency = typeof checkData?.dependency === 'string' && checkData.dependency.trim().length > 0
    ? checkData.dependency.trim()
    : getProviderDependencyName(responseProvider);
  const platform = typeof checkData?.platform === 'string' && checkData.platform.trim().length > 0
    ? checkData.platform.trim()
    : getClientInstallPlatform();
  const installCommand = typeof checkData?.installCommand === 'string' && checkData.installCommand.trim().length > 0
    ? checkData.installCommand.trim()
    : getFallbackInstallCommand(responseProvider, platform);

  return {
    provider: responseProvider,
    dependency,
    installCommand,
  };
};

export const getProviderLabel = (provider: string): string => {
  if (provider === 'cloudflare') {
    return 'Cloudflare';
  }
  if (provider === 'ngrok') {
    return 'Ngrok';
  }
  if (provider === 'tailscale') {
    return 'Tailscale';
  }
  return provider;
};

export const httpsPortOfUrl = (url: string | undefined): number | null => {
  try {
    return url ? Number(new URL(url).port || 443) : null;
  } catch {
    return null;
  }
};

export const toUiTunnelMode = (mode: string | null | undefined): TunnelMode => (mode && isTunnelMode(mode) ? mode : 'quick');

export const ttlOptionValue = (options: TtlOption[], ttlMs: number | null, fallback: string) => {
  const matched = options.find((entry) => entry.ms === ttlMs);
  return matched?.value || fallback;
};

export const ttlOptionLabel = (options: TtlOption[], ttlMs: number | null, fallback: string) => {
  const value = ttlOptionValue(options, ttlMs, fallback);
  return options.find((entry) => entry.value === value)?.label || value;
};

export const formatRemaining = (remainingMs: number): string => {
  const safeMs = Math.max(0, remainingMs);
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
};

export const normalizePresetHostname = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  try {
    const parsed = trimmed.includes('://') ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return parsed.hostname.trim().toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
};

export const sanitizePresets = (value: unknown): ManagedRemoteTunnelPreset[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  const seenIds = new Set<string>();
  const seenHosts = new Set<string>();
  const result: ManagedRemoteTunnelPreset[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const candidate = entry as Record<string, unknown>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const hostname = normalizePresetHostname(typeof candidate.hostname === 'string' ? candidate.hostname : '');
    if (!id || !name || !hostname) {
      continue;
    }
    if (seenIds.has(id) || seenHosts.has(hostname)) {
      continue;
    }
    seenIds.add(id);
    seenHosts.add(hostname);
    result.push({ id, name, hostname });
  }

  return result;
};

export const createPresetId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};
