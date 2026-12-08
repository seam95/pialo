import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import type { SessionLineage, SessionSummary } from '@pialo/contracts';

import { createDelegationOperations } from './delegation-operations.js';
import type { SubagentWorktreePort } from './subagent-worktree.js';

const config = {
  model: { provider: 'fixture', id: 'child' },
  thinking: 'medium' as const,
};

const summaryOf = (sessionId: string, directory: string): SessionSummary => ({
  sessionId,
  directory,
  title: 'Subsession',
  model: null,
  thinkingLevel: 'medium',
  isStreaming: false,
  messageCount: 0,
  updatedAt: 1,
  live: true,
});

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-operations-'));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-project-'));
  const sessions = new Map<string, SessionSummary>();
  const attempted = new Set<string>();
  const created = new Set<string>();
  const createInputs: Array<{
    id: string;
    directory: string;
    title?: string;
    model?: { provider: string; id: string };
    thinkingLevel?: string;
    lineage?: SessionLineage;
    forkSnapshot?: import('./session-fork-snapshot.js').SessionForkSnapshot;
  }> = [];
  const lineages: SessionLineage[] = [];
  let failCreate = false;
  let failLineage = false;
  let failPrompt = false;
  let prompts = 0;
  let isSubsession = false;
  let worktreeCreates = 0;
  let worktreeBranch = '';
  const worktreeDirectory = path.join(directory, 'isolated-checkout');
  const worktreePort: SubagentWorktreePort = {
    headCommit: async () => 'base-commit',
    hasChangesOrCommits: async () => false,
    branchCommit: async () => 'base-commit',
    waitForReady: async () => {},
    create: async ({ branch }) => {
      worktreeCreates += 1;
      worktreeBranch = branch;
      fs.mkdirSync(worktreeDirectory, { recursive: true });
      return { directory: worktreeDirectory, branch };
    },
    list: async () => (worktreeCreates > 0 ? [{ path: worktreeDirectory, branch: worktreeBranch }] : []),
    remove: async () => {},
  };

  const service = () => createDelegationOperations({
    dataDir,
    async createSession(input) {
      createInputs.push(input);
      attempted.add(input.id);
      if (failCreate) {
        failCreate = false;
        throw new Error('create failed');
      }
      created.add(input.id);
      const summary = summaryOf(input.id, input.directory);
      if (input.title) summary.title = input.title;
      sessions.set(input.id, summary);
      return summary;
    },
    async findSession(id) {
      return sessions.get(id) ?? null;
    },
    appendLineage(id, lineage) {
      if (failLineage) {
        failLineage = false;
        throw new Error('lineage failed');
      }
      lineages.push(lineage);
      const current = sessions.get(id);
      if (current) sessions.set(id, { ...current, lineage });
    },
    isSubsession() {
      return isSubsession;
    },
    worktree: worktreePort,
    async prompt() {
      prompts += 1;
      if (failPrompt) {
        failPrompt = false;
        throw new Error('not admitted');
      }
      return { accepted: true as const };
    },
  });

  return {
    dataDir,
    directory,
    sessions,
    attempted,
    created,
    createInputs,
    lineages,
    service,
    failCreate: () => { failCreate = true; },
    failLineage: () => { failLineage = true; },
    failPrompt: () => { failPrompt = true; },
    prompts: () => prompts,
    worktreeCreates: () => worktreeCreates,
    worktreeDirectory,
    setIsSubsession: () => { isSubsession = true; },
  };
}

const inputOf = (directory: string, task = 'Inspect the parser') => ({
  parentSessionId: 'parent-1',
  toolCallId: 'tool-1',
  task,
  title: 'Parser review',
  directory,
  config,
});

