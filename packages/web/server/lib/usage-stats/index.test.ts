import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { WireJson } from '@pialo/contracts';

import { UsageStatsProjectNotFoundError, UsageStatsUnavailableError, createUsageStatsService, type UsageStatsServiceDependencies } from './index.js';
import { extractUsageFromFile } from './extract.js';

let root = '';
let sessionsRoot = '';
let subagentsRoot = '';
let projects: Array<{ id: string; path: string }> = [];
let worktrees: Map<string, string> = new Map();
let resolveCalls: string[] = [];

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-usage-stats-')));
  sessionsRoot = path.join(root, 'agent', 'sessions');
  subagentsRoot = path.join(root, 'data', 'subagents');
  fs.mkdirSync(sessionsRoot, { recursive: true });
  fs.mkdirSync(subagentsRoot, { recursive: true });
  projects = [];
  worktrees = new Map();
  resolveCalls = [];
});

afterEach(() => {
  fs.chmodSync(sessionsRoot, 0o755);
  fs.rmSync(root, { recursive: true, force: true });
});

const iso = (ms: number): string => new Date(ms).toISOString();

function transcript(
  directory: string,
  name: string,
  options: { id: string; cwd: string; ts: number; extraMessages?: number },
): string {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  const entries: WireJson[] = [
    { type: 'session', version: 3, id: options.id, timestamp: iso(options.ts), cwd: options.cwd },
    {
      type: 'message',
      id: `${options.id}-u`,
      parentId: null,
      timestamp: iso(options.ts),
      message: { role: 'user', content: 'question', timestamp: options.ts },
    },
    {
      type: 'message',
      id: `${options.id}-a`,
      parentId: `${options.id}-u`,
      timestamp: iso(options.ts + 1),
      message: {
        role: 'assistant',
        api: 'openai-completions',
        provider: 'fixture',
        model: 'fixture-model',
        stopReason: 'stop',
        timestamp: options.ts + 1,
        usage: {
          input: 10,
          output: 20,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 30,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
        },
        content: [{ type: 'text', text: 'answer' }],
      },
    },
  ];
  for (let index = 0; index < (options.extraMessages ?? 0); index += 1) {
    entries.push({
      type: 'message',
      id: `${options.id}-extra-${index}`,
      parentId: `${options.id}-a`,
      timestamp: iso(options.ts + 2 + index),
      message: { role: 'user', content: `follow up ${index}`, timestamp: options.ts + 2 + index },
    });
  }
  fs.writeFileSync(file, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  return file;
}

function service(overrides: Partial<UsageStatsServiceDependencies> = {}) {
  return createUsageStatsService({
    sessionsRoot,
    subagentsRoot,
    listProjects: async () => projects,
    resolvePrimaryWorktreeRoot: async (directory) => {
      resolveCalls.push(directory);
      return worktrees.get(directory) ?? null;
    },
    ...overrides,
  });
}

describe('the usage stats service', () => {
  test('reuses unchanged transcripts and reparses only files that changed', async () => {
    const directory = path.join(sessionsRoot, 'slug');
    const first = transcript(directory, 'a.jsonl', { id: 'a', cwd: '/project-a', ts: 1_000 });
    transcript(directory, 'b.jsonl', { id: 'b', cwd: '/project-b', ts: 2_000 });
    let parsed = 0;
    const stats = service({
      extractFile: async (file, options) => {
        parsed += 1;
        return extractUsageFromFile(file, options);
      },
    });

    const initial = await stats.query({ to: 100_000, timezone: 'UTC' });
    expect(initial.sessions).toBe(2);
    expect(parsed).toBe(2);

    const warm = await stats.query({ to: 100_000, timezone: 'UTC' });
    expect(warm.sessions).toBe(2);
    expect(parsed).toBe(2);

    transcript(directory, 'a.jsonl', { id: 'a', cwd: '/project-a', ts: 1_500, extraMessages: 3 });
    await stats.query({ to: 100_000, timezone: 'UTC' });
    expect(parsed).toBe(3);

    fs.rmSync(first);
    const afterDelete = await stats.query({ to: 100_000, timezone: 'UTC' });
    expect(afterDelete.sessions).toBe(1);
    expect(parsed).toBe(3);
  });

  test('skips a symlinked transcript outside the sessions root and counts one inode once', async () => {
    const directory = path.join(sessionsRoot, 'slug');
    const real = transcript(directory, 'real.jsonl', { id: 'real', cwd: '/project-a', ts: 1_000 });
    fs.symlinkSync(real, path.join(directory, 'copy.jsonl'));
    const outside = path.join(root, 'outside.jsonl');
    fs.writeFileSync(outside, fs.readFileSync(real));
    fs.symlinkSync(outside, path.join(directory, 'escape.jsonl'));
    let parsed = 0;
    const stats = service({
      extractFile: async (file, options) => {
        parsed += 1;
        return extractUsageFromFile(file, options);
      },
    });

    const result = await stats.query({ to: 100_000, timezone: 'UTC' });
    expect(result.sessions).toBe(1);
    expect(parsed).toBe(1);
  });

  test('reads at most eight transcripts at once', async () => {
    const directory = path.join(sessionsRoot, 'slug');
    for (let index = 0; index < 20; index += 1) {
      transcript(directory, `s${index}.jsonl`, { id: `s${index}`, cwd: '/project-a', ts: 1_000 + index });
    }
    let active = 0;
    let maxActive = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => {};
    const startedAtEight = new Promise<void>((resolve) => { started = resolve; });
    const stats = service({
      extractFile: async (file, options) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (active === 8) started();
        try {
          await gate;
          return await extractUsageFromFile(file, options);
        } finally {
          active -= 1;
        }
      },
    });

    const pending = stats.query({ to: 100_000, timezone: 'UTC' });
    await startedAtEight;
    expect(maxActive).toBe(8);
    release();
    const result = await pending;
    expect(result.sessions).toBe(20);
    expect(maxActive).toBeLessThanOrEqual(8);
  });

  test('stops before reading when the caller already aborted', async () => {
    transcript(path.join(sessionsRoot, 'slug'), 'a.jsonl', { id: 'a', cwd: '/project-a', ts: 1_000 });
    const stats = service();
    const controller = new AbortController();
    controller.abort();
    await expect(stats.query({ to: 100_000, timezone: 'UTC' }, controller.signal)).rejects.toThrow();
  });

  test('scopes to a project directory, its subdirectories and its git worktrees', async () => {
    const projectA = path.join(root, 'projects', 'a');
    const projectB = path.join(root, 'projects', 'b');
    fs.mkdirSync(path.join(projectA, 'sub'), { recursive: true });
    fs.mkdirSync(projectB, { recursive: true });
    const worktreeA = path.join(root, 'worktrees', 'a');
    fs.mkdirSync(worktreeA, { recursive: true });
    projects = [{ id: 'a', path: `${projectA}${path.sep}` }, { id: 'b', path: projectB }];
    worktrees.set(worktreeA, projectA);
    const directory = path.join(sessionsRoot, 'slug');
    transcript(directory, 'direct.jsonl', { id: 'direct', cwd: projectA, ts: 1_000 });
    transcript(directory, 'nested.jsonl', { id: 'nested', cwd: path.join(projectA, 'sub'), ts: 1_100 });
    transcript(directory, 'worktree.jsonl', { id: 'worktree', cwd: worktreeA, ts: 1_200 });
    transcript(directory, 'other.jsonl', { id: 'other', cwd: projectB, ts: 1_300 });
    transcript(directory, 'loose.jsonl', { id: 'loose', cwd: path.join(root, 'loose'), ts: 1_400 });
    transcript(path.join(subagentsRoot, 'direct'), 'child.jsonl', { id: 'child', cwd: '/ignored', ts: 1_500 });
    transcript(path.join(subagentsRoot, 'missing'), 'child.jsonl', { id: 'orphan', cwd: projectB, ts: 1_600 });

    const stats = service();
    const all = await stats.query({ to: 100_000, timezone: 'UTC' });
    expect(all.sessions).toBe(5);
    expect(all.subagents).toBe(2);
    expect(resolveCalls).toEqual([]);

    const scopedA = await stats.query({ to: 100_000, timezone: 'UTC', projectId: 'a' });
    expect(scopedA.sessions).toBe(3);
    expect(scopedA.subagents).toBe(1);
    expect(scopedA.prompts).toBe(3);
    const callsAfterA = resolveCalls.length;
    expect(resolveCalls.filter((directory) => directory === worktreeA)).toHaveLength(1);

    await stats.query({ to: 100_000, timezone: 'UTC', projectId: 'a' });
    expect(resolveCalls).toHaveLength(callsAfterA);
    expect(resolveCalls.filter((directory) => directory === worktreeA)).toHaveLength(1);

    const scopedB = await stats.query({ to: 100_000, timezone: 'UTC', projectId: 'b' });
    expect(scopedB.sessions).toBe(1);
    expect(scopedB.subagents).toBe(1);
  });

  test('shares one cold scan across concurrent queries', async () => {
    const directory = path.join(sessionsRoot, 'slug');
    for (let index = 0; index < 3; index += 1) {
      transcript(directory, `s${index}.jsonl`, { id: `s${index}`, cwd: '/project-a', ts: 1_000 + index });
    }
    let parsed = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => {};
    const startedAt = new Promise<void>((resolve) => { started = resolve; });
    const stats = service({
      extractFile: async (file, options) => {
        parsed += 1;
        if (parsed === 3) started();
        await gate;
        return extractUsageFromFile(file, options);
      },
    });

    const first = stats.query({ to: 100_000, timezone: 'UTC' });
    const second = stats.query({ to: 100_000, timezone: 'UTC' });
    await startedAt;
    expect(parsed).toBe(3);
    release();
    const [left, right] = await Promise.all([first, second]);
    expect(left.sessions).toBe(3);
    expect(right.sessions).toBe(3);
    expect(parsed).toBe(3);
  });

  test('shares one worktree lookup across concurrent records', async () => {
    const projectRoot = path.join(root, 'project');
    const worktreeDir = path.join(root, 'worktree');
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(worktreeDir, { recursive: true });
    projects = [{ id: 'a', path: projectRoot }];
    const directory = path.join(sessionsRoot, 'slug');
    for (let index = 0; index < 6; index += 1) {
      transcript(directory, `s${index}.jsonl`, { id: `s${index}`, cwd: worktreeDir, ts: 1_000 + index });
    }
    let resolves = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => {};
    const startedAt = new Promise<void>((resolve) => { started = resolve; });
    const stats = service({
      resolvePrimaryWorktreeRoot: async () => {
        resolves += 1;
        started();
        await gate;
        return projectRoot;
      },
    });

    const pending = stats.query({ to: 100_000, timezone: 'UTC', projectId: 'a' });
    await startedAt;
    await Promise.resolve();
    expect(resolves).toBe(1);
    release();
    const result = await pending;
    expect(result.sessions).toBe(6);
    expect(resolves).toBe(1);
  });

  test('reports an unknown project instead of falling back to every project', async () => {
    projects = [{ id: 'a', path: path.join(root, 'a') }];
    await expect(service().query({ to: 100_000, timezone: 'UTC', projectId: 'missing' }))
      .rejects.toBeInstanceOf(UsageStatsProjectNotFoundError);
  });

  test('reports an unreadable sessions root instead of an empty report', async () => {
    fs.chmodSync(sessionsRoot, 0o000);
    await expect(service().query({ to: 100_000, timezone: 'UTC' }))
      .rejects.toBeInstanceOf(UsageStatsUnavailableError);
  });

  test('skips a subagent directory symlinked outside its root', async () => {
    const outside = path.join(root, 'outside-subagents');
    transcript(outside, 'child.jsonl', { id: 'child', cwd: '/project-a', ts: 1_000 });
    fs.symlinkSync(outside, path.join(subagentsRoot, 'owner'));
    const result = await service().query({ to: 100_000, timezone: 'UTC' });
    expect(result.sessions).toBe(0);
    expect(result.subagents).toBe(0);
  });
});
