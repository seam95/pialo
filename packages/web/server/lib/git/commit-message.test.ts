import { describe, expect, it, vi } from 'vitest';

import { CommitMessageError, createCommitMessageGenerator, type CommitMessageReader } from './commit-message.js';

const readerOf = (overrides: Partial<CommitMessageReader> = {}): CommitMessageReader => ({
  stagedFiles: async () => [{ path: 'src/staged.ts', index: 'M' }],
  diffs: async (_directory, paths) => new Map(paths.map((path) => [path, `diff --git a/${path}`])),
  recentMessages: async () => [],
  ...overrides,
});

describe('commit message generator', () => {
  it('describes staged files only', async () => {
    const reader = readerOf({
      stagedFiles: async () => [
        { path: 'src/staged.ts', index: 'M' },
        { path: 'src/untracked.ts', index: '?' },
      ],
    });
    const complete = vi.fn(async () => 'feat: add the staged file');
    const generate = createCommitMessageGenerator({ complete, reader });

    await expect(generate({ directory: '/repo' })).resolves.toBe('feat: add the staged file');

    const input = String(complete.mock.calls[0]?.[0] ?? '');
    expect(input).toContain('src/staged.ts');
    expect(input).not.toContain('src/untracked.ts');
  });

  it('refuses to generate without staged files', async () => {
    const complete = vi.fn(async () => 'feat: unused');
    const generate = createCommitMessageGenerator({
      complete,
      reader: readerOf({ stagedFiles: async () => [] }),
    });

    await expect(generate({ directory: '/repo' })).rejects.toMatchObject({ code: 'no_staged_changes' });
    expect(complete).not.toHaveBeenCalled();
  });

  it('passes the requested model through', async () => {
    const complete = vi.fn(async () => 'fix: pass the model');
    const generate = createCommitMessageGenerator({ complete, reader: readerOf() });

    await generate({ directory: '/repo', model: { provider: 'anthropic', id: 'claude' } });

    expect(complete).toHaveBeenCalledWith(expect.any(String), { provider: 'anthropic', id: 'claude' });
  });

  it('reports an empty model answer', async () => {
    const generate = createCommitMessageGenerator({
      complete: vi.fn(async () => null),
      reader: readerOf(),
    });

    await expect(generate({ directory: '/repo' })).rejects.toBeInstanceOf(CommitMessageError);
    await expect(generate({ directory: '/repo' })).rejects.toMatchObject({ code: 'empty_message' });
  });
});
