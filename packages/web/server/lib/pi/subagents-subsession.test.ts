import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { simpleGit } from 'simple-git';

import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { JsonValue, ToolResultMessage } from '@earendil-works/pi-ai';
import type { ModelRef, SessionLineage, SessionSummary, SubsessionNewTaskPrompt, ThinkingLevel } from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID } from '@pialo/contracts';

import { createAgentDefinitions } from './agent-definitions.js';
import { isRecord, isString } from '../shared/object-guards.js';
import { createDelegationOperations } from './delegation-operations.js';
import { createFixtureProvider } from './delegation-provider.test-support.js';
import { PiHostError } from './errors.js';
import { createImageStore } from './image-store.js';
import { createProjectTrustRuntime, type ProjectTrustRuntime } from './project-trust.js';
import { createToolResponseRegistry, type ToolResponseRegistry } from './tool-responses.js';
import { createExtensionsHost } from './extensions-host.js';
import { displayTranscriptOf } from './session-disk.js';
import { stampOpenedSession } from './session-summary-state.js';
import {
  SESSION_LINEAGE_ENTRY_TYPE,
  appendSessionLineage,
  hasAnySessionLineageHistory,
  lineageOfManager,
} from './session-lineage.js';
import { buildSessionSettings } from './settings-view.js';
import { createSubagentsRuntime, type SubagentParent, type SubagentsRuntime } from './subagents-host.js';
import { createSubsessionsRuntime, type SubsessionsRuntime } from './subsessions-host.js';
import { createDelegationExtension } from './extensions/delegation.js';
import { createSubsessionsExtension, startingSessionsPrompt, subsessionSystemPrompt } from './extensions/subsessions.js';
import { DISMISS_TASK_TOOL, HAND_OFF_TO_SESSION_TOOL, START_SESSION_TOOL } from './subsessions-tools.js';
import {
  captureSessionForkSnapshot,
  SUBSESSION_FORK_ENTRY_TYPE,
  writeSubsessionForkSnapshot,
  type SessionForkSnapshot,
} from './session-fork-snapshot.js';
import { isLinkedWorktreeDirectory, type SubagentWorktreePort } from './subagent-worktree.js';

const provider = createFixtureProvider();
const replies = provider.replies;
const captured = provider.captured;
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalOffline = process.env.PI_OFFLINE;

let root = '';
let projectDir = '';
let agentDir = '';
let modelsJson = '';
let runtime: ModelRuntime | undefined;
let trust: ProjectTrustRuntime;
let definitions: ReturnType<typeof createAgentDefinitions> | undefined;
let subagents: SubagentsRuntime;
let subsessions: SubsessionsRuntime;
let operations: ReturnType<typeof createDelegationOperations>;
let toolResponses: ToolResponseRegistry;

const parents = new Map<string, SubagentParent>();
const sessions = new Map<string, AgentSession>();
const entries = new Map<string, import('./subsessions-host.js').SubsessionsSessionEntry>();
const knownSessions = new Map<string, SessionSummary>();
const deliveries: Array<{ sessionId: string; content: string }> = [];
const hostNotes: Array<{ sessionId: string; content: string }> = [];
const publishedProposals: Array<{ parentSessionId: string; proposals: import('@pialo/contracts').SubsessionProposal[] }> = [];
const sideEvents: Array<{ sessionId: string; content: string }> = [];
const btwSessions = new Set<string>();
const BRIEF_CONTEXT = 'Context '.repeat(20);
let pendingMessages = false;
let newTaskPrompt: SubsessionNewTaskPrompt = 'ask';
let failChildCreateOnce = false;
const openedSessions: AgentSession[] = [];
let attachGate: Promise<void> | null = null;
const attached: string[] = [];
const created: SessionSummary[] = [];
const removed = new Set<string>();
const frozen = new Set<string>();

const sessionFiles = (): string[] => {
  const sessions = path.join(agentDir, 'sessions');
  if (!fs.existsSync(sessions)) return [];
  return fs.readdirSync(sessions, { withFileTypes: true }).flatMap((entry) => (
    entry.isDirectory()
      ? fs.readdirSync(path.join(sessions, entry.name))
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) => path.join(sessions, entry.name, name))
      : []
  ));
};

const copyOnDisk = (sessionId: string): SessionManager | null => {
  const file = sessionFiles().find((candidate) => path.basename(candidate, '.jsonl').endsWith(`_${sessionId}`));
  return file ? SessionManager.open(file) : null;
};

const worktreePort = (): SubagentWorktreePort => ({
  headCommit: async (directory) => (await simpleGit(directory).raw(['rev-parse', 'HEAD'])).trim(),
  hasChangesOrCommits: async () => true,
  branchCommit: async () => null,
  waitForReady: async () => {},
  create: async ({ projectDirectory, branch, startRef }) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-fork-worktree-'));
    await simpleGit(projectDirectory).raw(['worktree', 'add', '-b', branch, directory, startRef]);
    return { directory: fs.realpathSync(directory), branch };
  },
  list: async (projectDirectory) => {
    const raw = await simpleGit(projectDirectory).raw(['worktree', 'list', '--porcelain']);
    const entries: Array<{ path: string; branch: string | null }> = [];
    let current: { path: string; branch: string | null } | null = null;
    for (const line of raw.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current) entries.push(current);
        current = { path: line.slice('worktree '.length), branch: null };
      } else if (line.startsWith('branch ') && current) {
        current.branch = line.slice('branch '.length).replace('refs/heads/', '');
      } else if (line.trim().length === 0 && current) {
        entries.push(current);
        current = null;
      }
    }
    if (current) entries.push(current);
    return entries;
  },
  remove: async ({ projectDirectory, directory }) => {
    await simpleGit(projectDirectory).raw(['worktree', 'remove', directory]).catch(() => undefined);
  },
});

beforeAll(async () => {
  await provider.start();
});

afterAll(async () => {
  await provider.stop();
});

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-subsessions-')));
  projectDir = path.join(root, 'project');
  agentDir = path.join(root, 'agent');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PI_OFFLINE = '1';
  modelsJson = path.join(root, 'models.json');
  fs.writeFileSync(modelsJson, JSON.stringify({
    providers: {
      fixture: {
        baseUrl: `http://127.0.0.1:${provider.port}/v1`,
        api: 'openai-completions',
        apiKey: 'fixture',
        models: [
          { id: 'parent', name: 'Parent Fixture' },
          { id: 'child', name: 'Child Fixture' },
        ],
      },
    },
  }));
  replies.length = 0;
  provider.modelReplies.clear();
  captured.length = 0;
  provider.hold = false;
  parents.clear();
  sessions.clear();
  entries.clear();
  knownSessions.clear();
  deliveries.length = 0;
  hostNotes.length = 0;
  publishedProposals.length = 0;
  sideEvents.length = 0;
  btwSessions.clear();
  openedSessions.length = 0;
  pendingMessages = false;
  newTaskPrompt = 'ask';
  failChildCreateOnce = false;
  attachGate = null;
  attached.length = 0;
  created.length = 0;
  removed.clear();
  frozen.clear();
  runtime = undefined;
  definitions = undefined;
  trust = createProjectTrustRuntime({ dataDir: root });
  definitions = createAgentDefinitions({ agentDir, dataDir: root, trust });
});

