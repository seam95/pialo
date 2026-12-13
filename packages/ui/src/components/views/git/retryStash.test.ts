import { describe, expect, test } from 'bun:test';

import { createRetryStash } from './retryStash';

type Entry = { ref: string; hash: string; message: string; relativeTime: string };

const makeGit = (
  stashes: Entry[],
  onPush: (message: string) => boolean,
  options: { listFailsBefore?: boolean; listFailsAfter?: boolean; pushFails?: boolean } = {},
) => {
  let pushed = false;
  return {
    listGitStashes: async () => {
      if (pushed ? options.listFailsAfter : options.listFailsBefore) throw new Error('Failed to list stashes');
      return { stashes: stashes.map((entry, index) => ({ ...entry, ref: `stash@{${index}}` })) };
    },
    stashGitChanges: async (_dir: string, payload?: { message?: string }) => {
      pushed = true;
      const message = payload?.message ?? '';
      const created = onPush(message);
      if (options.pushFails) throw new Error('Bad Gateway');
      return { success: true, created, message, output: '' };
    },
  };
};

describe('createRetryStash', () => {
  test('identifies only its own stash even when another worktree auto-stashes against the same branch', async () => {
    const stashes: Entry[] = [];
    const ownHash = 'a'.repeat(40);
    const otherHash = 'b'.repeat(40);
    const git = makeGit(stashes, (message) => {
      stashes.unshift({ ref: 'stash@{0}', hash: ownHash, message: `On feature: ${message}`, relativeTime: 'now' });
      stashes.unshift({ ref: 'stash@{0}', hash: otherHash, message: 'On other: Auto-stash before merge with main [0000beef]', relativeTime: 'now' });
      return true;
    });

    const retry = createRetryStash(git, '/repo', 'merge', 'main');
    expect(await retry.push(true)).toEqual({ pending: true, hash: ownHash });
  });

  test('returns no hash when two new stashes match or when the post-push list fails', async () => {
    const ambiguous: Entry[] = [];
    const retryAmbiguous = createRetryStash(makeGit(ambiguous, (message) => {
      ambiguous.unshift({ ref: 'stash@{0}', hash: 'a'.repeat(40), message: `On feature: ${message}`, relativeTime: 'now' });
      ambiguous.unshift({ ref: 'stash@{0}', hash: 'd'.repeat(40), message: `On feature: ${message}`, relativeTime: 'now' });
      return true;
    }), '/repo', 'merge', 'main');
    expect(await retryAmbiguous.push(true)).toEqual({ pending: true, hash: undefined });

    const unlisted: Entry[] = [];
    const retryUnlisted = createRetryStash(makeGit(unlisted, (message) => {
      unlisted.unshift({ ref: 'stash@{0}', hash: 'a'.repeat(40), message: `On feature: ${message}`, relativeTime: 'now' });
      return true;
    }, { listFailsAfter: true }), '/repo', 'merge', 'main');
    expect(await retryUnlisted.push(true)).toEqual({ pending: true, hash: undefined });
  });

  test('detects whether a failed push may have left a stash behind', async () => {
    const lostReply: Entry[] = [];
    const retryLost = createRetryStash(makeGit(lostReply, (message) => {
      lostReply.unshift({ ref: 'stash@{0}', hash: 'a'.repeat(40), message: `On feature: ${message}`, relativeTime: 'now' });
      return true;
    }, { pushFails: true }), '/repo', 'merge', 'main');
    await expect(retryLost.push(true)).rejects.toThrow('Bad Gateway');
    expect(await retryLost.mayHaveStashed()).toBe(true);

    const existingOnly: Entry[] = [{ ref: 'stash@{0}', hash: 'c'.repeat(40), message: 'On feature: Auto-stash before merge with main [0000beef]', relativeTime: 'now' }];
    const retryFailedClean = createRetryStash(makeGit(existingOnly, () => false, { pushFails: true }), '/repo', 'merge', 'main');
    await expect(retryFailedClean.push(true)).rejects.toThrow('Bad Gateway');
    expect(await retryFailedClean.mayHaveStashed()).toBe(false);

    const retryUnknownAfterFail = createRetryStash(makeGit([], () => false, { pushFails: true, listFailsAfter: true }), '/repo', 'merge', 'main');
    await expect(retryUnknownAfterFail.push(true)).rejects.toThrow('Bad Gateway');
    expect(await retryUnknownAfterFail.mayHaveStashed()).toBe(true);
  });

  test('refuses to push when the stash list cannot be read beforehand', async () => {
    let called = false;
    const retry = createRetryStash(makeGit([], () => { called = true; return true; }, { listFailsBefore: true }), '/repo', 'merge', 'main');
    await expect(retry.push(true)).rejects.toThrow('Failed to list stashes');
    expect(called).toBe(false);
    expect(await retry.mayHaveStashed()).toBe(false);
  });
});
