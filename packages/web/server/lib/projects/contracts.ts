import { z } from 'zod';
import type { discoverLoops } from '../scheduled-tasks/loops.js';
import type { JsonObject } from '../shared/json-values.js';

const sharedProjectDocumentSchema = z.record(z.string(), z.unknown());
export type SharedProjectDocument = z.infer<typeof sharedProjectDocumentSchema>;
export type ActionPlatform = 'macos' | 'linux' | 'windows';

export interface ProjectAction {
  id: string;
  name: string;
  command: string;
  icon: string | null;
  autoOpenUrl?: true;
  openUrl?: string;
  desktopOpenSshForward?: string;
  platforms?: ActionPlatform[];
  runIn?: 'parent';
}

export interface SharedProjectConfig {
  setupWorktree: string[];
  setupWorktreeWait: boolean | null;
  teardownWorktree: string[];
  projectActions: ProjectAction[];
}

export interface PersonalProjectSetup extends SharedProjectConfig {
  setupWorktreeMode: 'append' | 'replace';
  createWorktreeCommand: string;
  planModeDirectory?: string;
  projectActionsPrimaryId: string | null;
  hiddenSharedActionIds: string[];
  sharedTrust: { hash: string; trustedAt: number } | null;
}

export type SharedProjectRead<Document extends SharedProjectDocument = SharedProjectDocument> =
  | { status: 'ok'; config: SharedProjectConfig; document: Document }
  | { status: 'missing'; document?: never }
  | { status: 'invalid'; reason: string; document?: Document };

export interface StoredProjectSetupPatch {
  'setup-worktree'?: string[];
  'setup-worktree-wait'?: boolean;
  teardownWorktree?: string[];
  createWorktreeCommand?: string | undefined;
  planModeDirectory?: string | undefined;
  projectActions?: ProjectAction[];
  projectActionsPrimaryId?: string | undefined;
  hiddenSharedActionIds?: string[];
  setupWorktreeMode?: 'append' | 'replace';
  sharedTrust?: { hash: string; trustedAt: number } | undefined;
  projectPath?: string;
}

export interface WorktreeSetupInput {
  setupWorktree: string[];
  trust: { trusted: boolean };
  shared: { setupWorktree: string[] };
  personal: {
    setupWorktree: string[];
    setupWorktreeMode: PersonalProjectSetup['setupWorktreeMode'];
    createWorktreeCommand?: string;
    planModeDirectory?: string;
  };
}

export interface WorktreeSetup {
  startCommand: string;
  createCommand: string;
  untrustedSkipped: string[];
}

export interface SessionProject {
  id: string;
  path: string;
}

export type ScheduledTaskStatus = 'running' | 'success' | 'error' | 'idle' | 'queued' | 'sent' | 'skipped' | 'failed' | 'cancelled';

export type ScheduledTaskSchedule =
  | { kind: 'daily'; times: string[]; timezone: string }
  | { kind: 'weekly'; times: string[]; weekdays: number[]; timezone: string }
  | { kind: 'once'; date: string; time: string; timezone: string }
  | { kind: 'cron'; cron: string; timezone: string };

export type ScheduledTaskExecution = {
  prompt: string;
  providerID?: string;
  modelID?: string;
  variant?: string;
  useDefaults?: boolean;
  goalEnabled?: boolean;
  goalTokenBudget?: number;
  permissionAutoAccept?: boolean;
};

export type ScheduledTaskState = {
  createdAt: number;
  updatedAt: number;
  lastStatus: ScheduledTaskStatus;
  lastRunAt?: number | undefined;
  lastDurationMs?: number | undefined;
  nextRunAt?: number | undefined;
  lastScheduledFor?: number | undefined;
  lastSessionId?: string | undefined;
  lastError?: string | undefined;
  lastRunIsolated?: boolean | undefined;
  lastRunBranch?: string | undefined;
  runClaim?: { id: string; ownerPID: number; ownerInstance: string; executorId: string; generationId: number; targetSessionId?: string | undefined } | undefined;
};

