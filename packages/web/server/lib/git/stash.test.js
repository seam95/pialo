import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStashOperations } from './stash.js';

const temps = [];
const makeRepo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-stash-race-'));
  temps.push(dir);
  const git = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'base\n');
  git(['add', 'file.txt']);
  git(['commit', '-m', 'init']);
  return { dir, git };
};

afterEach(() => {
  while (temps.length > 0) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

const openRepo = (dir) => async () => ({
  git: {
    raw: async (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }),
  },
});

const startGit = (dir, args) => spawn('git', args, { cwd: dir, windowsHide: true, stdio: 'pipe' });

describe('stash atomic single-ref drop', () => {
  it('refuses to drop when another worktree pushed a new stash before the drop lock ran', async () => {
    const { dir, git } = makeRepo();
    fs.writeFileSync(path.join(dir, 'file.txt'), 'first\n');
    git(['stash', 'push', '-m', 'first']);
    const firstHash = git(['rev-parse', 'stash@{0}']).trim();

    let raced = false;
    const ops = createStashOperations(async () => ({
      git: {
        raw: async (args) => {
          if (args[0] === 'stash' && args[1] === 'list' && raced === false) {
            const output = execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
            raced = true;
            fs.writeFileSync(path.join(dir, 'file.txt'), 'second\n');
            git(['stash', 'push', '-m', 'second']);
            return output;
          }
          return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
        },
      },
    }), startGit);

    await expect(ops.stashDrop(dir, { ref: firstHash })).rejects.toThrow(/changed while this stash was being dropped/i);
    const remaining = await createStashOperations(openRepo(dir), startGit).listStashes(dir);
    expect(remaining).toHaveLength(2);
    expect(remaining.map((entry) => entry.message)).toEqual(['On main: second', 'On main: first']);
  });

  it('drops a sole stash atomically via update-ref --stdin', async () => {
    const { dir, git } = makeRepo();
    fs.writeFileSync(path.join(dir, 'file.txt'), 'only\n');
    git(['stash', 'push', '-m', 'only']);
    const hash = git(['rev-parse', 'stash@{0}']).trim();
    const ops = createStashOperations(openRepo(dir), startGit);

    await expect(ops.stashDrop(dir, { ref: hash })).resolves.toEqual({ success: true, ref: hash });
    await expect(ops.listStashes(dir)).resolves.toEqual([]);
  });
});
