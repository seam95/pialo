import { describe, expect, it, vi } from 'vitest';

import { createRemoteRefRefresher, isRefreshableRemoteRef } from './refresh-remote-ref.js';

const SHA = 'a'.repeat(40);
const NEXT_SHA = 'b'.repeat(40);

const createRun = (responses) => vi.fn(async (_directory, args) => {
  if (args[0] === 'fetch') return responses.fetch ?? { success: true, stdout: '' };
  if (args[0] === 'rev-parse') return responses.revParse ?? { success: true, stdout: `${SHA}\n` };
  return { success: false, message: 'unexpected command' };
});

describe('remote ref refresh', () => {
  it('accepts a remote-tracking ref and refuses anything else', () => {
    expect(isRefreshableRemoteRef('origin/main')).toBe(true);
    expect(isRefreshableRemoteRef('upstream/release/2.8')).toBe(true);
    for (const ref of ['main', '--upload-pack=evil', 'origin/--flag', 'origin/../etc', 'origin/', 'origin/main; rm -rf /', '']) {
      expect(isRefreshableRemoteRef(ref)).toBe(false);
    }
  });

  it('fetches the branch and reports refreshed only when the commit changes', async () => {
    let calls = 0;
    const run = vi.fn(async (_directory, args) => {
      if (args[0] === 'fetch') return { success: true, stdout: '' };
      if (args[0] === 'rev-parse') {
        calls += 1;
        return { success: true, stdout: `${calls === 1 ? SHA : NEXT_SHA}\n` };
      }
      return { success: false, message: 'unexpected command' };
    });
    const refresher = createRemoteRefRefresher({ run });

    await expect(refresher.refresh('/repo', 'origin/main')).resolves.toEqual({
      refreshed: true,
      ref: 'origin/main',
      sha: NEXT_SHA,
      error: null,
    });
    expect(run.mock.calls[0][1]).toEqual(['rev-parse', '--verify', '--', 'refs/remotes/origin/main']);
    expect(run.mock.calls[1][1]).toEqual(['fetch', '--quiet', '--no-tags', '--', 'origin', 'main']);
    expect(run.mock.calls[2][1]).toEqual(['rev-parse', '--verify', '--', 'refs/remotes/origin/main']);

    const unchanged = createRemoteRefRefresher({ run: createRun({}) });
    await expect(unchanged.refresh('/repo', 'origin/main')).resolves.toEqual({
      refreshed: false,
      ref: 'origin/main',
      sha: SHA,
      error: null,
    });
  });

  it('collapses concurrent refreshes of the same ref', async () => {
    let release;
    let revParseCount = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    const run = vi.fn(async (_directory, args) => {
      if (args[0] === 'fetch') { await gate; return { success: true, stdout: '' }; }
      revParseCount += 1;
      return { success: true, stdout: revParseCount === 1 ? SHA : NEXT_SHA };
    });
    const refresher = createRemoteRefRefresher({ run });

    const first = refresher.refresh('/repo', 'origin/main');
    const second = refresher.refresh('/repo', 'origin/main');
    release();
    const [left, right] = await Promise.all([first, second]);

    expect(left.refreshed).toBe(true);
    expect(right).toEqual(left);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not fetch again inside the cooldown window', async () => {
    let clock = 1_000;
    const run = createRun({});
    const refresher = createRemoteRefRefresher({ run, now: () => clock, cooldownMs: 100 });

    await refresher.refresh('/repo', 'origin/main');
    clock += 50;
    await expect(refresher.refresh('/repo', 'origin/main')).resolves.toMatchObject({ refreshed: false });
    expect(run).toHaveBeenCalledTimes(3);

    clock += 100;
    await refresher.refresh('/repo', 'origin/main');
    expect(run).toHaveBeenCalledTimes(6);
  });

  it('reports a fetch failure without touching the ref and backs off briefly', async () => {
    let clock = 1_000;
    const run = createRun({ fetch: { success: false, message: 'no such remote' } });
    const refresher = createRemoteRefRefresher({ run, now: () => clock });

    await expect(refresher.refresh('/repo', 'origin/main')).resolves.toEqual({
      refreshed: false,
      ref: 'origin/main',
      sha: null,
      error: 'no such remote',
    });
    const afterFailure = run.mock.calls.length;
    await expect(refresher.refresh('/repo', 'origin/main')).resolves.toEqual({
      refreshed: false,
      ref: 'origin/main',
      sha: null,
      error: null,
    });
    expect(run.mock.calls.length).toBe(afterFailure);
  });

  it('rejects a ref that is not a remote-tracking branch without running git', async () => {
    const run = createRun({});
    const refresher = createRemoteRefRefresher({ run });

    await expect(refresher.refresh('/repo', 'main')).resolves.toMatchObject({ refreshed: false, ref: null });
    expect(run).not.toHaveBeenCalled();
  });
});
