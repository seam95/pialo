import fs from 'node:fs';
import path from 'node:path';

import type { ServerCapabilities, Tool } from '@earendil-works/pi-mcp';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { isNumber, isRecord, isString } from '../shared/object-guards.js';
import { errorMessageOf } from './errors.js';

export const MCP_CATALOG_CACHE_FILE = 'mcp-catalog-cache.json';

const CACHE_VERSION = 1;
const DEFAULT_LOCAL_TTL_MS = 60 * 60_000;
const DEFAULT_PACKAGE_TTL_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_MAX_ENTRIES = 256;
const DEFAULT_TOUCH_FLUSH_INTERVAL_MS = 5 * 60_000;
const CAPABILITY_OBJECT_KEYS = ['experimental', 'logging', 'completions', 'prompts', 'resources', 'tools'] as const;

export interface CachedMcpCatalogEntry {
  key: string;
  serverName: string;
  directory: string;
  configFingerprint: string;
  protocolVersion: string;
  serverInfo: { name: string; version: string };
  capabilities: ServerCapabilities;
  instructions?: string;
  tools: Tool[];
  cachedAt: number;
  lastVerifiedAt: number;
  lastUsedAt: number;
}

export type McpCatalogTtlClass = 'local' | 'package';

export interface McpCatalogCache {
  get: (key: string, ttlClass: McpCatalogTtlClass) => CachedMcpCatalogEntry | null;
  set: (entry: CachedMcpCatalogEntry) => void;
  invalidateServer: (serverName: string) => number;
  invalidateDirectory: (directory: string) => number;
  invalidateAll: () => number;
  delete: (key: string) => boolean;
}

function isServerCapabilities(value: unknown): value is ServerCapabilities {
  if (!isRecord(value)) return false;
  if (value.extensions !== undefined && !(isRecord(value.extensions) && Object.values(value.extensions).every(isRecord))) {
    return false;
  }
  return CAPABILITY_OBJECT_KEYS.every((key) => value[key] === undefined || isRecord(value[key]));
}

function isTool(value: unknown): value is Tool {
  return isRecord(value)
    && isString(value.name)
    && isRecord(value.inputSchema)
    && (value.title === undefined || isString(value.title))
    && (value.description === undefined || isString(value.description))
    && (value.outputSchema === undefined || isRecord(value.outputSchema))
    && (value.annotations === undefined || isRecord(value.annotations))
    && (value.execution === undefined || isRecord(value.execution))
    && (value._meta === undefined || isRecord(value._meta));
}

function isCachedEntry(value: unknown): value is CachedMcpCatalogEntry {
  return isRecord(value)
    && isString(value.key)
    && isString(value.serverName)
    && isString(value.directory)
    && isString(value.configFingerprint)
    && isString(value.protocolVersion)
    && isRecord(value.serverInfo)
    && isString(value.serverInfo.name)
    && isString(value.serverInfo.version)
    && isServerCapabilities(value.capabilities)
    && (value.instructions === undefined || isString(value.instructions))
    && Array.isArray(value.tools)
    && value.tools.every(isTool)
    && isNumber(value.cachedAt)
    && isNumber(value.lastVerifiedAt)
    && isNumber(value.lastUsedAt);
}

function toStoredEntry(entry: CachedMcpCatalogEntry): CachedMcpCatalogEntry {
  const stored: CachedMcpCatalogEntry = {
    key: entry.key,
    serverName: entry.serverName,
    directory: entry.directory,
    configFingerprint: entry.configFingerprint,
    protocolVersion: entry.protocolVersion,
    serverInfo: { name: entry.serverInfo.name, version: entry.serverInfo.version },
    capabilities: entry.capabilities,
    tools: entry.tools,
    cachedAt: entry.cachedAt,
    lastVerifiedAt: entry.lastVerifiedAt,
    lastUsedAt: entry.lastUsedAt,
  };
  if (entry.instructions !== undefined) stored.instructions = entry.instructions;
  return stored;
}

