import type { IntegrateCleanupRequest, IntegrateCleanupResult } from './integrateWorktreeCommits';

export type IntegrateCleanupOutcome = 'removed' | 'kept' | 'none';

export const cleanupRequestOf = (
  cleanupWorktree: boolean,
  worktreePath: string,
): IntegrateCleanupRequest | undefined => (
  worktreePath !== ''
    ? { cleanupSourceWorktree: cleanupWorktree, sourceWorktreePath: worktreePath }
    : undefined
);

export const cleanupOutcomeOf = (cleanup: IntegrateCleanupResult | undefined): IntegrateCleanupOutcome => {
  if (cleanup === undefined) return 'none';
  return cleanup.status === 'removed' ? 'removed' : 'kept';
};
