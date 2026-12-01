import { describe, expect, it, vi } from 'vitest';

import { createProjectEntryValidator } from './project-validation.js';

const directory = { isDirectory: () => true };

const createValidator = (overrides = {}) => createProjectEntryValidator({
  stat: vi.fn(async () => directory),
  probe: vi.fn(async () => ({ state: 'reachable' })),
  warn: vi.fn(),
  ...overrides,
});

describe('project entry validation', () => {
  it('keeps a project whose disk is offline without touching the filesystem', async () => {
    const stat = vi.fn(async () => directory);
    const validator = createValidator({
      stat,
      probe: vi.fn(async () => ({ state: 'unreachable' })),
    });

    const projects = await validator([{ id: 'p1', path: '/mnt/offline/repo' }]);

    expect(projects).toEqual([{ id: 'p1', path: '/mnt/offline/repo' }]);
    expect(stat).not.toHaveBeenCalled();
  });

  it('drops a project whose directory is gone', async () => {
    const validator = createValidator({
      stat: vi.fn(async () => {
        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      }),
    });

    await expect(validator([{ id: 'p1', path: '/repo' }])).resolves.toEqual([]);
  });

  it('drops a path that is not a directory', async () => {
    const validator = createValidator({
      stat: vi.fn(async () => ({ isDirectory: () => false })),
    });

    await expect(validator([{ id: 'p1', path: '/repo/file.txt' }])).resolves.toEqual([]);
  });

  it('keeps a project whose stat failed for another reason', async () => {
    const validator = createValidator({
      stat: vi.fn(async () => {
        throw Object.assign(new Error('permission'), { code: 'EACCES' });
      }),
    });

    await expect(validator([{ id: 'p1', path: '/repo' }])).resolves.toEqual([{ id: 'p1', path: '/repo' }]);
  });

  it('drops entries without a usable path', async () => {
    const validator = createValidator();
    const projects = await validator([null, {}, { id: 'p1' }, { id: 'p2', path: '' }, { id: 'p3', path: '/repo' }]);
    expect(projects).toEqual([{ id: 'p3', path: '/repo' }]);
  });
});
