
import * as gitHttp from './gitApiHttp';
import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import { GitNetworkOperationRequestError } from './api/types';
import { notifyGitStatusInvalidated } from './gitStatusInvalidation';

export type {
  GitRemote,
  MergeConflictDetails,
  CommitFileDiffResponse,
} from './api/types';

const getRuntimeGit = () => {
  return getRegisteredRuntimeAPIs()?.git ?? null;
};

const unsupportedByRuntime = (operation: string): Promise<never> =>
  Promise.reject(new GitNetworkOperationRequestError('RUNTIME_UNSUPPORTED', `${operation} is not supported in this runtime`, 501));

const runtimeStatusMutation = async <T>(directory: string, mutation: Promise<T>): Promise<T> => {
  const result = await mutation;
  notifyGitStatusInvalidated(directory);
  return result;
};

export async function checkIsGitRepository(directory: string): Promise<boolean> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.checkIsGitRepository(directory);
  return gitHttp.checkIsGitRepository(directory);
}

export async function getGitStatus(directory: string, options?: { mode?: 'light'; fresh?: boolean }): Promise<import('./api/types').GitStatus> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitStatus(directory, options);
  return gitHttp.getGitStatus(directory, options);
}

export async function resolveGitPrimaryRoot(directory: string): Promise<string> {
  const result = await gitHttp.resolveGitPrimaryRoot(directory);
  return result.root;
}

export async function resolveGitRepositoryPrefix(directory: string): Promise<string> {
  const runtime = getRuntimeGit();
  if (runtime?.resolveRepositoryPrefix) return runtime.resolveRepositoryPrefix(directory);
  return gitHttp.resolveGitRepositoryPrefix(directory);
}

export async function resolveGitTopLevel(directory: string): Promise<string> {
  const result = await gitHttp.resolveGitTopLevel(directory);
  return result.root;
}

export async function getGitCommitSummaries(
  directory: string,
  shas: string[]
): Promise<Array<{ sha: string; short: string; subject: string }>> {
  const result = await gitHttp.getGitCommitSummaries(directory, shas);
  return result.commits;
}

export async function getGitRangeDiff(
  directory: string,
  options: import('./api/types').GetGitRangeDiffOptions
): Promise<import('./api/types').GitDiffResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitRangeDiff ? runtime.getGitRangeDiff(directory, options) : unsupportedByRuntime('getGitRangeDiff');
  return gitHttp.getGitRangeDiff(directory, options);
}

export async function getGitRangeFiles(
  directory: string,
  options: import('./api/types').GetGitRangeFilesOptions
): Promise<import('./api/types').GitRangeFileEntry[]> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitRangeFiles ? runtime.getGitRangeFiles(directory, options) : unsupportedByRuntime('getGitRangeFiles');
  return gitHttp.getGitRangeFiles(directory, options);
}

export async function getBranchBase(
  directory: string,
  branch: string
): Promise<import('./api/types').GitBranchBaseResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getBranchBase ? runtime.getBranchBase(directory, branch) : unsupportedByRuntime('getBranchBase');
  return gitHttp.getBranchBase(directory, branch);
}

export async function stageGitFile(directory: string, filePath: string): Promise<void> {
  const runtime = getRuntimeGit();
  if (runtime?.stageGitFile) return runtimeStatusMutation(directory, runtime.stageGitFile(directory, filePath));
  return gitHttp.stageGitFile(directory, filePath);
}

export async function stageGitFiles(directory: string, filePaths: string[]): Promise<void> {
  const runtime = getRuntimeGit();
  if (runtime?.stageGitFiles) return runtimeStatusMutation(directory, runtime.stageGitFiles(directory, filePaths));
  return gitHttp.stageGitFiles(directory, filePaths);
}

export async function unstageGitFile(directory: string, filePath: string): Promise<void> {
  const runtime = getRuntimeGit();
  if (runtime?.unstageGitFile) return runtimeStatusMutation(directory, runtime.unstageGitFile(directory, filePath));
  return gitHttp.unstageGitFile(directory, filePath);
}

export async function unstageGitFiles(directory: string, filePaths: string[]): Promise<void> {
  const runtime = getRuntimeGit();
  if (runtime?.unstageGitFiles) return runtimeStatusMutation(directory, runtime.unstageGitFiles(directory, filePaths));
  return gitHttp.unstageGitFiles(directory, filePaths);
}

