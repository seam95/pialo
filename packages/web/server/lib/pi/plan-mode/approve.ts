import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type {
  ModelRef,
  PlanApproveMode,
  PlanApproveResult,
  PlanDirtyPolicy,
  PlanVersion,
  SessionPlanState,
  ThinkingLevel,
} from '@pialo/contracts';
import { z } from 'zod';

import { PiHostError } from '../errors.js';
import type { PlanWorktreeCreated, PlanWorktreeInspection } from '../worktree-wiring.js';
import { buildPlanExecutionPrompt } from './guidance.js';
import { checkPlanWritePath, ensureVerifiedPlanParentDir } from './path-guard.js';
import {
  PLAN_INLINE_MAX_BYTES,
  derivePlanBranchState,
  readAndHashPlanFile,
} from './state.js';

export const PLAN_EXECUTION_ENTRY_TYPE = 'pialo:plan-execution';

const pendingApprovalSchema = z.object({
  approvalId: z.string().min(1),
  sourceSessionId: z.string().min(1),
  sourceDirectory: z.string().min(1),
  branchEntryId: z.string().min(1),
  expectedLeafId: z.string().min(1),
  mode: z.enum(['current', 'fresh', 'worktree']),
  planPath: z.string().min(1),
  planHash: z.string().min(1),
  targetSessionId: z.string().min(1),
  targetDirectory: z.string().min(1),
  snapshotPath: z.string().min(1).nullable(),
  createdAt: z.number(),
});

type PendingApprovalRecord = z.infer<typeof pendingApprovalSchema>;

export interface PlanApprovalRecordInput {
  approvalId: string;
  branchEntryId: string;
  planPath: string;
  planHash: string;
  approvedAt: number;
  approvedPlanContent: string | null;
  approvedSnapshotPath: string | null;
  targetSessionId: string;
  targetDirectory: string;
}

export interface PlanApprovalDependencies {
  dataDir: string;
  getBranch: (sessionId: string) => readonly SessionEntry[] | null;
  readTargetBranch: (sessionId: string, directory: string) => Promise<readonly SessionEntry[] | null>;
  appendApprovedEntry: (sessionId: string, record: PlanApprovalRecordInput) => boolean;
  appendExecutionMarker: (sessionId: string, approvalId: string) => boolean;
  isLive: (sessionId: string) => boolean;
  ensureLive?: (sessionId: string, directory: string) => Promise<void>;
  isDeleted: (sessionId: string) => boolean;
  isDisallowedSession: (sessionId: string) => boolean | Promise<boolean>;
  getBusyReason: (sessionId: string) => string | null;
  hasActiveReview: (sessionId: string) => boolean;
  getPlanDirectory: (directory: string) => Promise<string>;
  isPluginEnabled: () => Promise<boolean>;
  getModelInfo: (sessionId: string) => { model?: ModelRef; thinking?: ThinkingLevel };
  publishState: (sessionId: string, directory: string) => Promise<SessionPlanState | null>;
  withSessionLock: <Value>(sessionId: string, fn: () => Promise<Value>) => Promise<Value>;
  authorizeExecutionTurn: (sessionId: string) => void;
  rollbackExecutionTurn: (sessionId: string) => void;
  startExecutionTurn: (
    sessionId: string,
    text: string,
    expectedLeafId: string,
    hooks: { authorize: () => void; rollback: () => void; onStarted?: () => void },
  ) => Promise<{ started: true }>;
  createCleanSession: (input: {
    directory: string;
    model?: ModelRef | undefined;
    thinkingLevel?: ThinkingLevel | undefined;
  }) => Promise<{ sessionId: string; directory: string }>;
  discardSession: (sessionId: string, directory: string) => Promise<void>;
  inspectPlanWorktree: (directory: string, excludePlanPath: string) => Promise<PlanWorktreeInspection | { ok: false; reason: string }>;
  createPlanWorktree: (input: {
    directory: string;
    branchName: string;
    carryChanges: boolean;
  }) => Promise<PlanWorktreeCreated>;
  cleanupPlanWorktree: (created: Pick<PlanWorktreeCreated, 'projectPath' | 'path' | 'branch' | 'branchCreated'>) => Promise<void>;
  isCheckoutBusy: (directory: string, excludeSessionIds: readonly string[]) => boolean | Promise<boolean>;
  carryChangesBack?: (input: {
    sourceDirectory: string;
    targetDirectory: string;
    expectedBaseCommit: string;
  }) => Promise<void>;
  onInFlightChanged?: (sessionId: string, active: boolean) => void;
}

