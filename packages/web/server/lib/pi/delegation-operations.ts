import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import type { ModelRef, SessionLineage, SessionSummary, ThinkingLevel } from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { PiHostError } from './errors.js';
import { prepareSubagentWorktree, subagentWorktreeBranch, type SubagentWorktreePort } from './subagent-worktree.js';
import { formatSubsessionFirstMessage } from './subsession-messages.js';
import type { SessionForkSnapshot } from './session-fork-snapshot.js';

export type DelegationOperationPhase = 'reserved' | 'ready' | 'admitting' | 'accepted' | 'needsInput' | 'briefOwed';
export type SubsessionStartedBy = NonNullable<SessionLineage['startedBy']>;

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;
const thinkingLevel = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const startedBySchema = z.enum(['user_asked', 'offer', 'own_initiative', 'hand_off', 'promoted']);
const SESSION_NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
const RESERVED_SESSION_NAMES = new Set(['top', 'parent', 'main', 'user']);

export interface SubsessionModelConfig {
  model: ModelRef;
  thinking: ThinkingLevel;
}

const operationSchema = z.object({
  version: z.literal(1),
  parentSessionId: z.string().regex(SAFE_ID),
  toolCallId: z.string().min(1).max(256),
  childSessionId: z.string().regex(SAFE_ID),
  directory: z.string().refine((value) => path.isAbsolute(value)),
  task: z.string().min(1).optional(),
  title: z.string().min(1).max(200),
  config: z.object({ model: z.object({ provider: z.string(), id: z.string() }), thinking: thinkingLevel }),
  phase: z.enum(['reserved', 'ready', 'admitting', 'accepted', 'needsInput', 'briefOwed']),
  parentDirectory: z.string().optional(),
  worktreeBranch: z.string().optional(),
  isolation: z.literal('worktree').optional(),
  sharedCheckout: z.boolean().optional(),
  background: z.string().optional(),
  context: z.enum(['fresh', 'fork']).optional(),
  name: z.string().optional(),
  proposalId: z.string().optional(),
  startedBy: startedBySchema.optional(),
  ownership: z.enum(['managed', 'collaborative']).optional(),
  wakeWhenDone: z.boolean().optional(),
  firstSettledAt: z.number().optional(),
  firstStatus: z.enum(['completed', 'failed', 'aborted']).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
}).superRefine((value, ctx) => {
  if (value.phase !== 'briefOwed' && value.phase !== 'accepted' && value.task === undefined) {
    ctx.addIssue({ code: 'custom', message: 'A task is required outside the briefOwed phase', path: ['task'] });
  }
  if (value.phase === 'briefOwed' && value.proposalId === undefined) {
    ctx.addIssue({ code: 'custom', message: 'A proposalId is required in the briefOwed phase', path: ['proposalId'] });
  }
});

export type DelegationOperation = z.infer<typeof operationSchema>;

export interface CreateSubsessionInput {
  parentSessionId: string;
  toolCallId: string;
  task: string;
  title: string;
  directory: string;
  config: SubsessionModelConfig;
  background?: string | undefined;
  context?: 'fresh' | 'fork' | undefined;
  name?: string | undefined;
  wakeWhenDone?: boolean | undefined;
  useWorktree?: boolean | undefined;
  forkAt?: 'tool-call' | 'branch-tip' | undefined;
  startedBy?: SubsessionStartedBy | undefined;
  ownership?: 'managed' | 'collaborative' | undefined;
}

export interface CreateOfferShellInput {
  parentSessionId: string;
  toolCallId: string;
  proposalId: string;
  title: string;
  directory: string;
  config: SubsessionModelConfig;
  wakeWhenDone?: boolean | undefined;
}

export interface OfferShellResult {
  summary: SessionSummary;
  proposalId: string;
}

export interface FulfillOfferBriefInput {
  parentSessionId: string;
  toolCallId: string;
  proposalId: string;
  prompt: string;
  background?: string | undefined;
  context?: 'fresh' | 'fork' | undefined;
}