export async function getGitBranches(
  directory: string,
  options?: import('./api/types').GitBranchListOptions,
): Promise<import('./api/types').GitBranch> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitBranches(directory, options);
  return gitHttp.getGitBranches(directory, options);
}

export async function getGitUnpushedBranchCounts(directory: string, branches: string[]): Promise<import('./api/types').GitUnpushedBranchCounts> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitUnpushedBranchCounts(directory, branches);
  return gitHttp.getGitUnpushedBranchCounts(directory, branches);
}

async function listGitWorktrees(directory: string): Promise<import('./api/types').GitWorktreeInfo[]> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.list) {
    return runtime.worktree.list(directory);
  }
  if (runtime) return runtime.listGitWorktrees(directory);
  return gitHttp.listGitWorktrees(directory);
}

async function validateGitWorktree(
  directory: string,
  payload: import('./api/types').CreateGitWorktreePayload
): Promise<import('./api/types').GitWorktreeValidationResult> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.validate) {
    return runtime.worktree.validate(directory, payload);
  }
  if (runtime?.validateGitWorktree) {
    return runtime.validateGitWorktree(directory, payload);
  }
  return gitHttp.validateGitWorktree(directory, payload);
}

export async function getGitWorktreeBootstrapStatus(
  directory: string,
): Promise<import('./api/types').GitWorktreeBootstrapStatus> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.bootstrapStatus) {
    return runtime.worktree.bootstrapStatus(directory);
  }
  if (runtime?.getGitWorktreeBootstrapStatus) {
    return runtime.getGitWorktreeBootstrapStatus(directory);
  }
  return gitHttp.getGitWorktreeBootstrapStatus(directory);
}

async function createGitWorktree(
  directory: string,
  payload: import('./api/types').CreateGitWorktreePayload
): Promise<import('./api/types').GitWorktreeCreateResult> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.create) {
    return runtime.worktree.create(directory, payload);
  }
  if (runtime?.createGitWorktree) {
    return runtime.createGitWorktree(directory, payload);
  }
  return gitHttp.createGitWorktree(directory, payload);
}

async function deleteGitWorktree(
  directory: string,
  payload: import('./api/types').RemoveGitWorktreePayload
): Promise<{ success: boolean }> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.remove) {
    return runtime.worktree.remove(directory, payload);
  }
  if (runtime?.deleteGitWorktree) {
    return runtime.deleteGitWorktree(directory, payload);
  }
  return gitHttp.deleteGitWorktree(directory, payload);
}

export async function setGitWorktreeTitle(
  directory: string,
  title: string,
  by: 'user' | 'agent' = 'user',
): Promise<import('./api/types').GitWorktreeTitleResult> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.setTitle) {
    return runtime.worktree.setTitle(directory, title, by);
  }
  if (runtime) throw new Error('Renaming a worktree task is not available here');
  return gitHttp.setGitWorktreeTitle(directory, title, by);
}

export async function setGitWorktreePinned(
  directory: string,
  pinned: boolean,
  list: string | null = null,
): Promise<import('./api/types').GitWorktreePinResult> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.setPinned) {
    return runtime.worktree.setPinned(directory, pinned, list);
  }
  if (runtime) throw new Error('Pinning a worktree task is not available here');
  return gitHttp.setGitWorktreePinned(directory, pinned, list);
}

async function snapshotGitWorktree(
  directory: string,
  payload: import('./api/types').GitWorktreeSnapshotPayload
): Promise<import('./api/types').GitWorktreeSnapshotResult> {
  const runtime = getRuntimeGit();
  if (runtime?.worktree?.snapshot) {
    return runtime.worktree.snapshot(directory, payload);
  }
  return gitHttp.snapshotGitWorktree(directory, payload);
}

export const canArchiveWorktrees = (): boolean => {
  const runtime = getRuntimeGit();
  return runtime ? Boolean(runtime.worktree?.archive && runtime.worktree.listArchives && runtime.worktree.restoreArchive && runtime.worktree.deleteArchive) : true;
};

