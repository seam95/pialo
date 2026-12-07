import { z } from 'zod';

import type {
  SessionSummary,
  SubsessionProposal,
  SubsessionQueuedNotesSnapshot,
  WireJson,
  WsMethodName,
} from '@pialo/contracts';

import { PiHostError } from './errors.js';

const listParams = z.object({ parentSessionId: z.string().min(1) });
const takeOverParams = z.object({ sessionId: z.string().min(1), directory: z.string().min(1) });
const proposalParams = z.object({
  parentSessionId: z.string().min(1),
  proposalId: z.string().regex(/^task_[a-f0-9]{8,}$/),
});

export const SUBSESSIONS_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'subsession.listProposals',
  'subsession.startProposal',
  'subsession.dismissProposal',
  'subsession.listQueuedNotes',
  'subsession.resumeWake',
  'subsession.takeOver',
]);

export interface SubsessionsRoutesDependencies {
  listProposals: (parentSessionId: string) => Promise<SubsessionProposal[]>;
  listQueuedNotes?: ((parentSessionId: string) => Promise<SubsessionQueuedNotesSnapshot>) | undefined;
  resumeWake?: ((sessionId: string) => Promise<SubsessionQueuedNotesSnapshot>) | undefined;
  takeOverSubsession?: ((input: { sessionId: string; directory: string }) => Promise<{ detached: true; parentSessionId: string | null }>) | undefined;
  startProposal: (input: { parentSessionId: string; proposalId: string }) => Promise<SessionSummary>;
  dismissProposal: (input: { parentSessionId: string; proposalId: string }) => Promise<void>;
  publish?: ((parentSessionId: string, proposals: SubsessionProposal[]) => void) | undefined;
}

export interface SubsessionsRoutes {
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

const wireResult = <Value>(value: Value): WireJson => {
  // SAFETY: the callers pass contract objects the wire carries as JSON.
  return JSON.parse(JSON.stringify(value)) as WireJson;
};

export function createSubsessionsRoutes(dependencies: SubsessionsRoutesDependencies): SubsessionsRoutes {
  const publish = async (parentSessionId: string): Promise<void> => {
    if (!dependencies.publish) return;
    dependencies.publish(parentSessionId, await dependencies.listProposals(parentSessionId));
  };

  return {
    handles: (method) => SUBSESSIONS_METHODS.has(method),
    handleRequest: async (method, params) => {
      switch (method) {
        case 'subsession.listProposals': {
          const input = parse(listParams, params);
          return wireResult({ proposals: await dependencies.listProposals(input.parentSessionId) });
        }
        case 'subsession.startProposal': {
          const input = parse(proposalParams, params);
          const session = await dependencies.startProposal(input);
          await publish(input.parentSessionId);
          return wireResult({ session });
        }
        case 'subsession.dismissProposal': {
          const input = parse(proposalParams, params);
          await dependencies.dismissProposal(input);
          await publish(input.parentSessionId);
          return wireResult({ dismissed: true });
        }
        case 'subsession.listQueuedNotes': {
          const input = parse(listParams, params);
          const snapshot = dependencies.listQueuedNotes
            ? await dependencies.listQueuedNotes(input.parentSessionId)
            : { parentSessionId: input.parentSessionId, notes: [], wakePausedReason: null };
          return wireResult(snapshot);
        }
        case 'subsession.takeOver': {
          if (!dependencies.takeOverSubsession) {
            throw new PiHostError('UNKNOWN_METHOD', 'Session takeover is unavailable');
          }
          const input = parse(takeOverParams, params);
          return wireResult(await dependencies.takeOverSubsession(input));
        }
        case 'subsession.resumeWake': {
          const input = parse(listParams, params);
          const snapshot = dependencies.resumeWake
            ? await dependencies.resumeWake(input.parentSessionId)
            : { parentSessionId: input.parentSessionId, notes: [], wakePausedReason: null };
          return wireResult({ resumed: true, snapshot });
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown subsession method: ${String(method)}`);
      }
    },
  };
}