export interface DelegationOperationsDependencies {
  dataDir: string;
  createSession: (input: {
    id: string;
    directory: string;
    title?: string;
    model?: ModelRef;
    thinkingLevel?: ThinkingLevel;
    lineage?: SessionLineage;
    forkSnapshot?: SessionForkSnapshot;
  }) => Promise<SessionSummary>;
  findSession: (sessionId: string, directory: string) => Promise<SessionSummary | null>;
  appendLineage?: (sessionId: string, lineage: SessionLineage) => void;
  isSubsession: (parentSessionId: string) => boolean;
  parentLineageOf?: ((parentSessionId: string) => SessionLineage | null) | undefined;
  prompt: (sessionId: string, text: string) => Promise<{ accepted: true }>;
  worktree?: SubagentWorktreePort | undefined;
  isLinkedWorktree?: ((directory: string) => Promise<boolean>) | undefined;
  captureFork?: ((parentSessionId: string, toolCallId: string | null) => SessionForkSnapshot | null) | undefined;
  applyForkSnapshot?: ((input: { sessionId: string; directory: string; snapshot: SessionForkSnapshot }) => Promise<void>) | undefined;
}

export interface DelegationOperations {
  createSubsession: (input: CreateSubsessionInput) => Promise<SessionSummary>;
  createOfferShell: (input: CreateOfferShellInput) => Promise<OfferShellResult>;
  fulfillOfferBrief: (input: FulfillOfferBriefInput) => Promise<SessionSummary>;
  briefOwedOf: (sessionId: string) => boolean;
  pendingTaskOf: (sessionId: string) => string | undefined;
  clearPendingTask: (sessionId: string) => void;
  acceptedOperationOf: (sessionId: string) => DelegationOperation | null;
  firstSettledAtOf: (sessionId: string) => number | undefined;
  markFirstSettled: (sessionId: string, status: 'completed' | 'failed' | 'aborted') => Promise<void>;
}

const keyOf = (parentSessionId: string, toolCallId: string): string =>
  createHash('sha256').update(`${parentSessionId}\0${toolCallId}`).digest('hex');

const pendingTaskTextOf = (operation: DelegationOperation): string => (
  operation.task === undefined ? '' : firstMessageOf(operation, operation.task, operation.background)
);

const summaryWithLineage = (summary: SessionSummary, operation: DelegationOperation, parentLineage: SessionLineage | null): SessionSummary => {
  const lineage: SessionLineage = {
    kind: 'subsession',
    parentSessionId: operation.parentSessionId,
    sourceSubagentId: operation.toolCallId,
    wakeParentWhenDone: operation.wakeWhenDone === true,
  };
  if (operation.worktreeBranch !== undefined) lineage.worktreeBranch = operation.worktreeBranch;
  if (operation.name !== undefined) lineage.name = operation.name;
  if (operation.sharedCheckout === true) lineage.sharedCheckout = true;
  if (operation.startedBy !== undefined) lineage.startedBy = operation.startedBy;
  const ownership = operation.ownership ?? parentLineage?.ownership;
  if (ownership !== undefined) lineage.ownership = ownership;
  lineage.depth = (parentLineage?.depth ?? 0) + 1;
  const next: SessionSummary = { ...summary, lineage };
  if (operation.phase === 'needsInput' && operation.task !== undefined) next.pendingTask = pendingTaskTextOf(operation);
  if (operation.phase === 'briefOwed') next.briefOwed = true;
  return next;
};

const firstMessageOf = (operation: DelegationOperation, task: string, background: string | undefined): string => (
  formatSubsessionFirstMessage({
    prompt: task,
    background: operation.context === 'fork' ? undefined : background,
  })
);

function normalizeSessionName(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/, '');
  if (!SESSION_NAME.test(normalized) || RESERVED_SESSION_NAMES.has(normalized)) {
    throw new PiHostError('INVALID_PARAMS', `Invalid session name: ${raw}`);
  }
  return normalized;
}