export function createMcpCatalogCache(options: {
  dataDir: string;
  localTtlMs?: number;
  packageTtlMs?: number;
  maxEntries?: number;
  touchFlushIntervalMs?: number;
  now?: () => number;
  log?: { warn: (message: string) => void };
}): McpCatalogCache {
  const localTtlMs = options.localTtlMs ?? DEFAULT_LOCAL_TTL_MS;
  const packageTtlMs = options.packageTtlMs ?? DEFAULT_PACKAGE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const touchFlushIntervalMs = options.touchFlushIntervalMs ?? DEFAULT_TOUCH_FLUSH_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const warn = options.log?.warn ?? ((message: string) => console.warn(message));
  const filePath = path.join(options.dataDir, MCP_CATALOG_CACHE_FILE);
  const label = `MCP catalog cache ${filePath}`;
  const entries = new Map<string, CachedMcpCatalogEntry>();
  let lastFlushAt = now();

  const load = (): void => {
    let source: string;
    try {
      const info = fs.lstatSync(filePath);
      if (info.isSymbolicLink() || !info.isFile()) {
        warn(`${label} is not a regular file; starting empty`);
        return;
      }
      source = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return;
      warn(`${label} cannot be read; starting empty: ${errorMessageOf(error)}`);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(source);
    } catch {
      warn(`${label} is not valid JSON; starting empty`);
      return;
    }
    const stored: unknown = isRecord(parsed) && parsed.version === CACHE_VERSION ? parsed.entries : null;
    if (!Array.isArray(stored) || !stored.every(isCachedEntry)) {
      warn(`${label} has an unsupported format; starting empty`);
      return;
    }
    for (const entry of stored) entries.set(entry.key, toStoredEntry(entry));
  };

  const targetIsWritable = (): boolean => {
    let info: fs.Stats;
    try {
      info = fs.lstatSync(filePath);
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return true;
      warn(`${label} cannot be inspected; skipping the write: ${errorMessageOf(error)}`);
      return false;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      warn(`${label} is not a regular file; skipping the write`);
      return false;
    }
    return true;
  };

  const flush = (): void => {
    if (!targetIsWritable()) return;
    try {
      const content = `${JSON.stringify({ version: CACHE_VERSION, entries: [...entries.values()] }, null, 2)}\n`;
      writeFileAtomicSync(filePath, content, { mode: 0o600 });
      lastFlushAt = now();
    } catch (error) {
      warn(`${label} cannot be written: ${errorMessageOf(error)}`);
    }
  };

  const invalidateWhere = (matches: (entry: CachedMcpCatalogEntry) => boolean): number => {
    const doomed = [...entries.values()].filter(matches);
    for (const entry of doomed) entries.delete(entry.key);
    if (doomed.length > 0) flush();
    return doomed.length;
  };

  load();

  return {
    get: (key, ttlClass) => {
      const entry = entries.get(key);
      if (!entry) return null;
      const usedAt = now();
      const ttlMs = ttlClass === 'local' ? localTtlMs : packageTtlMs;
      if (usedAt - entry.lastVerifiedAt > ttlMs) {
        entries.delete(key);
        flush();
        return null;
      }
      entry.lastUsedAt = usedAt;
      if (usedAt - lastFlushAt > touchFlushIntervalMs) flush();
      return structuredClone(entry);
    },
    set: (entry) => {
      const stored: unknown = JSON.parse(JSON.stringify(entry));
      if (!isCachedEntry(stored)) {
        warn(`${label} refused an entry that does not match the cache format`);
        return;
      }
      entries.set(stored.key, toStoredEntry(stored));
      if (entries.size > maxEntries) {
        const oldest = [...entries.values()].reduce((a, b) => (b.lastUsedAt < a.lastUsedAt ? b : a));
        entries.delete(oldest.key);
      }
      flush();
    },
    invalidateServer: (serverName) => invalidateWhere((entry) => entry.serverName === serverName),
    invalidateDirectory: (directory) => invalidateWhere((entry) => entry.directory === directory),
    invalidateAll: () => invalidateWhere(() => true),
    delete: (key) => {
      if (!entries.delete(key)) return false;
      flush();
      return true;
    },
  };
}
