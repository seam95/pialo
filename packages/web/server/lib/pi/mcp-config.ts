import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type {
  McpConfigError,
  McpMutationResult,
  McpScope,
  McpScopeConfigResult,
  McpServerState,
  McpServerView,
  McpStatusSnapshot,
  WireJson,
} from '@pialo/contracts';

import { z } from 'zod';

import { isRecord, isString } from '../shared/object-guards.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { PiHostError } from './errors.js';
import {
  normalizeDirectory,
  resolveProjectStorageDirectory,
  sameProjectStorageDirectory,
} from './project-directory.js';

export const MCP_GRANTS_FILE = 'mcp-grants.json';

const PROJECT_MCP_DIRECTORY = '.agents';
const LEGACY_PROJECT_MCP_DIRECTORY = '.pi';

export interface McpRawConfig {
  [key: string]: WireJson;
}

export interface McpEntry {
  name: string;
  config: McpRawConfig;
  scope: McpScope;
  source: string;
  raw: McpRawConfig;
  userBase: McpRawConfig | undefined;
}

interface McpToolGrant {
  target: string;
  tools: string[];
}

interface McpDirectoryGrants {
  toolGrants: Record<string, McpToolGrant>;
  overrides: Record<string, { enabled?: boolean }>;
}

interface McpGrantsData {
  version: 1;
  directories: Record<string, McpDirectoryGrants>;
  globalOverrides: Record<string, { enabled?: boolean }>;
}

function emptyGrants(): McpGrantsData {
  return { version: 1, directories: {}, globalOverrides: {} };
}

function secureRead(filePath: string, code: 'MCP_GRANTS_INVALID' | 'MCP_CONFIG_INVALID'): string | null {
  let info: fs.Stats;
  try {
    info = fs.lstatSync(filePath);
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return null;
    throw new PiHostError(code, `Cannot inspect ${filePath}`);
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new PiHostError(code, `${filePath} must be a regular file, not a symlink`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function parseJsonObject(source: string, code: 'MCP_GRANTS_INVALID' | 'MCP_CONFIG_INVALID', label: string): McpRawConfig {
  let value: WireJson;
  try {
    value = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new PiHostError(code, `${label} is not valid JSON`);
  }
  if (!isRecord(value)) throw new PiHostError(code, `${label} must contain a JSON object`);
  return value;
}

export function canonicalMcpJson(value: WireJson, preserveKeys = false): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalMcpJson(entry, false)).join(',')}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value);
    if (!preserveKeys) keys.sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalMcpJson(value[key], key === 'toolExposure')}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function fingerprintMcpEntry(name: string, raw: WireJson): string {
  return createHash('sha256').update(`${JSON.stringify(name)}:${canonicalMcpJson(raw)}`).digest('hex');
}

export function mcpTargetOf(config: WireJson): string {
  const target = isRecord(config) && isString(config.url)
    ? { url: config.url }
    : {
        command: isRecord(config) && isString(config.command) ? config.command : null,
        args: isRecord(config) && Array.isArray(config.args) ? config.args : [],
      };
  return createHash('sha256').update(canonicalMcpJson(target)).digest('hex');
}

function asConfig(raw: WireJson): McpRawConfig | null {
  return isRecord(raw) ? raw : null;
}

function serverNameOf(name: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new PiHostError('MCP_CONFIG_INVALID', `Invalid MCP server name: ${name}`);
  }
}

export interface McpConfigRuntimeOptions {
  dataDir: string;
  agentDir: string;
  isProjectTrusted?: (directory: string) => boolean;
}

export interface McpServerStatusUpdate {
  state: McpServerState;
  tools?: readonly string[];
  detail?: string;
}

interface CachedServerStatus {
  tools: string[];
  state: McpServerState;
  detail?: string;
}

