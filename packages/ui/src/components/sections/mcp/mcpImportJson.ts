import type { WireJson } from '@pialo/contracts';

export interface McpJsonCandidate {
  name: string;
  config: Record<string, WireJson>;
  transport: 'stdio' | 'http';
  target: string;
  risk: Array<'credentials' | 'value-commands' | 'plain-http'>;
  disabled: boolean;
  needsName: boolean;
}

const CREDENTIAL_KEY = /(authorization|api[_-]?key|token|secret|password|credential)/i;
const ENV_VALUE = /^\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)$/;
const AUTH_ENV_VALUE = /^(?:Bearer|Basic|Token)\s+\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)$/i;
const AUTH_SCHEME = /^(?:Bearer|Basic|Token)\s+\S+/i;
const SERVER_TYPE = new Set(['local', 'stdio', 'remote', 'http', 'streamable-http']);

const isRecord = (value: WireJson): value is Record<string, WireJson> => (
  value !== null && Object.prototype.toString.call(value) === '[object Object]'
);

const isString = (value: WireJson): value is string => Object.prototype.toString.call(value) === '[object String]';

const isServerConfig = (value: Record<string, WireJson>): boolean => (
  isString(value.command) || Array.isArray(value.command) || isString(value.url)
);

const isEnvValue = (value: string): boolean => ENV_VALUE.test(value.trim()) || AUTH_ENV_VALUE.test(value.trim());

const isPlainSecret = (key: string, value: string): boolean => {
  const trimmed = value.trim();
  if (trimmed.length === 0 || isEnvValue(trimmed)) return false;
  return CREDENTIAL_KEY.test(key) || AUTH_SCHEME.test(trimmed);
};

export function hasProjectBlockedCredentials(config: Record<string, WireJson>): boolean {
  if (config.auth !== undefined) return true;
  const oauth = config.oauth;
  if (isRecord(oauth) && isString(oauth.clientSecret) && isPlainSecret('clientSecret', oauth.clientSecret)) {
    return true;
  }
  for (const key of ['env', 'headers'] as const) {
    const record = config[key];
    if (!isRecord(record)) continue;
    for (const [entryKey, value] of Object.entries(record)) {
      if (isString(value) && isPlainSecret(entryKey, value)) return true;
    }
  }
  return false;
}

function normalizeEntry(name: string, raw: Record<string, WireJson>): McpJsonCandidate {
  const config: Record<string, WireJson> = { ...raw };
  if (Array.isArray(raw.command)) {
    const parts = raw.command.filter(isString);
    config.command = parts[0] ?? '';
    if (parts.length > 1) config.args = parts.slice(1);
  }
  if (isRecord(raw.environment)) {
    config.env = raw.environment;
    delete config.environment;
  }
  if (isString(raw.type) && SERVER_TYPE.has(raw.type)) delete config.type;
  if (raw.disabled === true || raw.enabled === false) {
    config.enabled = false;
    delete config.disabled;
  }
  const risk: McpJsonCandidate['risk'] = [];
  const values: Array<[string, string]> = [];
  for (const key of ['env', 'headers'] as const) {
    const record = config[key];
    if (!isRecord(record)) continue;
    for (const [entryKey, value] of Object.entries(record)) {
      if (isString(value)) values.push([entryKey, value]);
    }
  }
  const oauth = config.oauth;
  if (isRecord(oauth) && isString(oauth.clientSecret)) values.push(['clientSecret', oauth.clientSecret]);
  if (values.some(([key, value]) => isPlainSecret(key, value))) risk.push('credentials');
  if (values.some(([, value]) => value.startsWith('!'))) risk.push('value-commands');
  if (isString(config.url) && /^http:\/\//i.test(config.url)) {
    try {
      const host = new URL(config.url).hostname;
      if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) risk.push('plain-http');
    } catch {
      risk.push('plain-http');
    }
  }
  const transport = isString(config.url) ? 'http' : 'stdio';
  const target = isString(config.url)
    ? config.url
    : [isString(config.command) ? config.command : '', ...(Array.isArray(config.args) ? config.args.filter(isString).slice(0, 4) : [])].filter(Boolean).join(' ');
  return {
    name,
    config,
    transport,
    target,
    risk,
    disabled: config.enabled === false,
    needsName: name.trim().length === 0,
  };
}

export function parseMcpJson(text: string): McpJsonCandidate[] {
  // SAFETY: The parsed value is narrowed by isRecord and isString before any field is read.
  const parsed = JSON.parse(text) as WireJson;
  if (!isRecord(parsed)) throw new Error('The JSON must contain an object');
  let entries: Record<string, WireJson> | null = null;
  for (const key of ['mcpServers', 'servers', 'mcp']) {
    const candidate = parsed[key];
    if (isRecord(candidate) && !isServerConfig(candidate)) {
      entries = candidate;
      break;
    }
  }
  if (entries === null && isServerConfig(parsed)) {
    const name = isString(parsed.name) ? parsed.name.trim() : '';
    const config: Record<string, WireJson> = { ...parsed };
    delete config.name;
    entries = { [name]: config };
  }
  if (entries === null) {
    const values = Object.values(parsed);
    if (values.length > 0 && values.every((value) => isRecord(value) && isServerConfig(value))) {
      entries = parsed;
    }
  }
  if (entries === null) throw new Error('No mcpServers object was found');
  const candidates: McpJsonCandidate[] = [];
  for (const [name, raw] of Object.entries(entries)) {
    if (!isRecord(raw)) continue;
    candidates.push(normalizeEntry(name, raw));
  }
  return candidates;
}

export function mcpJsonTextOf(configs: ReadonlyArray<{ name: string; config: WireJson }>, wrapped: boolean): string {
  if (!wrapped) return JSON.stringify(configs[0]?.config ?? {}, null, 2);
  const servers: Record<string, WireJson> = {};
  for (const entry of configs) servers[entry.name] = entry.config;
  return JSON.stringify({ mcpServers: servers }, null, 2);
}

export function formatMcpJsonText(text: string): string {
  return JSON.stringify(JSON.parse(text), null, 2);
}