const runtimeWorktreeArchives = () => {
  const runtime = getRuntimeGit();
  if (!runtime) {
    return {
      archive: gitHttp.archiveGitWorktree,
      listArchives: gitHttp.listGitWorktreeArchives,
      restoreArchive: gitHttp.restoreGitWorktreeArchive,
      deleteArchive: gitHttp.deleteGitWorktreeArchive,
    };
  }
  const { archive, listArchives, restoreArchive, deleteArchive } = runtime.worktree ?? {};
  if (!archive || !listArchives || !restoreArchive || !deleteArchive) throw new Error('Worktree archives are not available here');
  return { archive, listArchives, restoreArchive, deleteArchive };
};

export const git = {
  worktree: {
    list: listGitWorktrees,
    validate: validateGitWorktree,
    create: createGitWorktree,
    remove: deleteGitWorktree,
    snapshot: snapshotGitWorktree,
    archive: (directory: string, payload: import('./api/types').ArchiveGitWorktreePayload) => runtimeWorktreeArchives().archive(directory, payload),
    listArchives: (directory: string) => runtimeWorktreeArchives().listArchives(directory),
    restoreArchive: (directory: string, id: string) => runtimeWorktreeArchives().restoreArchive(directory, id),
    deleteArchive: (directory: string, payload: import('./api/types').DeleteGitWorktreeArchivePayload) => runtimeWorktreeArchives().deleteArchive(directory, payload),
  },
};

export async function listGitStashes(directory: string): Promise<{ stashes: import('./api/types').GitStashEntry[] }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.listGitStashes(directory);
  return gitHttp.listGitStashes(directory);
}

export async function countGitStashFiles(directory: string, refs: string[]): Promise<{ counts: Record<string, number> }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.countGitStashFiles(directory, refs);
  return gitHttp.countGitStashFiles(directory, refs);
}

export async function stashGitChanges(directory: string, options: { message?: string } = {}): Promise<{ success: boolean; created: boolean; message: string; output: string }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtimeStatusMutation(directory, runtime.stashGitChanges(directory, options));
  return gitHttp.stashGitChanges(directory, options);
}

export async function applyGitStash(directory: string, options: { ref: string }): Promise<{ success: boolean; ref: string }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtimeStatusMutation(directory, runtime.applyGitStash(directory, options));
  return gitHttp.applyGitStash(directory, options);
}

export async function popGitStash(directory: string, options: { ref: string }): Promise<{ success: boolean; ref: string }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtimeStatusMutation(directory, runtime.popGitStash(directory, options));
  return gitHttp.popGitStash(directory, options);
}

export async function dropGitStash(directory: string, options: { ref: string }): Promise<{ success: boolean; ref: string }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtimeStatusMutation(directory, runtime.dropGitStash(directory, options));
  return gitHttp.dropGitStash(directory, options);
}

export async function createBranch(
  directory: string,
  name: string,
  startPoint?: string
): Promise<{ success: boolean; branch: string }> {
  const runtime = getRuntimeGit();
  if (runtime) return runtimeStatusMutation(directory, runtime.createBranch(directory, name, startPoint));
  return gitHttp.createBranch(directory, name, startPoint);
}

export async function getGitLog(
  directory: string,
  options: import('./api/types').GitLogOptions = {}
): Promise<import('./api/types').GitLogResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitLog ? runtime.getGitLog(directory, options) : unsupportedByRuntime('getGitLog');
  return gitHttp.getGitLog(directory, options);
}

export async function getCommitFiles(
  directory: string,
  hash: string
): Promise<import('./api/types').GitCommitFilesResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getCommitFiles ? runtime.getCommitFiles(directory, hash) : unsupportedByRuntime('getCommitFiles');
  return gitHttp.getCommitFiles(directory, hash);
}

export async function getGitCommitDiff(directory: string, options: import('./api/types').GetGitCommitDiffOptions): Promise<import('./api/types').GitDiffResponse> {
  const runtime = getRuntimeGit();
  if (runtime) {
    if (!runtime.getGitCommitDiff) throw new Error('Commit comparisons are unavailable in this runtime');
    return runtime.getGitCommitDiff(directory, options);
  }
  return gitHttp.getGitCommitDiff(directory, options);
}

export const getGitRangeFileVersions = gitHttp.getGitRangeFileVersions;

