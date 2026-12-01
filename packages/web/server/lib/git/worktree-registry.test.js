import { describe, expect, it, vi } from 'vitest';

import { createWorktreeListMemory } from './worktree-registry.js';

const entry = (path) => ({ path, branch: 'main', head: 'abc' });

describe('worktree list memory', () => {
  it('always asks git while the repository answers', async () => {
    const memory = createWorktreeListMemory();
    const load = vi.fn(async () => [entry('/repo')]);

    await expect(memory.resolve('/repo', load)).resolves.toEqual([entry('/repo')]);
    await expect(memory.resolve('/repo', load)).resolves.toEqual([entry('/repo')]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(memory.read('/repo')).toEqual([entry('/repo')]);
  });

  it('keeps the last known worktrees when the repository stops answering', async () => {
    const memory = createWorktreeListMemory();
    await memory.resolve('/repo', async () => [entry('/repo/wt')]);

    await expect(memory.resolve('/repo', async () => {
      throw new Error('I/O error');
    })).resolves.toEqual([entry('/repo/wt')]);
  });

  it('reports the failure when nothing was read before', async () => {
    const memory = createWorktreeListMemory();
    await expect(memory.resolve('/offline', async () => {
      throw new Error('I/O error');
    })).rejects.toThrow('I/O error');
    expect(memory.read('/offline')).toBeNull();
  });

  it('keeps repositories apart', async () => {
    const memory = createWorktreeListMemory();
    await memory.resolve('/a', async () => [entry('/a')]);
    await memory.resolve('/b', async () => [entry('/b')]);

    expect(memory.read('/a')).toEqual([entry('/a')]);
    expect(memory.read('/b')).toEqual([entry('/b')]);
  });

  it('forgets nothing when a later read succeeds with an empty list', async () => {
    const memory = createWorktreeListMemory();
    await memory.resolve('/repo', async () => [entry('/repo/wt')]);
    await memory.resolve('/repo', async () => []);

    await expect(memory.resolve('/repo', async () => {
      throw new Error('I/O error');
    })).resolves.toEqual([]);
  });
});
