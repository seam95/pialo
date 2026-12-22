import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { PlanReviewSnapshot, SessionPlanState } from '@pialo/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { createPlanReviewCoordinator } from './review.js';
import { PLAN_MODE_ENTRY_TYPE, PLAN_REVIEW_ENTRY_TYPE, buildSessionPlanState } from './state.js';
import type { HostReviewSettledOutcome } from './subagent-policy.js';

const tempDirs: string[] = [];
const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'pialo-plan-review-')));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const createFixture = (root: string, content = '# Plan\nStep 1') => {
  mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const planFile = path.join(root, 'docs', 'plans', 'a.md');
  writeFileSync(planFile, content);
  const hash = createHash('sha256').update(content).digest('hex');

  let seq = 1;
  let revision = 0;
  let busyReason: string | null = null;
  const pushed: SessionPlanState[] = [];
  const branch: SessionEntry[] = [
    {
      type: 'custom',
      id: 'm1',
      parentId: null,
      timestamp: new Date(1000).toISOString(),
      customType: PLAN_MODE_ENTRY_TYPE,
      data: { status: 'planning', branchEntryId: 'm1', planPath: 'docs/plans/a.md', planRevision: 1, updatedAt: 1000 },
    },
    {
      type: 'message',
      id: 'u1',
      parentId: 'm1',
      timestamp: new Date(1001).toISOString(),
      message: { role: 'user', content: 'Design login verification codes.', timestamp: 1001 },
    },
  ];

  let settledCallback: ((outcome: HostReviewSettledOutcome) => void) | null = null;
  let lastTask = '';
  let lastModel: { provider: string; id: string } | undefined;
  let stopCalls = 0;

  const coordinator = createPlanReviewCoordinator({
    session: {
      getBranch: () => [...branch],
      appendReviewEntry: (_sid, snapshot: PlanReviewSnapshot) => {
        branch.push({
          type: 'custom',
          id: `r-${seq++}`,
          parentId: branch[branch.length - 1]?.id ?? null,
          timestamp: new Date(2000 + seq).toISOString(),
          customType: PLAN_REVIEW_ENTRY_TYPE,
          data: snapshot,
        });
        return true;
      },
      isLive: () => true,
      isDeleted: () => false,
      isDisallowedSession: () => false,
      getBusyReason: () => busyReason,
      getModelInfo: () => ({ model: { provider: 'openai', id: 'gpt-5' }, thinking: 'medium' }),
      getPlanDirectory: async () => 'docs/plans',
      isPluginEnabled: async () => true,
      publishState: async (sessionId, directory) => {
        revision += 1;
        const state = buildSessionPlanState({
          sessionId,
          directory,
          planDirectory: 'docs/plans',
          branch,
          activeReview: coordinator.activeReviewOf(sessionId),
          revision,
        });
        pushed.push(state);
        return state;
      },
      withSessionLock: async (_sid, fn) => fn(),
    },
    startHostReviewSubagent: async (input) => {
      lastTask = input.task;
      lastModel = input.model;
      settledCallback = input.onSettled;
      return { kind: 'subagent', childSessionId: 'child-1', executionId: 'exec-1', status: 'queued' };
    },
    stopHostReviewSubagent: () => {
      stopCalls += 1;
      settledCallback?.({ executionId: 'exec-1', childSessionId: 'child-1', status: 'stopped', rawReport: '' });
      return true;
    },
  });

  return {
    planFile,
    hash,
    branch,
    pushed,
    coordinator,
    setBusy: (reason: string | null) => { busyReason = reason; },
    getLastTask: () => lastTask,
    getLastModel: () => lastModel,
    getStopCalls: () => stopCalls,
    settle: (outcome: HostReviewSettledOutcome) => settledCallback?.(outcome),
  };
};

describe('createPlanReviewCoordinator', () => {
  it('starts review, blocks concurrent run, parses fenced JSON after large prefix, and marks stale on edit', async () => {
    const root = makeTempDir();
    const f = createFixture(root);

    const started = await f.coordinator.startReview({
      sessionId: 'ses-1',
      directory: root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/a.md', planHash: f.hash },
      expectedLeafId: 'u1',
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'high',
    });
    expect(started.review?.status).toBe('running');
    expect(started.review?.childSessionId).toBe('child-1');
    expect(started.review?.planHash).toBe(f.hash);
    expect(f.getLastModel()).toEqual({ provider: 'anthropic', id: 'claude-sonnet-4' });
    expect(f.getLastTask()).toContain('Design login verification codes.');

    await expect(f.coordinator.startReview({
      sessionId: 'ses-1',
      directory: root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/a.md', planHash: f.hash },
      expectedLeafId: 'u1',
    })).rejects.toThrow(/already running/i);

    writeFileSync(f.planFile, '# Plan\nStep 1 modified mid-review');
    f.settle({
      executionId: 'exec-1',
      childSessionId: 'child-1',
      status: 'completed',
      rawReport: `${'x'.repeat(18 * 1024)}\n\`\`\`pialo-plan-review-json\n${JSON.stringify({
        summary: 'Looks good with one gap.',
        findings: [{ severity: 'high', title: 'Missing rollback', detail: 'Describe rollback steps.' }],
      })}\n\`\`\``,
    });

    const settled = f.pushed[f.pushed.length - 1];
    expect(settled?.review?.status).toBe('completed');
    expect(settled?.review?.findings[0]?.id).toBe('F-1');
    expect(settled?.reviewStale).toBe(true);
  });

  it('rejects version mismatch, busy session, empty response as failure, and supports stop', async () => {
    const root = makeTempDir();
    const f = createFixture(root);

    await expect(f.coordinator.startReview({
      sessionId: 'ses-1',
      directory: root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/a.md', planHash: 'wrong' },
      expectedLeafId: 'u1',
    })).rejects.toThrow(/changed/i);

    f.setBusy('Waiting on user question');
    await expect(f.coordinator.startReview({
      sessionId: 'ses-1',
      directory: root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/a.md', planHash: f.hash },
      expectedLeafId: 'u1',
    })).rejects.toThrow(/Waiting on user question/);

    f.setBusy(null);
    const running = await f.coordinator.startReview({
      sessionId: 'ses-1',
      directory: root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/a.md', planHash: f.hash },
      expectedLeafId: 'u1',
    });
    const reviewId = running.review?.reviewId ?? '';
    await expect(f.coordinator.stopReview({ sessionId: 'ses-1', directory: root, reviewId: 'wrong-id' })).rejects.toThrow(/different/i);

    const stopped = await f.coordinator.stopReview({ sessionId: 'ses-1', directory: root, reviewId });
    expect(f.getStopCalls()).toBe(1);
    expect(stopped.review?.status).toBe('stopped');

    const second = await f.coordinator.startReview({
      sessionId: 'ses-1',
      directory: root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/a.md', planHash: f.hash },
      expectedLeafId: stopped.leafId ?? '',
    });
    expect(second.review?.status).toBe('running');
    f.settle({ executionId: 'exec-1', childSessionId: 'child-1', status: 'completed', rawReport: '   ' });
    expect(f.pushed[f.pushed.length - 1]?.review?.status).toBe('failed');
  });
});
