import { describe, expect, test } from 'vitest';

import {
  APPROVE_MODEL_FOR_LEAD_OPTION,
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

  test('deduplicates concurrent approval requests for the same parent and model', async () => {
    const approved = new Set<string>();
    let prompts = 0;
    let releasePrompt: (() => void) | undefined;
    const input = (toolCallId: string) => ({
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
      requestApproval: async () => {
        prompts += 1;
        await new Promise<void>((resolve) => { releasePrompt = resolve; });
        return { choice: APPROVE_MODEL_FOR_LEAD_OPTION };
      },
    });

    const first = ensureLeadModelApproved(input('c1'));
    const second = ensureLeadModelApproved(input('c2'));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    releasePrompt?.();
    await Promise.all([first, second]);

    expect(prompts).toBe(1);
    expect([...approved]).toEqual(['openai/gpt-5']);
  });
});
