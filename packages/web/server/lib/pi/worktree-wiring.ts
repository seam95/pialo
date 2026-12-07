import { PiHostError } from './errors.js';
import { withSessionTreeLock } from './session-deletion-batches.js';
import { sessionBusyReasonOf } from './session-busy.js';
import type { SessionLifecycle } from './session-lifecycle.js';
import type { PiSessionManager } from './session-manager.js';

export interface SessionMoveInput {
  sessionId: string;
  directory: string;
  sourceDirectory?: string | undefined;
}

export interface WorktreeWiringDependencies {
  dataDir: string;
  lifecycle: Pick<SessionLifecycle, 'isFrozen'>;
  sessionManager: Pick<PiSessionManager, 'relocateSessionDirectory' | 'sessionEntry' | 'directoryOf'>;
  hasBackgroundWork: (sessionId: string) => boolean;
  validateDirectoryPath: (
    candidate: string,
  ) => Promise<{ ok: true; directory: string } | { ok: false; error: string }>;
}

export interface WorktreeWiring {
  moveSession: (input: SessionMoveInput) => Promise<{ sessionId: string; from: string; to: string }>;
}

export const createWorktreeWiring = (dependencies: WorktreeWiringDependencies): WorktreeWiring => ({
  moveSession: (input) => withSessionTreeLock(dependencies.dataDir, input.sessionId, async () => {
    if (dependencies.lifecycle.isFrozen(input.sessionId)) {
      throw new PiHostError('SESSION_BUSY', 'Session deletion is in progress');
    }
    const entry = dependencies.sessionManager.sessionEntry(input.sessionId);
    if (entry !== undefined) {
      const busy = sessionBusyReasonOf(entry, dependencies.hasBackgroundWork);
      if (busy !== null) throw new PiHostError('SESSION_BUSY', busy);
    }
    const validated = await dependencies.validateDirectoryPath(input.directory);
    if (!validated.ok) throw new PiHostError('DIRECTORY_INVALID', validated.error);
    const sourceDirectory = input.sourceDirectory ?? await dependencies.sessionManager.directoryOf(input.sessionId);
    if (sourceDirectory === null) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
    }
    const moved = await dependencies.sessionManager.relocateSessionDirectory({
      sessionId: input.sessionId,
      sourceDirectory,
      destinationDirectory: validated.directory,
      lockDirectory: false,
    });
    return { sessionId: moved.sessionId, from: moved.from, to: moved.to };
  }),
});
