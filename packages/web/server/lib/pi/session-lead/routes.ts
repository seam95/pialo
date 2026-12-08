import { z } from 'zod';

import type { WireJson, WsChannel, WsMethodName, WsPushData } from '@pialo/contracts';

import { PiHostError } from '../errors.js';
import type { SessionLeadRuntime } from './runtime.js';

export const LEAD_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'lead.setEnabled',
  'lead.readBrief',
  'lead.dismissSuggestion',
  'lead.handOverSession',
]);

const setEnabledParams = z.object({ sessionId: z.string().min(1), directory: z.string().min(1), enabled: z.boolean() });
const readBriefParams = z.object({ sessionId: z.string().min(1) });
const dismissParams = z.object({ sessionId: z.string().min(1), suggestion: z.string().min(1).max(300) });
const handOverParams = z.object({ sessionId: z.string().min(1), directory: z.string().min(1), leadSessionId: z.string().min(1) });

export interface SessionLeadRoutes {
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

interface LeadRouteResult {
  active?: boolean;
  text?: string;
  chars?: number;
  strands?: string[];
  dismissed?: true;
  handedOver?: true;
}

const wireResult = (value: LeadRouteResult): WireJson => {
  // SAFETY: the callers pass contract objects the wire carries as JSON.
  return JSON.parse(JSON.stringify(value)) as WireJson;
};

export function createSessionLeadRoutes(runtime: SessionLeadRuntime): SessionLeadRoutes {
  return {
    handles: (method) => LEAD_METHODS.has(method),
    handleRequest: async (method, params) => {
      if (method === 'lead.setEnabled') {
        const input = parse(setEnabledParams, params);
        return wireResult(await runtime.setEnabled(input));
      }
      if (method === 'lead.readBrief') {
        const input = parse(readBriefParams, params);
        return wireResult(await runtime.readBrief(input));
      }
      if (method === 'lead.dismissSuggestion') {
        const input = parse(dismissParams, params);
        return wireResult(await runtime.dismissSuggestion(input));
      }
      if (method === 'lead.handOverSession') {
        const input = parse(handOverParams, params);
        return wireResult(await runtime.handOverSession(input));
      }
      throw new PiHostError('UNKNOWN_METHOD', `Unknown lead method: ${String(method)}`);
    },
  };
}

export type LeadPush = (channel: WsChannel, data: WsPushData) => void;