describe('subsession operations', () => {
  test('dispatch receipt survives failure before and after first task admission', async () => {
    const harness = setup();
    harness.failCreate();
    await expect(harness.service().createSubsession(inputOf(harness.directory))).rejects.toThrow('create failed');
    expect(harness.attempted.size).toBe(1);
    expect(harness.created.size).toBe(0);

    const created = await harness.service().createSubsession(inputOf(harness.directory));
    expect(harness.attempted.size).toBe(1);
    expect(harness.created.size).toBe(1);
    expect(created.sessionId).toBe([...harness.created][0]);
    expect(created.lineage).toEqual({
      kind: 'subsession',
      parentSessionId: 'parent-1',
      sourceSubagentId: 'tool-1',
      sharedCheckout: true,
      startedBy: 'user_asked',
      wakeParentWhenDone: true,
      depth: 1,
    });
    expect(harness.createInputs.at(-1)).toMatchObject({
      title: 'Parser review',
      model: { provider: 'fixture', id: 'child' },
      thinkingLevel: 'medium',
      lineage: { kind: 'subsession', parentSessionId: 'parent-1', sourceSubagentId: 'tool-1' },
    });
    expect(harness.prompts()).toBe(1);

    const replayed = await harness.service().createSubsession(inputOf(harness.directory));
    expect(replayed.sessionId).toBe(created.sessionId);
    expect(harness.prompts()).toBe(1);
  });

  test('a crash after the session is written keeps the same child and does not create twice', async () => {
    const harness = setup();
    harness.failLineage();
    await expect(harness.service().createSubsession(inputOf(harness.directory))).rejects.toThrow('lineage failed');

    const created = await harness.service().createSubsession(inputOf(harness.directory));
    expect(harness.created.size).toBe(1);
    expect(created.sessionId).toBe([...harness.created][0]);
    expect(harness.lineages).toHaveLength(1);
  });

  test('an uncertain admission is shown as needsInput and never replayed', async () => {
    const harness = setup();
    const ops = harness.service();
    harness.failPrompt();
    const created = await ops.createSubsession(inputOf(harness.directory));
    expect(created.sessionId).toBe([...harness.created][0]);
    const expectedPending = 'Task (from the session that started this one):\n\nInspect the parser';
    expect(created.pendingTask).toBe(expectedPending);
    expect(ops.pendingTaskOf(created.sessionId)).toBe(expectedPending);
    expect(harness.prompts()).toBe(1);

    const retried = await ops.createSubsession(inputOf(harness.directory));
    expect(retried.sessionId).toBe(created.sessionId);
    expect(retried.pendingTask).toBe(expectedPending);
    expect(harness.prompts()).toBe(1);

    const restarted = harness.service();
    expect(restarted.pendingTaskOf(created.sessionId)).toBe(expectedPending);
    restarted.clearPendingTask(created.sessionId);
    expect(restarted.pendingTaskOf(created.sessionId)).toBeUndefined();
    const afterClear = await restarted.createSubsession(inputOf(harness.directory));
    expect(afterClear.pendingTask).toBeUndefined();
  });

  test('needsInput preserves Background context and clearPendingTask clears briefOwed synchronously', async () => {
    const harness = setup();
    const ops = harness.service();
    harness.failPrompt();
    const created = await ops.createSubsession({
      ...inputOf(harness.directory),
      background: 'Shared project decisions and constraints.',
    });
    expect(created.pendingTask).toBe(
      'Task (from the session that started this one):\n\nInspect the parser\n\nBackground:\nShared project decisions and constraints.',
    );
    expect(ops.pendingTaskOf(created.sessionId)).toBe(created.pendingTask);

    const shell = await ops.createOfferShell({
      parentSessionId: 'parent-1',
      toolCallId: 'tool-offer-clear',
      proposalId: 'task_0123456789ab',
      title: 'Offer shell',
      directory: harness.directory,
      config,
    });
    expect(ops.briefOwedOf(shell.summary.sessionId)).toBe(true);
    ops.clearPendingTask(shell.summary.sessionId);
    expect(ops.briefOwedOf(shell.summary.sessionId)).toBe(false);
  });

  test('a restart after admitting does not replay the first task', async () => {
    const harness = setup();
    const created = await harness.service().createSubsession(inputOf(harness.directory));
    const stored = path.join(harness.dataDir, 'delegation-operations');
    const [file] = fs.readdirSync(stored).filter((name) => name.endsWith('.json'));
    expect(file).toBeDefined();
    // SAFETY: the test wrote this record itself and only changes its phase.
    const record = JSON.parse(fs.readFileSync(path.join(stored, file ?? ''), 'utf8')) as { phase: string };
    record.phase = 'admitting';
    fs.writeFileSync(path.join(stored, file ?? ''), JSON.stringify(record));

    const resumed = harness.service();
    const expectedPending = 'Task (from the session that started this one):\n\nInspect the parser';
    expect(resumed.pendingTaskOf(created.sessionId)).toBe(expectedPending);
    const retried = await resumed.createSubsession(inputOf(harness.directory));
    expect(retried.sessionId).toBe(created.sessionId);
    expect(retried.pendingTask).toBe(expectedPending);
    expect(harness.prompts()).toBe(1);
  });

  test('creates one isolated checkout for a subsession and reuses it on retry', async () => {
    const harness = setup();
    const created = await harness.service().createSubsession({ ...inputOf(harness.directory), useWorktree: true });
    expect(created.directory).toBe(harness.worktreeDirectory);
    expect(created.lineage?.worktreeBranch).toBeDefined();
    const retried = await harness.service().createSubsession({ ...inputOf(harness.directory), useWorktree: true });
    expect(retried.sessionId).toBe(created.sessionId);
    expect(harness.worktreeCreates()).toBe(1);
  });

  test('records the first settlement once across a restart', async () => {
    const harness = setup();
    const created = await harness.service().createSubsession(inputOf(harness.directory));
    await harness.service().markFirstSettled(created.sessionId, 'aborted');
    const first = harness.service().firstSettledAtOf(created.sessionId);
    expect(first).toBeDefined();
    const restarted = harness.service();
    expect(restarted.firstSettledAtOf(created.sessionId)).toBe(first);
    await restarted.markFirstSettled(created.sessionId, 'completed');
    expect(restarted.firstSettledAtOf(created.sessionId)).toBe(first);
  });

  test('the same identity with a different payload is a conflict', async () => {
    const harness = setup();
    await harness.service().createSubsession(inputOf(harness.directory));
    await expect(harness.service().createSubsession(inputOf(harness.directory, 'Another task')))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(harness.created.size).toBe(1);
  });

  test('a subsession cannot create another visible subsession', async () => {
    const harness = setup();
    harness.setIsSubsession();
    await expect(harness.service().createSubsession(inputOf(harness.directory)))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(harness.attempted.size).toBe(0);
    expect(harness.prompts()).toBe(0);
  });
});

