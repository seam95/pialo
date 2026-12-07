import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { SessionLineage } from '@pialo/contracts';

import type { PiSessionEntry } from './session-lifecycle.js';
import { createWorktreeHost, type WorktreeHostDependencies } from './worktree-wiring.js';

let dataDir = '';

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-worktree-wiring-'));
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

type EntryFixture = Omit<Partial<PiSessionEntry>, 'session'> & { session?: unknown };

// SAFETY: the tests fill only the entry fields they exercise; the agent session is a stand-in.
const asEntry = (value: EntryFixture): PiSessionEntry => value as PiSessionEntry;

const entryOf = (
  overrides: Partial<PiSessionEntry> = {},
  session: { sessionId?: string; isStreaming?: boolean; pendingMessageCount?: number } = {},
): PiSessionEntry => asEntry({
  session: {
    sessionId: 'ses_1',
    isStreaming: false,
    pendingMessageCount: 0,
    ...session,
  },
  directory: '/repo',
  ...overrides,
});

const fixture = (options: {
  entry?: PiSessionEntry | undefined;
  hasBackgroundWork?: (sessionId: string) => boolean;
  frozen?: boolean;
  directoryOf?: (sessionId: string) => Promise<string | null>;
  validateDirectoryPath?: WorktreeHostDependencies['validateDirectoryPath'];
} = {}) => {
  const relocateSessionDirectory = vi.fn(async (input: {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
  }) => ({
    sessionId: input.sessionId,
    from: input.sourceDirectory,
    to: input.destinationDirectory,
    sessionFile: '',
  }));
  const validateDirectoryPath = options.validateDirectoryPath ?? (async (candidate: string) => ({ ok: true as const, directory: candidate }));
  const wiring = createWorktreeHost({
    dataDir,
    lifecycle: { isFrozen: () => options.frozen === true },
    sessionManager: {
      sessionEntry: () => options.entry,
      directoryOf: options.directoryOf ?? (async () => '/repo'),
      relocateSessionDirectory,
      ensureAttached: async () => undefined,
      prompt: async () => ({ accepted: true as const }),
      listSessionsUnderRoots: async () => [],
      inputQueue: {
        holdInputs: () => undefined,
        resumeInputs: async () => undefined,
      },
    },
    hasBackgroundWork: options.hasBackgroundWork ?? (() => false),
    hasActiveClient: () => true,
    validateDirectoryPath,
  });
  return { wiring, relocateSessionDirectory, validateDirectoryPath };
};

describe('worktree tool mounting', () => {
  test('mounts the worktree tools only for top-level sessions', () => {
    const { wiring } = fixture({ entry: entryOf() });
    const subsession: SessionLineage = { kind: 'subsession', parentSessionId: 'ses_parent' };
    expect(wiring.extensionFor('ses_1', '/repo', subsession)).toBeNull();
    expect(wiring.extensionFor('ses_1', '/repo', null)).toMatchObject({ name: 'pialo-worktree', hidden: true });
  });
});

describe('session.move', () => {
  test('moves an idle session without locking the source directory', async () => {
    const { wiring, relocateSessionDirectory } = fixture({ entry: entryOf() });

    await expect(wiring.moveSession({ sessionId: 'ses_1', directory: '/repo-feature' })).resolves.toEqual({
      sessionId: 'ses_1',
      from: '/repo',
      to: '/repo-feature',
    });
    expect(relocateSessionDirectory).toHaveBeenCalledWith({
      sessionId: 'ses_1',
      sourceDirectory: '/repo',
      destinationDirectory: '/repo-feature',
      lockDirectory: false,
    });
  });

  test('accepts a source directory that is gone from disk without validating it', async () => {
    const validateDirectoryPath = vi.fn(async (candidate: string) => ({ ok: true as const, directory: candidate }));
    const { wiring } = fixture({ entry: undefined, validateDirectoryPath });

    await expect(wiring.moveSession({
      sessionId: 'ses_gone',
      directory: '/repo',
      sourceDirectory: '/repo/deleted-worktree',
    })).resolves.toEqual({ sessionId: 'ses_gone', from: '/repo/deleted-worktree', to: '/repo' });
    expect(validateDirectoryPath).toHaveBeenCalledTimes(1);
    expect(validateDirectoryPath).toHaveBeenCalledWith('/repo');
  });

  test('refuses a frozen, streaming, queued, compacting, navigating or background-busy session', async () => {
    const cases: Array<{ reason: string; options: Parameters<typeof fixture>[0] }> = [
      { reason: 'frozen', options: { entry: entryOf(), frozen: true } },
      { reason: 'streaming', options: { entry: entryOf({}, { isStreaming: true }) } },
      { reason: 'queued', options: { entry: entryOf({}, { pendingMessageCount: 1 }) } },
      { reason: 'held', options: { entry: entryOf({ heldInputs: { steering: [], followUp: [] } }) } },
      { reason: 'compacting', options: { entry: entryOf({ piCompactionInProgress: true }) } },
      { reason: 'navigating', options: { entry: entryOf({ treeNavigationInProgress: true }) } },
      { reason: 'background', options: { entry: entryOf(), hasBackgroundWork: () => true } },
    ];
    for (const { reason, options } of cases) {
      const { wiring, relocateSessionDirectory } = fixture(options);
      await expect(
        wiring.moveSession({ sessionId: 'ses_1', directory: '/repo-feature' }),
        reason,
      ).rejects.toMatchObject({ code: 'SESSION_BUSY' });
      expect(relocateSessionDirectory, reason).not.toHaveBeenCalled();
    }
  });

  test('rejects an invalid destination before touching the session', async () => {
    const { wiring, relocateSessionDirectory } = fixture({
      entry: entryOf(),
      validateDirectoryPath: async () => ({ ok: false, error: 'Directory not found' }),
    });
    await expect(wiring.moveSession({ sessionId: 'ses_1', directory: '/missing' }))
      .rejects.toMatchObject({ code: 'DIRECTORY_INVALID' });
    expect(relocateSessionDirectory).not.toHaveBeenCalled();
  });

  test('reports an unknown session when neither a live entry nor a directory is known', async () => {
    const { wiring } = fixture({ entry: undefined, directoryOf: async () => null });
    await expect(wiring.moveSession({ sessionId: 'ses_missing', directory: '/repo' }))
      .rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });
});
