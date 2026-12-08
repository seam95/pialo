import { describe, expect, it } from 'vitest';

import type { SessionDirectoryWorktreeDescriptor } from '@pialo/contracts';

import type { IntegrateCleanupResult } from '../git/integrate-cleanup.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import {
  createSessionWorktreeTransition,
  type PendingEnterTransition,
  type PendingIntegrateCleanupTransition,
} from './session-worktree-transition.js';

type EntryFixture = Omit<Partial<PiSessionEntry>, 'session'> & {
  session?: { sessionId: string; agent: { finishTurn?: undefined } };
};

// SAFETY: the fixture fills only the fields the transition reads, which the entry type requires to exist.
const asEntry = (value: EntryFixture): PiSessionEntry => Object.assign({} as PiSessionEntry, value);

const asEntryById = (sessionId: string): PiSessionEntry => asEntry({
  session: { sessionId, agent: { finishTurn: undefined } },
  directory: '/repo',
});

const enterPlan: PendingEnterTransition = {
  sourceDirectory: '/repo',
  targetDirectory: '/repo-feature',
  branch: 'feature',
  carriedChanges: false,
  continueNote: 'Continue in the worktree',
  worktreeDescriptor: {
    path: '/repo-feature',
    branch: 'feature',
    name: 'feature',
    head: 'abc123',
    projectDirectory: '/repo',
  },
};

const cleanupPlan: PendingIntegrateCleanupTransition = {
  repoRoot: '/repo',
  sourceWorktreePath: '/repo-feature',
  sourceBranch: 'feature',
  targetBranch: 'main',
  movedCommits: 2,
};

const harness = (cleanupResult?: IntegrateCleanupResult, failures: { relocate?: boolean } = {}) => {
  const entries = new Map<string, PiSessionEntry>();
  const order: string[] = [];
  interface RelocatedInput {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
    lockDirectory?: boolean;
    worktree?: SessionDirectoryWorktreeDescriptor;
  }

  const relocated: RelocatedInput[] = [];
  const prompts: Array<{ sessionId: string; text: string; options: unknown }> = [];
  const notices: Array<{ level: string; message: string }> = [];
  const cleanupInputs: unknown[] = [];
  const result = cleanupResult ?? {
    status: 'removed' as const,
    directory: '/repo-feature',
    branch: 'feature',
    branchDeleted: true,
    relocatedSessionIds: [],
  };
  const transition = createSessionWorktreeTransition({
    entryOf: (sessionId) => entries.get(sessionId),
    sessionManager: {
      relocateSessionDirectory: async (input) => {
        order.push('relocate');
        relocated.push(input);
        if (failures.relocate === true) throw new Error('relocation refused');
        return { sessionId: input.sessionId, from: input.sourceDirectory, to: input.destinationDirectory, sessionFile: '' };
      },
      ensureAttached: async () => {
        order.push('attach');
      },
      directoryOf: async () => '/repo',
      prompt: async (sessionId, text, _images, _display, options) => {
        order.push('prompt');
        prompts.push({ sessionId, text, options });
        return { accepted: true };
      },
    },
    inputQueue: {
      holdInputs: (entry) => {
        order.push('hold');
        entry.heldInputs = { steering: [], followUp: [] };
      },
      resumeInputs: async () => {
        order.push('resume');
      },
    },
    notify: (_sessionId, message, level) => {
      notices.push({ level, message });
    },
    cleanupIntegratedWorktree: async (input) => {
      order.push('cleanup');
      cleanupInputs.push(input);
      return result;
    },
    onCleanupSettled: () => {
      order.push('cleanup-settled');
    },
  });
  return { transition, entries, order, relocated, prompts, notices, cleanupInputs };
};