export interface ExecutePlanApprovalInput {
  sessionId: string;
  directory: string;
  expected: PlanVersion;
  expectedLeafId: string;
  mode: PlanApproveMode;
  branchName?: string | undefined;
  dirtyPolicy?: PlanDirtyPolicy | undefined;
}

const approvalsDir = (dataDir: string): string => path.join(dataDir, 'plan-approvals');
const snapshotsDir = (dataDir: string): string => path.join(dataDir, 'plan-snapshots');

const atomicWriteFile = (filePath: string, data: Buffer | string, mode = 0o600): void => {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, data, { mode, flag: 'wx' });
    fs.renameSync(temp, filePath);
  } catch (cause) {
    try {
      fs.unlinkSync(temp);
    } catch {
      void 0;
    }
    throw cause;
  }
};

const readPendingApproval = (dataDir: string, approvalId: string): PendingApprovalRecord | null => {
  const filePath = path.join(approvalsDir(dataDir), `${approvalId}.json`);
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = pendingApprovalSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

const writePendingApproval = (dataDir: string, record: PendingApprovalRecord): void => {
  atomicWriteFile(path.join(approvalsDir(dataDir), `${record.approvalId}.json`), JSON.stringify(record));
};

const removePendingApproval = (dataDir: string, approvalId: string): void => {
  try {
    fs.unlinkSync(path.join(approvalsDir(dataDir), `${approvalId}.json`));
  } catch {
    void 0;
  }
};

export const removePlanSnapshot = (dataDir: string, approvalId: string): void => {
  try {
    fs.unlinkSync(path.join(snapshotsDir(dataDir), `${approvalId}.md`));
  } catch {
    void 0;
  }
};

const computeApprovalId = (sessionId: string, branchEntryId: string, expectedLeafId: string): string => (
  createHash('sha256').update(`${sessionId}\0${branchEntryId}\0${expectedLeafId}`).digest('hex').slice(0, 24)
);

const deriveBranchName = (planPath: string, override: string | undefined): string => {
  const trimmed = override?.trim();
  if (trimmed && trimmed.length > 0) {
    if (trimmed.startsWith('-') || trimmed.includes('..') || trimmed.includes('\0') || /\s/.test(trimmed)) {
      throw new PiHostError('INVALID_PARAMS', 'Invalid worktree branch name.');
    }
    return trimmed;
  }
  const base = path.basename(planPath, path.extname(planPath)).toLowerCase();
  const slug = base.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'task';
  return `plan/${slug}`;
};

const targetHasExecutionMarker = (branch: readonly SessionEntry[], approvalId: string): boolean => {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry?.type !== 'custom' || entry.customType !== PLAN_EXECUTION_ENTRY_TYPE) continue;
    const parsed = z.object({ approvalId: z.string() }).safeParse(entry.data);
    if (parsed.success && parsed.data.approvalId === approvalId) return true;
  }
  return false;
};

const writeSnapshotIntoWorktree = (
  worktreeDirectory: string,
  planDirectory: string,
  planPath: string,
  bytes: Buffer,
): void => {
  const ensured = ensureVerifiedPlanParentDir(worktreeDirectory, planDirectory, planPath);
  if (!ensured.ok) {
    throw new PiHostError('INVALID_PARAMS', ensured.reason);
  }
  const check = checkPlanWritePath({
    sessionDirectory: worktreeDirectory,
    planDirectory,
    planPath: null,
    rawTargetPath: planPath,
    toolName: 'write',
  });
  if (!check.allowed) {
    throw new PiHostError('INVALID_PARAMS', check.reason);
  }
  atomicWriteFile(check.resolvedPath, bytes, 0o644);
};

