import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import type { SessionManager } from '@earendil-works/pi-coding-agent';
import type { SubsessionProposal } from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { PiHostError } from './errors.js';

export const SUBSESSION_PROPOSALS_DIR = 'subsession-proposals';
export const PROPOSALS_PER_TURN = 3;
export const PROPOSALS_MAX = 20;
export const PROPOSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PROPOSAL_ID = /^task_[a-f0-9]{8,}$/;
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

const proposalIdSchema = z.string().regex(PROPOSAL_ID);

const proposalSchema = z.object({
  version: z.literal(1),
  proposalId: proposalIdSchema,
  parentSessionId: z.string().regex(SAFE_ID),
  title: z.string().min(1).max(200),
  prompt: z.string().min(1),
  background: z.string().optional(),
  context: z.enum(['fresh', 'fork']).optional(),
  useWorktree: z.boolean().optional(),
  wakeWhenDone: z.boolean().optional(),
  turnId: z.string().min(1).max(256),
  status: z.enum(['pending', 'started', 'dismissed', 'expired']),
  createdAt: z.number(),
  expiresAt: z.number(),
  startedSessionId: z.string().regex(SAFE_ID).optional(),
  startedAt: z.number().optional(),
  dismissedAt: z.number().optional(),
});

type ProposalRecord = z.infer<typeof proposalSchema>;
const documentSchema = z.object({ version: z.literal(1), proposals: z.array(proposalSchema) });

export interface SubsessionProposalDraft {
  title: string;
  prompt: string;
  background?: string | undefined;
  context?: 'fresh' | 'fork' | undefined;
  useWorktree?: boolean | undefined;
  wakeWhenDone?: boolean | undefined;
}

export interface AddProposalInput {
  parentSessionId: string;
  turnId: string;
  draft: SubsessionProposalDraft;
}

export interface SubsessionProposalClaim {
  claimed: boolean;
  proposal: SubsessionProposal;
  wakeWhenDone: boolean;
  useWorktree?: boolean | undefined;
}

export interface SubsessionProposalStore {
  list: (parentSessionId: string) => Promise<SubsessionProposal[]>;
  add: (input: AddProposalInput) => Promise<SubsessionProposal>;
  claimForStart: (input: { parentSessionId: string; proposalId: string }) => Promise<SubsessionProposalClaim>;
  markStarted: (input: { parentSessionId: string; proposalId: string; sessionId: string }) => Promise<SubsessionProposal>;
  dismiss: (input: { parentSessionId: string; proposalId: string }) => Promise<SubsessionProposal>;
  releaseStart: (input: { parentSessionId: string; proposalId: string }) => Promise<SubsessionProposal>;
  remove: (parentSessionId: string) => Promise<void>;
}

export interface SubsessionProposalStoreOptions {
  dataDir: string;
  now?: () => number;
}

const publicProposal = (record: ProposalRecord): SubsessionProposal => {
  const proposal: SubsessionProposal = {
    proposalId: record.proposalId,
    parentSessionId: record.parentSessionId,
    title: record.title,
    prompt: record.prompt,
    status: record.status,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
  if (record.background !== undefined) proposal.background = record.background;
  if (record.context !== undefined) proposal.context = record.context;
  if (record.startedSessionId !== undefined) proposal.startedSessionId = record.startedSessionId;
  if (record.startedAt !== undefined) proposal.startedAt = record.startedAt;
  if (record.dismissedAt !== undefined) proposal.dismissedAt = record.dismissedAt;
  return proposal;
};

export const WAKE_CUSTOM_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'subagent-completion',
  'side-sessions-event',
  'subsession-report',
]);

export function turnIdOf(manager: Pick<SessionManager, 'getBranch'>): string {
  const entries = manager.getBranch();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type === 'message' && entry.message.role === 'user') return entry.id;
  }
  return 'session-start';
}