describe('session worktree transition', () => {
  it('holds queued inputs on entry and reports the pending enter', () => {
    const { transition, entries, order } = harness();
    const entry = asEntryById('ses_1');
    entries.set('ses_1', entry);

    transition.scheduleEnter('ses_1', enterPlan);

    expect(order).toContain('hold');
    expect(entry.heldInputs).toBeDefined();
    expect(transition.hasPending('ses_1')).toBe(true);
    expect(transition.hasPendingEnter('ses_1')).toBe(true);
  });

  it('relocates, attaches and continues the agent after the settlement', async () => {
    const { transition, entries, order, relocated, prompts } = harness();
    entries.set('ses_1', asEntryById('ses_1'));
    transition.scheduleEnter('ses_1', enterPlan);

    await transition.onAfterSessionSettled('ses_1', { aborted: false });

    expect(order).toEqual(['hold', 'relocate', 'attach', 'prompt']);
    expect(relocated[0]).toMatchObject({
      sessionId: 'ses_1',
      sourceDirectory: '/repo',
      destinationDirectory: '/repo-feature',
      lockDirectory: false,
      worktree: enterPlan.worktreeDescriptor,
    });
    expect(prompts[0]).toMatchObject({ sessionId: 'ses_1', text: 'Continue in the worktree' });
    expect(prompts[0]?.options).toMatchObject({ expandPromptTemplates: false, turnOrigin: 'agent' });
    expect(transition.hasPending('ses_1')).toBe(false);
  });

  it('replays frozen user input instead of adding an agent continuation', async () => {
    const { transition, entries, order, prompts } = harness();
    const entry = asEntryById('ses_1');
    entries.set('ses_1', entry);
    transition.scheduleEnter('ses_1', enterPlan);
    entry.heldInputs = { steering: [{ id: 1, text: 'keep going' }], followUp: [] };

    await transition.onAfterSessionSettled('ses_1', { aborted: false });

    expect(order).toEqual(['hold', 'relocate', 'attach', 'resume']);
    expect(prompts).toHaveLength(0);
  });

  it('cancels and releases held inputs when the turn is aborted', async () => {
    const { transition, entries, order, relocated } = harness();
    const entry = asEntryById('ses_1');
    entries.set('ses_1', entry);
    transition.scheduleEnter('ses_1', enterPlan);

    await transition.onAfterSessionSettled('ses_1', { aborted: true });

    expect(order).toEqual(['hold', 'resume', 'cleanup-settled']);
    expect(relocated).toHaveLength(0);
    expect(transition.hasPending('ses_1')).toBe(false);
  });

  it('keeps the held input when the move fails after relocation', async () => {
    const { transition, entries, order, notices } = harness(undefined, { relocate: true });
    const entry = asEntryById('ses_1');
    entries.set('ses_1', entry);
    transition.scheduleEnter('ses_1', enterPlan);
    entry.heldInputs = { steering: [{ id: 1, text: 'keep this' }], followUp: [] };

    await transition.onAfterSessionSettled('ses_1', { aborted: false });

    expect(order).toContain('relocate');
    expect(order).toContain('resume');
    expect(notices).toEqual([{ level: 'error', message: 'relocation refused' }]);
  });

  it('runs the integrated cleanup after the settlement and reports a kept worktree', async () => {
    const { transition, entries, order, cleanupInputs, notices } = harness({
      status: 'skipped',
      directory: '/repo-feature',
      reason: 'active_sessions',
      message: 'Sessions are still working in this worktree',
    });
    entries.set('ses_1', asEntryById('ses_1'));
    transition.scheduleIntegrateCleanup('ses_1', cleanupPlan);

    await transition.onAfterSessionSettled('ses_1', { aborted: false });

    expect(order).toEqual(['hold', 'cleanup', 'attach', 'cleanup-settled']);
    expect(cleanupInputs[0]).toMatchObject({
      sourceWorktreePath: '/repo-feature',
      sourceBranch: 'feature',
      targetBranch: 'main',
      excludeSessionIds: ['ses_1'],
    });
    expect(notices).toEqual([{
      level: 'warning',
      message: 'The worktree was kept: Sessions are still working in this worktree',
    }]);
  });

  it('reports a removed worktree as an info notice', async () => {
    const { transition, entries, notices } = harness();
    entries.set('ses_1', asEntryById('ses_1'));
    transition.scheduleIntegrateCleanup('ses_1', cleanupPlan);

    await transition.onAfterSessionSettled('ses_1', { aborted: false });

    expect(notices).toEqual([{
      level: 'info',
      message: 'Integrated 2 commit(s) and removed the worktree',
    }]);
  });
});
