import { describe, expect, it } from 'vitest';
import { buildUnpublishedBaseRefCandidates, pickExistingUnpublishedBaseRef } from './unpushed-count-candidates.js';

describe('unpushed-count-candidates', () => {
  it('prefers origin/HEAD, deduplicates refs, and skips the current branch', () => {
    expect(buildUnpublishedBaseRefCandidates('refs/remotes/origin/main', 'main')).toEqual([
      { ref: 'origin/main', fullRef: 'refs/remotes/origin/main' },
      { ref: 'origin/master', fullRef: 'refs/remotes/origin/master' },
      { ref: 'master', fullRef: 'refs/heads/master' },
    ]);
  });

  it('picks the first candidate present in the batched ref list', () => {
    const candidates = buildUnpublishedBaseRefCandidates('refs/remotes/origin/develop', 'feature/x');
    expect(pickExistingUnpublishedBaseRef(candidates, new Set(['refs/heads/main', 'refs/remotes/origin/main']))).toBe('origin/main');
    expect(pickExistingUnpublishedBaseRef(candidates, new Set())).toBeNull();
  });
});
