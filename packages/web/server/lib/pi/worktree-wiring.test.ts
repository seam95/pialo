import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { SessionLineage } from '@pialo/contracts';

import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

import { createWorktreeBootstrapStore } from '../git/worktree-bootstrap-storage.js';
import { createProjectConfigRuntime } from '../projects/project-config.js';
import { createProjectIdFromPath } from '../projects/project-id.js';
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
        startPlanExecutionTurn: async () => ({ started: true as const }),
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


const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const createGitRepo = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-worktree-enter-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  fs.mkdirSync(path.join(repo, 'sub'));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.test');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'file.txt'), 'base\n');
  fs.writeFileSync(path.join(repo, 'sub', '.gitkeep'), '');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  return { root, repo };
};

type FakeHandler = (event: never, ctx: never) => Promise<void>;

interface WorktreeToolArguments {
  name?: string;
  from?: string;
  target_branch?: string;
  delete_worktree?: boolean;
}

const fakePi = () => {
  const tools = new Map<string, ToolDefinition>();
  const handlers = new Map<string, FakeHandler>();
  return {
    tools,
    handlers,
    registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
    on: (event: string, handler: FakeHandler) => handlers.set(event, handler),
    getActiveTools: () => [...tools.keys()],
    getAllTools: () => [...tools.values()].map((tool) => ({ name: tool.name })),
    setActiveTools: () => undefined,
    appendEntry: () => undefined,
  };
};

const executeTool = async (
  pi: ReturnType<typeof fakePi>,
  name: string,
  args: WorktreeToolArguments,
): Promise<{ isError?: boolean; text: string }> => {
  const tool = pi.tools.get(name);
  if (!tool) throw new Error(`missing tool ${name}`);
  // SAFETY: the worktree tools never read the extension tool context.
  const ctx = undefined as never;
  const result = await tool.execute('call-1', args, undefined, undefined, ctx);
  const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
  const failure = { isError: true as const, text };
  return result.isError === true ? failure : { text };
};

const createEnterFixture = (options: {
  repo: string;
  directory: string;
  selectResult?: string;
  hasBackgroundWork?: () => boolean;
  overrides?: Partial<WorktreeHostDependencies>;
}) => {
  interface RelocatedInput {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
    lockDirectory?: boolean;
    worktree?: import('@pialo/contracts').SessionDirectoryWorktreeDescriptor;
  }

  const selectCalls: Array<{ title: string; message: string; options: string[] }> = [];
  const bootstrapStore = createWorktreeBootstrapStore({ filePath: path.join(dataDir, 'bootstrap.json') });
  const relocated: RelocatedInput[] = [];
  const prompts: string[] = [];
  const projectIDs: string[] = [];
  const entry = asEntry({
    session: { sessionId: 'ses_1', isStreaming: false, pendingMessageCount: 0 },
    directory: options.directory,
    activeTurnOrigin: 'user',
    // SAFETY: the host reads only the dialog helpers below from the session UI context.
    webUi: Object.assign({} as PiSessionEntry['webUi'], {
      selectWithMessage: async (title: string, message: string, choices: string[]) => {
        selectCalls.push({ title, message, options: [...choices] });
        return options.selectResult;
      },
      pending: () => null,
      cancelAll: () => undefined,
      uiContext: { confirm: async () => true, notify: () => undefined, setStatus: () => undefined },
    }),
  });
  const host = createWorktreeHost({
    ...options.overrides,
    dataDir,
    lifecycle: { isFrozen: () => false },
    sessionManager: {
      sessionEntry: () => entry,
      directoryOf: async () => options.directory,
      relocateSessionDirectory: async (input) => {
        relocated.push(input);
        return { sessionId: input.sessionId, from: input.sourceDirectory, to: input.destinationDirectory, sessionFile: '' };
      },
      ensureAttached: async () => undefined,
      prompt: async (_sessionId, text) => {
        prompts.push(text);
        return { accepted: true as const };
      },
      listSessionsUnderRoots: async () => [],
      inputQueue: {
        holdInputs: (target) => { target.heldInputs = { steering: [], followUp: [] }; },
        resumeInputs: async () => undefined,
        startPlanExecutionTurn: async () => ({ started: true as const }),
      },
    },
    hasBackgroundWork: options.hasBackgroundWork ?? (() => false),
    validateDirectoryPath: async (candidate) => ({ ok: true as const, directory: candidate }),
    hasActiveClient: () => true,
    bootstrapStore: options.overrides?.bootstrapStore ?? bootstrapStore,
    readProjectSetup: async (projectID) => {
      projectIDs.push(projectID ?? '');
      const reader = options.overrides?.readProjectSetup;
      if (!reader) throw new Error('readProjectSetup is not configured in this test');
      return reader(projectID);
    },
  });
  const pi = fakePi();
  const extension = host.extensionFor('ses_1', options.directory, null);
  if (extension === null || !('factory' in extension)) throw new Error('missing worktree extension');
  // SAFETY: the fake exposes the extension API surface the worktree extension registers against.
  extension.factory(pi as never);
  return { host, pi, relocated, prompts, projectIDs, bootstrapStore, entry, selectCalls };
};

