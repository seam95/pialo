import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { WAITS_GLOBAL_MAX, WAITS_PER_SESSION_MAX, createSessionWaitsStore } from './session-waits-store.js';

let root = '';
let dataDir = '';

const file = (): string => path.join(dataDir, 'session-waits.json');

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-waits-')));
  dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const addInput = (sessionId: string, index = 0) => ({
  sessionId,
  directory: '/tmp/proj',
  source: 'timer' as const,
  label: `wait ${index}`,
  args: { minutes: index + 1 },
  nextCheckAt: 1_000 + index,
});

describe('session waits store', () => {
  test('enforces global 200 and per-session 20 hard caps with explicit rejection and zero silent eviction', async () => {
    const store = createSessionWaitsStore({ dataDir });
    void store;
    for (let sessionIndex = 0; sessionIndex < 10; sessionIndex += 1) {
      for (let i = 0; i < WAITS_PER_SESSION_MAX; i += 1) {
        await store.add(addInput(`session-${sessionIndex}`, i));
      }
    }
    expect(store.list()).toHaveLength(WAITS_GLOBAL_MAX);
    await expect(store.add(addInput('session-0', 99))).rejects.toThrow();
    await expect(store.add(addInput('session-10', 0))).rejects.toThrow();
    expect(store.list()).toHaveLength(WAITS_GLOBAL_MAX);
    expect(store.listForSession('session-0')).toHaveLength(WAITS_PER_SESSION_MAX);
  });

  test('rolls back in-memory state when the atomic write fails and refuses writes after an unreadable load', async () => {
    const store = createSessionWaitsStore({ dataDir });
    await store.add(addInput('session-a', 0));
    const before = store.list();
    fs.rmSync(file());
    fs.mkdirSync(file());
    await expect(store.add(addInput('session-a', 1))).rejects.toThrow();
    expect(store.list()).toEqual(before);
    expect(store.listForSession('session-a')).toHaveLength(1);

    fs.rmdirSync(file());
    const broken = createSessionWaitsStore({ dataDir });
    fs.mkdirSync(file(), { recursive: true });
    await expect(broken.add(addInput('session-b', 0))).rejects.toThrow();
    expect(broken.list()).toHaveLength(0);
  });

  test('moves a corrupt file to a .corrupt backup while dropping only malformed entries in a valid envelope', async () => {
    const good = {
      id: 'wait-good',
      sessionId: 'session-a',
      directory: '/tmp/proj',
      source: 'timer',
      label: 'good',
      args: { minutes: 5 },
      state: 'waiting',
      startedAt: 1,
      nextCheckAt: 10,
    };
    fs.writeFileSync(file(), JSON.stringify({
      version: 1,
      revision: 4,
      waits: [good, { id: 'wait-bad', sessionId: 'session-a', nonsense: true }],
    }));
    const store = createSessionWaitsStore({ dataDir });
    expect(fs.readdirSync(dataDir).some((name) => name.startsWith('session-waits.json.corrupt-'))).toBe(false);
    expect(store.list().map((wait) => wait.id)).toEqual(['wait-good']);
    expect(store.revision()).toBe(4);

    fs.writeFileSync(file(), '{"version":1 "revision": broken');
    const hardCorrupt = createSessionWaitsStore({ dataDir });
    expect(fs.readdirSync(dataDir).some((name) => name.startsWith('session-waits.json.corrupt-'))).toBe(true);
    expect(hardCorrupt.list()).toHaveLength(0);
  });
});