export function createDelegationOperations(dependencies: DelegationOperationsDependencies): DelegationOperations {
  const root = path.join(dependencies.dataDir, 'delegation-operations');
  const fileOf = (key: string) => path.join(root, `${key}.json`);
  const pendingByChild = new Map<string, { key: string; task: string }>();
  const operationsByChild = new Map<string, DelegationOperation>();
  const operationsByProposal = new Map<string, DelegationOperation>();
  const reservedNames = new Set<string>();
  const inFlight = new Set<string>();
  const verify = (file: string): boolean => {
    const parent = fs.lstatSync(root, { throwIfNoEntry: false });
    if (parent && !parent.isDirectory()) throw new Error('Delegation operation store must be a directory');
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry && !entry.isFile()) throw new Error('Delegation operation record must be a regular file');
    return entry !== undefined;
  };
  const read = (key: string): DelegationOperation | null => {
    const file = fileOf(key);
    if (!verify(file)) return null;
    return operationSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  };
  const syncPending = (operation: DelegationOperation): void => {
    const key = operationKey(operation);
    if (operation.phase === 'needsInput' || operation.phase === 'admitting') {
      pendingByChild.set(operation.childSessionId, { key, task: pendingTaskTextOf(operation) });
    } else if (operation.phase === 'accepted' || operation.phase === 'briefOwed') {
      pendingByChild.delete(operation.childSessionId);
    }
  };
  const index = (operation: DelegationOperation): void => {
    operationsByChild.set(operation.childSessionId, operation);
    if (operation.proposalId !== undefined) operationsByProposal.set(operation.proposalId, operation);
  };
  const write = (operation: DelegationOperation): void => {
    const file = fileOf(operationKey(operation));
    verify(file);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(file, JSON.stringify(operation), { mode: 0o600 });
    index(operation);
    syncPending(operation);
  };
  const summaryProjectionOf = (summary: SessionSummary, operation: DelegationOperation): SessionSummary => (
    summaryWithLineage(summary, operation, dependencies.parentLineageOf?.(operation.parentSessionId) ?? null)
  );

  const setPhase = (operation: DelegationOperation, phase: DelegationOperationPhase): DelegationOperation => {
    const next = { ...operation, phase, updatedAt: Date.now() };
    write(next);
    return next;
  };
  const linkedParentOf = async (directory: string, useWorktree: boolean | undefined): Promise<boolean> => {
    if (useWorktree !== undefined) return false;
    return await dependencies.isLinkedWorktree?.(directory) ?? false;
  };
  const allocateName = (parentSessionId: string, raw: string | undefined): string | undefined => {
    if (raw === undefined) return undefined;
    const base = normalizeSessionName(raw);
    let candidate = base;
    let suffix = 2;
    while (reservedNames.has(`${parentSessionId}\0${candidate}`)) {
      const tail = `-${suffix}`;
      candidate = `${base.slice(0, 24 - tail.length).replace(/-+$/, '')}${tail}`;
      suffix += 1;
    }
    reservedNames.add(`${parentSessionId}\0${candidate}`);
    return candidate;
  };

  const rootStat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (rootStat?.isDirectory()) {
    for (const name of fs.readdirSync(root)) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(root, name);
      try {
        const entry = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!entry?.isFile()) continue;
        const parsed = operationSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
        if (parsed.success) {
          index(parsed.data);
          if (parsed.data.name !== undefined) reservedNames.add(`${parsed.data.parentSessionId}\0${parsed.data.name}`);
          if (parsed.data.phase === 'needsInput' || parsed.data.phase === 'admitting') {
            pendingByChild.set(parsed.data.childSessionId, { key: operationKey(parsed.data), task: pendingTaskTextOf(parsed.data) });
          }
        }
      } catch {
        continue;
      }
    }
  }

  const createSessionForOperation = async (
    operation: DelegationOperation,
    forkSnapshot: SessionForkSnapshot | null,
  ): Promise<SessionSummary> => {
    const lineage: SessionLineage = {
      kind: 'subsession',
      parentSessionId: operation.parentSessionId,
      sourceSubagentId: operation.toolCallId,
      wakeParentWhenDone: operation.wakeWhenDone === true,
    };
    if (operation.worktreeBranch !== undefined) lineage.worktreeBranch = operation.worktreeBranch;
    if (operation.name !== undefined) lineage.name = operation.name;
    if (operation.sharedCheckout === true) lineage.sharedCheckout = true;
    if (operation.startedBy !== undefined) lineage.startedBy = operation.startedBy;
    const parentLineage = dependencies.parentLineageOf?.(operation.parentSessionId) ?? null;
    const ownership = operation.ownership ?? parentLineage?.ownership;
    if (ownership !== undefined) lineage.ownership = ownership;
    lineage.depth = (parentLineage?.depth ?? 0) + 1;
    let summary = await dependencies.findSession(operation.childSessionId, operation.directory);
    if (!summary) {
      const createInput: Parameters<DelegationOperationsDependencies['createSession']>[0] = {
        id: operation.childSessionId,
        directory: operation.directory,
        title: operation.title,
        model: operation.config.model,
        thinkingLevel: operation.config.thinking,
        lineage,
      };
      if (forkSnapshot !== null) createInput.forkSnapshot = forkSnapshot;
      summary = await dependencies.createSession(createInput);
    }
    if (!summary.lineage && dependencies.appendLineage) {
      dependencies.appendLineage(operation.childSessionId, lineage);
    }
    return summary;
  };

  const createSubsession = async (input: CreateSubsessionInput): Promise<SessionSummary> => {
    if (input.ownership !== 'managed' && dependencies.isSubsession(input.parentSessionId)) {
      throw new PiHostError('INVALID_PARAMS', 'A subsession cannot create another visible subsession');
    }
    const key = keyOf(input.parentSessionId, input.toolCallId);
    const file = fileOf(key);
    inFlight.add(key);
    try {
      return await withFileLock(`${file}.lock`, async () => {
        let operation = read(key);
        if (operation) {
          const same = operation.task === input.task
            && operation.title === input.title
            && (operation.parentDirectory ?? operation.directory) === path.resolve(input.directory)
            && operation.config.model.provider === input.config.model.provider
            && operation.config.model.id === input.config.model.id
            && operation.config.thinking === input.config.thinking;
          if (!same) {
            throw new PiHostError('SESSION_CONFLICT', 'This tool call already created a different subsession');
          }
          if ((operation.phase === 'needsInput' || operation.phase === 'admitting')
            && !pendingByChild.has(operation.childSessionId)) {
            operation = setPhase(operation, 'accepted');
          }
          if (operation.phase === 'accepted' || operation.phase === 'needsInput' || operation.phase === 'briefOwed') {
            const summary = await dependencies.findSession(operation.childSessionId, operation.directory);
            if (!summary) throw new PiHostError('SESSION_NOT_FOUND', `Unknown subsession: ${operation.childSessionId}`);
            return summaryProjectionOf(summary, operation);
          }
          if (operation.phase === 'admitting') {
            operation = setPhase(operation, 'needsInput');
            const summary = await dependencies.findSession(operation.childSessionId, operation.directory);
            if (!summary) throw new PiHostError('SESSION_NOT_FOUND', `Unknown subsession: ${operation.childSessionId}`);
            return summaryProjectionOf(summary, operation);
          }
        } else {
          const parentDirectory = path.resolve(input.directory);
          const forkSnapshot = input.context === 'fork'
            ? dependencies.captureFork?.(input.parentSessionId, input.forkAt === 'branch-tip' ? null : input.toolCallId) ?? null
            : null;
          if (input.context === 'fork' && forkSnapshot === null) {
            throw new PiHostError('INVALID_PARAMS', 'The parent conversation could not be forked.');
          }
          const name = allocateName(input.parentSessionId, input.name);
          const linkedParent = await linkedParentOf(parentDirectory, input.useWorktree);
          const useWorktree = input.useWorktree === true || (input.useWorktree === undefined && linkedParent);
          let directory = parentDirectory;
          let worktreeBranch: string | undefined;
          if (useWorktree) {
            if (!dependencies.worktree) throw new PiHostError('INVALID_PARAMS', 'Worktree isolation is unavailable.');
            const prepared = await prepareSubagentWorktree({
              port: dependencies.worktree,
              projectDirectory: parentDirectory,
              branch: subagentWorktreeBranch(input.parentSessionId, input.toolCallId),
            });
            directory = prepared.path;
            worktreeBranch = prepared.branch ?? undefined;
          }
          operation = {
            version: 1,
            parentSessionId: input.parentSessionId,
            toolCallId: input.toolCallId,
            childSessionId: randomUUID(),
            directory,
            parentDirectory,
            task: input.task,
            title: input.title,
            config: input.config,
            phase: 'reserved',
            context: input.context ?? 'fresh',
            wakeWhenDone: input.wakeWhenDone !== false,
            startedBy: input.startedBy ?? 'user_asked',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          if (input.background !== undefined) operation.background = input.background;
          if (name !== undefined) operation.name = name;
          if (input.ownership !== undefined) operation.ownership = input.ownership;
          if (input.useWorktree === false) operation.sharedCheckout = true;
          if (worktreeBranch !== undefined) {
            operation.worktreeBranch = worktreeBranch;
            operation.isolation = 'worktree';
          } else {
            operation.sharedCheckout = true;
          }
          write(operation);
          const summary = await createSessionForOperation(operation, forkSnapshot);
          if (operation.phase === 'reserved') operation = setPhase(operation, 'ready');
          operation = setPhase(operation, 'admitting');
          try {
            await dependencies.prompt(operation.childSessionId, firstMessageOf(operation, input.task, input.background));
            operation = setPhase(operation, 'accepted');
          } catch (error) {
            operation = setPhase(operation, 'needsInput');
            console.warn(`[pi] subsession ${operation.childSessionId} did not accept its first task`, error);
          }
          return summaryProjectionOf(summary, operation);
        }

        const forkSnapshot = input.context === 'fork'
          ? dependencies.captureFork?.(input.parentSessionId, input.forkAt === 'branch-tip' ? null : input.toolCallId) ?? null
          : null;
        if (input.context === 'fork' && forkSnapshot === null) {
          throw new PiHostError('INVALID_PARAMS', 'The parent conversation could not be forked.');
        }
        const summary = await createSessionForOperation(operation, forkSnapshot);
        if (operation.phase === 'reserved') operation = setPhase(operation, 'ready');
        operation = setPhase(operation, 'admitting');
        try {
          await dependencies.prompt(operation.childSessionId, firstMessageOf(operation, input.task, input.background));
          operation = setPhase(operation, 'accepted');
        } catch (error) {
          operation = setPhase(operation, 'needsInput');
          console.warn(`[pi] subsession ${operation.childSessionId} did not accept its first task`, error);
        }
        return summaryProjectionOf(summary, operation);
      }, { waitMs: 10_000 });
    } finally {
      inFlight.delete(key);
    }
  };

  const createOfferShell = async (input: CreateOfferShellInput): Promise<OfferShellResult> => {
    if (dependencies.isSubsession(input.parentSessionId)) {
      throw new PiHostError('INVALID_PARAMS', 'A subsession cannot create another visible subsession');
    }
    const key = keyOf(input.parentSessionId, input.toolCallId);
    const file = fileOf(key);
    inFlight.add(key);
    try {
      return await withFileLock(`${file}.lock`, async () => {
        let operation = read(key);
        if (operation) {
          if (operation.proposalId === undefined || operation.title !== input.title) {
            throw new PiHostError('SESSION_CONFLICT', 'This tool call already created a different subsession');
          }
          const summary = await createSessionForOperation(operation, null);
          return { summary: summaryProjectionOf(summary, operation), proposalId: operation.proposalId };
        }
        const parentDirectory = path.resolve(input.directory);
        const linkedParent = await linkedParentOf(parentDirectory, undefined);
        let directory = parentDirectory;
        let worktreeBranch: string | undefined;
        if (linkedParent) {
          if (!dependencies.worktree) throw new PiHostError('INVALID_PARAMS', 'Worktree isolation is unavailable.');
          const prepared = await prepareSubagentWorktree({
            port: dependencies.worktree,
            projectDirectory: parentDirectory,
            branch: subagentWorktreeBranch(input.parentSessionId, input.toolCallId),
          });
          directory = prepared.path;
          worktreeBranch = prepared.branch ?? undefined;
        }
        operation = {
          version: 1,
          parentSessionId: input.parentSessionId,
          toolCallId: input.toolCallId,
          childSessionId: randomUUID(),
          directory,
          parentDirectory,
          title: input.title,
          config: input.config,
          phase: 'briefOwed',
          context: 'fresh',
          proposalId: input.proposalId,
          startedBy: 'offer',
          wakeWhenDone: input.wakeWhenDone !== false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        if (worktreeBranch !== undefined) {
          operation.worktreeBranch = worktreeBranch;
          operation.isolation = 'worktree';
        } else {
          operation.sharedCheckout = true;
        }
        write(operation);
        const summary = await createSessionForOperation(operation, null);
        return { summary: summaryProjectionOf(summary, operation), proposalId: operation.proposalId ?? '' };
      }, { waitMs: 10_000 });
    } finally {
      inFlight.delete(key);
    }
  };

  const fulfillOfferBrief = async (input: FulfillOfferBriefInput): Promise<SessionSummary> => {
    const indexed = operationsByProposal.get(input.proposalId);
    if (!indexed || indexed.parentSessionId !== input.parentSessionId) {
      throw new PiHostError('INVALID_PARAMS', `Unknown session proposal: ${input.proposalId}`);
    }
    const key = operationKey(indexed);
    const file = fileOf(key);
    inFlight.add(key);
    try {
      return await withFileLock(`${file}.lock`, async () => {
        let operation = read(key);
        if (!operation) throw new PiHostError('INVALID_PARAMS', `Unknown session proposal: ${input.proposalId}`);
        if (operation.parentSessionId !== input.parentSessionId) {
          throw new PiHostError('INVALID_PARAMS', `Unknown session proposal: ${input.proposalId}`);
        }
        if (operation.phase !== 'briefOwed') {
          if (operation.task !== input.prompt) {
            throw new PiHostError('SESSION_CONFLICT', 'This session proposal was already started with a different brief');
          }
          const summary = await dependencies.findSession(operation.childSessionId, operation.directory);
          if (!summary) throw new PiHostError('SESSION_NOT_FOUND', `Unknown subsession: ${operation.childSessionId}`);
          return summaryProjectionOf(summary, operation);
        }
        const forkSnapshot = input.context === 'fork'
          ? dependencies.captureFork?.(input.parentSessionId, input.toolCallId)
            ?? dependencies.captureFork?.(input.parentSessionId, null)
            ?? null
          : null;
        if (input.context === 'fork' && forkSnapshot === null) {
          throw new PiHostError('INVALID_PARAMS', 'The parent conversation could not be forked.');
        }
        operation = {
          ...operation,
          task: input.prompt,
          context: input.context ?? 'fresh',
          updatedAt: Date.now(),
        };
        if (input.background !== undefined) operation.background = input.background;
        write(operation);
        if (forkSnapshot !== null) {
          const existing = await dependencies.findSession(operation.childSessionId, operation.directory);
          if (existing) {
            if (dependencies.applyForkSnapshot === undefined) {
              throw new PiHostError('INVALID_PARAMS', 'The session conversation could not be forked.');
            }
            await dependencies.applyForkSnapshot({
              sessionId: operation.childSessionId,
              directory: operation.directory,
              snapshot: forkSnapshot,
            });
          }
        }
        const summary = await createSessionForOperation(operation, forkSnapshot);
        operation = setPhase(operation, 'admitting');
        try {
          await dependencies.prompt(operation.childSessionId, firstMessageOf(operation, input.prompt, input.background));
          operation = setPhase(operation, 'accepted');
        } catch (error) {
          operation = setPhase(operation, 'needsInput');
          console.warn(`[pi] subsession ${operation.childSessionId} did not accept its brief`, error);
        }
        return summaryProjectionOf(summary, operation);
      }, { waitMs: 10_000 });
    } finally {
      inFlight.delete(key);
    }
  };

  const briefOwedOf = (sessionId: string): boolean => operationsByChild.get(sessionId)?.phase === 'briefOwed';

  const pendingTaskOf = (sessionId: string): string | undefined => {
    const entry = pendingByChild.get(sessionId);
    if (!entry || inFlight.has(entry.key)) return undefined;
    return entry.task;
  };

  const clearOperationState = async (key: string, phases: readonly DelegationOperationPhase[]): Promise<void> => {
    await withFileLock(`${fileOf(key)}.lock`, async () => {
      const current = read(key);
      if (current && phases.includes(current.phase)) setPhase(current, 'accepted');
    }, { waitMs: 10_000 });
  };

  const clearPendingTask = (sessionId: string): void => {
    const operation = operationsByChild.get(sessionId);
    if (operation?.phase === 'briefOwed') {
      index({ ...operation, phase: 'accepted', updatedAt: Date.now() });
      void clearOperationState(operationKey(operation), ['briefOwed']).catch((error) => {
        console.warn(`[pi] subsession brief state could not be cleared for ${sessionId}`, error);
      });
    }
    const entry = pendingByChild.get(sessionId);
    if (!entry || inFlight.has(entry.key)) return;
    pendingByChild.delete(sessionId);
    void clearOperationState(entry.key, ['needsInput', 'admitting']).catch((error) => {
      console.warn(`[pi] subsession pending state could not be cleared for ${sessionId}`, error);
    });
  };

  const acceptedOperationOf = (sessionId: string): DelegationOperation | null => {
    const operation = operationsByChild.get(sessionId);
    return operation?.phase === 'accepted' ? operation : null;
  };

  const firstSettledAtOf = (sessionId: string): number | undefined =>
    operationsByChild.get(sessionId)?.firstSettledAt;

  const updateFirstSettlement = async <T>(sessionId: string, update: (operation: DelegationOperation) => { operation: DelegationOperation; result: T }): Promise<T> => {
    const cached = operationsByChild.get(sessionId);
    if (!cached) throw new Error('Unknown subsession operation');
    const key = operationKey(cached);
    return withFileLock(`${fileOf(key)}.lock`, async () => {
      const current = read(key);
      if (!current) throw new Error('Unknown subsession operation');
      const next = update(current);
      if (next.operation !== current) write(next.operation);
      else index(current);
      return next.result;
    }, { waitMs: 10_000 });
  };

  const markFirstSettled = (sessionId: string, status: 'completed' | 'failed' | 'aborted'): Promise<void> => (
    updateFirstSettlement(sessionId, (operation) => ({
      operation: operation.firstSettledAt !== undefined
        ? operation
        : { ...operation, firstSettledAt: Date.now(), firstStatus: status, updatedAt: Date.now() },
      result: undefined,
    }))
  );

  return {
    createSubsession,
    createOfferShell,
    fulfillOfferBrief,
    briefOwedOf,
    pendingTaskOf,
    clearPendingTask,
    acceptedOperationOf,
    firstSettledAtOf,
    markFirstSettled,
  };
}

function operationKey(operation: DelegationOperation): string {
  return keyOf(operation.parentSessionId, operation.toolCallId);
}
