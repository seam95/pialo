import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'vitest';

import {
  PLAN_FILE_MAX_BYTES,
  PLAN_FORK_RESET_ENTRY_TYPE,
  PLAN_MODE_ENTRY_TYPE,
  PLAN_REVIEW_ENTRY_TYPE,
  buildSessionPlanState,
  derivePlanBranchState,
  readAndHashPlanFile,
} from './state.js';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'pialo-plan-state-')));
  tempDirs.push(dir);
  return dir;
};

const customEntry = (id: string, customType: string, data: Record<string, string | number | boolean | null | undefined | unknown[]>): SessionEntry => ({
  type: 'custom',
  id,
  parentId: null,
  timestamp: new Date(1000).toISOString(),
  customType,
  data,
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('plan mode branch state derivation', () => {
  it('isolates different planning sessions on the same path and respects fork reset', () => {
    const branch: SessionEntry[] = [
      customEntry('m1', PLAN_MODE_ENTRY_TYPE, { status: 'planning', branchEntryId: 'm1', planPath: 'docs/plans/a.md', planRevision: 1, updatedAt: 10 }),
      customEntry('r1', PLAN_REVIEW_ENTRY_TYPE, {
        reviewId: 'rev-1',
        branchEntryId: 'm1',
        status: 'completed',
        startedAt: 11,
        finishedAt: 12,
        planPath: 'docs/plans/a.md',
        planHash: 'old-hash',
        findings: [],
      }),
      customEntry('m2', PLAN_MODE_ENTRY_TYPE, { status: 'planning', branchEntryId: 'm2', planPath: 'docs/plans/a.md', planRevision: 1, updatedAt: 20 }),
    ];
    const derived = derivePlanBranchState(branch);
    expect(derived.branchEntryId).toBe('m2');
    expect(derived.review).toBeNull();
    expect(derived.leafId).toBe('m2');

    const forked = derivePlanBranchState([
      ...branch,
      customEntry('reset', PLAN_FORK_RESET_ENTRY_TYPE, { reset: true }),
    ]);
    expect(forked.status).toBe('off');
    expect(forked.branchEntryId).toBeNull();
    expect(forked.review).toBeNull();
  });

  it('marks review stale on disk edits and reports errors for deleted, empty, and oversized files', () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    const planFile = path.join(root, 'docs', 'plans', 'plan.md');
    const v1 = '# Plan v1\n';
    const hashV1 = createHash('sha256').update(v1).digest('hex');
    writeFileSync(planFile, v1);

    const branch: SessionEntry[] = [
      customEntry('m1', PLAN_MODE_ENTRY_TYPE, { status: 'planning', branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planRevision: 1, updatedAt: 10 }),
      customEntry('r1', PLAN_REVIEW_ENTRY_TYPE, {
        reviewId: 'rev-1',
        branchEntryId: 'm1',
        status: 'completed',
        startedAt: 11,
        finishedAt: 12,
        planPath: 'docs/plans/plan.md',
        planHash: hashV1,
        findings: [],
      }),
    ];

    const fresh = buildSessionPlanState({ sessionId: 's1', directory: root, planDirectory: 'docs/plans', branch, activeReview: null, revision: 1 });
    expect(fresh.planHash).toBe(hashV1);
    expect(fresh.reviewStale).toBe(false);

    writeFileSync(planFile, '# Plan v2\n');
    const edited = buildSessionPlanState({ sessionId: 's1', directory: root, planDirectory: 'docs/plans', branch, activeReview: null, revision: 2 });
    expect(edited.planHash).not.toBe(hashV1);
    expect(edited.reviewStale).toBe(true);

    writeFileSync(planFile, '   \n  ');
    const empty = buildSessionPlanState({ sessionId: 's1', directory: root, planDirectory: 'docs/plans', branch, activeReview: null, revision: 3 });
    expect(empty.planHash).toBeNull();
    expect(empty.planError).toBeTruthy();

    writeFileSync(planFile, 'x'.repeat(PLAN_FILE_MAX_BYTES + 1));
    expect(readAndHashPlanFile(root, 'docs/plans', 'docs/plans/plan.md').ok).toBe(false);

    unlinkSync(planFile);
    const deleted = buildSessionPlanState({ sessionId: 's1', directory: root, planDirectory: 'docs/plans', branch, activeReview: null, revision: 4 });
    expect(deleted.planHash).toBeNull();
    expect(deleted.reviewStale).toBe(true);
  });

  it('preserves approved snapshot metadata when the original file changes later', () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'plans', 'plan.md'), '# Modified after approval\n');

    const branch: SessionEntry[] = [
      customEntry('m1', PLAN_MODE_ENTRY_TYPE, {
        status: 'approved',
        branchEntryId: 'm1',
        planPath: 'docs/plans/plan.md',
        planRevision: 2,
        updatedAt: 30,
        approvalId: 'app-1',
        approvedAt: 30,
        approvedPlanPath: 'docs/plans/plan.md',
        approvedPlanHash: 'frozen-hash',
        approvedPlanContent: '# Approved body\n',
        targetSessionId: 'target-1',
        targetDirectory: '/wt',
      }),
    ];
    const state = buildSessionPlanState({ sessionId: 's1', directory: root, planDirectory: 'docs/plans', branch, activeReview: null, revision: 5 });
    expect(state.status).toBe('approved');
    expect(state.enabled).toBe(false);
    expect(state.approvedPlanHash).toBe('frozen-hash');
    expect(state.targetSessionId).toBe('target-1');
    expect(state).not.toHaveProperty('approvedPlanContent');
  });
});
