import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'vitest';

import {
  PLAN_EXECUTION_ENTRY_TYPE,
  executePlanApproval,
  type PlanApprovalDependencies,
} from './approve.js';
import { PLAN_INLINE_MAX_BYTES, PLAN_MODE_ENTRY_TYPE, buildSessionPlanState } from './state.js';

const tempDirs: string[] = [];
const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'pialo-plan-approve-')));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const createHarness = (options: { content?: string; dirtyFiles?: string[]; isGitRepo?: boolean; failStart?: boolean } = {}) => {
  const dataDir = makeTempDir();
  const root = makeTempDir();
  const worktreeDir = path.join(makeTempDir(), 'wt-plan');
  mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  const content = options.content ?? '# Plan\nExpiry: 3 minutes\n';
  const planFile = path.join(root, 'docs', 'plans', 'plan.md');
  writeFileSync(planFile, content);
  const hash = createHash('sha256').update(content).digest('hex');

  const branches = new Map<string, SessionEntry[]>();
  branches.set('ses-1', [{
    type: 'custom',
    id: 'm1',
    parentId: null,
    timestamp: new Date(1000).toISOString(),
    customType: PLAN_MODE_ENTRY_TYPE,
    data: { status: 'planning', branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planRevision: 1, updatedAt: 1000 },
  }]);

  let seq = 1;
  let revision = 0;
  const deliveredTexts: string[] = [];
  const discardedSessions: string[] = [];
  const cleanedWorktrees: string[] = [];
  let authorized = false;
  let rolledBack = false;
  let failStart = options.failStart === true;

  const deps: PlanApprovalDependencies = {
    dataDir,
    getBranch: (sid) => branches.get(sid) ?? null,
    readTargetBranch: async (sid) => branches.get(sid) ?? null,
    appendApprovedEntry: (sid, record) => {
      const list = branches.get(sid) ?? [];
      list.push({
        type: 'custom',
        id: `app-${seq++}`,
        parentId: list[list.length - 1]?.id ?? null,
        timestamp: new Date(2000 + seq).toISOString(),
        customType: PLAN_MODE_ENTRY_TYPE,
        data: {
          status: 'approved',
          branchEntryId: record.branchEntryId,
          planPath: record.planPath,
          planRevision: 1,
          updatedAt: record.approvedAt,
          approvalId: record.approvalId,
          approvedAt: record.approvedAt,
          approvedPlanPath: record.planPath,
          approvedPlanHash: record.planHash,
          approvedPlanContent: record.approvedPlanContent,
          approvedSnapshotPath: record.approvedSnapshotPath,
          targetSessionId: record.targetSessionId,
          targetDirectory: record.targetDirectory,
        },
      });
      branches.set(sid, list);
      return true;
    },
    appendExecutionMarker: (sid, approvalId) => {
      const list = branches.get(sid) ?? [];
      list.push({
        type: 'custom',
        id: `exec-${seq++}`,
        parentId: list[list.length - 1]?.id ?? null,
        timestamp: new Date(3000 + seq).toISOString(),
        customType: PLAN_EXECUTION_ENTRY_TYPE,
        data: { approvalId },
      });
      branches.set(sid, list);
      return true;
    },
    isLive: (sid) => branches.has(sid),
    isDeleted: () => false,
    isDisallowedSession: () => false,
    getBusyReason: () => null,
    hasActiveReview: () => false,
    getPlanDirectory: async () => 'docs/plans',
    isPluginEnabled: async () => true,
    getModelInfo: () => ({ model: { provider: 'openai', id: 'gpt-5' }, thinking: 'high' }),
    publishState: async (sid, dir) => {
      revision += 1;
      return buildSessionPlanState({
        sessionId: sid,
        directory: dir,
        planDirectory: 'docs/plans',
        branch: branches.get(sid) ?? [],
        activeReview: null,
        revision,
      });
    },
    withSessionLock: async (_sid, fn) => fn(),
    authorizeExecutionTurn: () => { authorized = true; },
    rollbackExecutionTurn: () => { rolledBack = true; authorized = false; },
    startExecutionTurn: async (_sid, text, _leaf, hooks) => {
      hooks.authorize();
      if (failStart) {
        hooks.rollback();
        throw new Error('Rejected start');
      }
      hooks.onStarted?.();
      deliveredTexts.push(text);
      return { started: true };
    },
    createCleanSession: async ({ directory }) => {
      const sid = `fresh-${seq++}`;
      branches.set(sid, [{
        type: 'custom',
        id: `init-${seq++}`,
        parentId: null,
        timestamp: new Date(1500).toISOString(),
        customType: 'pialo:session-init',
        data: {},
      }]);
      return { sessionId: sid, directory };
    },
    discardSession: async (sid) => {
      discardedSessions.push(sid);
      branches.delete(sid);
    },
    inspectPlanWorktree: async () => (
      options.isGitRepo === false
        ? { ok: false, reason: 'Not a git repository.' }
        : {
          ok: true,
          checkoutRoot: root,
          projectPath: root,
          baseCommit: 'abc123',
          dirtyFiles: options.dirtyFiles ?? [],
          dirtySubmodules: false,
        }
    ),
    createPlanWorktree: async () => {
      mkdirSync(worktreeDir, { recursive: true });
      return {
        path: worktreeDir,
        branch: 'plan/plan',
        projectPath: root,
        baseCommit: 'abc123',
        checkoutRoot: root,
        targetDirectory: worktreeDir,
        branchCreated: true,
      };
    },
    cleanupPlanWorktree: async (created) => {
      cleanedWorktrees.push(created.path);
    },
    isCheckoutBusy: () => false,
  };

  return {
    root,
    worktreeDir,
    planFile,
    hash,
    deps,
    deliveredTexts,
    discardedSessions,
    cleanedWorktrees,
    getAuthorized: () => authorized,
    getRolledBack: () => rolledBack,
    setFailStart: (next: boolean) => { failStart = next; },
  };
};

