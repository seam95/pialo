import type { SimpleGit, SimpleGitOptions } from 'simple-git';
import type { EnvironmentRuntime } from '../environment/runtime.js';

export type GitEnvironment = Pick<EnvironmentRuntime, 'forDirectory'>;
export interface CommitDiffOptions extends DiffOptions {
  hash?: unknown;
}
export type GitUnsafeOptions = NonNullable<SimpleGitOptions['unsafe']>;
export type GitFactoryOptions = Omit<Partial<SimpleGitOptions>, 'spawnOptions'> & {
  spawnOptions?: Pick<import('node:child_process').SpawnOptions, 'uid' | 'gid' | 'windowsHide'>;
};
export interface GitOptions {
  stallTimeoutMs?: number;
  optionalLocks?: boolean;
  extraEnv?: NodeJS.ProcessEnv;
}
export interface GitCommandOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string;
}
export interface GitCommandResult {
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  message?: string;
  timedOut?: boolean;
  spawnFailed?: boolean;
}
export interface WorktreeEntry {
  worktree: string;
  head?: string;
  branchRef?: string;
  branch?: string;
  bare?: boolean;
  prunable?: boolean;
  locked?: boolean;
}
export interface HydrationPart {
  path: string;
  status: string;
  endpoint?: { displayUrl: string; fingerprint: string } | undefined;
  error?: { code: string; message: string };
}
export interface CheckoutHydration {
  status: string;
  submodules: readonly HydrationPart[];
  lfs: readonly HydrationPart[];
}
export interface WorktreeBootstrapState {
  status: string;
  phase: string;
  error: string | null;
  updatedAt: number;
  hydration?: unknown;
  errorCode?: unknown;
}
export interface BootstrapStore {
  write(directory: string, state: WorktreeBootstrapState): Promise<WorktreeBootstrapState>;
  read(directory: string): Promise<WorktreeBootstrapState | null>;
  remove(directory: string, options?: { ifMissingFailed?: boolean }): Promise<boolean>;
  completeHydration(directory: string): Promise<WorktreeBootstrapState | null>;
}
export interface BootstrapOptions {
  bootstrapStore?: BootstrapStore | undefined;
}
export interface WorktreeCreateInput {
  mode?: string;
  name?: string;
  worktreeName?: string;
  branchName?: string;
  existingBranch?: string;
  startRef?: string | null;
  expectedRevision?: string;
  setUpstream?: boolean;
  upstreamRemote?: string;
  upstreamBranch?: string;
  ensureRemoteName?: string;
  ensureRemoteUrl?: string;
  returnAfterDirectoryCreated?: boolean;
  createCommand?: string;
  startCommand?: string;
  skipFetch?: boolean;
}
export interface WorktreeServerOptions extends BootstrapOptions {
  hydrateCheckout?: ((input: { directory: string; parentRemoteName: string }) => Promise<CheckoutHydration | null | undefined>) | undefined;
}
export interface WorktreeCandidate {
  name: string;
  directory: string;
  branch: string;
}
export interface WorktreeProjectContext {
  projectID: string;
  requestedDirectory: string;
  sandbox: string;
  primaryWorktree: string;
  worktreeRoot: string;
  legacyWorktreeRoot: string;
}
export interface WorktreeCreateResult {
  head: string;
  name: string;
  branch: string;
  path: string;
  directoryCreated: boolean;
  bootstrapStatus: WorktreeBootstrapState;
  branchCreated?: boolean;
  sourceFetchFailed?: boolean;
  sourceFetchReason?: string;
}
export interface UpstreamConfiguration {
  primaryWorktree: string;
  worktreeDirectory: string;
  localBranch: string;
  setUpstream: boolean;
  upstreamRemote: string;
  upstreamBranch: string;
  ensureRemoteName: string;
  ensureRemoteUrl: string;
}
export interface WorktreeBootstrapTask extends WorktreeServerOptions {
  directory: string;
  projectDirectory: string;
  primaryWorktree: string;
  localBranch: string;
  setUpstream: boolean;
  upstreamRemote: string;
  upstreamBranch: string;
  ensureRemoteName: string;
  ensureRemoteUrl: string;
  startCommand: string | undefined;
  checkoutRemoteName: string;
  populated: boolean;
}
export interface WorktreeRemovalInput {
  directory?: string;
  deleteLocalBranch?: boolean;
  createdBranch?: string;
  force?: boolean;
  cancelSetup?: boolean;
  teardownCommand?: string | undefined;
  disposeInstance?: ((directory: string) => Promise<void>) | undefined;
}
export interface WorktreeArchiveInput extends WorktreeRemovalInput {
  id?: unknown;
  title?: unknown;
  sessionIds?: unknown;
}
export interface IntegratePlanInput {
  repoRoot?: unknown;
  sourceBranch?: unknown;
  targetBranch?: unknown;
  commits?: unknown;
}
export interface IntegrateStateInput extends IntegratePlanInput {
  tempWorktreePath?: unknown;
  cleanTargetWorktrees?: unknown;
  remainingCommits?: unknown;
  currentCommit?: unknown;
  targetBaseSha?: unknown;
  conflictBaseSha?: unknown;
  cleanupSourceWorktree?: unknown;
  sourceWorktreePath?: unknown;
}
export interface DiffOptions {
  path?: string | undefined;
  staged?: boolean;
  contextLines?: number | undefined;
  previousPath?: string | undefined;
}
export interface RangeOptions extends DiffOptions {
  base?: string;
  head?: string;
  includeWorkingTree?: boolean;
}
export interface RepositoryGitContext {
  repoRoot: string;
  git: SimpleGit;
}
export type RepositoryGitPaths = { supported: false; reason: string } | {
  supported: true;
  gitDirectory: string;
  commonDirectory: string;
  bare: boolean;
};