describe('enter_worktree', () => {
  test('reads the path-derived project setup, runs it and maps the session subdirectory', async () => {
    const { root, repo } = createGitRepo();
    const projectsDir = path.join(root, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    const setupLog = path.join(root, 'setup.log');
    const projectPath = fs.realpathSync(repo);
    const projectID = createProjectIdFromPath(projectPath);
    fs.writeFileSync(path.join(projectsDir, `${projectID}.json`), JSON.stringify({
      projectPath,
      'setup-worktree': [`printf setup > "${setupLog}"`],
    }));
    const projectConfig = createProjectConfigRuntime({
      fsPromises: fs.promises,
      path,
      projectsDirPath: projectsDir,
      createTaskID: () => 'task-1',
    });
    const fixture = createEnterFixture({
      repo,
      directory: path.join(repo, 'sub'),
      overrides: { readProjectSetup: (id) => projectConfig.readProjectSetup(id) },
    });

    try {
      const result = await executeTool(fixture.pi, 'enter_worktree', {});
      expect(result.isError).toBeUndefined();
      expect(fixture.projectIDs).toEqual([projectID]);
      expect(fs.readFileSync(setupLog, 'utf8')).toBe('setup');

      await fixture.host.onAfterSessionSettled('ses_1', { aborted: false });
      expect(fixture.relocated).toHaveLength(1);
      const destination = String(fixture.relocated[0]?.destinationDirectory ?? '');
      expect(path.basename(destination)).toBe('sub');
      expect(fs.existsSync(destination)).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('uses the injected create bridge so checkout hydration and bootstrap stay in one place', async () => {
    const { root, repo } = createGitRepo();
    const worktreePath = path.join(root, 'created-worktree');
    fs.mkdirSync(worktreePath, { recursive: true });
    const fakeBootstrap = createWorktreeBootstrapStore({ filePath: path.join(dataDir, 'bridge-bootstrap.json') });
    await fakeBootstrap.write(worktreePath, { status: 'ready', phase: 'setup-ready', error: null, updatedAt: 1 });
    const inputs: import('../git/service-contracts.js').WorktreeCreateInput[] = [];
    const fixture = createEnterFixture({
      repo,
      directory: repo,
      overrides: {
        bootstrapStore: fakeBootstrap,
        createWorktree: async (_directory, input) => {
          inputs.push(input);
          return {
            path: worktreePath,
            branch: 'feature',
            name: 'feature',
            head: git(repo, 'rev-parse', 'HEAD'),
            directoryCreated: true,
            bootstrapStatus: { status: 'ready', phase: 'setup-ready', error: null, updatedAt: 1 },
          };
        },
        readProjectSetup: async () => ({
          setupWorktree: ['printf setup'],
          trust: { trusted: true },
          shared: { setupWorktree: [] },
          personal: { setupWorktree: [], setupWorktreeMode: 'append', createWorktreeCommand: '' },
        }),
      },
    });

    try {
      const result = await executeTool(fixture.pi, 'enter_worktree', { name: 'feature' });
      expect(result.isError).toBeUndefined();
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toMatchObject({ branchName: 'feature', startCommand: 'printf setup', skipFetch: true });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});


describe('worktree guards', () => {
  test('refuses integrate from a monorepo subdirectory of the primary worktree', async () => {
    const { root, repo } = createGitRepo();
    const fixture = createEnterFixture({ repo, directory: path.join(repo, 'sub') });

    try {
      const result = await executeTool(fixture.pi, 'integrate_worktree', {});
      expect(result.isError).toBe(true);
      expect(result.text).toContain('not inside a linked worktree');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('refuses integrate while background work is running', async () => {
    const { root, repo } = createGitRepo();
    const fixture = createEnterFixture({
      repo,
      directory: repo,
      hasBackgroundWork: () => true,
    });

    try {
      const result = await executeTool(fixture.pi, 'integrate_worktree', {});
      expect(result.isError).toBe(true);
      expect(result.text).toContain('running subagents or background commands');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('reports the full dirty count and shows five paths before cancelling', async () => {
    const { root, repo } = createGitRepo();
    for (let index = 0; index < 25; index += 1) {
      fs.writeFileSync(path.join(repo, `dirty-${index}.txt`), 'dirty\n');
    }
    const fixture = createEnterFixture({ repo, directory: repo, selectResult: 'Cancel' });

    try {
      const result = await executeTool(fixture.pi, 'enter_worktree', {});
      expect(result.text).toContain('cancelled');
      expect(fixture.selectCalls).toHaveLength(1);
      const call = fixture.selectCalls[0];
      expect(call?.message).toContain('25 file(s) have uncommitted changes');
      expect(call?.message).toContain('…and 20 more');
      expect(call?.message).not.toContain('dirty-5.txt');
      expect(call?.options).toEqual(['Move session only', 'Move session and carry all changes', 'Cancel']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('reports no commits to integrate without asking for confirmation', async () => {
    const { root, repo } = createGitRepo();
    const worktree = path.join(root, 'feature');
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree);
    const fixture = createEnterFixture({ repo, directory: worktree });

    try {
      const result = await executeTool(fixture.pi, 'integrate_worktree', {});
      expect(result.isError).toBeUndefined();
      expect(result.text).toContain('No commits to integrate');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
