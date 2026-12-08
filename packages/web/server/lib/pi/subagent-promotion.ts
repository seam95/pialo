import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { SessionLineage, SessionSummary, WireSubagentSummary } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { appendSubsessionForkBoundary, copySessionBranchEntries } from './session-fork-snapshot.js';
import { appendSessionLineage } from './session-lineage.js';
import { repairDanglingToolCalls } from './session-repair.js';
import {
  appendSubagentPromotion,
  listSafeSubagentFiles,
  readPersistedSubagentSummary,
  readSubagentPromotion,
} from './subagents-persisted.js';
import { BUILTIN_AGENT_ROLES as BUILTIN_ROLES } from './agent-definitions.js';
import type { VisualizationForkPort } from '../visualize/store.js';

const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;

export const PROMOTION_STAGING_DIR = '.pialo-promote';

interface PromotedCopy {
  file: string;
  entryIdRemap: Map<string, string>;
}

export interface PromotionRecord {
  manager: SessionManager;
  summary: WireSubagentSummary;
  executionSettled: boolean;
  directory?: string;
}

export interface PromoteSubagentDependencies {
  unavailable: () => boolean;
  isFrozen?: () => boolean;
  claims: Set<string>;
  isRemoved: (sessionId: string) => boolean;
  recordOf: (ownerSessionId: string, childSessionId: string) => PromotionRecord | undefined;
  root: (ownerSessionId: string) => string;
  findSession: (sessionId: string, directory: string) => Promise<SessionSummary | null>;
  attachSession: (sessionId: string, directory: string) => Promise<void>;
  publishCreated: (summary: SessionSummary) => void;
  visualizations?: VisualizationForkPort | undefined;
}

export interface PromoteSubagentInput {
  ownerSessionId: string;
  ownerDirectory: string;
  childSessionId: string;
  allowCreate?: boolean | undefined;
}

function removeStaging(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    return;
  }
}

const sessionsDirectoryOf = (ownerDirectory: string): string => SessionManager.create(ownerDirectory).getSessionDir();

function copyExists(sessionsDir: string, sessionId: string): boolean {
  try {
    return fs.readdirSync(sessionsDir).some((name) => name.endsWith(`_${sessionId}.jsonl`));
  } catch {
    return false;
  }
}

function copyIntoSessionsDirectory(
  sessionsDir: string,
  sourceFile: string,
  ownerDirectory: string,
  targetId: string,
  lineage: SessionLineage,
): PromotedCopy {
  const staging = path.join(sessionsDir, PROMOTION_STAGING_DIR, targetId);
  removeStaging(staging);
  try {
    const source = SessionManager.open(sourceFile);
    const copy = SessionManager.create(ownerDirectory, staging, { id: targetId });
    const entryIdRemap = copySessionBranchEntries(copy, source.getBranch(), {
      skipUsage: false,
      skipBranchSummary: true,
      skipSessionInfo: false,
    });
    repairDanglingToolCalls(copy);
    appendSubsessionForkBoundary(copy);
    appendSessionLineage(copy, lineage);
    const stagedFile = copy.getSessionFile();
    if (!stagedFile) throw new PiHostError('SESSION_NOT_FOUND', 'The converted session was not written.');
    const targetFile = path.join(sessionsDir, path.basename(stagedFile));
    fs.renameSync(stagedFile, targetFile);
    return { file: targetFile, entryIdRemap };
  } finally {
    removeStaging(staging);
  }
}

