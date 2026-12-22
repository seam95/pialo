import fs from 'node:fs';
import path from 'node:path';

import type { IntegratePlanInput, IntegrateStateInput } from './service-contracts.js';
import { clearIntegrateCheckoutMarker, readIntegrateCheckoutMarker, writeIntegrateCheckoutMarker } from './integrate-checkouts.js';
import { integrateGit } from './integrate-git-port.js';
import { checkoutIsEmptyOfSessions, relocateSessionsOutOfCheckout } from './integrate-sessions.js';
import type { IntegrateSessionManager } from './integrate-sessions.js';

const fsp = fs.promises;

export interface IntegrateConflictState {
  repoRoot?: string;
  sourceBranch?: string;
  targetBranch?: string;
  tempWorktreePath: string;
  cleanTargetWorktrees: string[];
  remainingCommits: string[];
  currentCommit: string;
  targetBaseSha?: string | undefined;
  conflictBaseSha?: string | undefined;
  cleanupSourceWorktree?: boolean | undefined;
  sourceWorktreePath?: string | undefined;
}

export type IntegrateRunResult =
  | { kind: 'noop'; reason: string }
  | {
      kind: 'success';
      moved: number;
      cleanupSourceWorktree?: boolean | undefined;
      sourceWorktreePath?: string | undefined;
    }
  | { kind: 'conflict'; state: IntegrateConflictState; details: IntegrateConflictDetails };

export interface IntegrateConflictDetails {
  statusPorcelain: string;
  unmergedFiles: string[];
  diff: string;
  currentPatchMeta: string;
  currentPatch: string;
}

export interface IntegrateRunOptions {
  sessionManager?: IntegrateSessionManager | null;
  projectRoot?: string | null;
  cleanupSourceWorktree?: boolean | undefined;
  sourceWorktreePath?: string | undefined;
}

const port = () => integrateGit();

const normalizeIntegrateBranch = <Value>(value: Value, fieldName: string) => {
  const branch = String(value || '').trim();
  if (!branch) {
    throw new Error(`${fieldName} is required`);
  }
  if (branch.startsWith('-') || branch.includes('\0')) {
    throw new Error(`Invalid ${fieldName}`);
  }
  return branch;
};

const normalizeIntegrateSha = <Value>(value: Value) => {
  const sha = String(value || '').trim();
  if (!/^[0-9a-fA-F]{4,64}$/.test(sha)) {
    throw new Error('Invalid commit SHA');
  }
  return sha;
};

const normalizeIntegratePath = <Value>(value: Value, fieldName: string) => {
  const target = value === undefined ? value : port().normalizePath(value);
  if (!target || !port().isPrimitiveString(target)) {
    throw new Error(`${fieldName} is required`);
  }
  return path.resolve(target);
};

const listGitWorktreesForIntegrate = async (repoRoot: string) => {
  const out = await port().runOrThrow(repoRoot, ['worktree', 'list', '--porcelain'], 'Failed to list git worktrees');
  const entries = [];
  let current: { path: string; branchRef: string | null } | null = null;
  for (const line of String(out.stdout || '').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      if (current) entries.push(current);
      current = { path: line.slice('worktree '.length).trim(), branchRef: null };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('branch ')) {
      current.branchRef = line.slice('branch '.length).trim();
    }
  }
  if (current) entries.push(current);
  return entries.filter((entry) => Boolean(entry.path));
};

const ensureLocalIntegrateBranch = async (repoRoot: string, candidate: string) => {
  const raw = normalizeIntegrateBranch(candidate, 'targetBranch');
  if (raw === 'HEAD') {
    return 'HEAD';
  }

  const hasLocal = await port().run(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${raw}`]);
  if (port().ok(hasLocal)) {
    return raw;
  }

  if (raw.startsWith('remotes/')) {
    const remoteRef = raw.slice('remotes/'.length);
    const parts = remoteRef.split('/');
    const remote = normalizeIntegrateBranch(parts[0] || 'origin', 'remote');
    const name = normalizeIntegrateBranch(parts.slice(1).join('/'), 'branch');
    await port().runOrThrow(repoRoot, ['branch', '--track', name, `${remote}/${name}`], 'Failed to track remote branch');
    return name;
  }

  const remoteCheck = await port().run(repoRoot, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${raw}`]);
  if (port().ok(remoteCheck)) {
    await port().runOrThrow(repoRoot, ['branch', '--track', raw, `origin/${raw}`], 'Failed to track remote branch');
    return raw;
  }

  return raw;
};

