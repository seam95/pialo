import { PiHostError } from './errors.js';
import { lineageOfManager } from './session-lineage.js';
import { MAX_SUBSESSION_DEPTH, depthOfParentLineage, type SubsessionCaps } from './subsession-caps.js';
import type { CreateSubsessionInput } from './delegation-operations.js';
import type { SessionSummary } from '@pialo/contracts';
import type { StartSessionInput } from './subsessions-tools.js';

interface GateEntry {
  session: { sessionManager: Parameters<typeof lineageOfManager>[0] };
}

export interface ManagedStartGateDependencies {
  getSessionEntry: (sessionId: string) => GateEntry | undefined;
  familyRootOf: (sessionId: string) => string;
  caps: SubsessionCaps;
  createSubsession: (input: CreateSubsessionInput) => Promise<SessionSummary>;
}

export function createManagedStartGate(dependencies: ManagedStartGateDependencies) {
  return (sessionId: string, input: StartSessionInput): Promise<SessionSummary> => {
    const callerEntry = dependencies.getSessionEntry(sessionId);
    const callerLineage = callerEntry ? lineageOfManager(callerEntry.session.sessionManager) : null;
    const root = dependencies.familyRootOf(sessionId);
    const refuse = (message: string): Promise<SessionSummary> => Promise.reject(new PiHostError('INVALID_PARAMS', message));
    if (input.ownWork === true) {
      const callerManaged = callerLineage?.ownership === 'managed';
      if (callerManaged && depthOfParentLineage(callerLineage) >= MAX_SUBSESSION_DEPTH) {
        return refuse(`Managed subsessions nest at most ${MAX_SUBSESSION_DEPTH} levels deep.`);
      }
      if (callerLineage !== null && !callerManaged) {
        return refuse('own_work is only available from a top-level session or inside a managed subsession.');
      }
      if (dependencies.caps.canStartManaged(root).ok !== true) {
        return refuse('This family already runs the maximum number of concurrent managed subsessions (6).');
      }
    }
    if (callerLineage?.ownership === 'managed') {
      if (input.ownWork !== true) {
        return refuse('Inside a managed subsession, nested work is always managed: pass own_work: true.');
      }
      if (input.startedBy === 'offer' || input.startedBy === 'own_initiative') {
        return refuse('A managed subsession cannot offer new sessions or start its own initiatives.');
      }
    }
    if (input.context === 'fork') {
      if (input.ownWork === true || callerLineage?.ownership === 'managed') {
        return refuse('Managed nesting always starts a fresh session; context fork is not available here.');
      }
    } else if (dependencies.caps.canAutoStart(root).ok !== true) {
      return refuse('This family already reached its automatic session start cap; ask the user before starting another session.');
    }
    return dependencies.createSubsession({
      parentSessionId: input.parentSessionId,
      toolCallId: input.toolCallId,
      directory: input.directory,
      task: input.prompt,
      title: input.title,
      config: input.config,
      background: input.background,
      context: input.context,
      name: input.name,
      ownership: input.ownWork === true ? 'managed' : 'collaborative',
      wakeWhenDone: input.wakeWhenDone,
      useWorktree: input.useWorktree,
      startedBy: input.startedBy,
    }).then((summary) => {
      if (input.context !== 'fork') dependencies.caps.noteAutoStart(root);
      if (input.ownWork === true) dependencies.caps.noteManagedStart(root, summary.sessionId);
      return summary;
    });
  };
}
