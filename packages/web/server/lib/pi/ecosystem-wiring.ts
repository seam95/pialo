import { z } from 'zod';
import { WS_METHODS, type ExtUiResponse, type WireJson, type WsMethodName } from '@pialo/contracts';

import { isRecord } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { GovernanceRoutes } from './governance-routes.js';
import { GOVERNANCE_METHODS } from './governance-routes.js';
import type { ImportRoutes } from './import-routes.js';
import { IMPORT_METHODS } from './import-routes.js';
import type { McpRoutes } from './mcp-routes.js';
import { MCP_METHODS } from './mcp-routes.js';
import type { ResourcesRoutes } from './resources-routes.js';
import { RESOURCES_METHODS } from './resources-routes.js';
import type { SessionTodosRoutes } from './todos-routes.js';
import { SESSION_TODOS_METHODS } from './todos-routes.js';
import { SUBSESSIONS_METHODS, type SubsessionsRoutes } from './subsessions-routes.js';
import type { SessionWaitsRoutes } from './session-waits-routes.js';
import { SESSION_WAITS_METHODS } from './session-waits-routes.js';
import { LEAD_METHODS } from './session-lead/routes.js';
import { PLAN_MODE_METHODS, type PlanModeRoutes } from './plan-mode/routes.js';
import { SESSION_DELETION_METHODS, type SessionDeletionRequestContext, type SessionDeletionRoutes } from './session-deletion-routes.js';
import type { PiSessionManager } from './session-manager.js';
import type { WebUiRuntime } from './web-ui-context.js';
import type { VisualizationWsRoutes } from '../visualize/ws-routes.js';

const extUiReply = z.object({
  id: z.string().min(1),
  value: z.union([z.string(), z.boolean(), z.null()]),
  reason: z.string().max(4000).optional(),
});

const respondToTool = z.object({
  sessionId: z.string().min(1),
  toolCallId: z.string().min(1),
  response: z.custom<Record<string, WireJson>>((value) => isRecord(value)),
});

export const ECOSYSTEM_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'session.extUiReply',
  'session.respondToTool',
  ...MCP_METHODS,
  ...GOVERNANCE_METHODS,
  ...IMPORT_METHODS,
  ...RESOURCES_METHODS,
  ...SESSION_TODOS_METHODS,
  ...SESSION_DELETION_METHODS,
  ...SUBSESSIONS_METHODS,
  WS_METHODS.visualizeListStates,
  WS_METHODS.visualizeSetState,
  ...SESSION_WAITS_METHODS,
  ...LEAD_METHODS,
  ...PLAN_MODE_METHODS,
]);

export interface EcosystemWiringDependencies {
  sessionManager: PiSessionManager;
  webUiRuntime: WebUiRuntime;
  mcpRoutes?: McpRoutes;
  governanceRoutes?: GovernanceRoutes;
  importRoutes?: ImportRoutes;
  resourcesRoutes?: ResourcesRoutes;
  todosRoutes?: SessionTodosRoutes;
  planModeRoutes?: PlanModeRoutes;
  subsessionsRoutes?: SubsessionsRoutes;
  sessionWaitsRoutes?: SessionWaitsRoutes;
  leadRoutes?: { handles: (method: WsMethodName) => boolean; handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson> };
  deletionRoutes?: SessionDeletionRoutes;
  visualizeRoutes: VisualizationWsRoutes;
}

export interface EcosystemWiring {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (
    method: WsMethodName,
    params: WireJson,
    context: SessionDeletionRequestContext,
  ) => Promise<WireJson>;
}

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

export function createEcosystemWiring(dependencies: EcosystemWiringDependencies): EcosystemWiring {
  return {
    handles: (method) => ECOSYSTEM_METHODS.has(method),
    handleRequest: async (method, params, context) => {
      const { clientKey } = context;
      if (dependencies.visualizeRoutes.handles(method)) {
        return dependencies.visualizeRoutes.handleRequest(method, params);
      }
      if (dependencies.deletionRoutes?.handles(method) === true) {
        return dependencies.deletionRoutes.handleRequest(method, params, context);
      }
      if (dependencies.mcpRoutes?.handles(method) === true) {
        return dependencies.mcpRoutes.handleRequest(method, params, clientKey);
      }
      if (dependencies.governanceRoutes?.handles(method) === true) {
        return dependencies.governanceRoutes.handleRequest(method, params);
      }
      if (dependencies.importRoutes?.handles(method) === true) {
        return dependencies.importRoutes.handleRequest(method, params, clientKey);
      }
      if (dependencies.resourcesRoutes?.handles(method) === true) {
        return dependencies.resourcesRoutes.handleRequest(method, params);
      }
      if (dependencies.todosRoutes?.handles(method) === true) {
        return dependencies.todosRoutes.handleRequest(method, params);
      }
      if (dependencies.planModeRoutes?.handles(method) === true) {
        return dependencies.planModeRoutes.handleRequest(method, params);
      }
      if (dependencies.subsessionsRoutes?.handles(method) === true) {
        return dependencies.subsessionsRoutes.handleRequest(method, params);
      }
      if (dependencies.leadRoutes?.handles(method) === true) {
        return dependencies.leadRoutes.handleRequest(method, params);
      }
      if (dependencies.sessionWaitsRoutes?.handles(method) === true) {
        return dependencies.sessionWaitsRoutes.handleRequest(method, params);
      }
      switch (method) {
        case 'session.extUiReply': {
          const input = parse(extUiReply, params);
          const response: ExtUiResponse = { id: input.id, value: input.value };
          if (input.reason !== undefined) response.reason = input.reason;
          return dependencies.webUiRuntime.reply(response);
        }
        case 'session.respondToTool': {
          const input = parse(respondToTool, params);
          return dependencies.sessionManager.respondToTool(
            input.sessionId,
            input.toolCallId,
            input.response,
          );
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown ecosystem method: ${String(method)}`);
      }
    },
  };
}
