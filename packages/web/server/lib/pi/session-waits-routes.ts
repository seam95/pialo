import { z } from 'zod';

import type { WireJson, WsMethodName } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { SessionWaitsSnapshot } from '@pialo/contracts';

const listParams = z.object({ sessionId: z.string().min(1) });
const stopParams = z.object({ sessionId: z.string().min(1), waitId: z.string().min(1).optional() });

export const SESSION_WAITS_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'session.listWaits',
  'session.stopWait',
]);

export interface SessionWaitsRoutesDependencies {
  listWaits: (sessionId: string) => Promise<SessionWaitsSnapshot>;
  stopWait: (sessionId: string, waitId: string | undefined) => Promise<SessionWaitsSnapshot>;
  publish?: ((snapshot: SessionWaitsSnapshot) => void) | undefined;
}

export interface SessionWaitsRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson>;
}

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

const wireResult = (value: SessionWaitsSnapshot): WireJson => {
  // SAFETY: the callers pass contract objects the wire carries as JSON.
  return JSON.parse(JSON.stringify(value)) as WireJson;
};

export function createSessionWaitsRoutes(dependencies: SessionWaitsRoutesDependencies): SessionWaitsRoutes {
  return {
    handles: (method) => SESSION_WAITS_METHODS.has(method),
    handleRequest: async (method, params) => {
      if (method === 'session.listWaits') {
        const input = parse(listParams, params);
        return wireResult(await dependencies.listWaits(input.sessionId));
      }
      if (method === 'session.stopWait') {
        const input = parse(stopParams, params);
        const snapshot = await dependencies.stopWait(input.sessionId, input.waitId);
        dependencies.publish?.(snapshot);
        return wireResult(snapshot);
      }
      throw new PiHostError('UNKNOWN_METHOD', `Unknown session waits method: ${String(method)}`);
    },
  };
}
