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

interface ApprovalGroup {
  controller: AbortController;
  waiters: Set<symbol>;
  promise: Promise<void>;
}

const approvalAbortError = (modelRef: string): PiHostError => (
  new PiHostError('INVALID_PARAMS', `Model ${modelRef} approval was cancelled.`)
);

async function runSingleApproval(
  input: LeadModelApprovalInput,
  signal: AbortSignal | undefined,
): Promise<void> {
  const approved = await input.readApprovedModels(input.parentSessionId);
  if (approved.includes(input.modelRef)) return;
  if (signal?.aborted) throw approvalAbortError(input.modelRef);
  const result = await input.requestApproval(
    { toolCallId: input.toolCallId, toolInput: { model: input.modelRef, title: input.title } },
    `Allow managed subsessions in this Lead session to use ${input.modelRef}?`,
    [APPROVE_MODEL_FOR_LEAD_OPTION, REJECT_MODEL_OPTION],
    signal,
  );
  if (signal?.aborted) throw approvalAbortError(input.modelRef);
  if (result.choice === APPROVE_MODEL_FOR_LEAD_OPTION) {
    await input.approveModel(input.parentSessionId, input.modelRef);
    return;
  }
  const detail = result.reason ? `: ${result.reason}` : '.';
  throw new PiHostError('INVALID_PARAMS', `Model ${input.modelRef} was not approved for managed subsessions${detail}`);
}

function awaitWithWaiterAbort(
  group: ApprovalGroup,
  key: string,
  modelRef: string,
  signal: AbortSignal | undefined,
  onEmpty: (key: string, group: ApprovalGroup) => void,
): Promise<void> {
  const waiterId = Symbol('waiter');
  group.waiters.add(waiterId);
  const detach = () => {
    group.waiters.delete(waiterId);
    if (group.waiters.size === 0) onEmpty(key, group);
  };
  if (!signal) {
    return group.promise.finally(() => {
      group.waiters.delete(waiterId);
    });
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      cb();
    };
    const onAbort = () => {
      detach();
      finish(() => reject(approvalAbortError(modelRef)));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    group.promise.then(
      () => {
        group.waiters.delete(waiterId);
        finish(resolve);
      },
      (error) => {
        group.waiters.delete(waiterId);
        finish(() => reject(error));
      },
    );
  });
}

export function createLeadModelApprovalGate() {
  const inflight = new Map<string, ApprovalGroup>();
  const cancelIfEmpty = (key: string, group: ApprovalGroup) => {
    if (inflight.get(key) !== group) return;
    inflight.delete(key);
    group.controller.abort();
  };

  return {
    ensureApproved: async (input: LeadModelApprovalInput): Promise<void> => {
      if (!(await input.isEnabled())) return;
      if (!(await input.isActiveLead(input.parentSessionId))) return;
      if (input.signal?.aborted) throw approvalAbortError(input.modelRef);

      const key = `${input.parentSessionId}\0${input.modelRef}`;
      let group = inflight.get(key);
      if (!group) {
        const controller = new AbortController();
        const created: ApprovalGroup = {
          controller,
          waiters: new Set(),
          promise: Promise.resolve(),
        };
        created.promise = runSingleApproval(input, controller.signal).finally(() => {
          if (inflight.get(key) === created) inflight.delete(key);
        });
        inflight.set(key, created);
        group = created;
      }
      await awaitWithWaiterAbort(group, key, input.modelRef, input.signal, cancelIfEmpty);
    },
  };
}

export async function ensureLeadModelApproved(input: LeadModelApprovalInput): Promise<void> {
  if (!(await input.isEnabled())) return;
  if (!(await input.isActiveLead(input.parentSessionId))) return;
  if (input.signal?.aborted) throw approvalAbortError(input.modelRef);
  await runSingleApproval(input, input.signal);
}