export type ScheduledTask = {
  id: string;
  name: string;
  enabled: boolean;
  schedule: ScheduledTaskSchedule;
  execution: ScheduledTaskExecution;
  state: ScheduledTaskState;
  loopFile?: string;
  loopApproval?: 'required' | 'outdated';
  runInWorktree?: boolean;
  baseBranch?: string;
  cleanupWorktree?: boolean;
  targetSessionId?: string;
};

export interface ScheduledTaskStateResult {
  task: ScheduledTask | null;
  tasks: ScheduledTask[];
  updated: boolean;
}

export interface ScheduledTaskConfig {
  listScheduledTasks: (projectID: string) => Promise<ScheduledTask[]>;
  updateScheduledTaskState: (projectID: string, taskID: string, patch: ScheduledTaskStatePatch) => Promise<ScheduledTaskStateResult>;
  updateScheduledTaskStateIf: (projectID: string, taskID: string, predicate: (task: ScheduledTask, loopApprovals: JsonObject, tasks: readonly ScheduledTask[]) => boolean | Promise<boolean>, patch: ScheduledTaskStatePatch | ((task: ScheduledTask) => ScheduledTaskStatePatch)) => Promise<ScheduledTaskStateResult>;
}

export interface ScheduledWorktreeCleanup {
  projectID: string;
  projectDirectory: string;
  worktreeDirectory: string;
  directoryIdentity: string;
  sessionID: string;
  branch: string | null;
  startedAt: number;
  ownerPID: number;
  ownerInstance?: string | undefined;
  phase: 'waiting' | 'removing';
}

export interface ScheduledTaskInput {
  id?: unknown;
  name?: unknown;
  enabled?: unknown;
  schedule?: unknown;
  execution?: unknown;
  state?: unknown;
  targetSessionId?: unknown;
  runInWorktree?: unknown;
  baseBranch?: unknown;
  cleanupWorktree?: unknown;
  loopFile?: unknown;
}

export interface ScheduledTaskStore extends ScheduledTaskConfig {
  upsertScheduledTask: (projectID: string, input: ScheduledTaskInput, options?: { requireExisting?: boolean; expected?: ScheduledTask }) => Promise<{ task: ScheduledTask; tasks: ScheduledTask[]; created: boolean }>;
  reconcileLoopTasks: (projectID: string, loops: Awaited<ReturnType<typeof discoverLoops>>) => Promise<ScheduledTask[]>;
  listScheduledWorktreeCleanups: () => Promise<ScheduledWorktreeCleanup[]>;
  saveScheduledWorktreeCleanup: (projectID: string, record: Omit<ScheduledWorktreeCleanup, 'projectID'>) => Promise<ScheduledWorktreeCleanup>;
  finishScheduledWorktreeCleanup: (projectID: string, sessionID: string, remove: ((record: ScheduledWorktreeCleanup, resumingRemoval: boolean) => Promise<void>) | null, options: { signal: AbortSignal; canClaim?: () => boolean }) => Promise<boolean>;
}

export interface ScheduledTaskStatePatch {
  createdAt?: unknown;
  updatedAt?: unknown;
  lastStatus?: unknown;
  lastRunAt?: unknown;
  lastDurationMs?: unknown;
  nextRunAt?: unknown;
  lastScheduledFor?: unknown;
  lastSessionId?: unknown;
  lastError?: unknown;
  lastRunIsolated?: unknown;
  lastRunBranch?: unknown;
  runClaim?: unknown;
}

export type DirectoryValidation =
  | { ok: true; directory: string }
  | { ok: false; error: string; directory?: never; reason?: 'not-found'; requestedDirectory?: string };

export interface SessionProjectDependencies {
  validateDirectoryPath: (directory: string) => Promise<DirectoryValidation>;
  registerSessionProject: (resolve: (projects: SessionProject[]) => Promise<SessionProject>) => Promise<SessionProject>;
  resolveSessionDirectory: (sessionID: string, directoryHint?: string) => Promise<string | null>;
  emitWorktreeChanged?: (event: { directories: string[]; at: number }) => void;
  linkedWorktreeRoot?: (directory: string) => Promise<string | null>;
}