export interface ErrorFields {
  code?: unknown;
  stdout?: unknown;
  stderr?: unknown;
  message?: unknown;
  killed?: unknown;
  reason?: unknown;
  statusCode?: unknown;
  hydration?: unknown;
  bootstrapStatus?: unknown;
  status?: unknown;
  branch?: unknown;
  parent?: unknown;
}
export interface GitFileContext {
  absolutePath: string;
  repoPath: string;
  repoRoot: string;
  isSymbolicLink: boolean;
  isSubmodule: boolean;
}
export interface DiffStats {
  insertions: number;
  deletions: number;
}
export interface WorktreeTopologyEntry {
  directories: Set<string>;
  fingerprint: string | null;
}
export interface WorktreeTopologyEvent {
  directories: string[];
  at: number;
}
export interface StartCommandResult {
  success: boolean;
  message?: string;
  stdout?: string;
  stderr?: string;
}
export interface StartCommandOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}
export interface BranchStart {
  start: string;
  noTrack?: boolean;
}
export interface SnapshotOptions {
  ref: string;
  message: string;
  oldValue?: string;
}
export interface LogOptions {
  maxCount?: number | undefined;
  all?: boolean;
  file?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  query?: string | undefined;
  ref?: string | undefined;
  author?: string | undefined;
  path?: string | undefined;
  since?: string | undefined;
  until?: string | undefined;
  noMerges?: boolean;
  cursor?: string;
}

export type HunkAction = 'stage' | 'unstage' | 'discard';

export interface SubmoduleState {
  headCommit: string | null;
  indexCommit: string | null;
  worktreeCommit: string | null;
  hasTrackedChanges: boolean;
  hasUntrackedFiles: boolean;
  hasConflict: boolean;
}

export type PathDiffResult = {
  path: string | undefined;
  diff: string;
  submodule: SubmoduleState | null;
} | {
  path: string | undefined;
  error: unknown;
  code: string | null;
};

export interface CommitFile extends DiffStats {
  path: string;
  isBinary: boolean;
  changeType: string;
  previousPath?: string;
}