export async function computeIntegratePlan(input: IntegratePlanInput = {}) {
  const repoRoot = normalizeIntegratePath(input.repoRoot, 'repoRoot');
  const sourceBranch = normalizeIntegrateBranch(input.sourceBranch, 'sourceBranch');
  const targetBranchRaw = normalizeIntegrateBranch(input.targetBranch, 'targetBranch');
  if (sourceBranch === 'HEAD' || targetBranchRaw === 'HEAD') {
    return { repoRoot, sourceBranch, targetBranch: targetBranchRaw, commits: [] };
  }

  const targetBranch = await ensureLocalIntegrateBranch(repoRoot, targetBranchRaw);
  const cherry = await port().runOrThrow(repoRoot, ['cherry', targetBranch, sourceBranch], 'Failed to compute cherry commits');
  const plus = new Set<string>();
  for (const line of port().trimLines(cherry.stdout)) {
    const match = line.match(/^\+\s+([0-9a-f]{7,40})\b/i);
    if (match) {
      plus.add(match[1] ?? '');
    }
  }

  const revList = await port().runOrThrow(repoRoot, ['rev-list', '--reverse', `${targetBranch}..${sourceBranch}`], 'Failed to list commits');
  const commits = port().trimLines(String(revList.stdout || '')).filter((sha) => plus.has(sha));
  return { repoRoot, sourceBranch, targetBranch, commits };
}

const assertManagedIntegrateCheckout = async (state: { repoRoot: string; tempWorktreePath: string }) => {
  const marker = await readIntegrateCheckoutMarker(state.tempWorktreePath);
  if (!marker || marker.state?.repoRoot !== state.repoRoot || marker.state?.tempWorktreePath !== state.tempWorktreePath) {
    throw new Error('Integration state does not match a managed checkout');
  }
};

const assertNoDirtyTargetWorktrees = async ({
  repoRoot,
  targetBranch,
}: {
  repoRoot: string;
  targetBranch: string;
}) => {
  const targetRef = `refs/heads/${targetBranch}`;
  const entries = await listGitWorktreesForIntegrate(repoRoot);
  for (const entry of entries) {
    if (entry.branchRef !== targetRef) continue;
    const status = await port().run(entry.path, ['status', '--porcelain']);
    if (port().stdout(status)) {
      throw new Error(`Target branch has local changes in ${entry.path}; commit or stash them before integrating`);
    }
  }
};