export const executePlanApproval = (
  deps: PlanApprovalDependencies,
  input: ExecutePlanApprovalInput,
): Promise<PlanApproveResult> => (
  deps.withSessionLock(input.sessionId, async () => {
    const approvalId = computeApprovalId(input.sessionId, input.expected.branchEntryId, input.expectedLeafId);
    if (deps.isDeleted(input.sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown or inactive session: ${input.sessionId}`);
    }
    if (!deps.isLive(input.sessionId)) {
      await deps.ensureLive?.(input.sessionId, input.directory);
    }
    const existingBranch = deps.getBranch(input.sessionId);
    if (existingBranch === null || deps.isDeleted(input.sessionId) || !deps.isLive(input.sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown or inactive session: ${input.sessionId}`);
    }
    const existingDerived = derivePlanBranchState(existingBranch);
    if (
      existingDerived.status === 'approved'
      && existingDerived.approvalId === approvalId
      && existingDerived.targetSessionId !== null
      && existingDerived.targetDirectory !== null
    ) {
      const state = await deps.publishState(input.sessionId, input.directory);
      if (!state) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      return {
        ok: true,
        state,
        targetSessionId: existingDerived.targetSessionId,
        targetDirectory: existingDerived.targetDirectory,
      };
    }

    const pending = readPendingApproval(deps.dataDir, approvalId);
    if (pending !== null) {
      let targetBranch: readonly SessionEntry[] | null;
      try {
        targetBranch = await deps.readTargetBranch(pending.targetSessionId, pending.targetDirectory);
      } catch {
        throw new PiHostError('SESSION_BUSY', 'A previous plan approval has an unknown delivery status. Check the target session before retrying.');
      }
      if (targetBranch !== null && targetHasExecutionMarker(targetBranch, approvalId)) {
        const planDir = await deps.getPlanDirectory(input.directory);
        const approvedContent = pending.snapshotPath === null
          ? (() => {
            const reread = readAndHashPlanFile(input.directory, planDir, pending.planPath);
            return reread.ok && reread.hash === pending.planHash ? reread.content : null;
          })()
          : null;
        deps.appendApprovedEntry(input.sessionId, {
          approvalId,
          branchEntryId: pending.branchEntryId,
          planPath: pending.planPath,
          planHash: pending.planHash,
          approvedAt: pending.createdAt,
          approvedPlanContent: approvedContent,
          approvedSnapshotPath: pending.snapshotPath,
          targetSessionId: pending.targetSessionId,
          targetDirectory: pending.targetDirectory,
        });
        removePendingApproval(deps.dataDir, approvalId);
        const state = await deps.publishState(input.sessionId, input.directory);
        if (!state) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
        return {
          ok: true,
          state,
          targetSessionId: pending.targetSessionId,
          targetDirectory: pending.targetDirectory,
        };
      }
      removePendingApproval(deps.dataDir, approvalId);
    }

    if (!(await deps.isPluginEnabled())) {
      throw new PiHostError('INVALID_PARAMS', 'Plan mode plugin is disabled.');
    }
    if (await deps.isDisallowedSession(input.sessionId)) {
      throw new PiHostError('INVALID_PARAMS', 'Plan approval is not available for /btw or hidden subagent sessions.');
    }
    if (deps.hasActiveReview(input.sessionId)) {
      throw new PiHostError('SESSION_BUSY', 'Stop the running plan review before starting execution.');
    }
    const busy = deps.getBusyReason(input.sessionId);
    if (busy !== null) {
      throw new PiHostError('SESSION_BUSY', busy);
    }
    if (existingDerived.status !== 'planning' || existingDerived.branchEntryId === null || existingDerived.planPath === null) {
      throw new PiHostError('SESSION_CONFLICT', 'This session does not have an active bound plan.');
    }
    if (existingDerived.branchEntryId !== input.expected.branchEntryId || existingDerived.planPath !== input.expected.planPath) {
      throw new PiHostError('SESSION_CONFLICT', 'The active plan changed. Refresh and try again.');
    }
    if (existingDerived.leafId !== input.expectedLeafId) {
      throw new PiHostError('SESSION_CONFLICT', 'The session branch changed. Refresh and try again.');
    }
    const planDirectory = await deps.getPlanDirectory(input.directory);
    const file = readAndHashPlanFile(input.directory, planDirectory, existingDerived.planPath);
    if (!file.ok) {
      throw new PiHostError('INVALID_PARAMS', file.error);
    }
    if (file.hash !== input.expected.planHash) {
      throw new PiHostError('SESSION_CONFLICT', 'The saved plan content changed. Refresh before approving.');
    }

    const useSnapshotFile = file.bytes.length > PLAN_INLINE_MAX_BYTES;
    const snapshotPath = useSnapshotFile ? path.join(snapshotsDir(deps.dataDir), `${approvalId}.md`) : null;
    const ensureSnapshot = (): void => {
      if (snapshotPath !== null) atomicWriteFile(snapshotPath, file.bytes, 0o600);
    };
    const promptText = buildPlanExecutionPrompt({
      version: {
        branchEntryId: existingDerived.branchEntryId,
        planPath: existingDerived.planPath,
        planHash: file.hash,
      },
      source: useSnapshotFile && snapshotPath !== null
        ? { kind: 'snapshot', snapshotPath }
        : { kind: 'inline', content: file.content },
      approvalId,
    });

    deps.onInFlightChanged?.(input.sessionId, true);
    let createdSession: { sessionId: string; directory: string } | null = null;
    let createdWorktree: PlanWorktreeCreated | null = null;
    let changesCarried = false;
    let preserveWorktreeOnFailure = false;
    let delivered = false;
    try {
      const parentModel = deps.getModelInfo(input.sessionId);
      let targetSessionId = input.sessionId;
      let targetDirectory = input.directory;

      if (input.mode === 'worktree') {
        const inspection = await deps.inspectPlanWorktree(input.directory, existingDerived.planPath);
        if (!inspection.ok) {
          throw new PiHostError('INVALID_PARAMS', inspection.reason);
        }
        if ((inspection.dirtyFiles.length > 0 || inspection.dirtySubmodules) && input.dirtyPolicy === undefined) {
          return {
            ok: false,
            requiresDirtyDecision: true,
            dirtyFiles: inspection.dirtyFiles.slice(0, 20),
            totalDirtyFiles: inspection.dirtyFiles.length,
          };
        }
        const carryChanges = input.dirtyPolicy === 'carry_all';
        if (carryChanges) {
          if (inspection.dirtySubmodules) {
            throw new PiHostError('SESSION_CONFLICT', 'Dirty submodules cannot be carried into a new worktree.');
          }
          if (await deps.isCheckoutBusy(inspection.checkoutRoot, [input.sessionId])) {
            throw new PiHostError('SESSION_BUSY', 'Another session is actively writing in this checkout.');
          }
        }
        const branchName = deriveBranchName(existingDerived.planPath, input.branchName);
        createdWorktree = await deps.createPlanWorktree({
          directory: input.directory,
          branchName,
          carryChanges,
        });
        changesCarried = carryChanges;
        const targetPlanFile = path.resolve(createdWorktree.targetDirectory, existingDerived.planPath);
        if (carryChanges) {
          if (fs.existsSync(targetPlanFile)) {
            const carried = readAndHashPlanFile(createdWorktree.targetDirectory, planDirectory, existingDerived.planPath);
            if (!carried.ok || carried.hash !== file.hash) {
              preserveWorktreeOnFailure = true;
              throw new PiHostError(
                'SESSION_CONFLICT',
                `Carried plan file conflicts with approved snapshot. Preserved worktree at ${createdWorktree.path}.`,
              );
            }
          } else {
            writeSnapshotIntoWorktree(createdWorktree.targetDirectory, planDirectory, existingDerived.planPath, file.bytes);
          }
        } else {
          writeSnapshotIntoWorktree(createdWorktree.targetDirectory, planDirectory, existingDerived.planPath, file.bytes);
        }
        targetDirectory = createdWorktree.targetDirectory;
      }

      ensureSnapshot();

      if (input.mode === 'fresh' || input.mode === 'worktree') {
        createdSession = await deps.createCleanSession({
          directory: targetDirectory,
          model: parentModel.model,
          thinkingLevel: parentModel.thinking,
        });
        targetSessionId = createdSession.sessionId;
        targetDirectory = createdSession.directory;
      }

      const pendingRecord: PendingApprovalRecord = {
        approvalId,
        sourceSessionId: input.sessionId,
        sourceDirectory: input.directory,
        branchEntryId: existingDerived.branchEntryId,
        expectedLeafId: input.expectedLeafId,
        mode: input.mode,
        planPath: existingDerived.planPath,
        planHash: file.hash,
        targetSessionId,
        targetDirectory,
        snapshotPath,
        createdAt: Date.now(),
      };
      writePendingApproval(deps.dataDir, pendingRecord);

      if (input.mode === 'current') {
        await deps.startExecutionTurn(targetSessionId, promptText, input.expectedLeafId, {
          authorize: () => {
            deps.authorizeExecutionTurn(targetSessionId);
          },
          rollback: () => {
            deps.rollbackExecutionTurn(targetSessionId);
          },
          onStarted: () => {
            deps.appendExecutionMarker(targetSessionId, approvalId);
          },
        });
      } else {
        const targetBranch = await deps.readTargetBranch(targetSessionId, targetDirectory);
        const targetLeafId = targetBranch && targetBranch.length > 0 ? targetBranch[targetBranch.length - 1]?.id ?? '' : '';
        deps.appendExecutionMarker(targetSessionId, approvalId);
        const markedBranch = await deps.readTargetBranch(targetSessionId, targetDirectory);
        const markedLeafId = markedBranch && markedBranch.length > 0 ? markedBranch[markedBranch.length - 1]?.id ?? targetLeafId : targetLeafId;
        await deps.startExecutionTurn(targetSessionId, promptText, markedLeafId, {
          authorize: () => {},
          rollback: () => {},
        });
      }
      delivered = true;

      deps.appendApprovedEntry(input.sessionId, {
        approvalId,
        branchEntryId: existingDerived.branchEntryId,
        planPath: existingDerived.planPath,
        planHash: file.hash,
        approvedAt: Date.now(),
        approvedPlanContent: useSnapshotFile ? null : file.content,
        approvedSnapshotPath: snapshotPath,
        targetSessionId,
        targetDirectory,
      });
      removePendingApproval(deps.dataDir, approvalId);

      const state = await deps.publishState(input.sessionId, input.directory);
      if (!state) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      return { ok: true, state, targetSessionId, targetDirectory };
    } catch (cause) {
      if (!delivered) {
        removePendingApproval(deps.dataDir, approvalId);
        if (snapshotPath !== null) removePlanSnapshot(deps.dataDir, approvalId);
        if (createdSession !== null) {
          await deps.discardSession(createdSession.sessionId, createdSession.directory).catch(() => undefined);
        }
        if (createdWorktree !== null) {
          if (preserveWorktreeOnFailure) {
            throw cause;
          }
          if (changesCarried) {
            if (deps.carryChangesBack) {
              try {
                await deps.carryChangesBack({
                  sourceDirectory: createdWorktree.path,
                  targetDirectory: createdWorktree.checkoutRoot,
                  expectedBaseCommit: createdWorktree.baseCommit,
                });
                await deps.cleanupPlanWorktree(createdWorktree).catch(() => undefined);
              } catch {
                throw new PiHostError(
                  'INTERNAL_ERROR',
                  `Plan handoff failed after moving uncommitted changes. Your changes are preserved in ${createdWorktree.path}.`,
                );
              }
            } else {
              throw new PiHostError(
                'INTERNAL_ERROR',
                `Plan handoff failed after moving uncommitted changes. Your changes are preserved in ${createdWorktree.path}.`,
              );
            }
          } else {
            await deps.cleanupPlanWorktree(createdWorktree).catch(() => undefined);
          }
        }
      }
      throw cause;
    } finally {
      deps.onInFlightChanged?.(input.sessionId, false);
    }
  })
);