export interface McpConfigRuntime {
  status: (directory: string | null | undefined) => McpStatusSnapshot;
  getConfig: (scope: McpScope, directory: string | null | undefined) => McpScopeConfigResult;
  addServer: (
    scope: McpScope,
    directory: string | null | undefined,
    name: string,
    config: WireJson,
    expectedFingerprint?: string,
  ) => McpMutationResult;
  updateServer: (
    scope: McpScope,
    directory: string | null | undefined,
    name: string,
    config: WireJson,
    expectedFingerprint?: string,
  ) => McpMutationResult;
  removeServer: (
    scope: McpScope,
    directory: string | null | undefined,
    name: string,
    expectedFingerprint?: string,
  ) => McpMutationResult;
  setServerEnabled: (
    directory: string | null | undefined,
    name: string,
    enabled: boolean,
    scope?: 'global' | 'project',
    temporary?: boolean,
  ) => McpStatusSnapshot;
  revokeToolGrants: (directory: string, name: string) => McpStatusSnapshot;
  reload: (directory: string | null | undefined) => McpStatusSnapshot;
  enabledEntries: (directory: string, projectTrusted: boolean) => McpEntry[];
  entryOf: (directory: string, name: string) => McpEntry | null;
  hasStaticEntry: (directory: string, name: string) => boolean;
  userEntryOf: (name: string) => McpEntry | null;
  isToolGranted: (directory: string, server: string, target: string, tool: string) => boolean;
  grantTool: (directory: string, server: string, target: string, tool: string) => void;
  userConfigPath: () => string;
  projectConfigPath: (directory: string) => string;
  noteConnected: (directory: string | null | undefined, servers: readonly { name: string; tools?: readonly string[] }[]) => void;
  recordStatus: (
    directory: string | null | undefined,
    name: string,
    update: McpServerStatusUpdate,
  ) => void;
  clearStatus: (directory: string | null | undefined, name: string) => void;
}

