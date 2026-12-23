import type { WireJson } from '@pialo/contracts';

import { PiHostError } from '../errors.js';

export const APPROVE_MODEL_FOR_LEAD_OPTION = 'Approve model for this Lead session';
export const REJECT_MODEL_OPTION = 'Reject';

export interface LeadModelApprovalInput {
  parentSessionId: string;
  toolCallId: string;
  title: string;
  modelRef: string;
  isEnabled: () => Promise<boolean>;
  isActiveLead: (sessionId: string) => Promise<boolean>;
  readApprovedModels: (sessionId: string) => Promise<string[]>;
  approveModel: (sessionId: string, modelRef: string) => Promise<string[]>;
  requestApproval: (
    anchor: { toolCallId: string; toolInput?: Record<string, WireJson> },
    promptTitle: string,
    options: string[],
    signal?: AbortSignal,
  ) => Promise<{ choice: string | undefined; reason?: string }>;
  signal?: AbortSignal | undefined;
}

const inflightApprovals = new Map<string, Promise<void>>();

export async function ensureLeadModelApproved(input: LeadModelApprovalInput): Promise<void> {
  if (!(await input.isEnabled())) return;
  if (!(await input.isActiveLead(input.parentSessionId))) return;
  const key = `${input.parentSessionId}\0${input.modelRef}`;
  const existing = inflightApprovals.get(key);
  if (existing) {
    await existing;
    return;
  }
  const run = (async () => {
    const approved = await input.readApprovedModels(input.parentSessionId);
    if (approved.includes(input.modelRef)) return;
    const result = await input.requestApproval(
      { toolCallId: input.toolCallId, toolInput: { model: input.modelRef, title: input.title } },
      `Allow managed subsessions in this Lead session to use ${input.modelRef}?`,
      [APPROVE_MODEL_FOR_LEAD_OPTION, REJECT_MODEL_OPTION],
      input.signal,
    );
    if (result.choice === APPROVE_MODEL_FOR_LEAD_OPTION) {
      await input.approveModel(input.parentSessionId, input.modelRef);
      return;
    }
    const detail = result.reason ? `: ${result.reason}` : '.';
    throw new PiHostError('INVALID_PARAMS', `Model ${input.modelRef} was not approved for managed subsessions${detail}`);
  })();
  inflightApprovals.set(key, run);
  try {
    await run;
  } finally {
    if (inflightApprovals.get(key) === run) inflightApprovals.delete(key);
  }
}