export function proposalTurnIdOf(manager: Pick<SessionManager, 'getBranch'>): string {
  const entries = manager.getBranch();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!entry) continue;
    if (entry.type === 'message' && entry.message.role === 'user') return entry.id;
    if (entry.type === 'custom_message' && WAKE_CUSTOM_MESSAGE_TYPES.has(entry.customType)) return entry.id;
  }
  return 'session-start';
}

export function createSubsessionProposalStore(options: SubsessionProposalStoreOptions): SubsessionProposalStore {
  const now = options.now ?? (() => Date.now());
  const root = path.join(options.dataDir, SUBSESSION_PROPOSALS_DIR);
  const fileOf = (parentSessionId: string): string => {
    if (!SAFE_ID.test(parentSessionId)) throw new PiHostError('INVALID_PARAMS', 'Invalid parent session id');
    return path.join(root, `${parentSessionId}.json`);
  };
  const verify = (file: string): boolean => {
    const parent = fs.lstatSync(root, { throwIfNoEntry: false });
    if (parent && (!parent.isDirectory() || parent.isSymbolicLink())) {
      throw new PiHostError('INTERNAL_ERROR', 'The subsession proposal store must be a directory');
    }
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.isSymbolicLink())) {
      throw new PiHostError('INTERNAL_ERROR', 'A subsession proposal record must be a regular file');
    }
    return entry !== undefined;
  };
  const read = (file: string, parentSessionId: string): ProposalRecord[] => {
    if (!verify(file)) return [];
    try {
      const parsed = documentSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (!parsed.success) return [];
      return parsed.data.proposals.filter((proposal) => proposal.parentSessionId === parentSessionId);
    } catch {
      return [];
    }
  };
  const prune = (records: ProposalRecord[], timestamp: number): ProposalRecord[] => records.flatMap((record) => {
    if (record.status === 'pending' && record.expiresAt <= timestamp) {
      return [{ ...record, status: 'expired' as const }];
    }
    if (record.expiresAt <= timestamp) return [];
    return [record];
  });
  const write = (file: string, records: ProposalRecord[]): void => {
    verify(file);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.chmodSync(root, 0o700);
    writeFileAtomicSync(file, JSON.stringify({ version: 1, proposals: records }), { mode: 0o600 });
  };
  const find = (records: ProposalRecord[], proposalId: string): ProposalRecord => {
    const record = records.find((candidate) => candidate.proposalId === proposalId);
    if (!record) throw new PiHostError('INVALID_PARAMS', `Unknown session proposal: ${proposalId}`);
    return record;
  };

  const list = async (parentSessionId: string): Promise<SubsessionProposal[]> => {
    const file = fileOf(parentSessionId);
    return withFileLock(`${file}.lock`, async () => {
      const records = read(file, parentSessionId);
      const pruned = prune(records, now());
      if (pruned.length !== records.length || pruned.some((record, index) => record.status !== records[index]?.status)) {
        write(file, pruned);
      }
      return pruned.map(publicProposal);
    }, { waitMs: 10_000 });
  };

  const add = async (input: AddProposalInput): Promise<SubsessionProposal> => {
    const file = fileOf(input.parentSessionId);
    return withFileLock(`${file}.lock`, async () => {
      const timestamp = now();
      const records = prune(read(file, input.parentSessionId), timestamp);
      const sameTurn = records.filter((record) => record.turnId === input.turnId).length;
      if (sameTurn >= PROPOSALS_PER_TURN) {
        throw new PiHostError('INVALID_PARAMS', `A turn can propose at most ${PROPOSALS_PER_TURN} sessions`);
      }
      const pending = records.filter((record) => record.status === 'pending');
      if (pending.length >= PROPOSALS_MAX) {
        const oldest = pending.reduce((left, right) => (left.createdAt <= right.createdAt ? left : right));
        records.splice(records.indexOf(oldest), 1);
      }
      const record: ProposalRecord = {
        version: 1,
        proposalId: `task_${randomBytes(6).toString('hex')}`,
        parentSessionId: input.parentSessionId,
        title: input.draft.title,
        prompt: input.draft.prompt,
        turnId: input.turnId,
        status: 'pending',
        createdAt: timestamp,
        expiresAt: timestamp + PROPOSAL_TTL_MS,
      };
      if (input.draft.background !== undefined) record.background = input.draft.background;
      if (input.draft.context !== undefined) record.context = input.draft.context;
      if (input.draft.useWorktree !== undefined) record.useWorktree = input.draft.useWorktree;
      if (input.draft.wakeWhenDone !== undefined) record.wakeWhenDone = input.draft.wakeWhenDone;
      records.push(record);
      write(file, records);
      return publicProposal(record);
    }, { waitMs: 10_000 });
  };

  const mutate = async (
    parentSessionId: string,
    proposalId: string,
    update: (record: ProposalRecord, records: ProposalRecord[], timestamp: number) => ProposalRecord,
  ): Promise<{ record: ProposalRecord; records: ProposalRecord[] }> => {
    const file = fileOf(parentSessionId);
    return withFileLock(`${file}.lock`, async () => {
      const timestamp = now();
      const records = prune(read(file, parentSessionId), timestamp);
      const existing = find(records, proposalId);
      const record = update(existing, records, timestamp);
      const index = records.indexOf(existing);
      if (index >= 0) records.splice(index, 1, record); else records.push(record);
      write(file, records);
      return { record, records };
    }, { waitMs: 10_000 });
  };

  const claimForStart = async (input: { parentSessionId: string; proposalId: string }): Promise<SubsessionProposalClaim> => {
    let claimed = false;
    const result = await mutate(input.parentSessionId, input.proposalId, (record, _records, timestamp) => {
      if (record.status === 'pending') {
        claimed = true;
        return { ...record, status: 'started', startedAt: timestamp };
      }
      if (record.status === 'started') return record;
      throw new PiHostError('INVALID_PARAMS', `The session proposal is ${record.status}: ${input.proposalId}`);
    });
    const claim: SubsessionProposalClaim = {
      claimed,
      proposal: publicProposal(result.record),
      wakeWhenDone: result.record.wakeWhenDone !== false,
    };
    if (result.record.useWorktree !== undefined) claim.useWorktree = result.record.useWorktree;
    return claim;
  };

  const markStarted = async (input: { parentSessionId: string; proposalId: string; sessionId: string }): Promise<SubsessionProposal> => {
    const result = await mutate(input.parentSessionId, input.proposalId, (record) => {
      if (record.status !== 'started') {
        throw new PiHostError('SESSION_CONFLICT', `The session proposal is not starting: ${input.proposalId}`);
      }
      return { ...record, startedSessionId: input.sessionId };
    });
    return publicProposal(result.record);
  };

  const dismiss = async (input: { parentSessionId: string; proposalId: string }): Promise<SubsessionProposal> => {
    const result = await mutate(input.parentSessionId, input.proposalId, (record, _records, timestamp) => {
      if (record.status === 'dismissed') return record;
      if (record.status !== 'pending') {
        throw new PiHostError('SESSION_CONFLICT', `The session proposal is ${record.status}: ${input.proposalId}`);
      }
      return { ...record, status: 'dismissed', dismissedAt: timestamp };
    });
    return publicProposal(result.record);
  };

  const releaseStart = async (input: { parentSessionId: string; proposalId: string }): Promise<SubsessionProposal> => {
    const result = await mutate(input.parentSessionId, input.proposalId, (record) => {
      if (record.status !== 'started' || record.startedSessionId !== undefined) return record;
      const { startedAt: _startedAt, ...rest } = record;
      return { ...rest, status: 'pending' };
    });
    return publicProposal(result.record);
  };

  const remove = async (parentSessionId: string): Promise<void> => {
    const file = fileOf(parentSessionId);
    await withFileLock(`${file}.lock`, async () => {
      fs.rmSync(file, { force: true });
    }, { waitMs: 10_000 });
  };

  return { list, add, claimForStart, markStarted, dismiss, releaseStart, remove };
}
