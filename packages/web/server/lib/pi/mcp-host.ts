import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  createMcpExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  SessionManager,
  createAgentSession,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionFactory,
  type ExtensionUIContext,
  type ExtensionUIDialogOptions,
  type InlineExtension,
  type LoadedMcpConfig,
  type McpServerEntry,
  type McpTransportFactory,
  type ModelRuntime,
  type ToolCallEvent,
  type ToolCallEventResult,
  type ToolInfo,
  type ToolResultEvent,
  type ToolResultEventResult,
} from '@earendil-works/pi-coding-agent';
import type { Model } from '@earendil-works/pi-ai';
import { TOOL_SEARCH_PLUGIN_ID, type McpScope, type McpTestServerResult, type ProviderLoginState, type WireJson } from '@pialo/contracts';
import { validateMcpServerConfig } from '@earendil-works/pi-mcp';
import {
  McpAuthRequiredError,
  McpClient,
  McpHttpError,
  McpTimeoutError,
  STATELESS_PROTOCOL_VERSION,
  StdioTransport,
  StreamableHttpTransport,
  type StdioTransportOptions,
  type StreamableHttpTransportOptions,
  type Tool,
} from '@earendil-works/pi-mcp';

import { isNumber, isRecord, isString } from '../shared/object-guards.js';
import { settleAllWithin, type BoundedSettleResult } from './bounded-settle.js';
import { PiHostError } from './errors.js';
import { computeMcpCatalogKey, isCwdDependentMcpConfig, isLocalScriptMcpCommand, resolveHttpHeaders, resolveStdioStaticPlan, type McpStdioCwdConfig, type McpStdioStaticPlan } from './mcp-launch-config.js';
import { createMcpCatalogCache, type CachedMcpCatalogEntry, type McpCatalogCache } from './mcp-catalog-cache.js';
import { createMcpInstanceRegistry } from './mcp-instance-registry.js';
import { LazyStdioTransport, type LazyStdioTransportOptions, type RealStdioTransport } from './mcp-lazy-stdio-transport.js';
import type { McpConfigRuntime, McpServerStatusUpdate } from './mcp-config.js';
import { fingerprintMcpEntry, mcpTargetOf } from './mcp-config.js';
import { normalizeDirectory } from './project-directory.js';
import { createPiSettings } from './settings-view.js';
import type { WebUiSessionContext } from './web-ui-context.js';

const MCP_RESULT_LIMIT = 64 * 1024;
const MCP_LOG_LIMIT = 8 * 1024 * 1024;
const MCP_LOG_LINES = 200;
const TOOL_SEARCH = 'tool_search';
const DEFAULT_SERVER_TIMEOUT_SECONDS = 60;
const MAX_WAKE_TIMEOUT_MS = 60_000;

const MCP_RESOURCE_TOOLS: ReadonlySet<string> = new Set([
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
]);

function isMcpTool(toolName: string): boolean {
  return toolName.startsWith('mcp__') || MCP_RESOURCE_TOOLS.has(toolName);
}

function sanitizeMcpServerName(server: string): string {
  return server.replace(/[^A-Za-z0-9_]/g, '_');
}

function serverOf(toolName: string): string {
  const [, server = ''] = toolName.split('__');
  return server;
}

function shortToolOf(toolName: string, server?: string): string {
  if (server) {
    const prefix = `mcp__${sanitizeMcpServerName(server)}__`;
    if (toolName.startsWith(prefix)) return toolName.slice(prefix.length);
  }
  const parts = toolName.split('__');
  return parts.length >= 3 ? parts.slice(2).join('__') : toolName;
}

export function normalizedServerConfig(name: string, config: Record<string, WireJson>): McpServerEntry['config'] {
  const result = validateMcpServerConfig(name, withDeferredExposure({ ...config, enabled: true }));
  if (result.kind === 'invalid') throw new PiHostError('MCP_CONFIG_INVALID', result.error);
  return result.config;
}

export function mcpReconnectTarget(args: string): string | undefined {
  const [action, server, ...rest] = args.trim().split(/\s+/);
  if (action !== 'reconnect' || server === undefined || rest.length > 0) return undefined;
  return server;
}

function stringRecordOf(value: WireJson | undefined): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value).filter((pair): pair is [string, string] => isString(pair[1]));
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

function withDeferredExposure(config: Record<string, WireJson>) {
  if (!isRecord(config) || config.exposure !== undefined) return config;
  return { ...config, exposure: 'deferred' };
}