describe('executePlanApproval', () => {
  it('approves current session without prior review and rolls back on rejected start', async () => {
    const h = createHarness({ failStart: true });
    await expect(executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'current',
    })).rejects.toThrow(/Rejected start/);
    expect(h.getRolledBack()).toBe(true);
    expect((await h.deps.publishState('ses-1', h.root))?.status).toBe('planning');

    h.setFailStart(false);
    const result = await executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'current',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.targetSessionId).toBe('ses-1');
      expect(result.state.status).toBe('approved');
      expect(result.state.approvedPlanHash).toBe(h.hash);
    }
    expect(h.getAuthorized()).toBe(true);
    expect(h.deliveredTexts[0]).toContain('Expiry: 3 minutes');

    const replay = await executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'current',
    });
    expect(replay.ok).toBe(true);
    expect(h.deliveredTexts).toHaveLength(1);
  });

  it('uses an immutable snapshot file for plans over 64 KiB and rejects version conflicts', async () => {
    const bigContent = `# Large Plan\n${'x'.repeat(PLAN_INLINE_MAX_BYTES + 200)}`;
    const h = createHarness({ content: bigContent });

    await expect(executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: 'stale' },
      expectedLeafId: 'm1',
      mode: 'fresh',
    })).rejects.toThrow(/changed/i);

    const res = await executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'fresh',
    });
    expect(res.ok).toBe(true);
    const match = h.deliveredTexts[0]?.match(/from "([^"]+\.md)"/);
    expect(match?.[1]).toBeTruthy();
    if (match?.[1]) {
      writeFileSync(h.planFile, '# Mutated later');
      expect(readFileSync(match[1], 'utf8')).toBe(bigContent);
    }
  });

  it('handles dirty worktree prompt and plan_only copy cleanly', async () => {
    const h = createHarness({ dirtyFiles: ['src/index.ts'] });
    const prompt = await executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'worktree',
    });
    expect(prompt).toEqual({
      ok: false,
      requiresDirtyDecision: true,
      dirtyFiles: ['src/index.ts'],
      totalDirtyFiles: 1,
    });
    expect(existsSync(h.worktreeDir)).toBe(false);

    const executed = await executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'worktree',
      dirtyPolicy: 'plan_only',
    });
    expect(executed.ok).toBe(true);
    if (executed.ok) {
      expect(executed.targetDirectory).toBe(h.worktreeDir);
      expect(readFileSync(path.join(h.worktreeDir, 'docs', 'plans', 'plan.md'), 'utf8')).toContain('Expiry: 3 minutes');
      expect(readFileSync(h.planFile, 'utf8')).toContain('Expiry: 3 minutes');
    }

    const nonGit = createHarness({ isGitRepo: false });
    await expect(executePlanApproval(nonGit.deps, {
      sessionId: 'ses-1',
      directory: nonGit.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: nonGit.hash },
      expectedLeafId: 'm1',
      mode: 'worktree',
    })).rejects.toThrow(/git repository/i);
  });

  it('preserves the worktree without calling carryChangesBack or cleanup when carried plan conflicts', async () => {
    const h = createHarness({ dirtyFiles: ['src/other.ts'] });
    let carryBackCalls = 0;
    const baseCreateWorktree = h.deps.createPlanWorktree;
    h.deps.createPlanWorktree = async (input) => {
      const created = await baseCreateWorktree(input);
      mkdirSync(path.join(created.targetDirectory, 'docs', 'plans'), { recursive: true });
      writeFileSync(path.join(created.targetDirectory, 'docs', 'plans', 'plan.md'), '# Conflicting carried content\n');
      return created;
    };
    h.deps.carryChangesBack = async () => {
      carryBackCalls += 1;
    };

    await expect(executePlanApproval(h.deps, {
      sessionId: 'ses-1',
      directory: h.root,
      expected: { branchEntryId: 'm1', planPath: 'docs/plans/plan.md', planHash: h.hash },
      expectedLeafId: 'm1',
      mode: 'worktree',
      dirtyPolicy: 'carry_all',
    })).rejects.toMatchObject({
      code: 'SESSION_CONFLICT',
      message: expect.stringContaining(h.worktreeDir),
    });

    expect(carryBackCalls).toBe(0);
    expect(h.cleanedWorktrees).toEqual([]);
    expect(existsSync(path.join(h.worktreeDir, 'docs', 'plans', 'plan.md'))).toBe(true);
  });
});
