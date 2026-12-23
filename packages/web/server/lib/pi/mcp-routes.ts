import { z } from 'zod';
import type { CatalogRefreshResult, McpStatusSnapshot, WireJson, WsMethodName, WsPushData } from '@pialo/contracts';

import { isRecord } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { McpConfigRuntime } from './mcp-config.js';
import type { McpHost } from './mcp-host.js';
import { normalizeDirectory, sameProjectStorageDirectory } from './project-directory.js';

const scope = z.enum(['user', 'project']);
const directory = z.string().min(1).optional();
const serverName = z.string().min(1);
const serverConfig = z.custom<WireJson>((value) => isRecord(value));

const schemas = {
  status: z.object({ directory }),
  getConfig: z.object({ scope, directory }),
  addServer: z.object({ scope, directory, name: serverName, config: serverConfig, expectedFingerprint: z.string().optional() }),
  updateServer: z.object({ scope, directory, name: serverName, config: serverConfig, expectedFingerprint: z.string().optional() }),
  removeServer: z.object({ scope, directory, name: serverName, expectedFingerprint: z.string().optional() }),
  setServerEnabled: z.object({
    scope: z.enum(['global', 'project']).optional(),
    directory,
    name: serverName,
    enabled: z.boolean(),
    temporary: z.boolean().optional(),
  }),
  revokeToolGrants: z.object({ directory: z.string().min(1), name: serverName }),
  reload: z.object({ directory }),
  signIn: z.object({ directory, name: serverName }),
  signOut: z.object({ directory, name: serverName }),
  getServerLog: z.object({ name: serverName }),
  testServer: z.object({
    scope,
    directory,
    name: serverName,
    expectedFingerprint: z.string().min(1),
  }),
} satisfies Record<string, z.ZodType>;

export const MCP_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'mcp.status',
  'mcp.getConfig',
  'mcp.addServer',
  'mcp.updateServer',
  'mcp.removeServer',
  'mcp.setServerEnabled',
  'mcp.revokeToolGrants',
  'mcp.reload',
  'mcp.signIn',
  'mcp.signOut',
  'mcp.getServerLog',
  'mcp.testServer',
]);

function wire<Value>(value: Value): WireJson {
  // SAFETY: every MCP result is assembled from contract values and JSON primitives.
  return value as WireJson;
}

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

export interface McpRoutesDependencies {
  config: McpConfigRuntime;
  host: McpHost;
  reloadDirectory?: (directory: string) => Promise<void>;
  refreshCatalog?: (scope: 'global' | 'project', directory: string | null) => Promise<CatalogRefreshResult>;
  publishCatalogChanged?: (scope: 'global' | 'project', directory: string | null) => void;
  publishStatus?: (directory: string | null, status: McpStatusSnapshot) => void;
}

export function publishMcpStatus(
  push: (data: WsPushData) => void,
  statusOf: (directory: string) => McpStatusSnapshot,
  activeDirectories: () => string[],
  directory: string | null,
  status: McpStatusSnapshot,
): void {
  if (directory !== null) {
    push({ directory, status });
    const normalized = normalizeDirectory(directory);
    for (const active of activeDirectories()) {
      if (normalizeDirectory(active) === normalized) continue;
      if (sameProjectStorageDirectory(active, normalized)) {
        push({ directory: active, status: statusOf(active) });
      }
    }
    return;
  }
  push({ directory: null, status });
  for (const active of activeDirectories()) {
    push({ directory: active, status: statusOf(active) });
  }
}

export interface McpRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (
    method: WsMethodName,
    params: WireJson,
    clientKey: string,
  ) => Promise<WireJson>;
}

export function createMcpRoutes(dependencies: McpRoutesDependencies): McpRoutes {
  const publishAndRefresh = async (
    scope: 'user' | 'project',
    directory: string | null | undefined,
    status: McpStatusSnapshot,
  ): Promise<void> => {
    const catalogScope = scope === 'user' ? 'global' as const : 'project' as const;
    const catalogDirectory = scope === 'user' ? null : status.directory;
    dependencies.publishStatus?.(directory ?? null, status);
    await dependencies.refreshCatalog?.(catalogScope, catalogDirectory);
    dependencies.publishCatalogChanged?.(catalogScope, catalogDirectory);
  };

  return {
    handles: (method) => MCP_METHODS.has(method),
    handleRequest: async (method, params, clientKey) => {
      switch (method) {
        case 'mcp.status': {
          const input = parse(schemas.status, params);
          return wire(dependencies.config.status(input.directory));
        }
        case 'mcp.getConfig': {
          const input = parse(schemas.getConfig, params);
          return wire(dependencies.config.getConfig(input.scope, input.directory));
        }
        case 'mcp.addServer': {
          const input = parse(schemas.addServer, params);
          const expected = input.expectedFingerprint;
          const result = dependencies.config.addServer(input.scope, input.directory, input.name, input.config, expected);
          await publishAndRefresh(input.scope, result.status.directory, result.status);
          return wire(result);
        }
        case 'mcp.updateServer': {
          const input = parse(schemas.updateServer, params);
          const expected = input.expectedFingerprint;
          const result = dependencies.config.updateServer(input.scope, input.directory, input.name, input.config, expected);
          dependencies.host.invalidateServerCache(input.name);
          await publishAndRefresh(input.scope, result.status.directory, result.status);
          return wire(result);
        }
        case 'mcp.removeServer': {
          const input = parse(schemas.removeServer, params);
          const result = dependencies.config.removeServer(input.scope, input.directory, input.name, input.expectedFingerprint);
          dependencies.host.invalidateServerCache(input.name);
          await publishAndRefresh(input.scope, result.status.directory, result.status);
          return wire(result);
        }
        case 'mcp.setServerEnabled': {
          const input = parse(schemas.setServerEnabled, params);
          const status = dependencies.config.setServerEnabled(input.directory, input.name, input.enabled, input.scope, input.temporary);
          const target = input.scope ?? (input.directory === undefined ? 'global' : 'project');
          await publishAndRefresh(target === 'global' ? 'user' : 'project', status.directory, status);
          return wire(status);
        }
        case 'mcp.revokeToolGrants': {
          const input = parse(schemas.revokeToolGrants, params);
          const status = dependencies.config.revokeToolGrants(input.directory, input.name);
          await publishAndRefresh('project', status.directory, status);
          return wire(status);
        }
        case 'mcp.reload': {
          const input = parse(schemas.reload, params);
          dependencies.host.invalidateDirectoryCache(input.directory);
          if (input.directory !== undefined) await dependencies.reloadDirectory?.(input.directory);
          return wire(dependencies.config.reload(input.directory));
        }
        case 'mcp.signIn': {
          const input = parse(schemas.signIn, params);
          return wire(dependencies.host.signIn(input.directory, input.name, clientKey));
        }
        case 'mcp.signOut': {
          const input = parse(schemas.signOut, params);
          return wire(dependencies.host.signOut(input.directory, input.name));
        }
        case 'mcp.getServerLog': {
          const input = parse(schemas.getServerLog, params);
          return wire(dependencies.host.getServerLog(input.name));
        }
        case 'mcp.testServer': {
          const input = parse(schemas.testServer, params);
          return wire(await dependencies.host.testServer(input));
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown MCP method: ${String(method)}`);
      }
    },
  };
}