afterEach(async () => {
  await subagents?.shutdownAll();
  for (const session of openedSessions) session.dispose();
  fs.rmSync(root, { recursive: true, force: true });
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  if (originalOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = originalOffline;
});

const modelRuntime = async (): Promise<ModelRuntime> => {
  if (!runtime) {
    runtime = await ModelRuntime.create({ allowModelNetwork: false, modelsPath: modelsJson, refreshOnCreate: false });
    await runtime.refresh({ allowNetwork: false });
    subagents = createSubagentsRuntime(hostDependencies());
    operations = createDelegationOperations({
      dataDir: root,
      createSession,
      findSession: async (sessionId, directory) => {
        const known = knownSessions.get(sessionId);
        return known?.directory === directory ? known : null;
      },
      appendLineage: (sessionId, lineage) => {
        const session = sessions.get(sessionId);
        if (session) appendSessionLineage(session.sessionManager, lineage);
      },
      isSubsession: (sessionId) => lineageOfManager(sessions.get(sessionId)?.sessionManager ?? emptyManager()) !== null,
      worktree: worktreePort(),
      isLinkedWorktree: isLinkedWorktreeDirectory,
      captureFork: (parentSessionId, toolCallId) => {
        const parent = sessions.get(parentSessionId);
        return parent ? captureSessionForkSnapshot(parent.sessionManager, toolCallId) : null;
      },
      applyForkSnapshot: async ({ sessionId, snapshot }) => {
        const session = sessions.get(sessionId);
        if (!session) return;
        writeSubsessionForkSnapshot(session.sessionManager, snapshot);
        session.refreshContext();
      },
      prompt: async (sessionId, text) => {
        const session = sessions.get(sessionId);
        if (!session) throw new Error('Unknown subsession');
        await session.prompt(text);
        return { accepted: true as const };
      },
    });
    toolResponses = createToolResponseRegistry();
    subsessions = createSubsessionsRuntime({
      dataDir: root,
      trust,
      operations,
      getSessionEntry: (sessionId) => entries.get(sessionId),
      getParent: (sessionId) => parents.get(sessionId),
      isSubsession: (sessionId) => lineageOfManager(sessions.get(sessionId)?.sessionManager ?? emptyManager()) !== null,
      isDeletionFrozen: (sessionId) => frozen.has(sessionId),
      isSessionRemoved: (sessionId) => removed.has(sessionId),
      listSessions: async () => [...knownSessions.values()],
      listLiveEntries: () => entries.values(),
      loadDefinitions: (directory) => definitions?.load(directory) ?? Promise.reject(new Error('no definitions')),
      createSubsession: (input) => operations.createSubsession(input),
      promoteSubagent: (input) => subagents.promoteSubagent(input),
      sendHostReport: async () => undefined,
      parentBranchHasDelivery: async () => false,
      ensureAttached: async (sessionId, targetDirectory) => {
        if (!sessions.has(sessionId)) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
        attached.push(targetDirectory);
      },
      readMessages: async ({ sessionId }) => {
        const session = sessions.get(sessionId);
        return { messages: session ? displayTranscriptOf(session.sessionManager) : [] };
      },
      sendToSession: async (sessionId, text, turnOrigin) => {
        const session = sessions.get(sessionId);
        if (!session) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
        await session.prompt(text);
        void turnOrigin;
      },
      sendHostNote: async (sessionId, content) => {
        hostNotes.push({ sessionId, content });
      },
      publishProposals: (parentSessionId, proposals) => {
        publishedProposals.push({ parentSessionId, proposals });
      },
      getSubsessionNewTaskPrompt: async () => newTaskPrompt,
      toolResponses,
      readSessionMetadata: async (sessionId) => (btwSessions.has(sessionId) ? { pialo: { kind: 'btw' } } : {}),
    });
  }
  return runtime;
};

const emptyManager = (): Pick<SessionManager, 'getEntries'> => ({ getEntries: () => [] });

const hostDependencies = () => ({
  dataDir: root,
  agentDir,
  trust,
  images: createImageStore(),
  getParent: (sessionId: string) => parents.get(sessionId),
  rootSessionId: (sessionId: string) => sessionId,
  buildSettings: buildSessionSettings,
  publishResources: () => {},
  attachSession: async (sessionId: string, directory: string) => {
    if (attachGate) await attachGate;
    if (removed.has(sessionId)) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    const copy = copyOnDisk(sessionId);
    if (!copy) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    attached.push(sessionId);
    const lineage = lineageOfManager(copy);
    const summary: SessionSummary = {
      sessionId,
      directory,
      title: 'Converted chat',
      model: null,
      thinkingLevel: 'medium',
      isStreaming: false,
      messageCount: copy.getBranch().length,
      updatedAt: Date.now(),
      live: true,
    };
    if (lineage) summary.lineage = lineage;
    knownSessions.set(sessionId, summary);
  },
  findSession: async (sessionId: string, directory: string) => {
    const known = knownSessions.get(sessionId);
    return known?.directory === directory ? known : null;
  },
  isSessionRemoved: (sessionId: string) => removed.has(sessionId),
  isDeletionFrozen: (sessionId: string) => frozen.has(sessionId),
  publishCreated: (summary: SessionSummary) => { created.push(summary); },
  sendCompletion: () => {},
  resolveOwnerDirectory: async (ownerId: string, directory: string) => (parents.has(ownerId) ? directory : null),
  loadDefinitions: (directory: string) => definitions?.load(directory) ?? Promise.reject(new Error('no definitions')),
  isDelegationEnabled: () => trust.isSubagentsEnabled(),
});

const entryFor = (session: AgentSession, directory: string): import('./subsessions-host.js').SubsessionsSessionEntry => {
  const entry: import('./subsessions-host.js').SubsessionsSessionEntry = {
    session,
    directory,
    disposed: false,
    lastSettlement: null,
    webUi: { pending: () => null },
    toolResponses: { hasPending: () => false },
  };
  session.subscribe((event) => {
    if (event.type !== 'agent_settled') return;
    entry.lastSettlement = { stopReason: event.aborted ? 'aborted' : 'stop' };
  });
  return entry;
};

const createSession = async (input: {
  id: string;
  directory: string;
  title?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  lineage?: SessionLineage;
  delegationEnabled?: boolean;
  forkSnapshot?: SessionForkSnapshot;
}): Promise<SessionSummary> => {
  const modelRuntimeValue = await modelRuntime();
  if (failChildCreateOnce) {
    failChildCreateOnce = false;
    throw new Error('child create failed');
  }
  const settings = buildSessionSettings(input.directory, false, () => true);
  const manager = SessionManager.create(input.directory, undefined, { id: input.id });
  if (input.forkSnapshot) {
    writeSubsessionForkSnapshot(manager, input.forkSnapshot);
  }
  if (input.title) manager.appendSessionInfo(input.title);
  if (input.lineage) appendSessionLineage(manager, input.lineage);
  const model = input.model
    ? modelRuntimeValue.getModel(input.model.provider, input.model.id)
    : modelRuntimeValue.getModel('fixture', 'parent');
  if (!model) throw new Error('fixture model missing');
  const loader = new DefaultResourceLoader({
    cwd: input.directory,
    agentDir,
    settingsManager: settings,
    extensionFactories: [
      createDelegationExtension({
        isEnabled: () => trust.isSubagentsEnabled(),
        registerTools: (pi) => subagents.registerTools(pi, input.id, input.directory),
        announceRoles: (initialUserMessage) => subagents.beginTurn(input.id, input.directory, initialUserMessage),
      }),
      createSubsessionsExtension({
        isEnabled: () => trust.isSubsessionsEnabled(),
        registerTools: (pi, turnContext) => subsessions.registerTools(pi, input.id, input.directory, turnContext),
        systemPrompt: () => input.lineage === undefined
          ? startingSessionsPrompt(trust.isSubagentsEnabled())
          : subsessionSystemPrompt(input.lineage.sharedCheckout === true),
      }),
      {
        name: 'fixture-aside',
        hidden: true,
        factory: (pi: ExtensionAPI) => {
          pi.on('before_agent_start', (event) => {
            if (event.messageType !== 'user') return;
            const userText = event.prompt;
            if (isString(userText) && userText.includes('aside-marker')) {
              return { message: { customType: 'skill-hint', content: 'aside note', display: false } };
            }
            return;
          });
        },
      },
    ],
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const options: Parameters<typeof createAgentSession>[0] = {
    cwd: input.directory,
    sessionManager: manager,
    settingsManager: settings,
    modelRuntime: modelRuntimeValue,
    model,
    resourceLoader: loader,
  };
  if (input.thinkingLevel !== undefined) options.thinkingLevel = input.thinkingLevel;
  const { session } = await createAgentSession(options);
  openedSessions.push(session);
  sessions.set(input.id, session);
  const entry = entryFor(session, input.directory);
  entries.set(input.id, entry);
  parents.set(input.id, { session, runtime: modelRuntimeValue });
  const summary: SessionSummary = {
    sessionId: input.id,
    directory: input.directory,
    title: input.title ?? 'Session',
    model: null,
    thinkingLevel: input.thinkingLevel ?? 'off',
    isStreaming: false,
    messageCount: 0,
    updatedAt: Date.now(),
    live: true,
  };
  if (input.lineage) summary.lineage = input.lineage;
  knownSessions.set(input.id, summary);
  return summary;
};

const openParent = async (): Promise<AgentSession> => {
  await createSession({ id: 'parent-session', directory: projectDir });
  const session = sessions.get('parent-session');
  if (!session) throw new Error('The parent session was not created');
  session.sessionManager.appendMessage({ role: 'user', content: 'Start the work', timestamp: Date.now() });
  session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
  return session;
};

const linkedWorktreeRepository = async (): Promise<string> => {
  const primary = fs.realpathSync(fs.mkdtempSync(path.join(root, 'repo-')));
  fs.writeFileSync(path.join(primary, 'README.md'), 'base\n');
  const git = simpleGit(primary);
  await git.init();
  await git.addConfig('user.email', 'fixture@example.com');
  await git.addConfig('user.name', 'Fixture');
  await git.add(['README.md']);
  await git.commit('base');
  const linked = path.join(root, 'linked-worktree');
  await git.raw(['worktree', 'add', '-b', 'parent-branch', linked]);
  return fs.realpathSync(linked);
};

const childSummaryOf = (): SessionSummary => {
  const child = [...knownSessions.values()].find((summary) => (
    summary.sessionId !== 'parent-session' && summary.lineage?.parentSessionId === 'parent-session'
  ));
  if (!child) throw new Error('The child summary was not recorded');
  return child;
};

const promptTurn = async (session: AgentSession, text: string): Promise<void> => {
  const settled = new Promise<void>((resolve) => {
    const unsubscribe = session.subscribe((event) => {
      if (event.type !== 'agent_settled') return;
      unsubscribe();
      resolve();
    });
  });
  await session.prompt(text);
  await settled;
};

const toolsFor = (sessionId: string): Map<string, ToolDefinition> => {
  const tools = new Map<string, ToolDefinition>();
  // SAFETY: registerTools only calls registerTool on the extension API.
  const recorder = Object.assign({} as ExtensionAPI, {
    registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); },
  });
  const directory = knownSessions.get(sessionId)?.directory ?? projectDir;
  subagents.registerTools(recorder, sessionId, directory);
  subsessions.registerTools(recorder, sessionId, directory);
  return tools;
};

const runTool = async (
  tools: Map<string, ToolDefinition>,
  name: string,
  args: Record<string, string | number | boolean>,
  toolCallId = 'call-1',
): Promise<{ content: Array<{ type: string; text?: string }>; details: unknown; isError?: boolean }> => {
  const tool = tools.get(name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  const session = sessions.get('parent-session');
  if (!session) throw new Error('The parent session was not created');
  const ctx = {
    sessionManager: session.sessionManager,
    hasPendingMessages: () => pendingMessages,
  };
  // SAFETY: the tool only reads the session manager and pending-message state from its execution context.
  return tool.execute(toolCallId, args, undefined, undefined, ctx as never) as never;
};

const toolResult = (toolCallId: string, details: JsonValue): ToolResultMessage => ({
  role: 'toolResult',
  toolCallId,
  toolName: START_SESSION_TOOL,
  content: [{ type: 'text', text: 'offer answer' }],
  details,
  isError: false,
  timestamp: Date.now(),
});

const waitFor = async (predicate: () => boolean, timeoutMs = 5_000): Promise<void> => {
  await vi.waitFor(() => {
    if (!predicate()) throw new Error('The condition did not become true yet');
  }, { timeout: timeoutMs, interval: 10 });
};

describe('subsessions extension', () => {
  test('start_session creates a subsession without role or tool ceiling, and reopening historical or detached subsessions stays unrestricted', async () => {
    const parent = await openParent();
    provider.modelReplies.set('parent', [{ text: 'parent continues' }]);
    const result = await runTool(toolsFor(parent.sessionId), START_SESSION_TOOL, {
      title: 'Plan the change',
      prompt: 'Inspect the parser',
      background: BRIEF_CONTEXT,
    });
    expect(result.isError).toBeUndefined();
    const childSessionId = isRecord(result.details) && isString(result.details.childSessionId)
      ? result.details.childSessionId
      : '';
    expect(childSessionId).toBeTruthy();
    await waitFor(() => (entries.get(childSessionId ?? '')?.lastSettlement ?? null) !== null);

    const child = copyOnDisk(childSessionId ?? '');
    if (!child) throw new Error('The subsession file was not written');
    expect(child.getBranch().some((entry) => entry.type === 'custom' && entry.customType === 'pialo:delegation-config')).toBe(false);
    expect(child.getBranch().some((entry) => entry.type === 'custom' && entry.customType === SESSION_LINEAGE_ENTRY_TYPE)).toBe(true);

    const childSession = sessions.get(childSessionId ?? '');
    expect(childSession?.getActiveToolNames()).toContain('write');

    const manager = SessionManager.create(projectDir, undefined, { id: 'historical-child' });
    manager.appendMessage({ role: 'user', content: 'Task: inspect', timestamp: 1 });
    manager.appendCustomEntry('pialo:delegation-config', {
      version: 1,
      config: {
        role: { source: 'builtin', scope: 'builtin', file: null, name: 'Explore', description: 'Read only', prompt: '', version: null, effective: true },
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        toolCeiling: { kind: 'readOnly', allowed: ['read', 'grep', 'find', 'ls'] },
      },
    });
    appendSessionLineage(manager, { kind: 'subsession', parentSessionId: 'parent-session' });
    const reopened = SessionManager.open(manager.getSessionFile() ?? '');
    expect(hasAnySessionLineageHistory(reopened)).toBe(true);
  });

  test('subsession does not register start_session, and respects builtin:subagents independently', async () => {
    await openParent();
    const parentTools = toolsFor('parent-session');
    expect(parentTools.has(START_SESSION_TOOL)).toBe(true);
    expect(parentTools.has('Agent')).toBe(true);

    trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, false);
    const withoutSubagents = toolsFor('parent-session');
    expect(withoutSubagents.has('Agent')).toBe(false);
    expect(withoutSubagents.has(START_SESSION_TOOL)).toBe(true);
    trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, true);

    const child = await createSession({
      id: 'child-session',
      directory: projectDir,
      lineage: { kind: 'subsession', parentSessionId: 'parent-session' },
    });
    expect(child.lineage).toBeDefined();
    const childTools = toolsFor('child-session');
    expect(childTools.has(START_SESSION_TOOL)).toBe(false);
    expect(childTools.has('Agent')).toBe(true);
  });

  test('subagent.promote strips pialo:delegation-config before persisting and requires both plugins enabled', async () => {
    const parent = await openParent();
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { task: 'inspect the fixture' } }] },
      { text: 'parent continues' },
    );
    await promptTurn(parent, 'delegate');
    const [record] = subagents.list(parent.sessionId);
    if (!record) throw new Error('The subagent was not recorded');
    await waitFor(() => subagents.list(parent.sessionId)[0]?.status === 'completed');

    const promote = () => subsessions.promoteSubagent({
      ownerSessionId: parent.sessionId,
      ownerDirectory: projectDir,
      childSessionId: record.childSessionId,
    });
    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, false);
    await expect(promote()).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, true);
    trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, false);
    await expect(promote()).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, true);

    const promoted = await promote();
    const copy = copyOnDisk(promoted.sessionId);
    expect(copy?.getBranch().some((entry) => entry.type === 'custom' && entry.customType === 'pialo:delegation-config')).toBe(false);
    expect(copy?.getBranch().some((entry) => entry.type === 'custom' && entry.customType === SESSION_LINEAGE_ENTRY_TYPE)).toBe(true);
    expect(promoted.lineage?.startedBy).toBe('promoted');
    const promotedBranch = copy?.getBranch() ?? [];
    const boundaryIndex = promotedBranch.findIndex((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE);
    const lineageIndex = promotedBranch.findLastIndex((entry) => entry.type === 'custom' && entry.customType === SESSION_LINEAGE_ENTRY_TYPE);
    expect(boundaryIndex).toBeGreaterThan(0);
    expect(boundaryIndex).toBeLessThan(lineageIndex);

    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, false);
    await expect(promote()).resolves.toMatchObject({ sessionId: promoted.sessionId });
    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, true);
    trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, false);
    await expect(promote()).resolves.toMatchObject({ sessionId: promoted.sessionId });
    trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, true);
  });

  test('subagent.promote remaps compaction, context_edit, and label entries and marks startedBy promoted', async () => {
    const parent = await openParent();
    const child = SessionManager.create(projectDir, path.join(root, 'subagents', parent.sessionId), { id: 'rich-child' });
    const msgId = child.appendMessage({ role: 'user', content: 'Task: inspect', timestamp: 1 });
    child.appendMessage({
      role: 'assistant',
      timestamp: 2,
      api: 'openai-completions',
      provider: 'fixture',
      model: 'parent',
      stopReason: 'stop',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      content: [{ type: 'text', text: 'Done' }],
    });
    child.appendCompaction('Compacted summary', msgId, 42);
    child.appendContextEdit(msgId, { content: 'Edited task' });
    child.appendLabelChange(msgId, 'checkpoint');

    const promoted = await subsessions.promoteSubagent({
      ownerSessionId: parent.sessionId,
      ownerDirectory: projectDir,
      childSessionId: 'rich-child',
    });
    expect(promoted.lineage?.startedBy).toBe('promoted');
    const copy = copyOnDisk(promoted.sessionId);
    const branch = copy?.getBranch() ?? [];
    const copiedUser = branch.find((entry) => entry.type === 'message' && entry.message.role === 'user');
    const compaction = branch.find((entry) => entry.type === 'compaction');
    const edit = branch.find((entry) => entry.type === 'context_edit');
    const label = branch.find((entry) => entry.type === 'label');
    if (!copiedUser || compaction?.type !== 'compaction' || edit?.type !== 'context_edit' || label?.type !== 'label') {
      throw new Error('Expected copied compaction, context_edit, and label entries');
    }
    expect(copiedUser.id).not.toBe(msgId);
    expect(compaction.firstKeptEntryId).toBe(copiedUser.id);
    expect(edit.targetId).toBe(copiedUser.id);
    expect(label.targetId).toBe(copiedUser.id);
  });

  test('each builtin plugin switch combination controls Agent, start_session and promotion', async () => {
    await openParent();
    const switchPlugins = (subagentsOn: boolean, subsessionsOn: boolean): void => {
      trust.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'global', null, subagentsOn);
      trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, subsessionsOn);
    };
    const promote = () => subsessions.promoteSubagent({
      ownerSessionId: 'parent-session',
      ownerDirectory: projectDir,
      childSessionId: 'missing-child',
    });
    const matrix = [
      { subagents: true, subsessions: true, agent: true, start: true },
      { subagents: true, subsessions: false, agent: true, start: false },
      { subagents: false, subsessions: true, agent: false, start: true },
      { subagents: false, subsessions: false, agent: false, start: false },
    ];
    for (const item of matrix) {
      switchPlugins(item.subagents, item.subsessions);
      const tools = toolsFor('parent-session');
      expect(tools.has('Agent')).toBe(item.agent);
      expect(tools.has(START_SESSION_TOOL)).toBe(item.start);
      if (item.subagents && item.subsessions) {
        await expect(promote()).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
      } else {
        await expect(promote()).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      }
    }
  });

  test('records a settled subsession turn as a persistent note instead of a completion event', async () => {
    const parent = await openParent();
    provider.modelReplies.set('parent', [{ text: 'parent continues' }]);
    const result = await runTool(toolsFor(parent.sessionId), START_SESSION_TOOL, {
      title: 'Plan the change',
      prompt: 'Inspect the parser',
      background: BRIEF_CONTEXT,
    });
    const childSessionId = isRecord(result.details) && isString(result.details.childSessionId)
      ? result.details.childSessionId
      : '';
    await waitFor(() => (entries.get(childSessionId)?.lastSettlement ?? null) !== null);
    expect(operations.acceptedOperationOf(childSessionId)).not.toBeNull();

    await subsessions.onSessionSettled(childSessionId);
    // SAFETY: the dispatch store writes this document shape and the test reads only these fields.
    const stored = JSON.parse(fs.readFileSync(path.join(root, 'subsession-dispatch.json'), 'utf8')) as {
      entries: Array<{ childSessionId: string; ownership: string; pendingDelivery?: { deliveryId: string } }>;
    };
    const tracked = stored.entries.find((entry) => entry.childSessionId === childSessionId);
    expect(tracked).toBeDefined();
    expect(tracked?.ownership).toBe('collaborative');
    expect(tracked?.pendingDelivery).toBeUndefined();
  });

  test('context=fork skips session_info, omits the hidden fork boundary, and cuts a fresh worktree when the parent is a linked worktree', async () => {
    projectDir = await linkedWorktreeRepository();
    const parent = await openParent();
    parent.sessionManager.appendSessionInfo('Parent title');
    provider.modelReplies.set('parent', [{ text: 'parent seed reply' }]);
    await promptTurn(parent, 'parent seed question');
    provider.modelReplies.set('parent', [
      {
        toolCalls: [{
          name: START_SESSION_TOOL,
          args: {
            title: 'Child title',
            prompt: 'Forked task',
            context: 'fork',
          },
        }],
      },
      { text: 'parent continues' },
    ]);
    await promptTurn(parent, 'start the forked child');

    const child = childSummaryOf();
    expect(child.directory).not.toBe(projectDir);
    expect(child.lineage?.worktreeBranch).toBeDefined();
    expect(child.lineage?.sharedCheckout).toBeUndefined();
    const copy = copyOnDisk(child.sessionId);
    if (!copy) throw new Error('The forked session file was not written');
    expect(copy.getSessionName()).toBe('Child title');
    const branchText = JSON.stringify(copy.getBranch());
    expect(branchText).not.toContain('Parent title');
    expect(branchText).not.toContain('pialo:subagent-fork');
    expect(branchText).toContain('parent seed question');
    expect(branchText).toContain('start the forked child');
    expect(branchText).toContain('Task (from the session that started this one):\\n\\nForked task');
    expect(branchText).not.toContain('Background:');
    const branch = copy.getBranch();
    const boundaryIndex = branch.findIndex((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE);
    const lastToolResult = branch.findLastIndex((entry) => entry.type === 'message' && entry.message.role === 'toolResult');
    expect(boundaryIndex).toBeGreaterThan(lastToolResult);
    expect(branch[boundaryIndex]).toMatchObject({ data: { version: 1, anchorId: expect.any(String) } });
  });

  test('context=fork from a plain checkout shares the directory and marks sharedCheckout', async () => {
    const parent = await openParent();
    provider.modelReplies.set('parent', [
      {
        toolCalls: [{
          name: START_SESSION_TOOL,
          args: {
            title: 'Forked here',
            prompt: 'Forked task',
            context: 'fork',
          },
        }],
      },
      { text: 'parent continues' },
    ]);
    await promptTurn(parent, 'start the forked child');

    const child = childSummaryOf();
    expect(child.directory).toBe(projectDir);
    expect(child.lineage?.sharedCheckout).toBe(true);
    const copy = copyOnDisk(child.sessionId);
    if (!copy) throw new Error('The forked session file was not written');
    const branchText = JSON.stringify(copy.getBranch());
    expect(branchText).toContain('start the forked child');
    expect(branchText).toContain('Task (from the session that started this one):\\n\\nForked task');
  });


  test('starts an own_initiative proposal once, notes the parent without waking, and blocks dismiss_task afterwards', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const proposed = await runTool(tools, START_SESSION_TOOL, {
      initiation: 'own_initiative',
      title: 'Follow up',
      prompt: 'Fix the flaky test',
      background: BRIEF_CONTEXT,
    }, 'call-proposal');
    expect(proposed.isError).toBeUndefined();
    const proposalId = isRecord(proposed.details) && isString(proposed.details.proposalId)
      ? proposed.details.proposalId
      : '';
    expect(proposalId).toMatch(/^task_[a-f0-9]{8,}$/);
    expect((await subsessions.listProposals('parent-session')).map((proposal) => proposal.proposalId)).toContain(proposalId);
    expect(knownSessions.has(proposalId)).toBe(false);

    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, false);
    await expect(subsessions.startProposal({ parentSessionId: 'parent-session', proposalId }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, true);

    const started = await subsessions.startProposal({ parentSessionId: 'parent-session', proposalId });
    const childSessionId = started.sessionId;
    expect(childSessionId).toBeTruthy();
    expect(hostNotes).toHaveLength(1);
    expect(hostNotes[0]?.sessionId).toBe('parent-session');
    expect(hostNotes[0]?.content).toContain('<system-reminder>');
    expect(hostNotes[0]?.content).toContain(childSessionId);
    expect(knownSessions.get(childSessionId)?.lineage?.startedBy).toBe('own_initiative');

    const startedAgain = await runTool(tools, START_SESSION_TOOL, { proposal_id: proposalId }, 'call-start-again');
    expect(isRecord(startedAgain.details) ? startedAgain.details.childSessionId : undefined).toBe(childSessionId);
    expect(hostNotes).toHaveLength(1);

    const dismissed = await runTool(tools, DISMISS_TASK_TOOL, { task_id: proposalId }, 'call-dismiss');
    expect(dismissed.isError).toBe(true);
  });

  test('normalizes and deduplicates session short name within family and preserves fields through ws-schemas', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const first = await runTool(tools, START_SESSION_TOOL, {
      title: 'First review',
      prompt: 'Review the parser',
      background: BRIEF_CONTEXT,
      name: 'Review Bot!',
    }, 'call-a');
    const second = await runTool(tools, START_SESSION_TOOL, {
      title: 'Second review',
      prompt: 'Review the writer',
      background: BRIEF_CONTEXT,
      name: 'review-bot',
    }, 'call-b');
    const firstId = isRecord(first.details) && isString(first.details.childSessionId) ? first.details.childSessionId : '';
    const secondId = isRecord(second.details) && isString(second.details.childSessionId) ? second.details.childSessionId : '';
    const firstSummary = knownSessions.get(firstId);
    const secondSummary = knownSessions.get(secondId);
    expect(firstSummary?.lineage).toMatchObject({
      name: 'review-bot',
      sharedCheckout: true,
      startedBy: 'user_asked',
    });
    expect(secondSummary?.lineage?.name).toBe('review-bot-2');
  });

  test('offer commits details before returning so the accepted answer persists without waiting', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const mailbox = toolResponses.forSession('parent-session');
    const waiting = runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'New work' }, 'offer-1');
    await waitFor(() => mailbox.phaseOf('offer-1') === 'waiting');
    const accepted = mailbox.accept('offer-1', { choice: 'new_session' });
    expect(accepted.handled).toBe(true);
    const result = await waiting;
    expect(result.isError).toBeUndefined();
    const proposalId = isRecord(result.details) && isString(result.details.proposalId) ? result.details.proposalId : '';
    const childSessionId = isRecord(result.details) && isString(result.details.childSessionId) ? result.details.childSessionId : '';
    expect(proposalId).toMatch(/^task_[a-f0-9]{8,}$/);
    expect(childSessionId).toBeTruthy();
    expect(operations.briefOwedOf(childSessionId)).toBe(true);
    expect(operations.pendingTaskOf(childSessionId)).toBeUndefined();
    if (!accepted.persisted) throw new Error('The accepted answer has no persistence barrier');
    // SAFETY: the tool result carries the same JSON details the tool returned to the turn.
    mailbox.persistTurn([toolResult('offer-1', result.details as JsonValue)]);
    await accepted.persisted;

    const brief = await runTool(tools, START_SESSION_TOOL, {
      proposal_id: proposalId,
      prompt: 'Write the fix',
      background: BRIEF_CONTEXT,
    }, 'offer-2');
    expect(brief.isError).toBeUndefined();
    await waitFor(() => operations.acceptedOperationOf(childSessionId) !== null);
    expect(operations.briefOwedOf(childSessionId)).toBe(false);
  });

  test('offer closes without a session when input is queued, superseded, muted, or answered here', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const mailbox = toolResponses.forSession('parent-session');
    const sessionsBefore = knownSessions.size;

    pendingMessages = true;
    const queued = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Queued work' }, 'offer-queued');
    expect(isRecord(queued.details) ? queued.details.offer : undefined).toBe('ack');
    pendingMessages = false;
    expect(knownSessions.size).toBe(sessionsBefore);

    const acking = runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Acked work' }, 'offer-ack');
    await waitFor(() => mailbox.phaseOf('offer-ack') === 'waiting');
    mailbox.supersede();
    const acked = await acking;
    expect(isRecord(acked.details) ? acked.details.offer : undefined).toBe('ack');
    expect(knownSessions.size).toBe(sessionsBefore);

    const hereWaiting = runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Here work' }, 'offer-here');
    await waitFor(() => mailbox.phaseOf('offer-here') === 'waiting');
    mailbox.accept('offer-here', { choice: 'do_here' });
    const here = await hereWaiting;
    expect(isRecord(here.details) ? here.details.offer : undefined).toBe('here');
    expect(knownSessions.size).toBe(sessionsBefore);

    subsessions.muteOffers('parent-session');
    const muted = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Muted work' }, 'offer-muted');
    expect(isRecord(muted.details) ? muted.details.offer : undefined).toBe('muted');
    expect(knownSessions.size).toBe(sessionsBefore);
  });

  test('subsessionNewTaskPrompt=new_session auto-accepts up to 10 offers per user message then falls back to a card', async () => {
    await openParent();
    newTaskPrompt = 'new_session';
    const tools = toolsFor('parent-session');
    const mailbox = toolResponses.forSession('parent-session');
    pendingMessages = true;
    const queued = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Queued auto' }, 'auto-queued');
    expect(isRecord(queued.details) ? queued.details.offer : undefined).toBe('ack');
    pendingMessages = false;
    for (let index = 0; index < 10; index += 1) {
      const auto = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: `Auto ${index}` }, `auto-${index}`);
      expect(isRecord(auto.details) ? auto.details.offer : undefined).toBe('new_session');
    }
    const waiting = runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Eleventh' }, 'auto-10');
    await waitFor(() => mailbox.phaseOf('auto-10') === 'waiting');
    mailbox.supersede();
    const fallback = await waiting;
    expect(isRecord(fallback.details) ? fallback.details.offer : undefined).toBe('ack');
  });

  test('briefOwed surfaces as SessionSummary.briefOwed=true without pendingTask and clears on a direct user prompt', async () => {
    await openParent();
    newTaskPrompt = 'new_session';
    const shell = await runTool(toolsFor('parent-session'), START_SESSION_TOOL, { initiation: 'offer', title: 'Owes brief' }, 'brief-shell');
    const childSessionId = isRecord(shell.details) && isString(shell.details.childSessionId) ? shell.details.childSessionId : '';
    expect(operations.briefOwedOf(childSessionId)).toBe(true);
    const summary: SessionSummary = {
      sessionId: childSessionId,
      directory: projectDir,
      title: 'Owes brief',
      model: null,
      thinkingLevel: 'off',
      isStreaming: false,
      messageCount: 0,
      updatedAt: Date.now(),
      live: true,
      lineage: { kind: 'subsession', parentSessionId: 'parent-session' },
    };
    const stamped = await stampOpenedSession(
      summary,
      () => undefined,
      async () => ({ ok: true, archivedAtById: new Map() }),
      () => undefined,
      undefined,
      () => true,
    );
    expect(stamped.briefOwed).toBe(true);
    expect(stamped.pendingTask).toBeUndefined();
    subsessions.clearPendingTask(childSessionId);
    await waitFor(() => !operations.briefOwedOf(childSessionId));
    await expect(operations.markFirstSettled(childSessionId, 'completed')).resolves.toBeUndefined();
  });

  test('rejects fresh start_session when background is under 80 chars or the brief exceeds 32000 chars', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const short = await runTool(tools, START_SESSION_TOOL, { title: 'Short', prompt: 'Do it', background: 'short' });
    expect(short.isError).toBe(true);
    const long = await runTool(tools, START_SESSION_TOOL, {
      title: 'Long',
      prompt: 'p'.repeat(100),
      background: 'b'.repeat(32_000),
    });
    expect(long.isError).toBe(true);
  });

  test('start_session is not an interactive tool so a cold reopen never shows a dangling question', () => {
    const host = createExtensionsHost({ toolResponses: createToolResponseRegistry() });
    expect(host.interactiveToolNames().has(START_SESSION_TOOL)).toBe(false);
  });

  test('injects the starting-sessions prompt with family tools and without reference names', () => {
    const prompt = startingSessionsPrompt(true);
    expect(prompt).toContain('## Starting other sessions');
    expect(prompt).toContain('start_session');
    expect(prompt).toContain('dismiss_task');
    expect(prompt).toContain('session_send');
    expect(prompt).toContain('session_read');
    expect(prompt).toContain('session_list');
    expect(prompt).toContain('hand_off_to_session');
    expect(prompt).not.toMatch(/claude/i);
    expect(startingSessionsPrompt(false)).not.toContain('or in a subagent');
  });

  test('keeps the subsession system prompt static for both checkout modes', () => {
    const worktree = subsessionSystemPrompt(false);
    const shared = subsessionSystemPrompt(true);
    expect(worktree).toContain('## You are a session started from another session');
    expect(worktree).toContain('commit your work on this branch');
    expect(shared).toContain('You share this folder with other sessions');
    expect(shared).not.toContain('commit your work on this branch');
    expect(worktree).not.toMatch(/claude/i);
  });

  test('hand_off_to_session forks parent snapshot (without overwriting title), writes startedBy=hand_off, and delivers remaining_plan', async () => {
    const parent = await openParent();
    parent.sessionManager.appendSessionInfo('Parent title');
    provider.modelReplies.set('parent', [{ text: 'parent seed reply' }]);
    await promptTurn(parent, 'parent seed question');

    const result = await runTool(toolsFor('parent-session'), HAND_OFF_TO_SESSION_TOOL, {
      title: 'Handed off child',
      remaining_plan: 'Finish the migration and run the checks.',
    }, 'call-hand-off');

    expect(result.isError).toBeUndefined();
    const child = childSummaryOf();
    expect(child.title).toBe('Handed off child');
    expect(child.lineage?.startedBy).toBe('hand_off');
    expect(child.lineage?.name).toBeDefined();
    expect(child.directory).toBe(projectDir);
    const copy = copyOnDisk(child.sessionId);
    if (!copy) throw new Error('The handed-off session file was not written');
    expect(copy.getSessionName()).toBe('Handed off child');
    const branchText = JSON.stringify(copy.getBranch());
    expect(branchText).toContain('parent seed question');
    expect(branchText).not.toContain('Parent title');
    expect(branchText).toContain('Continue the task you were in the middle of');
    expect(branchText).toContain('Remaining plan:\\nFinish the migration and run the checks.');
    const text = result.content.flatMap((block) => (block.text === undefined ? [] : [block.text])).join('\n');
    expect(text).toContain(child.sessionId);
    expect(text).toContain('answer the user');
  });

  test('hand_off_to_session from a linked worktree cuts new worktree from parent tip and leaves uncommitted edits on parent', async () => {
    projectDir = await linkedWorktreeRepository();
    await openParent();
    fs.writeFileSync(path.join(projectDir, 'README.md'), 'uncommitted parent edit\n');
    const parentHead = (await simpleGit(projectDir).raw(['rev-parse', 'HEAD'])).trim();

    const result = await runTool(toolsFor('parent-session'), HAND_OFF_TO_SESSION_TOOL, {
      title: 'Worktree hand off',
      remaining_plan: 'Keep editing the README.',
    }, 'call-hand-off-worktree');

    expect(result.isError).toBeUndefined();
    const child = childSummaryOf();
    expect(child.directory).not.toBe(projectDir);
    expect(child.lineage?.worktreeBranch).toBeDefined();
    expect(child.lineage?.sharedCheckout).toBeUndefined();
    const childHead = (await simpleGit(child.directory).raw(['rev-parse', 'HEAD'])).trim();
    expect(childHead).toBe(parentHead);
    expect(fs.readFileSync(path.join(child.directory, 'README.md'), 'utf8')).toBe('base\n');
    expect(fs.readFileSync(path.join(projectDir, 'README.md'), 'utf8')).toBe('uncommitted parent edit\n');
    expect((await simpleGit(projectDir).raw(['status', '--porcelain'])).trim()).toContain('README.md');
  });

  test('offer brief can fork the parent conversation after the shell already exists', async () => {
    await openParent();
    newTaskPrompt = 'new_session';
    const tools = toolsFor('parent-session');
    const shell = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Forked brief' }, 'offer-fork-1');
    const proposalId = isRecord(shell.details) && isString(shell.details.proposalId) ? shell.details.proposalId : '';
    const childSessionId = isRecord(shell.details) && isString(shell.details.childSessionId) ? shell.details.childSessionId : '';
    const brief = await runTool(tools, START_SESSION_TOOL, {
      proposal_id: proposalId,
      prompt: 'Do the forked work',
      context: 'fork',
    }, 'offer-fork-2');
    expect(brief.isError, brief.content[0]?.text).toBeUndefined();
    const copy = copyOnDisk(childSessionId);
    if (!copy) throw new Error('The forked shell file was not written');
    const branchText = JSON.stringify(copy.getBranch());
    expect(branchText).toContain('Start the work');
    expect(branchText).toContain('Task (from the session that started this one):\\n\\nDo the forked work');
    expect(branchText).not.toContain('Background:');
  });

  test('refuses user_asked on an automated turn and keeps offers off', async () => {
    const parent = await openParent();
    parent.sessionManager.appendCustomMessageEntry('subagent-completion', 'done', false);
    const tools = toolsFor('parent-session');
    const refused = await runTool(tools, START_SESSION_TOOL, {
      title: 'Automated',
      prompt: 'Do it',
      background: BRIEF_CONTEXT,
    });
    expect(refused.isError).toBe(true);
    const offer = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Automated offer' }, 'auto-offer');
    expect(isRecord(offer.details) ? offer.details.offer : undefined).toBe('muted');
  });

  test('treats a user turn as user driven across bookkeeping entries', async () => {
    const parent = await openParent();
    parent.sessionManager.appendSessionInfo('Renamed parent');
    const started = await runTool(toolsFor('parent-session'), START_SESSION_TOOL, {
      title: 'Still allowed',
      prompt: 'Do the work',
      background: BRIEF_CONTEXT,
    });
    expect(started.isError).toBeUndefined();
  });

  test('releases a proposal claim when the session cannot be created', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const proposed = await runTool(tools, START_SESSION_TOOL, {
      initiation: 'own_initiative',
      title: 'Retry me',
      prompt: 'Do the retry',
      background: BRIEF_CONTEXT,
    }, 'call-retry-proposal');
    const proposalId = isRecord(proposed.details) && isString(proposed.details.proposalId)
      ? proposed.details.proposalId
      : '';
    failChildCreateOnce = true;
    await expect(subsessions.startProposal({ parentSessionId: 'parent-session', proposalId }))
      .rejects.toThrow('child create failed');
    const released = (await subsessions.listProposals('parent-session')).find((candidate) => candidate.proposalId === proposalId);
    expect(released?.status).toBe('pending');
    const started = await subsessions.startProposal({ parentSessionId: 'parent-session', proposalId });
    expect(started.lineage?.startedBy).toBe('own_initiative');
    expect(hostNotes).toHaveLength(1);
  });

  test('allows user_asked and offers when non-waking custom_message asides are attached to a user turn', async () => {
    const parent = await openParent();
    parent.sessionManager.appendCustomMessageEntry('subsession-proposal-started', 'started note', false);
    parent.sessionManager.appendCustomMessageEntry('skill-hint', 'skill note', false);
    const tools = toolsFor('parent-session');
    const started = await runTool(tools, START_SESSION_TOOL, {
      title: 'User asked after aside',
      prompt: 'Do the work',
      background: BRIEF_CONTEXT,
    }, 'call-after-aside');
    expect(started.isError).toBeUndefined();

    newTaskPrompt = 'here';
    const offer = await runTool(tools, START_SESSION_TOOL, { initiation: 'offer', title: 'Offer after aside' }, 'offer-after-aside');
    expect(isRecord(offer.details) ? offer.details.offer : undefined).toBe('here');

    replies.push(
      { toolCalls: [{ name: START_SESSION_TOOL, args: { title: 'Live user turn with aside', prompt: 'Run work', background: BRIEF_CONTEXT } }] },
      { text: 'started child' },
    );
    await promptTurn(parent, 'aside-marker please start a session');
    expect(JSON.stringify(parent.sessionManager.getBranch())).not.toContain('On an automated wake turn');
  });

  test('rejects use_worktree with fork on own_initiative and enforces 32000-char limit on fork prompts', async () => {
    await openParent();
    const tools = toolsFor('parent-session');
    const badProposal = await runTool(tools, START_SESSION_TOOL, {
      initiation: 'own_initiative',
      title: 'Bad fork proposal',
      prompt: 'Inspect',
      context: 'fork',
      use_worktree: false,
    }, 'call-bad-fork-prop');
    expect(badProposal.isError).toBe(true);

    const longFork = await runTool(tools, START_SESSION_TOOL, {
      title: 'Too long fork',
      prompt: 'p'.repeat(32_001),
      context: 'fork',
    }, 'call-long-fork');
    expect(longFork.isError).toBe(true);
  });

  test('resets per-turn proposal quota across wake turns and broadcasts proposal updates without false user-click notes', async () => {
    const parent = await openParent();
    const tools = toolsFor('parent-session');
    const proposalIds: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const createdProposal = await runTool(tools, START_SESSION_TOOL, {
        initiation: 'own_initiative',
        title: `Proposal ${index}`,
        prompt: `Do task ${index}`,
        background: BRIEF_CONTEXT,
      }, `call-prop-${index}`);
      expect(createdProposal.isError).toBeUndefined();
      const id = isRecord(createdProposal.details) && isString(createdProposal.details.proposalId) ? createdProposal.details.proposalId : '';
      proposalIds.push(id);
    }
    expect(publishedProposals).toHaveLength(3);

    parent.sessionManager.appendCustomMessageEntry('subagent-completion', 'child settled', false);
    const wakeProposal = await runTool(tools, START_SESSION_TOOL, {
      initiation: 'own_initiative',
      title: 'Wake proposal',
      prompt: 'Follow up after wake',
      background: BRIEF_CONTEXT,
    }, 'call-prop-wake');
    expect(wakeProposal.isError).toBeUndefined();
    expect(publishedProposals).toHaveLength(4);

    const modelStarted = await runTool(tools, START_SESSION_TOOL, { proposal_id: proposalIds[0] ?? '' }, 'call-model-start');
    expect(modelStarted.isError).toBeUndefined();
    expect(hostNotes).toHaveLength(0);
    expect(publishedProposals).toHaveLength(5);

    const dismissed = await runTool(tools, DISMISS_TASK_TOOL, { task_id: proposalIds[1] ?? '' }, 'call-model-dismiss');
    expect(dismissed.isError).toBeUndefined();
    expect(publishedProposals).toHaveLength(6);

    await subsessions.startProposal({ parentSessionId: 'parent-session', proposalId: proposalIds[2] ?? '' });
    expect(hostNotes).toHaveLength(1);
    expect(publishedProposals).toHaveLength(7);
  });
});
