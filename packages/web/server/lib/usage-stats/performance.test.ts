import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { WireJson } from '@pialo/contracts';

import { extractUsageFromFile } from './extract.js';
import { createUsageStatsService, type UsageStatsService } from './index.js';

const SESSION_COUNT = 1_000;
const STEPS_PER_SESSION = 50;
const TOOL_CALLS_PER_SESSION = 20;
const BASE_TIMESTAMP = Date.UTC(2026, 0, 1);
const TO = Date.UTC(2026, 5, 1);

let root = '';
let sessionsRoot = '';
let subagentsRoot = '';
let projectRoot = '';
let worktreeRoots: string[] = [];

const iso = (ms: number): string => new Date(ms).toISOString();

function sessionLines(index: number, cwd: string): string {
  const id = `ses_${index}`;
  const timestamp = BASE_TIMESTAMP + index * 1_000;
  const lines: WireJson[] = [{ type: 'session', version: 3, id, timestamp: iso(timestamp), cwd }];
  let parent: string | null = null;
  for (let step = 0; step < STEPS_PER_SESSION; step += 1) {
    const at = timestamp + step * 20;
    const userId = `${id}-u${step}`;
    lines.push({
      type: 'message',
      id: userId,
      parentId: parent,
      timestamp: iso(at),
      message: { role: 'user', content: `question ${step}`, timestamp: at },
    });
    const assistantId = `${id}-a${step}`;
    const withTool = step < TOOL_CALLS_PER_SESSION;
    lines.push({
      type: 'message',
      id: assistantId,
      parentId: userId,
      timestamp: iso(at + 1),
      message: {
        role: 'assistant',
        api: 'openai-completions',
        provider: 'fixture',
        model: 'fixture-model',
        stopReason: withTool ? 'toolUse' : 'stop',
        timestamp: at + 1,
        usage: {
          input: 100,
          output: 50,
          cacheRead: 25,
          cacheWrite: 10,
          totalTokens: 185,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
        },
        content: withTool
          ? [{ type: 'toolCall', id: `${id}-call${step}`, name: 'read', arguments: {} }]
          : [{ type: 'text', text: `answer ${step}` }],
      },
    });
    if (withTool) {
      lines.push({
        type: 'message',
        id: `${id}-r${step}`,
        parentId: assistantId,
        timestamp: iso(at + 2),
        message: {
          role: 'toolResult',
          toolCallId: `${id}-call${step}`,
          toolName: 'read',
          content: [{ type: 'text', text: 'result' }],
          isError: step % 5 === 0,
          timestamp: at + 2,
          durationMs: 10 + (step % 7),
        },
      });
    }
    parent = withTool ? `${id}-r${step}` : assistantId;
  }
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index] ?? 0;
}

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-usage-perf-')));
  sessionsRoot = path.join(root, 'agent', 'sessions');
  subagentsRoot = path.join(root, 'data', 'subagents');
  projectRoot = path.join(root, 'project');
  worktreeRoots = [path.join(root, 'worktrees', 'one'), path.join(root, 'worktrees', 'two')];
  const directories = [projectRoot, ...worktreeRoots, sessionsRoot, subagentsRoot];
  for (const directory of directories) fs.mkdirSync(directory, { recursive: true });
  for (let index = 0; index < SESSION_COUNT; index += 1) {
    const cwd = index % 3 === 0
      ? worktreeRoots[(index / 3) % worktreeRoots.length] ?? projectRoot
      : projectRoot;
    const directory = path.join(sessionsRoot, `project-${index % 3}`);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, `ses_${index}.jsonl`), sessionLines(index, cwd));
  }
  fs.mkdirSync(path.join(subagentsRoot, 'owner'), { recursive: true });
  fs.writeFileSync(path.join(subagentsRoot, 'owner', 'child.jsonl'), sessionLines(99_999, projectRoot));
}, 120_000);

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('usage stats at representative scale', () => {
  test('keeps a warm query under budget and reparses nothing', async () => {
    let parsed = 0;
    const resolveCalls: string[] = [];
    const service: UsageStatsService = createUsageStatsService({
      sessionsRoot,
      subagentsRoot,
      listProjects: async () => [{ id: 'project-a', path: projectRoot }],
      resolvePrimaryWorktreeRoot: async (directory) => {
        resolveCalls.push(directory);
        return directory.startsWith(path.join(root, 'worktrees')) ? projectRoot : null;
      },
      extractFile: async (file, options) => {
        parsed += 1;
        return extractUsageFromFile(file, options);
      },
      now: () => TO - 1,
    });

    const coldStart = performance.now();
    const cold = await service.query({ to: TO, timezone: 'UTC', tools: 'detail' });
    const coldMs = performance.now() - coldStart;
    expect(cold.sessions).toBe(SESSION_COUNT);
    expect(cold.steps).toBe((SESSION_COUNT + 1) * STEPS_PER_SESSION);
    expect(parsed).toBe(SESSION_COUNT + 1);

    parsed = 0;
    const warmTimings: number[] = [];
    for (let run = 0; run < 10; run += 1) {
      const start = performance.now();
      await service.query({ to: TO, timezone: 'UTC', tools: 'detail' });
      warmTimings.push(performance.now() - start);
    }
    const warmP50 = percentile(warmTimings, 0.5);
    const warmP95 = percentile(warmTimings, 0.95);
    expect(parsed).toBe(0);
    expect(warmP95).toBeLessThan(100);

    resolveCalls.length = 0;
    const scopedStart = performance.now();
    const scoped = await service.query({ to: TO, timezone: 'UTC', projectId: 'project-a' });
    const scopedFirstMs = performance.now() - scopedStart;
    expect(scoped.sessions).toBe(SESSION_COUNT);
    const firstResolveCalls = resolveCalls.length;
    expect(firstResolveCalls).toBeGreaterThan(0);

    resolveCalls.length = 0;
    const secondStart = performance.now();
    await service.query({ to: TO, timezone: 'UTC', projectId: 'project-a' });
    const scopedSecondMs = performance.now() - secondStart;
    expect(resolveCalls).toHaveLength(0);

    console.info(
      `usage-stats scale: cold=${coldMs.toFixed(1)}ms warmP50=${warmP50.toFixed(1)}ms warmP95=${warmP95.toFixed(1)}ms `
      + `scopedFirst=${scopedFirstMs.toFixed(1)}ms scopedWarm=${scopedSecondMs.toFixed(1)}ms files=${SESSION_COUNT}`,
    );
  }, 180_000);
});