const createIntegrateTempWorktree = async (repoRoot: string, targetBranch: string) => {
  const configuredParent = process.env.PIALO_INTEGRATE_TMP_DIR?.trim();
  const tmpParent = configuredParent
    ? path.resolve(configuredParent)
    : path.dirname(repoRoot);
  const tmpPrefix = configuredParent
    ? 'tr-integrate-'
    : `${path.basename(repoRoot)}-pialo-integrate-`;
  await fsp.mkdir(tmpParent, { recursive: true });
  const tmpDir = await fsp.mkdtemp(path.join(tmpParent, tmpPrefix));
  try {
    const targetSha = port().stdout(await port().runOrThrow(repoRoot, ['rev-parse', '--verify', `${targetBranch}^{commit}`], 'Failed to resolve the target commit'));
    if (!targetSha) throw new Error('Target branch has no commit to integrate onto');
    await port().runOrThrow(repoRoot, ['worktree', 'add', '--force', '--detach', tmpDir, targetSha], 'Failed to create temp worktree');
    return { tmpDir, targetBaseSha: targetSha };
  } catch (error) {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
};

const removeIntegrateTempWorktree = async (repoRoot: string, tmpDir: string) => {
  await clearIntegrateCheckoutMarker(tmpDir).catch(() => undefined);
  await port().run(repoRoot, ['worktree', 'remove', '--force', tmpDir]).catch(() => undefined);
  await port().run(repoRoot, ['worktree', 'prune']).catch(() => undefined);
};

const publishIntegratedTarget = async ({
  repoRoot,
  targetBranch,
  targetBaseSha,
  tmpDir,
}: {
  repoRoot: string;
  targetBranch: string;
  targetBaseSha: string | undefined;
  tmpDir: string;
}) => {
  const head = port().stdout(await port().runOrThrow(tmpDir, ['rev-parse', 'HEAD'], 'Failed to resolve the integrated commit'));
  if (!head) throw new Error('Integrated checkout has no commit');
  if (!targetBaseSha) throw new Error('Integration state is missing the target base commit; retry the integration');
  const updated = await port().run(repoRoot, ['update-ref', `refs/heads/${targetBranch}`, head, targetBaseSha]);
  if (!port().ok(updated)) {
    throw new Error(port().stderr(updated) || 'Target branch moved during integration; retry');
  }
};

const maybeFastForwardIntegrateUpstream = async (tmpDir: string) => {
  const upstream = await port().run(tmpDir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  const upstreamRef = port().stdout(upstream);
  if (!upstreamRef) {
    return;
  }
  const ff = await port().run(tmpDir, ['merge', '--ff-only', upstreamRef]);
  if (!port().ok(ff)) {
    throw new Error(port().stderr(ff) || 'Fast-forward failed');
  }
};

export async function getIntegrateConflictDetails<Path>(tmpDir: Path) {
  const target = normalizeIntegratePath(tmpDir, 'tempWorktreePath');
  const [status, unmerged, diff, meta, patch] = await Promise.all([
    port().run(target, ['status', '--porcelain']),
    port().run(target, ['diff', '--name-only', '-z', '--diff-filter=U']),
    port().run(target, ['diff', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/']),
    port().run(target, ['show', '--no-patch', '--pretty=fuller', 'CHERRY_PICK_HEAD']),
    port().run(target, ['show', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', 'CHERRY_PICK_HEAD']),
  ]);

  return {
    statusPorcelain: String(status.stdout || ''),
    unmergedFiles: String(unmerged.stdout || '').split('\0').filter(Boolean),
    diff: String(diff.stdout || diff.stderr || ''),
    currentPatchMeta: String(meta.stdout || meta.stderr || ''),
    currentPatch: String(patch.stdout || patch.stderr || ''),
  };
}

export async function isCherryPickInProgress<Path>(tmpDir: Path) {
  const target = normalizeIntegratePath(tmpDir, 'tempWorktreePath');
  const head = await port().run(target, ['rev-parse', '--verify', '--quiet', 'CHERRY_PICK_HEAD']);
  return { inProgress: port().ok(head) };
}

const computeCleanIntegrateWorktreesToSync = async ({ repoRoot, targetBranch, excludePaths }: { repoRoot: string; targetBranch: string; excludePaths: string[] }) => {
  const targetRef = `refs/heads/${targetBranch}`;
  const exclude = new Set(excludePaths);
  const entries = await listGitWorktreesForIntegrate(repoRoot);
  const candidates = entries
    .filter((entry) => entry.branchRef === targetRef)
    .map((entry) => entry.path)
    .filter((candidate) => candidate && !exclude.has(candidate));

  const clean = [];
  for (const candidate of candidates) {
    const status = await port().run(candidate, ['status', '--porcelain']);
    if (!port().stdout(status)) {
      clean.push(candidate);
    }
  }
  return clean;
};

const syncCleanIntegrateTargetWorktrees = async (paths: string[]) => {
  for (const target of paths) {
    await port().run(target, ['reset', '--hard']).catch(() => undefined);
  }
};

const normalizeIntegratePlan = async (plan: IntegratePlanInput = {}) => {
  const repoRoot = normalizeIntegratePath(plan.repoRoot, 'repoRoot');
  const sourceBranch = normalizeIntegrateBranch(plan.sourceBranch, 'sourceBranch');
  const targetBranch = normalizeIntegrateBranch(plan.targetBranch, 'targetBranch');
  const commits = Array.isArray(plan.commits) ? plan.commits.map(normalizeIntegrateSha) : [];
  return { repoRoot, sourceBranch, targetBranch, commits };
};

const normalizeIntegrateState = (state: IntegrateStateInput = {}) => ({
  repoRoot: normalizeIntegratePath(state.repoRoot, 'repoRoot'),
  tempWorktreePath: normalizeIntegratePath(state.tempWorktreePath, 'tempWorktreePath'),
  sourceBranch: normalizeIntegrateBranch(state.sourceBranch, 'sourceBranch'),
  targetBranch: normalizeIntegrateBranch(state.targetBranch, 'targetBranch'),
  cleanTargetWorktrees: Array.isArray(state.cleanTargetWorktrees)
    ? state.cleanTargetWorktrees.map((entry) => normalizeIntegratePath(entry, 'cleanTargetWorktree'))
    : [],
  remainingCommits: Array.isArray(state.remainingCommits) ? state.remainingCommits.map(normalizeIntegrateSha) : [],
  currentCommit: normalizeIntegrateSha(state.currentCommit),
  targetBaseSha: state.targetBaseSha === undefined || state.targetBaseSha === null || state.targetBaseSha === ''
    ? undefined
    : normalizeIntegrateSha(state.targetBaseSha),
  conflictBaseSha: state.conflictBaseSha === undefined || state.conflictBaseSha === null || state.conflictBaseSha === ''
    ? undefined
    : normalizeIntegrateSha(state.conflictBaseSha),
  cleanupSourceWorktree: state.cleanupSourceWorktree === true
    ? true
    : state.cleanupSourceWorktree === false ? false : undefined,
  sourceWorktreePath: state.sourceWorktreePath === undefined || state.sourceWorktreePath === null || state.sourceWorktreePath === ''
    ? undefined
    : normalizeIntegratePath(state.sourceWorktreePath, 'sourceWorktreePath'),
});

const cleanupMarkerOf = (options: IntegrateRunOptions) => (
  options.cleanupSourceWorktree === undefined && options.sourceWorktreePath === undefined
    ? {}
    : { cleanupSourceWorktree: options.cleanupSourceWorktree, sourceWorktreePath: options.sourceWorktreePath }
);

const assertNoSessionsInCheckout = async (checkoutDir: string, sessionManager?: IntegrateRunOptions['sessionManager'] | null) => {
  if (!sessionManager) return;
  if (!(await checkoutIsEmptyOfSessions(checkoutDir, sessionManager))) {
    throw new Error(`Sessions remain under temporary integration checkout ${checkoutDir}; abort cleanup aborted`);
  }
};

export async function integrateWorktreeCommits(
  inputPlan: IntegratePlanInput = {},
  options: IntegrateRunOptions = {},
): Promise<IntegrateRunResult> {
  const plan = await normalizeIntegratePlan(inputPlan);
  if (plan.commits.length === 0) {
    return { kind: 'noop', reason: 'No commits to move' };
  }

  await assertNoDirtyTargetWorktrees({ repoRoot: plan.repoRoot, targetBranch: plan.targetBranch });
  const { tmpDir, targetBaseSha } = await createIntegrateTempWorktree(plan.repoRoot, plan.targetBranch);
  const createdAt = Date.now();
  const cleanupMarker = cleanupMarkerOf(options);
  await writeIntegrateCheckoutMarker(tmpDir, {
    status: 'running',
    repoRoot: plan.repoRoot,
    targetBranch: plan.targetBranch,
    sourceBranch: plan.sourceBranch,
    createdAt,
    updatedAt: createdAt,
    ...cleanupMarker,
  }).catch(() => undefined);
  let cleanTargetWorktrees: string[] = [];
  let remaining: string[] = [];
  try {
    await maybeFastForwardIntegrateUpstream(tmpDir);

    const clean = await port().run(tmpDir, ['status', '--porcelain']);
    if (port().stdout(clean)) {
      throw new Error('Target branch has local changes; abort integration and retry');
    }

    cleanTargetWorktrees = await computeCleanIntegrateWorktreesToSync({
      repoRoot: plan.repoRoot,
      targetBranch: plan.targetBranch,
      excludePaths: [tmpDir],
    }).catch(() => []);

    remaining = [...plan.commits];
    while (remaining.length > 0) {
      const sha = remaining[0] ?? '';
      const pick = await port().run(tmpDir, ['cherry-pick', sha]);
      if (port().ok(pick)) {
        remaining.shift();
        continue;
      }

      const unmerged = await port().run(tmpDir, ['diff', '--name-only', '--diff-filter=U']);
      const unmergedFiles = port().trimLines(unmerged.stdout);
      if (unmergedFiles.length > 0) {
        const details = await getIntegrateConflictDetails(tmpDir);
        const conflictBaseSha = port().stdout(await port().run(tmpDir, ['rev-parse', '--verify', 'HEAD'])) || undefined;
        const state = {
          repoRoot: plan.repoRoot,
          tempWorktreePath: tmpDir,
          sourceBranch: plan.sourceBranch,
          targetBranch: plan.targetBranch,
          cleanTargetWorktrees,
          remainingCommits: remaining,
          currentCommit: sha,
          targetBaseSha,
          conflictBaseSha,
          ...cleanupMarker,
        };
        await writeIntegrateCheckoutMarker(tmpDir, {
          status: 'conflict',
          repoRoot: plan.repoRoot,
          targetBranch: plan.targetBranch,
          sourceBranch: plan.sourceBranch,
          createdAt,
          updatedAt: Date.now(),
          state,
          details,
          ...cleanupMarker,
        });
        return { kind: 'conflict', state, details };
      }

      throw new Error(port().stderr(pick) || 'Cherry-pick failed');
    }

    await publishIntegratedTarget({
      repoRoot: plan.repoRoot,
      targetBranch: plan.targetBranch,
      targetBaseSha,
      tmpDir,
    });
    if (options.sessionManager) {
      await relocateSessionsOutOfCheckout(tmpDir, {
        sessionManager: options.sessionManager,
        projectRoot: options.projectRoot ?? plan.repoRoot,
      });
      await assertNoSessionsInCheckout(tmpDir, options.sessionManager);
    }
    await removeIntegrateTempWorktree(plan.repoRoot, tmpDir);
    const stillClean = await computeCleanIntegrateWorktreesToSync({
      repoRoot: plan.repoRoot,
      targetBranch: plan.targetBranch,
      excludePaths: [],
    }).catch(() => []);
    await syncCleanIntegrateTargetWorktrees(stillClean).catch(() => undefined);
    return { kind: 'success', moved: plan.commits.length, ...cleanupMarker };
  } catch (error) {
    try {
      if (options.sessionManager) {
        await relocateSessionsOutOfCheckout(tmpDir, {
          sessionManager: options.sessionManager,
          projectRoot: options.projectRoot ?? plan.repoRoot,
        }).catch(() => undefined);
      }
    } finally {
      await removeIntegrateTempWorktree(plan.repoRoot, tmpDir).catch(() => undefined);
    }
    throw error;
  }
}

export async function listIntegrateStates(input: IntegratePlanInput = {}) {
  const repoRoot = normalizeIntegratePath(input.repoRoot, 'repoRoot');
  const entries = await listGitWorktreesForIntegrate(repoRoot);
  const states = [];
  for (const entry of entries) {
    const marker = await readIntegrateCheckoutMarker(entry.path);
    if (marker?.state) {
      states.push({ status: marker.status, state: marker.state, details: marker.details ?? null });
    }
  }
  return { states };
}

export async function abortIntegrate(stateInput: IntegrateStateInput = {}, options: IntegrateRunOptions = {}) {
  const state = normalizeIntegrateState(stateInput);
  await assertManagedIntegrateCheckout(state);
  await port().run(state.tempWorktreePath, ['cherry-pick', '--abort']).catch(() => undefined);
  if (options.sessionManager) {
    await relocateSessionsOutOfCheckout(state.tempWorktreePath, {
      sessionManager: options.sessionManager,
      projectRoot: options.projectRoot ?? state.repoRoot,
    });
    await assertNoSessionsInCheckout(state.tempWorktreePath, options.sessionManager);
  }
  await removeIntegrateTempWorktree(state.repoRoot, state.tempWorktreePath);
  return { success: true };
}

export async function continueIntegrate(
  stateInput: IntegrateStateInput = {},
  options: IntegrateRunOptions = {},
): Promise<IntegrateRunResult> {
  const state = normalizeIntegrateState(stateInput);
  await assertManagedIntegrateCheckout(state);
  const marker = await readIntegrateCheckoutMarker(state.tempWorktreePath);
  const cleanupMarker = cleanupMarkerOf({
    cleanupSourceWorktree: options.cleanupSourceWorktree ?? marker?.cleanupSourceWorktree,
    sourceWorktreePath: options.sourceWorktreePath ?? marker?.sourceWorktreePath,
  });
  const { inProgress } = await isCherryPickInProgress(state.tempWorktreePath);
  if (inProgress) {
    const runContinue = port().runNonInteractive ?? port().run;
    const cont = await runContinue(state.tempWorktreePath, ['cherry-pick', '--continue']);
    if (!port().ok(cont)) {
      const unmerged = await port().run(state.tempWorktreePath, ['diff', '--name-only', '--diff-filter=U']);
      if (port().trimLines(unmerged.stdout).length > 0) {
        const details = await getIntegrateConflictDetails(state.tempWorktreePath);
        await writeIntegrateCheckoutMarker(state.tempWorktreePath, {
          status: 'conflict',
          repoRoot: state.repoRoot,
          targetBranch: state.targetBranch,
          sourceBranch: state.sourceBranch,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          state,
          details,
          ...cleanupMarker,
        });
        return { kind: 'conflict', state, details };
      }
      throw new Error(port().stderr(cont) || 'Cherry-pick continue failed');
    }
  } else {
    const clean = await port().run(state.tempWorktreePath, ['status', '--porcelain']);
    const headSha = port().stdout(await port().run(state.tempWorktreePath, ['rev-parse', '--verify', 'HEAD']));
    const expectedBase = state.conflictBaseSha || state.targetBaseSha;
    if (port().stdout(clean) || (expectedBase && headSha === expectedBase)) {
      throw new Error('Cherry-pick is not in progress and the conflict commit was not committed');
    }
  }

  const remaining = [...state.remainingCommits];
  if (remaining.length > 0 && remaining[0] === state.currentCommit) {
    remaining.shift();
  }

  const still = [...remaining];
  while (still.length > 0) {
    const sha = still[0] ?? '';
    const pick = await port().run(state.tempWorktreePath, ['cherry-pick', sha]);
    if (port().ok(pick)) {
      still.shift();
      continue;
    }
    const unmerged = await port().run(state.tempWorktreePath, ['diff', '--name-only', '--diff-filter=U']);
    if (port().trimLines(unmerged.stdout).length > 0) {
      const details = await getIntegrateConflictDetails(state.tempWorktreePath);
      const conflictBaseSha = port().stdout(await port().run(state.tempWorktreePath, ['rev-parse', '--verify', 'HEAD'])) || undefined;
      const nextState = {
        ...state,
        remainingCommits: still,
        currentCommit: sha,
        conflictBaseSha,
      };
      await writeIntegrateCheckoutMarker(state.tempWorktreePath, {
        status: 'conflict',
        repoRoot: state.repoRoot,
        targetBranch: state.targetBranch,
        sourceBranch: state.sourceBranch,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        state: nextState,
        details,
        ...cleanupMarker,
      });
      return { kind: 'conflict', state: nextState, details };
    }
    throw new Error(port().stderr(pick) || 'Cherry-pick failed');
  }

  await publishIntegratedTarget({
    repoRoot: state.repoRoot,
    targetBranch: state.targetBranch,
    targetBaseSha: state.targetBaseSha,
    tmpDir: state.tempWorktreePath,
  });
  if (options.sessionManager) {
    await relocateSessionsOutOfCheckout(state.tempWorktreePath, {
      sessionManager: options.sessionManager,
      projectRoot: options.projectRoot ?? state.repoRoot,
    });
    await assertNoSessionsInCheckout(state.tempWorktreePath, options.sessionManager);
  }
  await removeIntegrateTempWorktree(state.repoRoot, state.tempWorktreePath);
  const stillClean = await computeCleanIntegrateWorktreesToSync({
    repoRoot: state.repoRoot,
    targetBranch: state.targetBranch,
    excludePaths: [],
  }).catch(() => []);
  await syncCleanIntegrateTargetWorktrees(stillClean).catch(() => undefined);
  return { kind: 'success', moved: state.remainingCommits.length, ...cleanupMarker };
}

