import { describe, expect, test } from 'vitest';

import type { WireJson } from '@pialo/contracts';
import {
  APPROVE_MODEL_FOR_LEAD_OPTION,
  createLeadModelApprovalGate,
  ensureLeadModelApproved,
  REJECT_MODEL_OPTION,
} from './model-approval.js';

describe('ensureLeadModelApproved', () => {
  test('skips approval when setting is disabled or caller is not an active Lead', async () => {
    let prompts = 0;
    await ensureLeadModelApproved({
      parentSessionId: 'lead-1',
      toolCallId: 'call-1',
      title: 'Worker A',
      modelRef: 'openai/gpt-5',
      isEnabled: async () => false,
      isActiveLead: async () => true,
      readApprovedModels: async () => [],
      approveModel: async () => ['openai/gpt-5'],
      requestApproval: async () => { prompts += 1; return { choice: APPROVE_MODEL_FOR_LEAD_OPTION }; },
    });
    await ensureLeadModelApproved({
      parentSessionId: 'normal-1',
      toolCallId: 'call-2',
      title: 'Worker B',
      modelRef: 'openai/gpt-5',
      isEnabled: async () => true,
      isActiveLead: async () => false,
      readApprovedModels: async () => [],
      approveModel: async () => ['openai/gpt-5'],
      requestApproval: async () => { prompts += 1; return { choice: APPROVE_MODEL_FOR_LEAD_OPTION }; },
    });
    expect(prompts).toBe(0);
  });

  test('asks once per model, saves approval, and reuses it on later tasks', async () => {
    const approved = new Set<string>();
    const promptedModels: string[] = [];
    const run = (modelRef: string, toolCallId: string) => ensureLeadModelApproved({
      parentSessionId: 'lead-1',
      toolCallId,
      title: `Task ${toolCallId}`,
      modelRef,
      isEnabled: async () => true,
      isActiveLead: async () => true,
      readApprovedModels: async () => [...approved],
      approveModel: async (_id, model) => {
        approved.add(model);
        return [...approved];
      },
      requestApproval: async (anchor) => {
        promptedModels.push(String(anchor.toolInput?.model));
        return { choice: APPROVE_MODEL_FOR_LEAD_OPTION };
      },
    });

    await run('anthropic/claude-sonnet-4', 'c1');
    await run('anthropic/claude-sonnet-4', 'c2');
    await run('openai/gpt-5', 'c3');
    expect(promptedModels).toEqual(['anthropic/claude-sonnet-4', 'openai/gpt-5']);
  });

  test('rejects start and preserves the user reason when denied', async () => {
    await expect(ensureLeadModelApproved({
      parentSessionId: 'lead-1',
      toolCallId: 'c1',
      title: 'Expensive worker',
      modelRef: 'anthropic/claude-opus-4',
      isEnabled: async () => true,
      isActiveLead: async () => true,
      readApprovedModels: async () => [],
      approveModel: async () => [],
      requestApproval: async () => ({ choice: REJECT_MODEL_OPTION, reason: 'Use a cheaper model' }),
    })).rejects.toThrow('Use a cheaper model');
  });

  test('deduplicates concurrent approval requests, isolates per-waiter aborts, and allows retries after rejection or full abort', async () => {
    const gate = createLeadModelApprovalGate();
    const approved = new Set<string>();
    let prompts = 0;
    let resolvePrompt: ((value: { choice: string | undefined; reason?: string }) => void) | undefined;
    let promptEnteredResolve: (() => void) | undefined;
    let lastSignal: AbortSignal | undefined;
    let promptEntered = new Promise<void>((resolve) => { promptEnteredResolve = resolve; });

    const makeInput = (toolCallId: string, signal?: AbortSignal) => ({
      parentSessionId: 'lead-concurrent',
      toolCallId,
      title: `Task ${toolCallId}`,
      modelRef: 'openai/gpt-5',
      isEnabled: async () => true,
      isActiveLead: async () => true,
      readApprovedModels: async () => [...approved],
      approveModel: async (_id: string, model: string) => {
        approved.add(model);
        return [...approved];
      },
      requestApproval: async (_anchor: { toolCallId: string; toolInput?: Record<string, WireJson> }, _title: string, _options: string[], reqSignal?: AbortSignal) => {
        prompts += 1;
        lastSignal = reqSignal;
        promptEnteredResolve?.();
        return new Promise<{ choice: string | undefined; reason?: string }>((resolve) => {
          resolvePrompt = resolve;
          reqSignal?.addEventListener('abort', () => resolve({ choice: undefined }), { once: true });
        });
      },
      signal,
    });

    const first = gate.ensureApproved(makeInput('c1'));
    const second = gate.ensureApproved(makeInput('c2'));
    await promptEntered;
    resolvePrompt?.({ choice: APPROVE_MODEL_FOR_LEAD_OPTION });
    await Promise.all([first, second]);
    expect(prompts).toBe(1);
    expect([...approved]).toEqual(['openai/gpt-5']);

    approved.clear();
    promptEntered = new Promise<void>((resolve) => { promptEnteredResolve = resolve; });
    const rejectA = gate.ensureApproved(makeInput('r1'));
    const rejectB = gate.ensureApproved(makeInput('r2'));
    await promptEntered;
    resolvePrompt?.({ choice: REJECT_MODEL_OPTION, reason: 'Too expensive' });
    await expect(rejectA).rejects.toThrow('Too expensive');
    await expect(rejectB).rejects.toThrow('Too expensive');

    promptEntered = new Promise<void>((resolve) => { promptEnteredResolve = resolve; });
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const abortA = gate.ensureApproved(makeInput('a1', ac1.signal));
    const stayB = gate.ensureApproved(makeInput('a2', ac2.signal));
    await promptEntered;
    ac1.abort();
    await expect(abortA).rejects.toThrow('cancelled');
    expect(lastSignal?.aborted).toBe(false);
    resolvePrompt?.({ choice: APPROVE_MODEL_FOR_LEAD_OPTION });
    await stayB;
    expect(prompts).toBe(3);

    approved.clear();
    promptEntered = new Promise<void>((resolve) => { promptEnteredResolve = resolve; });
    const ac3 = new AbortController();
    const ac4 = new AbortController();
    const stayC = gate.ensureApproved(makeInput('b1', ac3.signal));
    const abortD = gate.ensureApproved(makeInput('b2', ac4.signal));
    await promptEntered;
    ac4.abort();
    await expect(abortD).rejects.toThrow('cancelled');
    expect(lastSignal?.aborted).toBe(false);
    ac3.abort();
    await expect(stayC).rejects.toThrow('cancelled');
    expect(lastSignal?.aborted).toBe(true);
  });
});
