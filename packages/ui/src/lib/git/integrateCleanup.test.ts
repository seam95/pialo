import { expect, test } from 'bun:test';

import { cleanupOutcomeOf, cleanupRequestOf } from './integrateCleanup';

test('sends the checkbox choice explicitly and only when a worktree path exists', () => {
  expect(cleanupRequestOf(true, '/repo/feature')).toEqual({
    cleanupSourceWorktree: true,
    sourceWorktreePath: '/repo/feature',
  });
  expect(cleanupRequestOf(false, '/repo/feature')).toEqual({
    cleanupSourceWorktree: false,
    sourceWorktreePath: '/repo/feature',
  });
  expect(cleanupRequestOf(true, '')).toBeUndefined();
});

test('treats only a removed worktree as a finished cleanup', () => {
  expect(cleanupOutcomeOf(undefined)).toBe('none');
  expect(cleanupOutcomeOf({
    status: 'removed',
    directory: '/repo/feature',
    branch: 'feature',
    branchDeleted: true,
    relocatedSessionIds: [],
  })).toBe('removed');
  expect(cleanupOutcomeOf({
    status: 'skipped',
    directory: '/repo/feature',
    reason: 'active_sessions',
    message: 'busy',
  })).toBe('kept');
  expect(cleanupOutcomeOf({
    status: 'failed',
    directory: '/repo/feature',
    message: 'locked',
  })).toBe('kept');
});
