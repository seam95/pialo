import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createGitWorktreeRemoval } from './worktree-git-removal.js';

describe('createGitWorktreeRemoval', () => {
  it('checks cleanliness before using double --force when overrideLock is true and force is false', async () => {
    const gitDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-wt-rm-'));
    try {
      const calls = [];
      const runGit = vi.fn(async (_cwd, args) => {
        calls.push(args);
        if (args.includes('rev-parse') && args.includes('--absolute-git-dir')) {
          return { success: true, exitCode: 0, stdout: `${gitDir}\n`, stderr: '', message: '' };
        }
        return { success: true, exitCode: 0, stdout: '', stderr: '', message: '' };
      });
      const remove = createGitWorktreeRemoval({ runGit, isRegistered: async () => false });
      await expect(remove('/repo', '/repo/wt', '/repo/wt', async () => {}, true, false)).resolves.toBe(true);
      const removeCall = calls.find((args) => args.includes('worktree') && args.includes('remove'));
      expect(removeCall?.filter((arg) => arg === '--force')).toHaveLength(2);
    } finally {
      await fs.rm(gitDir, { recursive: true, force: true });
    }
  });

  it('refuses to override a lock when a force:false worktree has uncommitted changes', async () => {
    const gitDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-wt-rm-'));
    try {
      const runGit = vi.fn(async (_cwd, args) => {
        if (args.includes('rev-parse') && args.includes('--absolute-git-dir')) {
          return { success: true, exitCode: 0, stdout: `${gitDir}\n`, stderr: '', message: '' };
        }
        if (args.includes('status')) return { success: true, exitCode: 0, stdout: ' M file.txt\n', stderr: '', message: '' };
        return { success: true, exitCode: 0, stdout: '', stderr: '', message: '' };
      });
      const remove = createGitWorktreeRemoval({ runGit, isRegistered: async () => true });
      await expect(remove('/repo', '/repo/wt', '/repo/wt', async () => {}, true, false)).rejects.toThrow(/uncommitted changes/i);
      expect(runGit.mock.calls.some(([, args]) => args.includes('worktree') && args.includes('remove'))).toBe(false);
    } finally {
      await fs.rm(gitDir, { recursive: true, force: true });
    }
  });
});