export async function promoteSubagentExecution(
  input: PromoteSubagentInput,
  dependencies: PromoteSubagentDependencies,
): Promise<SessionSummary> {
  if (dependencies.isFrozen?.()) {
    throw new PiHostError('INVALID_PARAMS', 'Subagent delegation is unavailable.');
  }
  const createBlocked = input.allowCreate === false || dependencies.unavailable();
  const { ownerSessionId, ownerDirectory, childSessionId } = input;
  if (!SAFE_ID.test(ownerSessionId) || !SAFE_ID.test(childSessionId)) {
    throw new PiHostError('INVALID_PARAMS', 'Unknown subagent');
  }
  const claimKey = `${ownerSessionId}/${childSessionId}`;
  if (dependencies.claims.has(claimKey)) {
    throw new PiHostError('SESSION_CONFLICT', 'This subagent is running, resuming or being converted.');
  }
  dependencies.claims.add(claimKey);
  try {
    const owner = await dependencies.findSession(ownerSessionId, ownerDirectory);
    if (!owner) {
      if (createBlocked) throw new PiHostError('INVALID_PARAMS', 'The subagents and subsessions plugins must both be on.');
      throw new PiHostError('SESSION_NOT_FOUND', 'Unknown parent session');
    }
    if (owner.lineage) {
      throw new PiHostError('INVALID_PARAMS', 'A subagent of a subsession cannot be converted.');
    }
    const live = dependencies.recordOf(ownerSessionId, childSessionId);
    if (live && (!live.executionSettled || live.summary.status === 'running' || live.summary.status === 'queued')) {
      throw new PiHostError('SESSION_CONFLICT', 'This subagent is still running.');
    }
    let manager = live?.manager;
    if (!manager) {
      const files = await listSafeSubagentFiles(dependencies.root(ownerSessionId), childSessionId);
      manager = files[0]?.manager;
    }
    if (!manager) {
      if (createBlocked) throw new PiHostError('INVALID_PARAMS', 'The subagents and subsessions plugins must both be on.');
      throw new PiHostError('SESSION_NOT_FOUND', 'Unknown subagent');
    }
    const sourceFile = manager.getSessionFile();
    if (!sourceFile) throw new PiHostError('SESSION_NOT_FOUND', 'The subagent has no transcript on disk.');
    const recordSummary = live?.summary ?? readPersistedSubagentSummary(manager, Date.now(), BUILTIN_ROLES);
    const retained = recordSummary.worktree?.status === 'kept' ? recordSummary.worktree.path : undefined;
    const targetDirectory = retained ?? live?.directory ?? ownerDirectory;
    const lineage: SessionLineage = {
      kind: 'subsession',
      parentSessionId: ownerSessionId,
      sourceSubagentId: childSessionId,
      startedBy: 'promoted',
    };
    if (recordSummary.worktree?.status === 'kept' && recordSummary.worktree.branch) {
      lineage.worktreeBranch = recordSummary.worktree.branch;
    }

    const sessionsDir = sessionsDirectoryOf(targetDirectory);
    const present = (sessionId: string): boolean => (
      !dependencies.isRemoved(sessionId) && copyExists(sessionsDir, sessionId)
    );
    const previous = readSubagentPromotion(manager.getEntries());
    const voided = previous !== null && (
      dependencies.isRemoved(previous.sessionId)
      || (previous.phase === 'done' && !copyExists(sessionsDir, previous.sessionId))
    );
    const promotion = voided ? null : previous;
    const settled = promotion?.phase === 'done';
    const targetId = promotion?.sessionId ?? randomUUID();
    const reusable = settled && present(targetId);
    if (!reusable && createBlocked) {
      throw new PiHostError('INVALID_PARAMS', 'The subagents and subsessions plugins must both be on.');
    }
    if (!promotion) appendSubagentPromotion(manager, targetId, 'reserved');
    let createdCopyFile: string | null = null;
    let createdCopyRemap: Map<string, string> | null = null;
    if (!present(targetId)) {
      const created = copyIntoSessionsDirectory(sessionsDir, sourceFile, targetDirectory, targetId, lineage);
      createdCopyFile = created.file;
      createdCopyRemap = created.entryIdRemap;
    }
    let summary: SessionSummary | null;
    try {
      await dependencies.attachSession(targetId, targetDirectory);
      summary = await dependencies.findSession(targetId, targetDirectory);
      if (!summary) throw new PiHostError('SESSION_NOT_FOUND', `Unknown converted session: ${targetId}`);
      if (createdCopyRemap !== null) {
        await dependencies.visualizations?.cloneSnapshotsForFork(childSessionId, targetId, createdCopyRemap)
          .catch((error: Error) => console.warn(`[pi] could not clone the visualizations of ${targetId}`, error));
        await dependencies.visualizations?.cloneStatesForFork(childSessionId, targetId, createdCopyRemap)
          .catch((error: Error) => console.warn(`[pi] could not clone the widget state of ${targetId}`, error));
      }
    } catch (error) {
      if (createdCopyFile) fs.rmSync(createdCopyFile, { force: true });
      throw error;
    }
    if (!settled) {
      appendSubagentPromotion(manager, targetId, 'done');
      if (live) live.summary.promotedSessionId = targetId;
      dependencies.publishCreated(summary);
    }
    return summary;
  } finally {
    dependencies.claims.delete(claimKey);
  }
}