export function createMcpConfigRuntime(options: McpConfigRuntimeOptions): McpConfigRuntime {
  const grantsPath = path.join(options.dataDir, MCP_GRANTS_FILE);
  const statusCache = new Map<string, CachedServerStatus>();
  const runtimeGlobalOverrides = new Map<string, boolean>();
  const runtimeDirectoryOverrides = new Map<string, Map<string, boolean>>();

  const pruneStatusCache = (directory: string, entries: readonly McpEntry[]): void => {
    const names = new Set(entries.map((entry) => entry.name));
    for (const key of [...statusCache.keys()]) {
      const separator = key.indexOf('\u0000');
      const cachedDirectory = key.slice(0, separator);
      if (cachedDirectory !== directory) continue;
      if (!names.has(key.slice(separator + 1))) statusCache.delete(key);
    }
  };

  const rememberStatus = (
    directory: string,
    name: string,
    state: McpServerState,
    tools: readonly string[],
    detail?: string,
  ): void => {
    const entry: CachedServerStatus = {
      state,
      tools: [...tools],
    };
    if (detail !== undefined) entry.detail = detail;
    statusCache.set(`${directory}\u0000${name}`, entry);
  };

  const storageKeyOf = (directory: string): string =>
    directory === '' ? '' : resolveProjectStorageDirectory(directory);

  const invalidateStatus = (directory: string | null, name: string): void => {
    for (const key of [...statusCache.keys()]) {
      const separator = key.indexOf('\u0000');
      const cachedDirectory = key.slice(0, separator);
      const cachedName = key.slice(separator + 1);
      if (cachedName !== name) continue;
      if (directory === null) {
        statusCache.delete(key);
        continue;
      }
      if (cachedDirectory !== '' && sameProjectStorageDirectory(cachedDirectory, directory)) {
        statusCache.delete(key);
      }
    }
  };

  const readGrants = (): McpGrantsData => {
    const source = secureRead(grantsPath, 'MCP_GRANTS_INVALID');
    if (source === null) return emptyGrants();
    const parsed = parseJsonObject(source, 'MCP_GRANTS_INVALID', grantsPath);
    const grants = emptyGrants();
    if (isRecord(parsed.globalOverrides)) {
      for (const [name, override] of Object.entries(parsed.globalOverrides)) {
        if (!isRecord(override)) continue;
        const enabled = z.boolean().safeParse(override.enabled);
        if (enabled.success) grants.globalOverrides[name] = { enabled: enabled.data };
      }
    }
    if (isRecord(parsed.directories)) {
      for (const [directory, entry] of Object.entries(parsed.directories)) {
        if (!isRecord(entry)) continue;
        const toolGrants: Record<string, McpToolGrant> = {};
        if (isRecord(entry.toolGrants)) {
          for (const [name, grant] of Object.entries(entry.toolGrants)) {
            if (!isRecord(grant) || !isString(grant.target)) continue;
            const tools = Array.isArray(grant.tools) ? grant.tools.filter(isString) : [];
            toolGrants[name] = { target: grant.target, tools };
          }
        }
        const overrides: Record<string, { enabled?: boolean }> = {};
        if (isRecord(entry.overrides)) {
          for (const [name, override] of Object.entries(entry.overrides)) {
            if (!isRecord(override)) continue;
            const enabled = z.boolean().safeParse(override.enabled);
            if (enabled.success) overrides[name] = { enabled: enabled.data };
          }
        }
        grants.directories[directory] = { toolGrants, overrides };
      }
    }
    return grants;
  };

  const writeGrants = (grants: McpGrantsData): void => {
    writeFileAtomicSync(grantsPath, `${JSON.stringify(grants, null, 2)}\n`, { mode: 0o600 });
  };

  const directoryGrants = (grants: McpGrantsData, directory: string): McpDirectoryGrants => {
    const key = storageKeyOf(directory);
    const existing = grants.directories[key];
    if (existing) return existing;
    const created = { toolGrants: {}, overrides: {} };
    grants.directories[key] = created;
    return created;
  };

  const userConfigPath = (): string => path.join(options.agentDir, 'mcp.json');
  const projectConfigPath = (directory: string): string =>
    path.join(directory, PROJECT_MCP_DIRECTORY, 'mcp.json');
  const legacyProjectConfigPath = (directory: string): string =>
    path.join(directory, LEGACY_PROJECT_MCP_DIRECTORY, 'mcp.json');

  const serversOfConfig = (config: McpRawConfig): McpRawConfig => {
    if (!isRecord(config.mcpServers)) return {};
    // SAFETY: mcpServers was parsed from JSON and checked as an object; its values stay JSON.
    return config.mcpServers as McpRawConfig;
  };

  const readConfigFile = (filePath: string) => {
    const source = secureRead(filePath, 'MCP_CONFIG_INVALID');
    const empty = { mcpServers: {} };
    if (source === null) return empty;
    const parsed = parseJsonObject(source, 'MCP_CONFIG_INVALID', filePath);
    if (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers)) {
      throw new PiHostError('MCP_CONFIG_INVALID', `${filePath} mcpServers must be an object`);
    }
    return parsed;
  };

  const entriesOf = (config: McpRawConfig, scope: McpScope, source: string): McpEntry[] => {
    if (!isRecord(config.mcpServers)) return [];
    const entries: McpEntry[] = [];
    for (const [name, raw] of Object.entries(config.mcpServers)) {
      const entry = asConfig(raw);
      if (!entry) continue;
      entries.push({
        name,
        config: entry,
        scope,
        source,
        raw: entry,
        userBase: scope === 'user' ? entry : undefined,
      });
    }
    return entries;
  };

  const readConfigFileSafe = (
    filePath: string,
    scope: McpScope,
    errors: McpConfigError[] | undefined,
  ): McpRawConfig => {
    try {
      return readConfigFile(filePath);
    } catch (error) {
      errors?.push({
        scope,
        path: filePath,
        message: error instanceof Error ? error.message : String(error),
      });
      return { mcpServers: {} };
    }
  };

  const projectEntries = (directory: string, errors?: McpConfigError[]): McpEntry[] => {
    const byName = new Map<string, McpEntry>();
    for (const filePath of [legacyProjectConfigPath(directory), projectConfigPath(directory)]) {
      for (const entry of entriesOf(readConfigFileSafe(filePath, 'project', errors), 'project', filePath)) {
        byName.set(entry.name, entry);
      }
    }
    return [...byName.values()];
  };

  const collectEntries = (
    directory: string,
    projectTrusted: boolean,
    errors?: McpConfigError[],
  ): McpEntry[] => {
    const merged = new Map<string, McpEntry>();
    for (const entry of entriesOf(readConfigFileSafe(userConfigPath(), 'user', errors), 'user', userConfigPath())) {
      merged.set(entry.name, entry);
    }
    if (projectTrusted) {
      for (const entry of projectEntries(directory, errors)) {
        const base = merged.get(entry.name);
        if (base && !isString(entry.config.url) && !isString(entry.config.command)) {
          merged.set(entry.name, {
            ...base,
            config: { ...base.config, ...entry.config },
            raw: entry.config,
            scope: 'project',
            source: entry.source,
          });
        } else {
          merged.set(entry.name, entry);
        }
      }
    }
    return [...merged.values()];
  };

  const allEntries = (directory: string, projectTrusted: boolean): McpEntry[] =>
    collectEntries(directory, projectTrusted);

  const trusted = (directory: string): boolean => options.isProjectTrusted?.(directory) ?? false;

  const globalEnabledOf = (grants: McpGrantsData, entry: McpEntry): boolean => {
    if (entry.userBase === undefined) return true;
    const runtime = runtimeGlobalOverrides.get(entry.name);
    if (runtime !== undefined) return runtime;
    const override = grants.globalOverrides[entry.name]?.enabled;
    if (override !== undefined) return override;
    return entry.userBase.enabled !== false;
  };

  const entryEnabled = (directory: string, entry: McpEntry, grants: McpGrantsData): boolean => {
    if (!globalEnabledOf(grants, entry)) return false;
    const key = storageKeyOf(directory);
    const runtime = key === '' ? undefined : runtimeDirectoryOverrides.get(key)?.get(entry.name);
    if (runtime !== undefined) return runtime;
    const override = key === '' ? undefined : grants.directories[key]?.overrides[entry.name]?.enabled;
    if (override !== undefined) return override;
    if (entry.scope === 'user') return true;
    return entry.raw.enabled !== false;
  };

  const targetLabelOf = (config: McpRawConfig): string | undefined => {
    if (isString(config.url)) {
      try {
        const parsed = new URL(config.url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return config.url;
      }
    }
    if (!isString(config.command)) return undefined;
    const args = Array.isArray(config.args) ? config.args.filter(isString) : [];
    return [config.command, ...args].join(' ');
  };

  const statusOfEntry = (directory: string, entry: McpEntry, grants: McpGrantsData): McpServerView => {
    const fingerprint = fingerprintMcpEntry(entry.name, entry.raw);
    const effectiveFingerprint = fingerprintMcpEntry(entry.name, entry.config);
    const enabled = entryEnabled(directory, entry, grants);
    const cacheKey = `${directory}\u0000${entry.name}`;
    const cached = statusCache.get(cacheKey);
    let state: McpServerState = 'idle';
    if (!enabled) state = 'disabled';
    else if (cached) state = cached.state;
    const target = mcpTargetOf(entry.config);
    const view: McpServerView = {
      name: entry.name,
      scope: entry.scope,
      source: entry.source,
      transport: isString(entry.config.url) ? 'http' : isString(entry.config.command) ? 'stdio' : 'override',
      state,
      enabled,
      globalEnabled: globalEnabledOf(grants, entry),
      fingerprint,
      effectiveFingerprint,
      target,
    };
    const targetLabel = targetLabelOf(entry.config);
    if (targetLabel !== undefined) view.targetLabel = targetLabel;
    const key = storageKeyOf(directory);
    const hasTemporaryOverride = directory === ''
      ? runtimeGlobalOverrides.has(entry.name)
      : (entry.userBase !== undefined && runtimeGlobalOverrides.has(entry.name))
        || (key !== '' && (runtimeDirectoryOverrides.get(key)?.has(entry.name) ?? false));
    if (hasTemporaryOverride) view.temporary = true;
    const grant = key === '' ? undefined : grants.directories[key]?.toolGrants[entry.name];
    if (grant && grant.target === target) view.grantedTools = [...grant.tools];
    const valuesOf = (key: 'env' | 'headers'): string[] => {
      const values = entry.config[key];
      return isRecord(values) ? Object.values(values).filter(isString) : [];
    };
    if ([...valuesOf('env'), ...valuesOf('headers')].some((value) => value.startsWith('!'))) {
      view.hasValueCommands = true;
    }
    if (isRecord(entry.config) && isString(entry.config.exposure)) view.exposure = entry.config.exposure;
    if (cached?.detail !== undefined) view.detail = cached.detail;
    if (cached?.tools && cached.tools.length > 0) view.tools = [...cached.tools];
    return view;
  };

  const status = (directoryInput: string | null | undefined): McpStatusSnapshot => {
    const grants = readGrants();
    if (!directoryInput) {
      const errors: McpConfigError[] = [];
      const entries = entriesOf(readConfigFileSafe(userConfigPath(), 'user', errors), 'user', userConfigPath());
      pruneStatusCache('', entries);
      return {
        directory: null,
        servers: entries.map((entry) => statusOfEntry('', entry, grants)),
        projectTrusted: false,
        configErrors: errors,
      };
    }
    const directory = normalizeDirectory(directoryInput);
    const projectTrusted = trusted(directory);
    const errors: McpConfigError[] = [];
    const entries = collectEntries(directory, projectTrusted, errors);
    pruneStatusCache(directory, entries);
    const snapshot: McpStatusSnapshot = {
      directory,
      servers: entries.map((entry) => statusOfEntry(directory, entry, grants)),
      projectTrusted,
      logPath: path.join(options.agentDir, 'mcp.log'),
      configErrors: errors,
    };
    return snapshot;
  };

  const getConfig = (scope: McpScope, directoryInput: string | null | undefined): McpScopeConfigResult => {
    const directory = scope === 'project' && directoryInput ? normalizeDirectory(directoryInput) : null;
    if (scope === 'project' && !directory) {
      throw new PiHostError('INVALID_PARAMS', 'A project MCP config needs a directory');
    }
    if (scope === 'project' && directory) {
      const legacyPath = legacyProjectConfigPath(directory);
      const currentPath = projectConfigPath(directory);
      const legacy = readConfigFileSafe(legacyPath, 'project', undefined);
      const current = fs.existsSync(currentPath) ? readConfigFile(currentPath) : { mcpServers: {} };
      return {
        scope,
        path: currentPath,
        directory,
        exists: fs.existsSync(currentPath) || fs.existsSync(legacyPath),
        raw: {
          ...legacy,
          ...current,
          mcpServers: { ...serversOfConfig(legacy), ...serversOfConfig(current) },
        },
      };
    }
    const filePath = userConfigPath();
    return {
      scope,
      path: filePath,
      directory,
      exists: fs.existsSync(filePath),
      raw: readConfigFile(filePath),
    };
  };

  const writeConfigFile = (filePath: string, value: McpRawConfig): void => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    writeFileAtomicSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  };

  const mutate = (directoryInput: string | null | undefined): string => {
    if (!directoryInput) throw new PiHostError('INVALID_PARAMS', 'An MCP mutation needs a directory');
    return normalizeDirectory(directoryInput);
  };

  const dropEntryFromFile = (filePath: string, name: string): void => {
    if (!fs.existsSync(filePath)) return;
    const current = readConfigFile(filePath);
    const servers = serversOfConfig(current);
    if (servers[name] === undefined) return;
    delete servers[name];
    writeConfigFile(filePath, { ...current, mcpServers: servers });
  };

  const writeServer = (
    scope: McpScope,
    directoryInput: string | null | undefined,
    name: string,
    config: Record<string, WireJson>,
    expectedFingerprint: string | undefined,
    mode: 'create' | 'update',
  ): McpMutationResult => {
    serverNameOf(name);
    if (!isRecord(config)) throw new PiHostError('MCP_CONFIG_INVALID', 'The server config must be an object');
    const directory = scope === 'project'
      ? mutate(directoryInput)
      : directoryInput ? normalizeDirectory(directoryInput) : null;
    const legacyPath = scope === 'project' && directory !== null ? legacyProjectConfigPath(directory) : null;
    const filePath = scope === 'project' && directory !== null ? projectConfigPath(directory) : userConfigPath();
    const current = readConfigFile(filePath);
    const servers = serversOfConfig(current);
    const existing = servers[name];
    const legacy = legacyPath === null
      ? undefined
      : serversOfConfig(readConfigFileSafe(legacyPath, 'project', undefined))[name];
    if (mode === 'create' && (existing !== undefined || legacy !== undefined)) {
      throw new PiHostError('SESSION_CONFLICT', `The MCP server already exists: ${name}`);
    }
    if (mode === 'update' && existing === undefined && legacy === undefined) {
      throw new PiHostError('MCP_CONFIG_INVALID', `Unknown MCP server: ${name}`);
    }
    if (expectedFingerprint !== undefined) {
      const source = existing ?? legacy;
      const actual = source === undefined ? '' : fingerprintMcpEntry(name, source);
      if (actual !== expectedFingerprint) {
        throw new PiHostError('SESSION_BUSY', 'The MCP server changed before this write');
      }
    }
    servers[name] = config;
    writeConfigFile(filePath, { ...current, mcpServers: servers });
    if (legacyPath !== null && legacy !== undefined) dropEntryFromFile(legacyPath, name);
    invalidateStatus(scope === 'user' ? null : directory, name);
    return { status: status(directory) };
  };

  const removeServer = (
    scope: McpScope,
    directoryInput: string | null | undefined,
    name: string,
    expectedFingerprint: string | undefined,
  ): McpMutationResult => {
    serverNameOf(name);
    const directory = scope === 'project'
      ? mutate(directoryInput)
      : directoryInput ? normalizeDirectory(directoryInput) : null;
    const filePaths = scope === 'project' && directory !== null
      ? [projectConfigPath(directory), legacyProjectConfigPath(directory)]
      : [userConfigPath()];
    const probes = filePaths.map((filePath) => ({
      filePath,
      servers: serversOfConfig(readConfigFileSafe(filePath, scope, undefined)),
    }));
    const defining = probes.find((probe) => probe.servers[name] !== undefined);
    if (!defining) throw new PiHostError('MCP_CONFIG_INVALID', `Unknown MCP server: ${name}`);
    const existing = defining.servers[name];
    if (expectedFingerprint !== undefined && fingerprintMcpEntry(name, existing) !== expectedFingerprint) {
      throw new PiHostError('SESSION_BUSY', 'The MCP server changed before this removal');
    }
    for (const probe of probes) {
      if (probe.servers[name] !== undefined) dropEntryFromFile(probe.filePath, name);
    }
    invalidateStatus(scope === 'user' ? null : directory, name);
    if (scope === 'user') runtimeGlobalOverrides.delete(name);
    if (directory !== null) {
      const key = storageKeyOf(directory);
      runtimeDirectoryOverrides.get(key)?.delete(name);
      if (runtimeDirectoryOverrides.get(key)?.size === 0) runtimeDirectoryOverrides.delete(key);
      const grants = readGrants();
      delete grants.directories[key]?.toolGrants[name];
      delete grants.directories[key]?.overrides[name];
      writeGrants(grants);
    }
    return { status: status(directory) };
  };

  return {
    status,
    getConfig,
    addServer: (scope, directory, name, config, expected) => {
      if (!isRecord(config)) throw new PiHostError('MCP_CONFIG_INVALID', 'The server config must be an object');
      return writeServer(scope, directory, name, config, expected, 'create');
    },
    updateServer: (scope, directory, name, config, expected) => {
      if (!isRecord(config)) throw new PiHostError('MCP_CONFIG_INVALID', 'The server config must be an object');
      return writeServer(scope, directory, name, config, expected, 'update');
    },
    removeServer,
    setServerEnabled: (directoryInput, name, enabled, requestedScope, temporary = false) => {
      const resolved = requestedScope ?? (directoryInput ? 'project' : 'global');
      if (resolved === 'global') {
        const userEntry = entriesOf(readConfigFileSafe(userConfigPath(), 'user', undefined), 'user', userConfigPath())
          .find((entry) => entry.name === name);
        if (!userEntry) throw new PiHostError('MCP_CONFIG_INVALID', `Unknown MCP server: ${name}`);
        if (temporary) {
          runtimeGlobalOverrides.set(name, enabled);
        } else {
          runtimeGlobalOverrides.delete(name);
          const grants = readGrants();
          grants.globalOverrides[name] = { enabled };
          writeGrants(grants);
        }
        invalidateStatus(null, name);
        return status(undefined);
      }
      if (!directoryInput) throw new PiHostError('INVALID_PARAMS', 'A project switch needs a directory');
      const directory = normalizeDirectory(directoryInput);
      const grants = readGrants();
      const entry = allEntries(directory, trusted(directory)).find((candidate) => candidate.name === name);
      if (!entry) throw new PiHostError('MCP_CONFIG_INVALID', `Unknown MCP server: ${name}`);
      if (enabled && !globalEnabledOf(grants, entry)) {
        throw new PiHostError('INVALID_PARAMS', 'The server is disabled globally');
      }
      const key = storageKeyOf(directory);
      if (temporary) {
        let overrides = runtimeDirectoryOverrides.get(key);
        if (!overrides) {
          overrides = new Map<string, boolean>();
          runtimeDirectoryOverrides.set(key, overrides);
        }
        overrides.set(name, enabled);
      } else {
        runtimeDirectoryOverrides.get(key)?.delete(name);
        if (runtimeDirectoryOverrides.get(key)?.size === 0) runtimeDirectoryOverrides.delete(key);
        const scoped = directoryGrants(grants, directory);
        scoped.overrides[name] = { enabled };
        writeGrants(grants);
      }
      invalidateStatus(directory, name);
      return status(directory);
    },
    revokeToolGrants: (directoryInput, name) => {
      const directory = normalizeDirectory(directoryInput);
      const key = storageKeyOf(directory);
      const grants = readGrants();
      delete grants.directories[key]?.toolGrants[name];
      writeGrants(grants);
      return status(directory);
    },
    reload: (directory) => status(directory),
    enabledEntries: (directoryInput, projectTrusted) => {
      const directory = normalizeDirectory(directoryInput);
      const grants = readGrants();
      return allEntries(directory, projectTrusted).filter((entry) => entryEnabled(directory, entry, grants));
    },
    entryOf: (directoryInput, name) => {
      const directory = normalizeDirectory(directoryInput);
      return allEntries(directory, trusted(directory)).find((entry) => entry.name === name) ?? null;
    },
    hasStaticEntry: (directoryInput, name) => {
      const directory = normalizeDirectory(directoryInput);
      return allEntries(directory, trusted(directory)).some((entry) => entry.name === name);
    },
    userEntryOf: (name) => entriesOf(readConfigFileSafe(userConfigPath(), 'user', undefined), 'user', userConfigPath())
      .find((entry) => entry.name === name) ?? null,
    isToolGranted: (directoryInput, server, target, tool) => {
      const key = storageKeyOf(normalizeDirectory(directoryInput));
      const grant = readGrants().directories[key]?.toolGrants[server];
      return grant !== undefined && grant.target === target && grant.tools.includes(tool);
    },
    grantTool: (directoryInput, server, target, tool) => {
      const directory = normalizeDirectory(directoryInput);
      const grants = readGrants();
      const scoped = directoryGrants(grants, directory);
      const existing = scoped.toolGrants[server];
      const tools = existing && existing.target === target ? [...new Set([...existing.tools, tool])] : [tool];
      scoped.toolGrants[server] = { target, tools };
      writeGrants(grants);
    },
    userConfigPath,
    projectConfigPath,
    noteConnected: (directoryInput, servers) => {
      if (!directoryInput) return;
      const directory = normalizeDirectory(directoryInput);
      for (const server of servers) {
        rememberStatus(directory, server.name, 'connected', server.tools ?? []);
      }
    },
    recordStatus: (directoryInput, name, update) => {
      const directory = directoryInput ? normalizeDirectory(directoryInput) : '';
      rememberStatus(directory, name, update.state, update.tools ?? [], update.detail);
    },
    clearStatus: (directoryInput, name) => {
      invalidateStatus(directoryInput ? normalizeDirectory(directoryInput) : null, name);
    },
  };
}
