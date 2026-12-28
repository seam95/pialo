import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEnvironmentRuntime } from './runtime.js';
import { createEnvironmentStore } from './store.js';

describe('environment runtime', () => {
  let root;
  let store;
  let projectPath;
  let logger;

  const createRuntime = (overrides = {}) => createEnvironmentRuntime({
    store,
    logger,
    ...overrides,
  });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-environment-runtime-'));
    projectPath = path.join(root, 'repo');
    store = createEnvironmentStore({ filePath: path.join(root, 'environment.json') });
    logger = { warn: vi.fn() };
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('returns user variables for any directory', async () => {
    await store.updateUser({ variables: { SHARED: 'user', ONLY_USER: 'u' } });
    const runtime = createRuntime();
    expect(await runtime.forDirectory(path.join(projectPath, 'src'))).toEqual({
      SHARED: 'user',
      ONLY_USER: 'u',
    });
  });

  it('answers null when nothing is configured', async () => {
    const runtime = createRuntime();
    expect(await runtime.forDirectory(projectPath)).toBeNull();
  });

  it('keeps spawns going when the store is broken, and says so once', async () => {
    fs.writeFileSync(path.join(root, 'environment.json'), 'broken');
    const runtime = createRuntime();
    expect(await runtime.forDirectory(projectPath)).toBeNull();
    expect(await runtime.forDirectory(projectPath)).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('lays the variables over an environment', async () => {
    await store.updateUser({ variables: { PATH: '/tools/bin', A: '1' } });
    const runtime = createRuntime();
    expect(await runtime.applyToDirectory(projectPath, { PATH: '/usr/bin', B: '2' }))
      .toEqual({ PATH: `/tools/bin${path.delimiter}/usr/bin`, A: '1', B: '2' });
  });

  it.each([
    [{ message: 'plain object' }, 'plain object'],
    [Object.create({ message: 'inherited' }), 'inherited'],
    ['primitive', 'undefined'],
    [42, 'undefined'],
    [null, null],
    [undefined, null],
  ])('preserves thrown-value message access for %s', async (thrown, message) => {
    const runtime = createRuntime({
      store: {
        userVariables: () => { throw thrown; },
      },
    });
    if (message === null) {
      await expect(runtime.forDirectory(projectPath)).rejects.toThrow(TypeError);
      return;
    }
    expect(await runtime.forDirectory(projectPath)).toBeNull();
    expect(logger.warn.mock.calls).toEqual([
      [`[environment] user variables not applied: ${message}`],
    ]);
  });
});