describe('subsession wake setting', () => {
  test('defaults to true and an explicit false stays off', async () => {
    const harness = setup();
    const on = await harness.service().createSubsession(inputOf(harness.directory));
    expect(on.lineage?.wakeParentWhenDone).toBe(true);
    const off = await harness.service().createSubsession({
      ...inputOf(harness.directory),
      toolCallId: 'tool-2',
      wakeWhenDone: false,
    });
    expect(off.lineage?.wakeParentWhenDone).toBe(false);
  });

  test('rejects an invalid name before creating a worktree and trims trailing hyphens after 24-char truncation', async () => {
    const harness = setup();
    await expect(harness.service().createSubsession({
      ...inputOf(harness.directory),
      useWorktree: true,
      name: '!!!',
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(harness.worktreeCreates()).toBe(0);

    const created = await harness.service().createSubsession({
      ...inputOf(harness.directory),
      toolCallId: 'tool-long-name',
      name: 'unified-plugins-page-audit-extra',
    });
    expect(created.lineage?.name).toBe('unified-plugins-page-aud');

    const hyphenBoundary = await harness.service().createSubsession({
      ...inputOf(harness.directory),
      toolCallId: 'tool-hyphen-boundary',
      name: '12345678901234567890123-extra',
    });
    expect(hyphenBoundary.lineage?.name).toBe('12345678901234567890123');
  });
});
