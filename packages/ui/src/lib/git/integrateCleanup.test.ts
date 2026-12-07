import { expect, test } from 'bun:test';

import { cleanupOutcomeOf, cleanupRequestOf } from './integrateCleanup';

test('requests the worktree cleanup only when the checkbox is on and a path exists', () => {
  expect(cleanupRequestOf(true, '/repo/feature')).toEqual({
    cleanupSourceWorktree: true,
    sourceWorktreePath: '/repo/feature',
  });
  expect(cleanupRequestOf(false, '/repo/feature')).toBeUndefined();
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