export async function getCommitFileDiff(
  directory: string,
  hash: string,
  filePath: string,
  isBinary: boolean,
  previousPath?: string,
): Promise<import('./api/types').CommitFileDiffResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getCommitFileDiff ? runtime.getCommitFileDiff(directory, hash, filePath, isBinary) : unsupportedByRuntime('getCommitFileDiff');
  return gitHttp.getCommitFileDiff(directory, hash, filePath, isBinary, previousPath);
}

export async function getGitIdentities(): Promise<import('./api/types').GitIdentityProfile[]> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGitIdentities();
  return gitHttp.getGitIdentities();
}

export async function createGitIdentity(profile: import('./api/types').GitIdentityProfile): Promise<import('./api/types').GitIdentityProfile> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.createGitIdentity(profile);
  return gitHttp.createGitIdentity(profile);
}

export async function updateGitIdentity(id: string, updates: import('./api/types').GitIdentityProfile): Promise<import('./api/types').GitIdentityProfile> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.updateGitIdentity(id, updates);
  return gitHttp.updateGitIdentity(id, updates);
}

export async function deleteGitIdentity(id: string): Promise<void> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.deleteGitIdentity(id);
  return gitHttp.deleteGitIdentity(id);
}

export async function getGlobalGitIdentity(): Promise<import('./api/types').GitIdentitySummary | null> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getGlobalGitIdentity ? runtime.getGlobalGitIdentity() : unsupportedByRuntime('getGlobalGitIdentity');
  return gitHttp.getGlobalGitIdentity();
}

export async function rebase(
  directory: string,
  options: { onto: string }
): Promise<import('./api/types').GitRebaseResult> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.rebase ? runtimeStatusMutation(directory, runtime.rebase(directory, options)) : unsupportedByRuntime('rebase');
  return gitHttp.rebase(directory, options);
}

export async function merge(
  directory: string,
  options: { branch: string }
): Promise<import('./api/types').GitMergeResult> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.merge ? runtimeStatusMutation(directory, runtime.merge(directory, options)) : unsupportedByRuntime('merge');
  return gitHttp.merge(directory, options);
}

export async function checkoutCommit(
  directory: string,
  hash: string
): Promise<import('./api/types').CheckoutCommitResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.checkoutCommit ? runtimeStatusMutation(directory, runtime.checkoutCommit(directory, hash)) : unsupportedByRuntime('checkoutCommit');
  return gitHttp.checkoutCommit(directory, hash);
}

export async function cherryPick(
  directory: string,
  hash: string
): Promise<import('./api/types').CherryPickResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.cherryPick ? runtimeStatusMutation(directory, runtime.cherryPick(directory, hash)) : unsupportedByRuntime('cherryPick');
  return gitHttp.cherryPick(directory, hash);
}

export async function revertCommit(
  directory: string,
  hash: string
): Promise<import('./api/types').RevertCommitResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.revertCommit ? runtimeStatusMutation(directory, runtime.revertCommit(directory, hash)) : unsupportedByRuntime('revertCommit');
  return gitHttp.revertCommit(directory, hash);
}

export async function resetToCommit(
  directory: string,
  hash: string,
  mode: 'soft' | 'mixed' | 'hard',
  force?: boolean
): Promise<import('./api/types').ResetToCommitResponse> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.resetToCommit ? runtimeStatusMutation(directory, runtime.resetToCommit(directory, hash, mode, force)) : unsupportedByRuntime('resetToCommit');
  return gitHttp.resetToCommit(directory, hash, mode, force);
}

export async function validateWorktreeDirectory(directory: string, worktreeRoot: string): Promise<{
  valid: boolean;
  insideWorktreeRoot: boolean;
  resolvedWorktreeRoot: string | null;
  resolvedCwd: string | null;
}> {
  const runtime = getRuntimeGit();
  if (runtime?.validateWorktreeDirectory) return runtime.validateWorktreeDirectory(directory, worktreeRoot);
  return gitHttp.validateWorktreeDirectory(directory, worktreeRoot);
}

export async function getConflictDetails(directory: string): Promise<import('./api/types').MergeConflictDetails> {
  const runtime = getRuntimeGit();
  if (runtime) return runtime.getConflictDetails ? runtime.getConflictDetails(directory) : unsupportedByRuntime('getConflictDetails');
  return gitHttp.getConflictDetails(directory);
}