export function redactMcpText(value: string): string {
  return value
    .replace(/(authorization\s*[:=]\s*)(bearer\s+)?[^\s"',]+/gi, '$1[redacted]')
    .replace(/((?:api[_-]?key|token|secret|client[_-]?secret)\s*[:=]\s*)"?[^"\s,]+"?/gi, '$1"[redacted]"')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[redacted]')
    .replace(/[A-Za-z0-9+/=]{512,}/g, '[redacted-base64]');
}

function truncateText(value: string): string {
  if (value.length <= MCP_RESULT_LIMIT) return value;
  return `${value.slice(0, MCP_RESULT_LIMIT)}\n\n[truncated ${value.length - MCP_RESULT_LIMIT} characters]`;
}

function trimValue(value: WireJson, depth = 0): WireJson {
  if (depth > 8) return '[truncated: nesting limit]';
  if (isString(value)) return truncateText(redactMcpText(value));
  if (Array.isArray(value)) {
    return value.map((entry) => trimValue(entry, depth + 1));
  }
  if (!isRecord(value)) return value;
  if (value.type === 'image') {
    const mimeType = isString(value.mimeType) ? value.mimeType : 'image';
    return `[image omitted from the tool result: ${mimeType}]`;
  }
  const projected: Record<string, WireJson> = {};
  for (const [key, entry] of Object.entries(value)) {
    projected[key] = trimValue(entry, depth + 1);
  }
  const serialized = JSON.stringify(projected);
  if (serialized.length <= MCP_RESULT_LIMIT) return projected;
  return { summary: truncateText(serialized) };
}

export interface McpHostDependencies {
  config: McpConfigRuntime;
  isProjectTrusted: (directory: string) => boolean;
  isResourceEnabled?: (id: string, directory: string) => boolean;
  toolCallDialog: (sessionId: string) => WebUiSessionContext['toolCallDialog'] | undefined;
  publishStatus: (directory: string | null, snapshot: ReturnType<McpConfigRuntime['status']>) => void;
  publishLogin: (state: ProviderLoginState, ownerClientKey: string) => void;
  agentDir: string;
  getGeneration: () => Promise<{ runtime: ModelRuntime }>;
  dataDir?: string;
  stdioIdleTimeoutMs?: number;
  stdioWakeTimeoutMs?: number;
  createStdioTransport?: (options: StdioTransportOptions) => RealStdioTransport;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface McpHost {
  factories: (sessionId: string, directory: string) => InlineExtension[];
  cachedToolsFor: (directory: string) => Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'>[];
  testServer: (input: {
    scope: McpScope;
    directory?: string | undefined;
    name: string;
    expectedFingerprint: string;
  }) => Promise<McpTestServerResult>;
  invalidateServerCache: (serverName: string) => void;
  invalidateDirectoryCache: (directory: string | null | undefined) => void;
  signIn: (directory: string | null | undefined, name: string, ownerClientKey: string) => Promise<{ started: boolean; loginId?: string }>;
  signOut: (directory: string | null | undefined, name: string) => Promise<{ ok: true }>;
  getServerLog: (name: string) => { lines: string[] };
  redact: (value: string) => string;
  replyPastedRedirectUrl: (loginId: string, value: string) => boolean;
  cancelLoginFlows: (timeoutMs?: number) => Promise<BoundedSettleResult>;
}

interface SignInLock {
  promise: Promise<void>;
  cancel: () => void;
}

export interface McpLoginFlows {
  begin: (name: string, cancel?: () => void) => () => void;
  trackInput: (loginId: string, reply: (value: string | undefined) => void) => void;
  releaseInput: (loginId: string) => void;
  reply: (loginId: string, value: string) => boolean;
  cancelAll: (timeoutMs: number) => Promise<BoundedSettleResult>;
}

export function createMcpLoginFlows(): McpLoginFlows {
  const inputs = new Map<string, (value: string | undefined) => void>();
  const runs = new Map<string, SignInLock>();
  let stopping = false;

  return {
    begin: (name, cancel = () => {}) => {
      if (stopping) throw new PiHostError('MCP_NOT_AVAILABLE', 'MCP sign-in is shutting down');
      if (runs.has(name)) throw new PiHostError('MCP_SIGNIN_BUSY', `MCP sign-in already runs for ${name}`);
      let release: () => void = () => {};
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      runs.set(name, { promise, cancel });
      return () => {
        runs.delete(name);
        release();
      };
    },
    trackInput: (loginId, reply) => {
      if (stopping) { reply(undefined); return; }
      inputs.set(loginId, reply);
    },
    releaseInput: (loginId) => {
      inputs.delete(loginId);
    },
    reply: (loginId, value) => {
      const reply = inputs.get(loginId);
      if (!reply) return false;
      inputs.delete(loginId);
      reply(value);
      return true;
    },
    cancelAll: async (timeoutMs) => {
      stopping = true;
      const pending = [...runs.values()];
      for (const reply of [...inputs.values()]) reply(undefined);
      inputs.clear();
      for (const run of pending) run.cancel();
      return settleAllWithin(pending.map((run) => run.promise), timeoutMs);
    },
  };
}

function headlessUiContext(): ExtensionUIContext {
  const noop = () => {};
  return {
    select: () => Promise.resolve(undefined),
    confirm: () => Promise.resolve(false),
    input: () => Promise.resolve(undefined),
    editor: () => Promise.resolve(undefined),
    notify: noop,
    onTerminalInput: () => () => {},
    setStatus: noop,
    setWorkingMessage: noop,
    setWorkingVisible: noop,
    setWorkingIndicator: noop,
    setHiddenThinkingLabel: noop,
    setWidget: noop,
    setFooter: noop,
    setHeader: noop,
    setTitle: noop,
    // SAFETY: a headless session cannot show custom UI, so no value is ever produced.
    custom: () => Promise.resolve(undefined as never),
    pasteToEditor: noop,
    setEditorText: noop,
    getEditorText: () => '',
    addAutocompleteProvider: noop,
    setEditorComponent: noop,
    getEditorComponent: () => undefined,
    // SAFETY: the headless context never renders, so only the interface surface matters.
    theme: {} as ExtensionUIContext['theme'],
    getAllThemes: () => [],
    getTheme: () => undefined,
    setTheme: () => ({ success: false }),
    getToolsExpanded: () => false,
    setToolsExpanded: noop,
  };
}

export function createMcpHost(dependencies: McpHostDependencies): McpHost {
  const loginFlows = createMcpLoginFlows();
  const agentDir = (): string => dependencies.agentDir;
  const catalogCache: McpCatalogCache = createMcpCatalogCache({
    dataDir: dependencies.dataDir ?? dependencies.agentDir,
    log: { warn: (message) => dependencies.log?.warn(message) },
  });
  const defaultStdioTransport = (options: StdioTransportOptions): RealStdioTransport => new StdioTransport(options);
  const createStdioTransport = dependencies.createStdioTransport ?? defaultStdioTransport;

  const directoryKey = (directory: string): string => {
    try {
      return normalizeDirectory(directory);
    } catch {
      return directory;
    }
  };
  const registry = createMcpInstanceRegistry({
    normalizeDirectory: directoryKey,
    knownToolsOf: (directory, name) => dependencies.config.status(directory).servers.find((server) => server.name === name)?.tools ?? [],
    applyStatus: (directory, name, update) => {
      const current = dependencies.config.status(directory).servers.find((server) => server.name === name);
      if (!current || current.state === 'disabled') return;
      if (current.state === 'needs-auth' && update.state !== 'connected') return;
      dependencies.config.recordStatus(directory, name, update);
      dependencies.publishStatus(directory, dependencies.config.status(directory));
    },
  });

  const invalidateServerCache = (serverName: string): void => {
    catalogCache.invalidateServer(serverName);
    registry.retireServer(serverName);
  };

  const invalidateDirectoryCache = (directory: string | null | undefined): void => {
    if (directory === undefined || directory === null) {
      catalogCache.invalidateAll();
    } else {
      catalogCache.invalidateDirectory(directoryKey(directory));
      catalogCache.invalidateDirectory('');
    }
    registry.retireDirectory(directory);
  };

  const stdioCwdConfigOf = (config: McpServerEntry['config']): McpStdioCwdConfig | null => (
    'command' in config && isString(config.command)
      ? {
          command: config.command,
          args: Array.isArray(config.args) ? config.args.filter(isString) : undefined,
          cwd: isString(config.cwd) ? config.cwd : undefined,
        }
      : null
  );

  const catalogCwdOf = (
    scope: McpServerEntry['scope'],
    config: McpStdioCwdConfig,
    plan: McpStdioStaticPlan,
  ): string => {
    if (scope === 'global' && !isCwdDependentMcpConfig(config)) {
      return config.cwd !== undefined && config.cwd.trim().length > 0 ? plan.cwd : '';
    }
    return plan.cwd;
  };

  const createTransportFor = (directoryInput: string): McpTransportFactory => (entry, cwd, authProvider) => {
    const { config, name } = entry;
    if ('url' in config) {
      const options: StreamableHttpTransportOptions = { url: config.url, headers: resolveHttpHeaders(config.headers, name) };
      if (authProvider !== undefined) options.authProvider = authProvider;
      return new StreamableHttpTransport(options);
    }
    const directory = directoryKey(directoryInput);
    const plan = resolveStdioStaticPlan({ name, config, baseCwd: directoryKey(cwd) });
    const tracked = registry.track(directory, name);
    const stdioConfig = stdioCwdConfigOf(config);
    const resolvedCwd = stdioConfig ? catalogCwdOf(entry.scope, stdioConfig, plan) : plan.cwd;
    const lazy: LazyStdioTransportOptions = {
      serverName: name,
      directory: entry.scope === 'global' ? '' : directory,
      configFingerprint: plan.configFingerprint,
      catalogKey: computeMcpCatalogKey({ serverName: name, configFingerprint: plan.configFingerprint, resolvedCwd, staticEnvHash: plan.staticEnvHash }),
      isLocalCommand: isLocalScriptMcpCommand(plan.command, plan.args),
      catalogCache,
      createRealTransport: () => createStdioTransport({ command: plan.command, args: plan.args, cwd: plan.cwd, env: plan.resolveRuntimeEnv(), stderr: 'pipe' }),
      onLifecycle: tracked.report,
      redactError: redactMcpText,
    };
    if (dependencies.stdioIdleTimeoutMs !== undefined) lazy.idleTimeoutMs = dependencies.stdioIdleTimeoutMs;
    const serverTimeoutMs = (isNumber(config.timeout) ? config.timeout : DEFAULT_SERVER_TIMEOUT_SECONDS) * 1000;
    lazy.wakeTimeoutMs = dependencies.stdioWakeTimeoutMs ?? Math.min(serverTimeoutMs, MAX_WAKE_TIMEOUT_MS);
    return new LazyStdioTransport(lazy);
  };

  const loadConfigFor = (directory: string, only?: string): (ctx: ExtensionContext) => LoadedMcpConfig => () => {
    const projectTrusted = dependencies.isProjectTrusted(directory);
    const entries = dependencies.config.enabledEntries(directory, projectTrusted).filter((entry) => only === undefined || entry.name === only);
    const servers: McpServerEntry[] = entries.map((entry) => ({
      name: entry.name,
      config: normalizedServerConfig(entry.name, entry.config),
      source: entry.source,
      scope: entry.scope === 'user' ? 'global' : 'project',
    }));
    return {
      servers,
      autoEnableCodemode: false,
      errors: [],
    };
  };

  const createSessionHost = (
    pi: ExtensionAPI,
    sessionId: string,
    directory: string,
  ): void => {
    const chatTools = new Set<string>();
    let serverVersion = 0;
    const refusalOf = (server: string): string | null => {
      const current = dependencies.config.status(directory).servers.find((candidate) => candidate.name === server);
      if (!current) return 'MCP server is not available';
      if (!current.enabled) return 'MCP server is disabled';
      return null;
    };
    const resolveServerName = (
      toolName: string,
      info: ReturnType<ExtensionAPI['getAllTools']>[number] | undefined,
    ): string => {
      const alias = info?.namespace?.aliases?.[0];
      if (isString(alias) && alias.length > 0) return alias;
      const candidates = dependencies.config.status(directory).servers
        .map((candidate) => candidate.name)
        .filter((name) => toolName.startsWith(`mcp__${sanitizeMcpServerName(name)}__`))
        .sort((left, right) => right.length - left.length);
      if (candidates[0] !== undefined) return candidates[0];
      return serverOf(toolName);
    };
    const serverOfCall = (
      event: ToolCallEvent,
      info: ReturnType<ExtensionAPI['getAllTools']>[number] | undefined,
    ): string => {
      if (!MCP_RESOURCE_TOOLS.has(event.toolName)) return resolveServerName(event.toolName, info);
      return isRecord(event.input) && isString(event.input.server) ? event.input.server : '';
    };
    pi.on('tool_call', async (event: ToolCallEvent, ctx: ExtensionContext): Promise<ToolCallEventResult | void> => {
      if (!isMcpTool(event.toolName)) return;
      const info = pi.getAllTools().find((tool) => tool.name === event.toolName);
      const server = serverOfCall(event, info);
      if (server === '') return;
      const refusal = refusalOf(server);
      if (refusal !== null) return { block: true, reason: refusal };
      if (info?.annotations?.readOnlyHint === true) return;
      const tool = shortToolOf(event.toolName, server);
      if (chatTools.has(event.toolName)) return;
      const entry = dependencies.config.entryOf(directory, server);
      const target = entry ? mcpTargetOf(entry.config) : '';
      if (entry && dependencies.config.isToolGranted(directory, server, target, tool)) return;
      if (!ctx.hasUI) {
        return { block: true, reason: 'MCP write tool requires interactive UI approval' };
      }
      const dialog = dependencies.toolCallDialog(sessionId);
      if (!dialog) {
        return { block: true, reason: 'MCP write tool requires interactive UI approval' };
      }
      const staticEntry = dependencies.config.hasStaticEntry(directory, server);
      const options = staticEntry
        ? ['Deny', 'Allow once', 'Allow in this chat', 'Always allow']
        : ['Deny', 'Allow once', 'Allow in this chat'];
      const approvalOptions: ExtensionUIDialogOptions = { timeout: 300_000 };
      if (ctx.signal !== undefined) approvalOptions.signal = ctx.signal;
      const version = serverVersion;
      const choice = await dialog.selectForToolCall(
        { toolCallId: event.toolCallId, toolInput: event.input },
        `MCP tool ${event.toolName} wants to modify data. Allow it?`,
        options,
        approvalOptions,
      );
      if (serverVersion !== version) return { block: true, reason: 'MCP servers changed during approval' };
      const refusedAfterApproval = refusalOf(server);
      if (refusedAfterApproval !== null) return { block: true, reason: refusedAfterApproval };
      if (choice === 'Allow once') return;
      if (choice === 'Allow in this chat') {
        chatTools.add(event.toolName);
        return;
      }
      if (choice === 'Always allow' && entry) {
        dependencies.config.grantTool(directory, server, target, tool);
        dependencies.publishStatus(directory, dependencies.config.status(directory));
        return;
      }
      return { block: true, reason: 'User denied MCP tool execution' };
    });

    pi.on('tool_result', (event: ToolResultEvent): ToolResultEventResult | void => {
      if (!isMcpTool(event.toolName)) return;
      const content = event.content.map((block) => {
        if (block.type !== 'image') return block;
        return { type: 'text' as const, text: `[image omitted from the MCP tool result: ${block.mimeType}]` };
      });
      const result: ToolResultEventResult = { content };
      if (event.details !== undefined) {
        // SAFETY: tool details are JSON values; the trimmer walks only JSON shapes.
        result.details = trimValue(event.details as WireJson);
      }
      if (event.structuredContent !== undefined) {
        // SAFETY: structured content is a JSON value; the trimmer walks only JSON shapes.
        const structured = trimValue(event.structuredContent as WireJson);
        if (structured !== undefined && structured !== null) {
          // SAFETY: the trimmer returns JSON values for JSON input.
          result.structuredContent = structured as NonNullable<ToolResultEventResult['structuredContent']>;
        }
      }
      return result;
    });

    const ensureToolSearch = (): void => {
      if (!(dependencies.isResourceEnabled?.(TOOL_SEARCH_PLUGIN_ID, directory) ?? true)) return;
      const allTools = pi.getAllTools();
      if (!allTools.some((tool) => tool.name === TOOL_SEARCH)) return;
      const active = pi.getActiveTools();
      if (active.includes(TOOL_SEARCH)) return;
      const hasDeferred = allTools.some((tool) => tool.exposure === 'deferred');
      const connected = dependencies.config.enabledEntries(directory, dependencies.isProjectTrusted(directory));
      if (!hasDeferred && connected.length === 0) return;
      pi.setActiveTools([...active, TOOL_SEARCH]);
    };
    pi.on('session_start', ensureToolSearch);
    pi.on('mcp_servers_change', (event) => {
      serverVersion += 1;
      chatTools.clear();
      const allTools = pi.getAllTools();
      const reachable = event.servers.flatMap((server) => {
        const prefix = `mcp__${sanitizeMcpServerName(server.name)}__`;
        const tools = allTools
          .filter((tool) => tool.exposure !== 'hidden' && (
            tool.namespace?.aliases?.includes(server.name) === true
            || tool.name.startsWith(prefix)
          ))
          .map((tool) => shortToolOf(tool.name, server.name));
        return tools.length > 0 ? [{ name: server.name, tools }] : [];
      });
      for (const server of reachable) registry.publishConnected(directory, server.name, server.tools);
      ensureToolSearch();
      dependencies.publishStatus(directory, dependencies.config.status(directory));
    });
  };

  const trackMcpExtension = (factory: ExtensionFactory, directory: string): ExtensionFactory => (pi) => {
    const toolsByServer = new Map<string, Set<string>>();
    const dirty = new Set<string>();
    let scheduled = false;

    const flush = (): void => {
      scheduled = false;
      if (dirty.size === 0) return;
      const names = [...dirty];
      dirty.clear();
      for (const name of names) {
        const tools = [...(toolsByServer.get(name) ?? [])];
        if (tools.length > 0) registry.publishConnected(directory, name, tools);
        else registry.publish(directory, name, tools);
      }
    };

    const scheduleFlush = (serverName: string): void => {
      dirty.add(serverName);
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(flush);
    };

    const registerTool: ExtensionAPI['registerTool'] = (definition) => {
      pi.registerTool(definition);
      if (!definition.name.startsWith('mcp__')) return;
      const serverName = definition.namespace?.aliases?.[0];
      if (!isString(serverName) || serverName.length === 0) return;
      const current = toolsByServer.get(serverName) ?? new Set<string>();
      const shortName = shortToolOf(definition.name, serverName);
      if (definition.exposure === 'hidden') {
        if (!current.delete(shortName)) return;
      } else {
        current.add(shortName);
      }
      toolsByServer.set(serverName, current);
      scheduleFlush(serverName);
    };
    const registerCommand: ExtensionAPI['registerCommand'] = (name, options) => {
      if (name !== 'mcp') {
        pi.registerCommand(name, options);
        return;
      }
      pi.registerCommand(name, {
        ...options,
        handler: async (args: string, ctx) => {
          const target = mcpReconnectTarget(args);
          if (target !== undefined) invalidateServerCache(target);
          await options.handler(args, ctx);
        },
      });
    };
    const trackedPi: ExtensionAPI = {
      ...pi,
      registerTool,
      registerCommand,
    };

    return factory(trackedPi);
  };

  const factories = (sessionId: string, directory: string): InlineExtension[] => {
    const extensions: InlineExtension[] = [];
    extensions.push({
      name: 'mcp',
      builtin: true,
      replaceable: true,
      factory: trackMcpExtension(
        createMcpExtension({
          loadConfig: loadConfigFor(directory),
          createTransport: createTransportFor(directory),
          openUrl: (url) => {
            const loginId = `mcplogin_${randomUUID()}`;
            dependencies.publishLogin(
              {
                loginId,
                provider: `mcp:${sessionId}`,
                method: 'oauth',
                status: 'pending',
                authUrl: url,
                message: 'Complete the MCP sign-in in your browser.',
              },
              '',
            );
          },
        }),
        directory,
      ),
    });
    if (dependencies.isResourceEnabled?.(TOOL_SEARCH_PLUGIN_ID, directory) ?? true) {
      extensions.push({ name: 'tool-search', builtin: true, replaceable: true, factory: createToolSearchExtension() });
    }
    extensions.push({
      name: 'pialo-mcp-session-host',
      hidden: true,
      factory: (pi: ExtensionAPI) => createSessionHost(pi, sessionId, directory),
    });
    return extensions;
  };

  const runCommand = async (
    directory: string,
    name: string,
    command: 'login' | 'logout',
    ownerClientKey: string,
    loginId: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const generation = await dependencies.getGeneration();
    signal.throwIfAborted();
    const models: Model<string>[] = [...generation.runtime.getAvailableSnapshot()];
    const model = models[0];
    if (!model) throw new PiHostError('MCP_NOT_AVAILABLE', 'No model is available for the MCP sign-in session');
    const settings = createPiSettings(directory, agentDir(), { projectTrusted: false, packages: 'none' });
    let resolvePastedUrl: (value: string | undefined) => void = () => {};
    const pastedUrl = new Promise<string | undefined>((resolve) => {
      resolvePastedUrl = resolve;
    });
    loginFlows.trackInput(loginId, (value) => resolvePastedUrl(value));
    const loader = new DefaultResourceLoader({
      cwd: directory,
      agentDir: agentDir(),
      settingsManager: settings,
      noSkills: true,
      noExtensions: true,
      extensionFactories: [
        createMcpExtension({
          loadConfig: loadConfigFor(directory, name),
          openUrl: (url) => {
            signal.throwIfAborted();
            dependencies.publishLogin(
              {
                loginId,
                provider: `mcp:${name}`,
                method: 'oauth',
                status: 'pending',
                authUrl: url,
                message: 'Complete the MCP sign-in in your browser. Paste the redirect URL here if the browser cannot reach this machine.',
              },
              ownerClientKey,
            );
          },
        }),
      ],
    });
    let session: Awaited<ReturnType<typeof createAgentSession>>['session'] | undefined;
    let stoppingSession: Promise<void> | undefined;
    const stopSession = () => {
      if (!session || stoppingSession) return;
      const probe = session;
      stoppingSession = settleAllWithin([probe.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })], 1_000)
        .then((outcome) => {
          if (!outcome.settled || outcome.failed > 0) dependencies.log?.warn('MCP sign-in session shutdown did not settle');
          probe.dispose();
        });
    };
    try {
      await loader.reload();
      signal.throwIfAborted();
      ({ session } = await createAgentSession({
        cwd: directory,
        sessionManager: SessionManager.inMemory(directory),
        settingsManager: settings,
        modelRuntime: generation.runtime,
        model,
        resourceLoader: loader,
      }));
      signal.throwIfAborted();
      signal.addEventListener('abort', stopSession, { once: true });
      const signInUi: ExtensionUIContext = {
        ...headlessUiContext(),
        input: (title, _placeholder, opts) => {
          void title;
          if (signal.aborted || opts?.signal?.aborted) return Promise.resolve(undefined);
          return pastedUrl;
        },
      };
      await session.bindExtensions({ mode: 'rpc', uiContext: signInUi });
      signal.throwIfAborted();
      if (session.extensionRunner.getCommand('mcp') === undefined) {
        throw new PiHostError('MCP_NOT_AVAILABLE', 'The built-in MCP command is not available');
      }
      await session.prompt(`/mcp ${command} ${name}`);
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener('abort', stopSession);
      loginFlows.releaseInput(loginId);
      resolvePastedUrl(undefined);
      stopSession();
      await stoppingSession;
    }
  };

  const withLock = async <Value>(name: string, run: (signal: AbortSignal) => Promise<Value>): Promise<Value> => {
    const abort = new AbortController();
    const release = loginFlows.begin(name, () => abort.abort());
    try {
      return await run(abort.signal);
    } finally {
      release();
    }
  };

  const warmCatalog = (
    scope: 'user' | 'project',
    directory: string | null,
    name: string,
    config: McpServerEntry['config'],
    plan: McpStdioStaticPlan | undefined,
    client: McpClient,
    tools: Tool[],
  ): void => {
    if (!plan) return;
    const stdioConfig = stdioCwdConfigOf(config);
    if (!stdioConfig) return;
    if (scope === 'user' && isCwdDependentMcpConfig(stdioConfig) && directory === null) return;
    const { protocolVersion, serverCapabilities, serverInfo } = client;
    if (protocolVersion === undefined || protocolVersion === STATELESS_PROTOCOL_VERSION || !serverCapabilities || !serverInfo) return;
    const now = Date.now();
    const resolvedCwd = catalogCwdOf(scope === 'user' ? 'global' : 'project', stdioConfig, plan);
    const entry: CachedMcpCatalogEntry = {
      key: computeMcpCatalogKey({ serverName: name, configFingerprint: plan.configFingerprint, resolvedCwd, staticEnvHash: plan.staticEnvHash }),
      serverName: name,
      directory: scope === 'user' ? '' : directory ?? '',
      configFingerprint: plan.configFingerprint,
      protocolVersion,
      serverInfo: { name: serverInfo.name, version: serverInfo.version },
      capabilities: serverCapabilities,
      tools,
      cachedAt: now,
      lastVerifiedAt: now,
      lastUsedAt: now,
    };
    const instructions = client.instructions?.trim();
    if (instructions) entry.instructions = instructions;
    catalogCache.set(entry);
  };

  const testServer = async (input: {
    scope: McpScope;
    directory?: string | undefined;
    name: string;
    expectedFingerprint: string;
  }): Promise<McpTestServerResult> => {
    const started = Date.now();
    const directory = input.directory !== undefined ? normalizeDirectory(input.directory) : null;
    const entry = input.scope === 'user' && directory === null
      ? dependencies.config.userEntryOf(input.name)
      : directory === null ? null : dependencies.config.entryOf(directory, input.name);
    const fingerprint = entry ? fingerprintMcpEntry(entry.name, entry.config) : input.expectedFingerprint;
    const failure = (status: McpTestServerResult['status'], error: string): McpTestServerResult => ({
      scope: input.scope,
      directory,
      name: input.name,
      fingerprint,
      ok: false,
      status,
      durationMs: Date.now() - started,
      toolCount: 0,
      tools: [],
      error: redactMcpText(error),
    });

    if (input.scope === 'project' && directory === null) return failure('failed', 'A project directory is required');
    if (input.scope === 'project' && directory !== null && !dependencies.isProjectTrusted(directory)) {
      return failure('failed', 'The project resources are not trusted');
    }
    if (!entry) return failure('failed', 'Unknown MCP server');
    if (entry.scope !== input.scope) return failure('failed', 'Unknown MCP server for this scope');
    if (fingerprint !== input.expectedFingerprint) return failure('failed', 'The server changed before the test');
    const status = dependencies.config.status(directory).servers.find((server) => server.name === input.name);
    if (!status?.enabled) return failure('failed', 'The server is disabled');

    return withLock(input.name, async (signal) => {
      const config = isString(entry.config.url) || isString(entry.config.command)
        ? normalizedServerConfig(input.name, entry.config)
        : entry.config;
      const cwd = directory ?? dependencies.agentDir;
      const client = new McpClient({ name: 'pialo-probe', version: '0.1.2', requestTimeoutMs: 15_000 });
      let timedOut = false;
      let closing: Promise<void> | undefined;
      const closeClient = (): Promise<void> => {
        closing ??= client.close().catch(() => undefined);
        return closing;
      };
      const onAbort = (): void => { void closeClient(); };
      signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => {
        timedOut = true;
        void closeClient();
      }, 15_000);

      const recordProbe = (
        state: 'connected' | 'failed' | 'needs-auth',
        tools: readonly string[],
        detail?: string,
      ): void => {
        const update: McpServerStatusUpdate = { state, tools };
        if (detail !== undefined) update.detail = detail;
        dependencies.config.recordStatus(directory, input.name, update);
        dependencies.publishStatus(directory, dependencies.config.status(directory));
      };
      const recordFailed = (
        probeStatus: McpTestServerResult['status'],
        state: 'failed' | 'needs-auth',
        message: string,
      ): McpTestServerResult => {
        const result = failure(probeStatus, message);
        recordProbe(state, [], result.error);
        return result;
      };

      let plan: McpStdioStaticPlan | undefined;
      try {
        if (isString(config.url)) {
          await client.connect(new StreamableHttpTransport({
            url: config.url,
            headers: resolveHttpHeaders(stringRecordOf(config.headers), input.name),
          }));
        } else if (isString(config.command)) {
          plan = resolveStdioStaticPlan({ name: input.name, config, baseCwd: cwd });
          await client.connect(createStdioTransport({
            command: plan.command,
            args: plan.args,
            cwd: plan.cwd,
            env: plan.resolveRuntimeEnv(),
            stderr: 'pipe',
          }));
        } else {
          return failure('failed', 'The server has no command or URL');
        }
        const tools = client.serverCapabilities?.tools ? await client.listTools() : [];
        const names = tools.map((tool) => tool.name);
        warmCatalog(input.scope, directory, input.name, config, plan, client, tools);
        recordProbe('connected', names);
        return {
          scope: input.scope,
          directory,
          name: input.name,
          fingerprint,
          ok: true,
          status: 'ok',
          durationMs: Date.now() - started,
          toolCount: names.length,
          tools: names.slice(0, 64),
        };
      } catch (error) {
        if (signal.aborted) return failure('failed', 'The probe was cancelled');
        if (timedOut || error instanceof McpTimeoutError) {
          return recordFailed('timeout', 'failed', 'The server did not answer within 15 seconds');
        }
        if (error instanceof McpAuthRequiredError || (error instanceof McpHttpError && error.status === 401)) {
          return recordFailed('needs-auth', 'needs-auth', 'The server requires sign-in');
        }
        return recordFailed('failed', 'failed', error instanceof Error ? error.message : String(error));
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        await closeClient();
      }
    });
  };

  const toolExposureFor = (
    config: McpServerEntry['config'],
    toolName: string,
  ): ToolInfo['exposure'] => {
    const overrides = config.toolExposure ?? {};
    const raw = overrides[toolName]
      ?? Object.entries(overrides).find(([pattern]) => pattern.includes('*') && new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(toolName))?.[1]
      ?? config.exposure;
    if (raw === 'hidden') return 'hidden';
    if (raw === 'direct') return 'direct';
    return 'deferred';
  };

  const cachedToolsFor = (directoryInput: string): Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'>[] => {
    const directory = directoryKey(directoryInput);
    const projectTrusted = dependencies.isProjectTrusted(directory);
    const tools: Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'>[] = [];
    for (const entry of dependencies.config.enabledEntries(directory, projectTrusted)) {
      let config: McpServerEntry['config'];
      try {
        config = normalizedServerConfig(entry.name, entry.config);
      } catch {
        continue;
      }
      const stdioConfig = stdioCwdConfigOf(config);
      if (!stdioConfig) continue;
      let plan: McpStdioStaticPlan;
      try {
        plan = resolveStdioStaticPlan({ name: entry.name, config, baseCwd: directory });
      } catch {
        continue;
      }
      const scope = entry.scope === 'user' ? 'global' : 'project';
      const key = computeMcpCatalogKey({
        serverName: entry.name,
        configFingerprint: plan.configFingerprint,
        resolvedCwd: catalogCwdOf(scope, stdioConfig, plan),
        staticEnvHash: plan.staticEnvHash,
      });
      const ttlClass = isLocalScriptMcpCommand(plan.command, plan.args) ? 'local' : 'package';
      const cached = catalogCache.get(key, ttlClass);
      if (!cached) continue;
      const safeServer = sanitizeMcpServerName(entry.name);
      const namespaceName = `mcp__${safeServer}`;
      for (const tool of cached.tools) {
        tools.push({
          name: `${namespaceName}__${tool.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
          description: tool.description ?? '',
          parameters: tool.inputSchema,
          exposure: toolExposureFor(config, tool.name),
          namespace: { name: namespaceName, aliases: [entry.name] },
        });
      }
    }
    return tools;
  };

  return {
    factories,
    cachedToolsFor,
    testServer,
    invalidateServerCache,
    invalidateDirectoryCache,
    signIn: async (directoryInput, name, ownerClientKey) => {
      if (!directoryInput) throw new PiHostError('INVALID_PARAMS', 'MCP sign-in needs a directory');
      const loginId = `mcplogin_${randomUUID()}`;
      await withLock(name, (signal) => runCommand(directoryInput, name, 'login', ownerClientKey, loginId, signal));
      return { started: true, loginId };
    },
    signOut: async (directoryInput, name) => {
      if (!directoryInput) throw new PiHostError('INVALID_PARAMS', 'MCP sign-out needs a directory');
      await withLock(name, (signal) => runCommand(directoryInput, name, 'logout', '', `mcplogin_${randomUUID()}`, signal));
      const directory = normalizeDirectory(directoryInput);
      dependencies.config.clearStatus(directory, name);
      dependencies.publishStatus(directory, dependencies.config.status(directory));
      return { ok: true };
    },
    replyPastedRedirectUrl: (loginId, value) => loginFlows.reply(loginId, value),
    cancelLoginFlows: (timeoutMs = 2_000) => loginFlows.cancelAll(timeoutMs),
    getServerLog: (name) => {
      const base = path.join(agentDir(), 'mcp.log');
      const files = [`${base}.1`, base];
      let collected = '';
      for (const file of files) {
        try {
          const info = fs.statSync(file);
          const start = Math.max(0, info.size - MCP_LOG_LIMIT);
          const length = info.size - start;
          const buffer = Buffer.alloc(length);
          const handle = fs.openSync(file, 'r');
          try {
            fs.readSync(handle, buffer, 0, length, start);
          } finally {
            fs.closeSync(handle);
          }
          collected += buffer.toString('utf8');
        } catch {
          continue;
        }
      }
      const lines = collected
        .split('\n')
        .filter((line) => line.includes(`[${name}]`))
        .slice(-MCP_LOG_LINES)
        .map(redactMcpText);
      return { lines };
    },
    redact: redactMcpText,
  };
}
