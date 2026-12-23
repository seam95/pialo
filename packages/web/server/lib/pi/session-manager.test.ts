import { z } from 'zod';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import { DefaultResourceLoader, ModelRuntime, SessionManager, type AgentSession, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { TranscriptMessage } from '@pialo/contracts';
import { isRecord, isString } from '../shared/object-guards.js';
import type {
  ResolvedDelegationConfig,
  SessionEventPayload,
  SessionStateRecord,
  SessionSummary,
  SessionTodoItem,
  SessionTodoScope,
  SessionTodosChangedPush,
} from '@pialo/contracts';

import { buildSessionSettings } from './settings-view.js';
import { createExtensionsHost } from './extensions-host.js';
import { createLineageWriter } from './delegation-wiring.js';
import {
  DELEGATION_CEILING_EXTENSION_NAME,
  DELEGATION_ROLE_INSTRUCTIONS_EXTENSION_NAME,
} from './extensions/delegation.js';
import { createDelegationExtension } from './extensions/delegation.js';
import { readDelegationConfig } from './delegation-config.js';
import { createDelegationSettingController } from './delegation-settings.js';
import { createImageStore } from './image-store.js';
import { createMcpConfigRuntime } from './mcp-config.js';
import { createMcpHost } from './mcp-host.js';
import { createCodemodeExtension } from './codemode-extension.js';
import { promptMessageParams } from './prompt-display.js';
import { createSessionDisk, discoverSessions } from './session-disk.js';
import { appendSessionLineage, lineageOfManager } from './session-lineage.js';
import { coldSessionManagerOpener } from './session-activity-collectors.js';
import {
  SUBSESSION_FORK_ENTRY_TYPE,
  SUBSESSION_FORK_TOOL_RESULT,
  captureSessionForkSnapshot,
} from './session-fork-snapshot.js';
import { createSessionDeletionRoutesFor } from './session-deletion-routes.js';
import { createSessionLifecycle, type PiSessionEntry } from './session-lifecycle.js';
import { createPiSessionManager } from './session-manager.js';
import type { SessionIdleReaperOptions } from './session-idle-reaper.js';
import type { SessionArchiveRead } from './session-summary-state.js';
import { liveTranscriptProjection } from './session-projection.js';
import { createSessionStateStore } from './session-state.js';
import { createSessionTodoService, type SessionTodoService } from './todos/store.js';
import { createSubagentImageFallback } from './subagent-image-fallback.js';
import { createToolResponseRegistry } from './tool-responses.js';
import { createWebUiRuntime } from './web-ui-context.js';
import { createVisualizationStateStore } from '../visualize/state-store.js';
import { createVisualizationStore } from '../visualize/store.js';
import type { PiRuntimeGeneration } from './runtime-generation.js';
import { deferred } from '../shared/deferred.js';
import { captureDeletionTranscript, createSessionDeletionJournal } from './session-deletion-journal.js';

let root = '';
let agentDir = '';
let projectDir = '';
let dataDir = '';
let trashDir = '';
let runtime: ModelRuntime;
let generation: PiRuntimeGeneration;

beforeAll(async () => {
  process.env.PI_OFFLINE = '1';
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-manager-runtime-'));
  agentDir = path.join(base, 'agent');
  process.env.PI_CODING_AGENT_DIR = agentDir;
  fs.mkdirSync(agentDir, { recursive: true });
  runtime = await ModelRuntime.create({ allowModelNetwork: false, modelsPath: null });
  generation = {
    id: 1,
    runtime,
    providerIds: new Set(runtime.getProviders().map((provider) => provider.id)),
  };
});

afterAll(() => {
  delete process.env.PI_OFFLINE;
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(path.dirname(agentDir), { recursive: true, force: true });
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-manager-'));
  projectDir = path.join(root, 'project');
  dataDir = path.join(root, 'data');
  trashDir = path.join(root, 'trash');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(trashDir, { recursive: true });
  fs.rmSync(path.join(agentDir, 'settings.json'), { force: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

type ArchiveStub = { read: SessionArchiveRead };

function harness(
  generationOverride?: typeof generation,
  options: {
    imageCacheLimitChars?: number;
    subagentImageFallback?: boolean;
    onSessionDeleted?: (sessionId: string) => void | Promise<void>;
    onSessionDisposed?: (sessionId: string, entry?: PiSessionEntry) => void | Promise<void>;
    onUserInputQueued?: (sessionId: string) => void;
    onSessionShutdown?: () => Promise<void>;
    projectTrusted?: boolean;
    sessionTodos?: boolean;
    delegationEnabled?: () => boolean;
    claimFirstInput?: () => Promise<void>;
    inputExtension?: (pi: ExtensionAPI) => void;
    stubAssistantReply?: AssistantMessage['content'];
    idleReaper?: SessionIdleReaperOptions;
    isSessionProtected?: (sessionId: string) => boolean;
    resourceLoaders?: DefaultResourceLoader[];
    readBriefOwed?: (sessionId: string) => boolean;
    onAfterSessionSettled?: (sessionId: string, info: { aborted: boolean }) => void;
    shouldEndTurn?: (sessionId: string) => boolean;
  } = {},
) {
  const lifecycle = createSessionLifecycle(createSessionDeletionJournal(dataDir));
  const archive: ArchiveStub = { read: { ok: true, archivedAtById: new Map() } };
  const events: SessionEventPayload[] = [];
  const records: SessionStateRecord[] = [];
  const created: SessionSummary[] = [];
  const deleted: Array<{ sessionId: string; directory: string }> = [];
  const trashed: string[] = [];
  const override = generationOverride ?? generation;
  const reply = options.stubAssistantReply;
  // SAFETY: the stub copies the real runtime and only replaces the model stream.
  const effectiveGeneration: PiRuntimeGeneration = reply === undefined ? override : {
    ...override,
    runtime: Object.assign(Object.create(override.runtime) as typeof override.runtime, {
      streamSimple: (model: NonNullable<AgentSession['model']>) => streamTurn(assistantMessage(model, reply, 'stop'), 'stop'),
    }),
  };
  const stateStore = createSessionStateStore({
    dataDir,
    publish: (record) => records.push(record),
  });
  stateStore.initialize();
  const disk = createSessionDisk({
    validateDirectoryPath: async (candidate) => {
      try {
        const stats = await fs.promises.stat(candidate);
        if (!stats.isDirectory()) return { ok: false, error: 'Not a directory' };
        return { ok: true, directory: await fs.promises.realpath(candidate) };
      } catch {
        return { ok: false, error: 'Directory not found' };
      }
    },
    buildSettings: buildSessionSettings,
    getGeneration: async () => effectiveGeneration,
    lifecycle,
    readState: (sessionId) => stateStore.get(sessionId)?.state,
    readProjectId: (sessionId) => stateStore.get(sessionId)?.projectId,
    readBriefOwed: (sessionId) => options.readBriefOwed?.(sessionId) ?? false,
    readArchivedSessions: async () => archive.read,
  });
  const images = createImageStore(
    options.imageCacheLimitChars === undefined ? {} : { cacheLimitChars: options.imageCacheLimitChars },
  );
  const toolResponses = createToolResponseRegistry();
  const webUiRuntime = createWebUiRuntime({
    publish: () => {},
    notifyState: () => {},
  });
  const trusted = options.projectTrusted === true;
  const mcpConfig = createMcpConfigRuntime({
    dataDir,
    agentDir,
    isProjectTrusted: () => trusted,
  });
  const mcpHost = createMcpHost({
    config: mcpConfig,
    agentDir,
    isProjectTrusted: () => trusted,
    toolCallDialog: () => undefined,
    publishStatus: () => {},
    publishLogin: () => {},
    getGeneration: async () => effectiveGeneration,
  });
  const extensionsOptions: Parameters<typeof createExtensionsHost>[0] = {
    toolResponses,
    additionalFactories: (sessionId, directory) => [
      ...mcpHost.factories(sessionId, directory),
      ...(options.delegationEnabled ? [createDelegationExtension({
        isEnabled: options.delegationEnabled,
        announceRoles: async () => ({ catalog: 'FIXTURE_DELEGATION_GUIDANCE', signature: {} }),
        registerTools: () => {},
      })] : []),
      ...(options.onSessionShutdown
        ? [{ name: 'test-shutdown', factory: (pi: ExtensionAPI) => { pi.on('session_shutdown', async () => { await options.onSessionShutdown?.(); }); } }]
        : []),
      ...(options.inputExtension ? [{ name: 'test-input', factory: options.inputExtension }] : []),
      createCodemodeExtension(),
    ],
  };
  if (options.delegationEnabled) {
    extensionsOptions.isDelegationEnabled = () => options.delegationEnabled?.() ?? true;
  }
  const host = createExtensionsHost(extensionsOptions);
  const extensions: typeof host = options.resourceLoaders ? {
    ...host,
    buildResourceLoader: async (...args: Parameters<typeof host.buildResourceLoader>) => {
      const loader = await host.buildResourceLoader(...args);
      options.resourceLoaders?.push(loader);
      return loader;
    },
  } : host;
  const visualizations = createVisualizationStore({ dataDir, sessions: disk });
  const visualizationStates = createVisualizationStateStore({ dataDir, publish: () => {}, canWriteSession: () => true });
  const visualizationForks = { ...visualizations, cloneStatesForFork: visualizationStates.cloneStatesForFork };
  const managerDependencies: Parameters<typeof createPiSessionManager>[0] = {
    lifecycle,
    disk,
    images,
    visualizations: visualizationForks,
    stateStore,
    generation: {
      getGeneration: async () => effectiveGeneration,
      settleCredentialWrites: async () => ({ settled: true, timedOut: false, failed: 0 }),
      refreshCatalogs: async () => ({ completed: true }),
      reset: () => {},
    },
    extensions,
    readStaticMcpTools: (directory) => mcpHost.cachedToolsFor(directory),
    toolResponses,
    webUiRuntime,
    titles: {
      claimFirstInput: options.claimFirstInput ?? (async () => {}),
      startFirstTurn: async () => {},
      afterSettled: async () => {},
      runManualRename: async (_sessionId, run) => { await run(); },
    },
    buildSettings: buildSessionSettings,
    isPiResourceTrusted: () => trusted,
    publishEvent: (payload) => events.push(payload),
    publishState: (record) => records.push(record),
    publishCreated: (summary) => created.push(summary),
    publishDeleted: (payload) => deleted.push(payload),
    trash: async (target) => {
      const destination = path.join(trashDir, path.basename(target));
      await fs.promises.rename(target, destination);
      trashed.push(destination);
    },
  };
  if (options.subagentImageFallback) {
    managerDependencies.subagentImageFallback = createSubagentImageFallback(dataDir);
  }
  if (options.onSessionDeleted) {
    managerDependencies.onSessionDeleted = async (sessionId) => { await options.onSessionDeleted?.(sessionId); };
  }
  if (options.onSessionDisposed) {
    managerDependencies.onSessionDisposed = async (sessionId, entry) => { await options.onSessionDisposed?.(sessionId, entry); };
  }
  if (options.onUserInputQueued) {
    managerDependencies.onUserInputQueued = options.onUserInputQueued;
  }
  if (options.onAfterSessionSettled) {
    managerDependencies.onAfterSessionSettled = options.onAfterSessionSettled;
  }
  if (options.idleReaper) {
    managerDependencies.idleReaper = options.idleReaper;
  }
  if (options.isSessionProtected) {
    managerDependencies.isSessionProtected = options.isSessionProtected;
  }
  if (options.shouldEndTurn) {
    managerDependencies.shouldEndTurn = options.shouldEndTurn;
  }
  const todoPushes: SessionTodosChangedPush[] = [];
  let todoService: SessionTodoService | undefined;
  if (options.sessionTodos) {
    todoService = createSessionTodoService({
      requireSession: async (scope: SessionTodoScope) => {
        const directory = await manager.directoryOf(scope.sessionId, scope.directory);
        if (directory === null) throw new Error(`SESSION_NOT_FOUND: Unknown session: ${scope.sessionId}`);
        return { sessionId: scope.sessionId, directory };
      },
      assertSessionAvailable: (scope: SessionTodoScope) => {
        if (lifecycle.isDeleted(scope.sessionId) || lifecycle.pendingDeletion(scope.sessionId)) {
          throw new Error(`SESSION_NOT_FOUND: Unknown session: ${scope.sessionId}`);
        }
      },
      readBranch: async (scope: SessionTodoScope) => {
        const active = lifecycle.get(scope.sessionId);
        if (active) return active.session.sessionManager.getBranch();
        const opened = await disk.openManager(scope.sessionId, scope.directory);
        return opened.manager.getBranch();
      },
      onChanged: (snapshot) => todoPushes.push(snapshot),
    });
    const todos = todoService;
    const previousDisposed = managerDependencies.onSessionDisposed;
    managerDependencies.onSessionDisposed = async (sessionId) => {
      await previousDisposed?.(sessionId);
      await todos.deleteSession(sessionId);
    };
    managerDependencies.onSessionDeleted = async (sessionId) => {
      await options.onSessionDeleted?.(sessionId);
      await todos.deleteSession(sessionId);
    };
  }
  const manager = createPiSessionManager(managerDependencies);
  images.setSource(manager.imageSource());
  return { manager, lifecycle, images, visualizations, events, records, created, deleted, trashed, stateStore, archive, todoService, todoPushes };
}

const authenticatedGeneration = (): PiRuntimeGeneration => {
  const stubRuntime: typeof generation.runtime = Object.assign(
    Object.create(generation.runtime),
    {
      hasConfiguredAuth: () => true,
      checkAuth: async () => 'test-key',
    },
  );
  return {
    id: generation.id,
    runtime: stubRuntime,
    providerIds: generation.providerIds,
  };
};

const assistantMessage = (
  model: NonNullable<AgentSession['model']>,
  content: AssistantMessage['content'],
  stopReason: 'stop' | 'toolUse',
): AssistantMessage => ({
  role: 'assistant',
  content,
  api: model.api,
  provider: model.provider,
  model: model.id,
  usage: {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason,
  timestamp: Date.now(),
});

const streamTurn = (
  message: AssistantMessage,
  stopReason: 'stop' | 'toolUse',
  gate?: Promise<void>,
) => {
  const stream = createAssistantMessageEventStream();
  void (async () => {
    if (gate) await gate;
    stream.push({ type: 'start', partial: message });
    stream.push({ type: 'done', reason: stopReason, message });
    stream.end(message);
  })();
  return stream;
};

const waitForSettled = (session: AgentSession): Promise<void> => new Promise((resolve) => {
  const unsubscribe = session.subscribe((event) => {
    if (event.type === 'agent_settled') {
      unsubscribe();
      resolve();
    }
  });
});

const firstCatalogModel = () => {
  for (const provider of generation.runtime.getProviders()) {
    const candidate = generation.runtime.getModels(provider.id)[0];
    if (candidate) return candidate;
  }
  throw new Error('expected at least one catalog model');
};


const sessionTodos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

const appendTodoWrite = (file: SessionManager, list: readonly SessionTodoItem[], callId = 'call-1'): void => {
  // SAFETY: SessionManager.appendMessage accepts the Pi message union, and these fixtures supply every field it reads.
  file.appendMessage({
    role: 'assistant',
    content: [{ type: 'toolCall', id: callId, name: 'TodoWrite', arguments: { todos: list } }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'test',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    stopReason: 'toolUse',
  } as never);
  file.appendMessage({
    role: 'toolResult',
    toolCallId: callId,
    toolName: 'TodoWrite',
    content: [{ type: 'text', text: 'ok' }],
    // SAFETY: the tool result details are JSON, and every field here is a plain JSON value.
    details: { revision: 1, oldTodos: [], newTodos: [...list] } as never,
    isError: false,
    timestamp: 0,
  });
};

describe('the todo list of a session', () => {
  const realpathProject = (): string => fs.realpathSync(projectDir);

  test('a list is scoped to the session the host resolved, with the normalized directory', async () => {
    const { manager, todoService, todoPushes } = harness(undefined, { sessionTodos: true });
    const session = await manager.create({ directory: projectDir });
    if (!todoService) throw new Error('todo service missing');
    const list = sessionTodos(['in_progress', 'pending']);

    const written = await todoService.write({ directory: projectDir, sessionId: session.sessionId }, list);

    expect(written.revision).toBe(1);
    expect(written.newTodos).toEqual(list);
    expect(todoPushes[0]).toMatchObject({ directory: realpathProject(), sessionId: session.sessionId, revision: 1, todos: list });
    expect(fs.existsSync(path.join(dataDir, 'session-todos'))).toBe(false);
  });

  test('an unknown session and a mismatched directory answer SESSION_NOT_FOUND', async () => {
    const { todoService } = harness(undefined, { sessionTodos: true });
    if (!todoService) throw new Error('todo service missing');
    const file = SessionManager.create(realpathProject());
    file.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const sessionId = file.getSessionId();
    const other = fs.mkdtempSync(path.join(root, 'other'));
    const scopeOf = (id: string, directory: string): SessionTodoScope => ({ directory, sessionId: id });

    const results = await Promise.allSettled([
      todoService.read(scopeOf('ses_missing', realpathProject())),
      todoService.read(scopeOf(sessionId, other)),
      todoService.write(scopeOf('ses_missing', realpathProject()), sessionTodos(['pending'])),
    ]);

    expect(results.map((result) => result.status === 'rejected' && result.reason.message)).toEqual([
      'SESSION_NOT_FOUND: Unknown session: ses_missing',
      `SESSION_NOT_FOUND: Unknown session: ${sessionId}`,
      'SESSION_NOT_FOUND: Unknown session: ses_missing',
    ]);
    expect(fs.existsSync(path.join(dataDir, 'session-todos'))).toBe(false);
  });

  test('a directory that does not exist is refused before any session lookup', async () => {
    const { todoService } = harness(undefined, { sessionTodos: true });
    if (!todoService) throw new Error('todo service missing');

    await expect(todoService.read({ directory: path.join(root, 'not-created'), sessionId: 'ses_any' })).rejects.toThrow('Directory not found');
    expect(fs.existsSync(path.join(dataDir, 'session-todos'))).toBe(false);
  });

  test('a closed session derives its list from the transcript', async () => {
    const { lifecycle, todoService } = harness(undefined, { sessionTodos: true });
    if (!todoService) throw new Error('todo service missing');
    const file = SessionManager.create(realpathProject());
    file.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const list = sessionTodos(['in_progress']);
    appendTodoWrite(file, list);
    const sessionId = file.getSessionId();
    const scope: SessionTodoScope = { directory: realpathProject(), sessionId };

    expect(lifecycle.get(sessionId)).toBeUndefined();
    await expect(todoService.read(scope)).resolves.toEqual({ revision: 0, todos: list });
  });

  test('disposing a session clears its cached list', async () => {
    const { manager, lifecycle, todoService } = harness(undefined, { sessionTodos: true });
    const session = await manager.create({ directory: projectDir });
    if (!todoService) throw new Error('todo service missing');
    lifecycle.mustGet(session.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const scope: SessionTodoScope = { directory: realpathProject(), sessionId: session.sessionId };
    await todoService.write(scope, sessionTodos(['pending']));

    await manager.dispose(session.sessionId);

    await expect(todoService.read(scope)).resolves.toEqual({ revision: 0, todos: [] });
  });

  test('deleting the session clears the cached list and later calls answer SESSION_NOT_FOUND', async () => {
    const { manager, todoService } = harness(undefined, { sessionTodos: true });
    const session = await manager.create({ directory: projectDir });
    if (!todoService) throw new Error('todo service missing');
    const scope: SessionTodoScope = { directory: realpathProject(), sessionId: session.sessionId };
    await todoService.write(scope, sessionTodos(['in_progress']));

    await expect(manager.delete({ directory: projectDir, sessionId: session.sessionId })).resolves.toEqual({ deleted: true });

    await expect(todoService.read(scope)).rejects.toThrow('SESSION_NOT_FOUND');
    await expect(todoService.write(scope, sessionTodos(['pending']))).rejects.toThrow('SESSION_NOT_FOUND');
    expect(fs.existsSync(path.join(dataDir, 'session-todos'))).toBe(false);
  });

  test('a failed cleanup keeps the deletion pending, and the retry finishes it', async () => {
    let failCleanup = true;
    const cleanup = vi.fn(async () => { if (failCleanup) throw new Error('Pin store unavailable'); });
    const { manager, todoService } = harness(undefined, { sessionTodos: true, onSessionDeleted: cleanup });
    const file = SessionManager.create(realpathProject());
    file.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const sessionId = file.getSessionId();
    if (!todoService) throw new Error('todo service missing');
    const scope: SessionTodoScope = { directory: realpathProject(), sessionId };
    await todoService.write(scope, sessionTodos(['pending']));
    const request = { directory: projectDir, sessionId };

    await expect(manager.delete(request)).rejects.toThrow('Pin store unavailable');
    await expect(todoService.write(scope, sessionTodos(['in_progress']))).rejects.toThrow('SESSION_NOT_FOUND');

    failCleanup = false;
    await expect(manager.delete(request)).resolves.toEqual({ deleted: true });

    expect(cleanup).toHaveBeenCalledTimes(2);
    await expect(todoService.read(scope)).rejects.toThrow('SESSION_NOT_FOUND');
  });

  test('a write that is validating its session when the session is deleted fails and does not publish', async () => {
    const { manager, lifecycle } = harness(undefined, { sessionTodos: true });
    const session = await manager.create({ directory: projectDir });
    const realDirectory = await manager.directoryOf(session.sessionId, projectDir);
    if (realDirectory === null) throw new Error('session has no directory');
    const gate = deferred<void>();
    const validating = deferred<void>();
    const pushes: SessionTodosChangedPush[] = [];
    const todoService = createSessionTodoService({
      requireSession: async (scope: SessionTodoScope) => {
        validating.resolve(undefined);
        await gate.promise;
        return scope;
      },
      assertSessionAvailable: (scope: SessionTodoScope) => {
        if (lifecycle.isDeleted(scope.sessionId) || lifecycle.pendingDeletion(scope.sessionId)) {
          throw new Error(`SESSION_NOT_FOUND: Unknown session: ${scope.sessionId}`);
        }
      },
      readBranch: async () => [],
      onChanged: (snapshot) => pushes.push(snapshot),
    });
    const scope: SessionTodoScope = { directory: realDirectory, sessionId: session.sessionId };
    const settled = todoService.write(scope, sessionTodos(['pending'])).then(() => 'fulfilled', () => 'rejected');
    await validating.promise;

    const deletion = manager.delete({ directory: projectDir, sessionId: session.sessionId });
    while (!lifecycle.pendingDeletion(session.sessionId) && !lifecycle.isDeleted(session.sessionId)) await new Promise((resolve) => setImmediate(resolve));
    gate.resolve(undefined);
    await expect(deletion).resolves.toEqual({ deleted: true });

    expect(await settled).toBe('rejected');
    expect(pushes).toEqual([]);
  });
});

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('session lifecycle through the manager', () => {
  test('reserves a supplied session ID across concurrent directories', async () => {
    const { manager } = harness();
    const id = 'ses_cross_directory';
    const results = await Promise.allSettled([manager.create({ id, directory: projectDir }), manager.create({ id, directory: trashDir })]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'SESSION_CONFLICT' } });
  });

  test('deletes a new session before Pi writes its first transcript', async () => {
    const { manager, lifecycle } = harness();
    const session = await manager.create({ directory: projectDir });
    await expect(manager.delete({ directory: projectDir, sessionId: session.sessionId })).resolves.toEqual({ deleted: true });
    expect(lifecycle.get(session.sessionId)).toBeUndefined();
  });

  test('retries dependent cleanup after moving a cold transcript to the trash', async () => {
    const cleanup = vi.fn().mockRejectedValueOnce(new Error('Pin store unavailable')).mockResolvedValue(undefined);
    const { manager, trashed, deleted } = harness(undefined, { onSessionDeleted: cleanup });
    const file = SessionManager.create(await fs.promises.realpath(projectDir));
    file.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const request = { directory: projectDir, sessionId: file.getSessionId() };
    await expect(manager.delete(request)).rejects.toThrow('Pin store unavailable');
    await expect(manager.delete(request)).resolves.toEqual({ deleted: true });
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(trashed).toHaveLength(1);
    expect(deleted).toHaveLength(1);
  });

  test('a new host can finish cleanup of a cold session after a failed deletion', async () => {
    const first = harness(undefined, { onSessionDeleted: () => { throw new Error('Pin store unavailable'); } });
    const file = SessionManager.create(await fs.promises.realpath(projectDir));
    file.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const request = { directory: fs.realpathSync(projectDir), sessionId: file.getSessionId() };
    await expect(first.manager.delete(request)).rejects.toThrow('Pin store unavailable');
    const cleanup = vi.fn(async () => undefined);
    const second = harness(undefined, { onSessionDeleted: cleanup });
    await expect(second.manager.create({ directory: trashDir, id: request.sessionId })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    await expect(second.manager.delete({ ...request, directory: trashDir })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    fs.rmdirSync(projectDir);
    await expect(second.manager.delete(request)).resolves.toEqual({ deleted: true });
    expect(cleanup).toHaveBeenCalledWith(request.sessionId);
    expect(second.trashed).toEqual([]);
  });

  test('hides a pending deletion and refuses to trash a modified transcript after restart', async () => {
    const directory = fs.realpathSync(projectDir);
    const file = SessionManager.create(directory);
    file.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    const sessionId = file.getSessionId();
    const pathname = file.getSessionFile();
    if (!pathname) throw new Error('Expected a persisted transcript');
    const journal = createSessionDeletionJournal(dataDir);
    journal.write(sessionId, { directory, transcript: captureDeletionTranscript(pathname) });
    fs.appendFileSync(pathname, '\n');
    const cleanup = vi.fn();
    const { manager } = harness(undefined, { onSessionDeleted: cleanup });
    expect((await manager.list({ directory })).sessions.some((entry) => entry.sessionId === sessionId)).toBe(false);
    await expect(manager.getMessages({ directory, sessionId })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(manager.delete({ directory, sessionId })).rejects.toThrow('Session transcript changed during deletion');
    expect(cleanup).not.toHaveBeenCalled();
    expect(journal.get(sessionId)).not.toBeNull();
    expect(fs.existsSync(pathname)).toBe(true);
  });

  test('runs Pi extension shutdown before allowing directory removal', async () => {
    const order: string[] = [];
    const { manager } = harness(undefined, { onSessionShutdown: async () => { order.push('shutdown'); } });
    const { directory } = await manager.create({ directory: projectDir });
    await manager.disposeDirectoryTree(directory, { afterDispose: async () => { order.push('remove'); } });
    expect(order).toEqual(['shutdown', 'remove']);
  });

  test('keeps the directory when background cleanup fails and retries only the cleanup', async () => {
    const order: string[] = [];
    let attempts = 0;
    const { manager, lifecycle } = harness(undefined, {
      onSessionShutdown: async () => { order.push('shutdown'); },
      onSessionDisposed: async () => {
        attempts += 1;
        order.push(`cleanup-${attempts}`);
        if (attempts === 1) throw new Error('background commands did not stop');
      },
    });
    const { sessionId, directory } = await manager.create({ directory: projectDir });
    const dispose = vi.spyOn(lifecycle.mustGet(sessionId).session, 'dispose');
    const remove = vi.fn(async () => { order.push('remove'); });
    await expect(manager.disposeDirectoryTree(directory, { afterDispose: remove })).rejects.toThrow('background commands did not stop');
    expect(remove).not.toHaveBeenCalled();
    await expect(manager.disposeDirectoryTree(directory, { afterDispose: remove })).resolves.toMatchObject({ disposed: 1 });
    expect(order).toEqual(['shutdown', 'cleanup-1', 'cleanup-2', 'remove']);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    dispose.mockRestore();
  });

  test('a single-session dispose finishes cleanup after its teardown outlasts the budget', async () => {
    const { manager, lifecycle } = harness(undefined, {
      onSessionDisposed: async () => undefined,
    });
    const { sessionId } = await manager.create({ directory: projectDir });
    const entry = lifecycle.mustGet(sessionId);
    const release = deferred<void>();
    const idle = vi.spyOn(entry.session, 'isIdle', 'get').mockReturnValue(false);
    const abort = vi.spyOn(entry.session, 'abort').mockReturnValue(release.promise);
    const finalize = vi.fn(async () => undefined);
    try {
      await lifecycle.dispose(sessionId, 5, finalize);
      expect(finalize).not.toHaveBeenCalled();
      release.resolve();
      for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
      expect(finalize).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      idle.mockRestore();
      abort.mockRestore();
    }
  });

  test('a directory teardown stops waiting at its deadline when the finalize hangs', async () => {
    const release = deferred<void>();
    const { manager } = harness(undefined, {
      onSessionDisposed: () => release.promise,
    });
    const { directory } = await manager.create({ directory: projectDir });
    const remove = vi.fn(async () => undefined);
    try {
      await expect(manager.disposeDirectoryTree(directory, { timeoutMs: 10, afterDispose: remove }))
        .rejects.toThrow('Session teardown did not finish');
      expect(remove).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    }
  });

  test('a single-session dispose returns when the cleanup fails', async () => {
    const { manager } = harness(undefined, {
      onSessionDisposed: async () => { throw new Error('background commands did not stop'); },
    });
    const { sessionId } = await manager.create({ directory: projectDir });
    await expect(manager.dispose(sessionId)).resolves.toEqual({ disposed: true });
  });

  test('a session whose neighbour is still aborting still runs its own cleanup', async () => {
    const cleaned: string[] = [];
    const { manager, lifecycle } = harness(undefined, { onSessionDisposed: async (sessionId) => { cleaned.push(sessionId); } });
    const first = await manager.create({ directory: projectDir });
    const second = await manager.create({ directory: projectDir });
    const release = deferred<void>();
    const idle = vi.spyOn(lifecycle.mustGet(first.sessionId).session, 'isIdle', 'get').mockReturnValue(false);
    const abort = vi.spyOn(lifecycle.mustGet(first.sessionId).session, 'abort').mockReturnValue(release.promise);
    const remove = vi.fn(async () => undefined);
    try {
      await expect(manager.disposeDirectoryTree(first.directory, { timeoutMs: 20, afterDispose: remove })).rejects.toThrow('teardown did not finish');
      expect(remove).not.toHaveBeenCalled();
      expect(cleaned).toEqual([second.sessionId]);
      expect(lifecycle.tearingDownEntries.has(second.sessionId)).toBe(false);
      release.resolve();
      await expect(manager.disposeDirectoryTree(first.directory, { afterDispose: remove })).resolves.toMatchObject({ disposed: 1 });
      expect(cleaned).toEqual([second.sessionId, first.sessionId]);
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      idle.mockRestore();
      abort.mockRestore();
    }
  });

  test('keeps a tool result with its assistant at the transcript page boundary', async () => {
    const { manager, lifecycle } = harness();
    const session = await manager.create({ directory: projectDir });
    const transcript = lifecycle.mustGet(session.sessionId).session.sessionManager;
    transcript.appendMessage({ role: 'user', content: 'Show the image', timestamp: 1 });
    transcript.appendMessage({
      role: 'assistant', timestamp: 2, api: 'openai-completions', provider: 'openai', model: 'test', stopReason: 'toolUse',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      content: [{ type: 'toolCall', id: 'tool-1', name: 'read', arguments: {} }],
    });
    transcript.appendMessage({ role: 'toolResult', toolCallId: 'tool-1', toolName: 'read', content: [{ type: 'image', data: PNG_BASE64, mimeType: 'image/png' }], isError: false, timestamp: 3 });
    const page = await manager.getMessages({ directory: projectDir, sessionId: session.sessionId, limit: 1 });
    expect(page.messages.map((message) => message.role)).toEqual(['assistant', 'toolResult']);
    expect(page.hasMore).toBe(true);
  });

  test('does not start worktree removal while a session is still aborting', async () => {
    const { manager, lifecycle, stateStore } = harness();
    const { sessionId, directory } = await manager.create({ directory: projectDir });
    const session = lifecycle.mustGet(sessionId).session;
    const release = deferred<void>();
    const idle = vi.spyOn(session, 'isIdle', 'get').mockReturnValue(false);
    const abort = vi.spyOn(session, 'abort').mockReturnValue(release.promise);
    const remove = vi.fn(async () => undefined);
    try {
      await expect(manager.disposeDirectoryTree(directory, { timeoutMs: 5, afterDispose: remove })).rejects.toThrow('teardown did not finish');
      expect(remove).not.toHaveBeenCalled();
      await expect(manager.getMessages({ directory, sessionId })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
      release.resolve();
      await expect(manager.disposeDirectoryTree(directory, { timeoutMs: 200, afterDispose: remove })).resolves.toMatchObject({ disposed: 1 });
      expect(remove).toHaveBeenCalledTimes(1);
      expect(stateStore.get(sessionId)).toBeUndefined();
    } finally {
      release.resolve();
      idle.mockRestore();
      abort.mockRestore();
    }
  });

  test('a scheduled prompt waits until Pi finishes emitting the previous settlement', async () => {
    const { manager, lifecycle } = harness();
    const { sessionId } = await manager.create({ directory: projectDir });
    const entry = lifecycle.mustGet(sessionId);
    entry.awaitingSettlement = true;
    const prepare = vi.fn(async () => undefined);
    await expect(manager.startScheduledPrompt(sessionId, 'scheduled', new AbortController().signal, prepare)).resolves.toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  test('creates, lists and reads a session scoped to its real directory', async () => {
    const { manager, created } = harness();
    const summary = await manager.create({ directory: projectDir, projectId: 'project-1' });
    expect(summary.live).toBe(true);
    expect(summary.directory).toBe(fs.realpathSync(projectDir));
    expect(created).toHaveLength(1);
    const sessions = await manager.list({ directory: projectDir, projectId: 'project-1' });
    expect(sessions.sessions.map((entry) => entry.sessionId)).toContain(summary.sessionId);
    const messages = await manager.getMessages({
      directory: projectDir,
      sessionId: summary.sessionId,
    });
    expect(messages.summary.sessionId).toBe(summary.sessionId);
    expect(Array.isArray(messages.messages)).toBe(true);
  });

  test('projects the live branch immediately after a leaf switch without writing the transcript', async () => {
    const { manager, lifecycle } = harness();
    const { sessionId } = await manager.create({ directory: projectDir });
    const transcript = lifecycle.mustGet(sessionId).session.sessionManager;
    const first = transcript.appendMessage({ role: 'user', content: 'first branch', timestamp: 1 });
    const second = transcript.appendMessage({ role: 'user', content: 'second branch', timestamp: 2 });
    const before = liveTranscriptProjection(lifecycle.get(sessionId));
    expect(before?.messages.map((message) => message.entryId)).toEqual([first, second]);
    const pathname = transcript.getSessionFile();
    if (!pathname) throw new Error('Expected a persisted transcript');
    const bytes = fs.readFileSync(pathname);

    transcript.branch(first);

    const after = liveTranscriptProjection(lifecycle.get(sessionId));
    expect(after?.messages.map((message) => message.entryId)).toEqual([first]);
    expect(after?.version).not.toBe(before?.version);
    expect(fs.readFileSync(pathname).equals(bytes)).toBe(true);
  });

  test('has no projection for a session that is not live', () => {
    const { lifecycle } = harness();
    expect(liveTranscriptProjection(lifecycle.get('missing'))).toBeNull();
  });

  test('creates a session under a preallocated id and rejects a duplicate', async () => {
    const { manager } = harness();
    const summary = await manager.create({ id: 'ses_draft_1', directory: projectDir });
    expect(summary.sessionId).toBe('ses_draft_1');
    await expect(
      manager.create({ id: 'ses_draft_1', directory: projectDir }),
    ).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
  });

  test('marks the copied history of a forked session before its new messages', async () => {
    const testHarness = harness();
    const { manager } = testHarness;
    const model = firstCatalogModel();
    const parent = await manager.create({ directory: projectDir });
    const parentEntry = manager.sessionEntry(parent.sessionId);
    if (!parentEntry) throw new Error('missing parent entry');
    parentEntry.session.sessionManager.appendMessage({ role: 'user', content: 'inherited question', timestamp: 1 });
    const workDir = path.join(dataDir, 'visualizations', 'sessions', parent.sessionId);
    fs.mkdirSync(workDir, { recursive: true });
    const page = path.join(workDir, 'chart.html');
    fs.writeFileSync(page, '<div>forked chart</div>');
    const fence = `\`\`\`pialo-visualize\n${JSON.stringify({ path: page })}\n\`\`\``;
    const chartEntryId = parentEntry.session.sessionManager.appendMessage(
      assistantMessage(model, [{ type: 'text', text: fence }], 'stop'),
    );
    await testHarness.visualizations.captureTurnSnapshots({
      sessionId: parent.sessionId,
      directory: projectDir,
      messages: [{ entryId: chartEntryId, content: [{ type: 'text', text: fence }] }],
    });
    const snapshot = captureSessionForkSnapshot(parentEntry.session.sessionManager, null);
    if (!snapshot) throw new Error('missing fork snapshot');
    fs.writeFileSync(page, '<div>rewritten after the fork</div>');

    const child = await manager.create({ directory: projectDir, forkSnapshot: snapshot });
    const childEntry = manager.sessionEntry(child.sessionId);
    if (!childEntry) throw new Error('missing child entry');
    const childChartEntry = childEntry.session.sessionManager.getBranch().find((entry) => (
      entry.type === 'message' && entry.message.role === 'assistant' && JSON.stringify(entry.message).includes('pialo-visualize')
    ));
    if (!childChartEntry) throw new Error('missing copied chart message');
    const resolved = await testHarness.visualizations.resolveForMessage({
      sessionId: child.sessionId,
      directory: projectDir,
      entryId: childChartEntry.id,
      refIndex: 0,
      path: page,
    });
    expect(resolved.status === 'ready' && resolved.html).toContain('forked chart');
    childEntry.session.sessionManager.appendMessage({ role: 'user', content: 'new question', timestamp: 2 });
    const branch = childEntry.session.sessionManager.getBranch();
    const boundary = branch.findIndex((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE);
    expect(boundary).toBeGreaterThan(0);
    expect(JSON.stringify(branch.slice(0, boundary))).toContain('inherited question');
    expect(JSON.stringify(branch.slice(boundary + 1))).toContain('new question');
    expect(JSON.stringify(branch.slice(0, boundary))).not.toContain(SUBSESSION_FORK_TOOL_RESULT);
  });

  test('a listed session carries its lineage and a disk scan reads it back', async () => {
    const { manager, lifecycle } = harness();
    const summary = await manager.create({ directory: projectDir });
    const entry = lifecycle.mustGet(summary.sessionId);
    appendSessionLineage(entry.session.sessionManager, {
      kind: 'subsession',
      parentSessionId: 'parent-1',
      sourceSubagentId: 'tool-1',
    });
    entry.session.sessionManager.appendMessage({ role: 'user', content: 'lineage fixture', timestamp: 1 });

    const listed = await manager.list({ directory: projectDir });
    expect(listed.sessions.find((item) => item.sessionId === summary.sessionId)?.lineage).toEqual({
      kind: 'subsession',
      parentSessionId: 'parent-1',
      sourceSubagentId: 'tool-1',
    });
    const scanned = await discoverSessions();
    expect(scanned.find((item) => item.id === summary.sessionId)?.lineage).toEqual({
      kind: 'subsession',
      parentSessionId: 'parent-1',
      sourceSubagentId: 'tool-1',
    });
  });

  test('renames with a normalized title and refuses an invalid one', async () => {
    const { manager } = harness();
    const summary = await manager.create({ directory: projectDir });
    await expect(
      manager.rename({ directory: projectDir, sessionId: summary.sessionId, title: '  Hello\nWorld  ' }),
    ).resolves.toEqual({ title: 'Hello World' });
    await expect(
      manager.rename({ directory: projectDir, sessionId: summary.sessionId, title: 'x'.repeat(100) }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('persists session state and records a completion receipt', async () => {
    const { manager, records } = harness();
    const summary = await manager.create({ directory: projectDir });
    expect(records.some((record) => record.sessionId === summary.sessionId)).toBe(true);
    expect(manager.stateList({})).toHaveLength(1);
    const storedDirectory = records[0]?.directory;
    if (storedDirectory === undefined) throw new Error('expected a stored state record');
    expect(manager.stateList({ directory: storedDirectory })).toHaveLength(1);
    const acknowledged = manager.acknowledgeCompletion(summary.sessionId, 'completion:x');
    expect(acknowledged.record.sessionId).toBe(summary.sessionId);
  });

  test('a listed session carries its archive stamp, and an attached one keeps its lifecycle state', async () => {
    const { manager, archive } = harness();
    const attached = await manager.create({ directory: projectDir });
    const cold = SessionManager.create(fs.realpathSync(projectDir));
    cold.appendMessage({ role: 'user', content: 'A cold session', timestamp: 1 });
    archive.read = { ok: true, archivedAtById: new Map([[attached.sessionId, 123], [cold.getSessionId(), 456]]) };
    // Disk discovery is throttled for 2 s; an earlier test in this file already ran a scan.
    vi.setSystemTime(Date.now() + 3_000);

    const live = await manager.list({ directory: projectDir });
    const liveAttached = live.sessions.find((summary) => summary.sessionId === attached.sessionId);
    const liveCold = live.sessions.find((summary) => summary.sessionId === cold.getSessionId());
    expect(liveAttached).toMatchObject({ live: true, archivedAt: 123, state: { execution: 'idle' } });
    expect(liveCold).toMatchObject({ live: false, archivedAt: 456 });
    archive.read = { ok: true, archivedAtById: new Map() };
    const restored = await manager.list({ directory: projectDir });
    expect(restored.sessions.map((summary) => summary.archivedAt)).toEqual([undefined, undefined]);
    vi.useRealTimers();
  });

  test('an unreadable archive fails the list but not an open chat', async () => {
    const { manager, archive } = harness();
    const session = await manager.create({ directory: projectDir });
    archive.read = { ok: false };

    await expect(manager.list({ directory: projectDir })).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    await expect(manager.list({})).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    const page = await manager.getMessages({ directory: projectDir, sessionId: session.sessionId });
    expect(page.summary.sessionId).toBe(session.sessionId);
    expect(page.summary.archivedAt).toBeUndefined();
  });

  test('dispose drops the live session and stops serving its images', async () => {
    const { manager, images, lifecycle, stateStore } = harness();
    const summary = await manager.create({ directory: projectDir });
    expect(images.isServable(summary.sessionId)).toBe(true);
    await manager.dispose(summary.sessionId);
    expect(lifecycle.get(summary.sessionId)).toBeUndefined();
    expect(stateStore.get(summary.sessionId)).toBeUndefined();
    expect(images.isServable(summary.sessionId)).toBe(false);
  });

  test('rescans subagent transcripts after an image cache eviction and after the parent is deleted', async () => {
    const { manager, lifecycle, images } = harness(undefined, {
      imageCacheLimitChars: PNG_BASE64.length,
      subagentImageFallback: true,
    });
    const parent = await manager.create({ directory: projectDir });
    const subagentDirectory = path.join(dataDir, 'subagents', parent.sessionId);
    fs.mkdirSync(subagentDirectory, { recursive: true });
    const subagent = SessionManager.create(dataDir, subagentDirectory);
    subagent.appendMessage({
      role: 'user',
      content: [{ type: 'image', data: PNG_BASE64, mimeType: 'image/png' }],
      timestamp: Date.now(),
    });
    const hash = createHash('sha256').update('image/png').update('\0').update(PNG_BASE64).digest('hex');

    expect(images.serve(parent.sessionId, hash)?.mimeType).toBe('image/png');

    const other = await manager.create({ directory: projectDir });
    const otherImage = Buffer.from(PNG_BASE64, 'base64');
    otherImage[otherImage.length - 1] = (otherImage[otherImage.length - 1] ?? 0) ^ 0xff;
    const otherBase64 = otherImage.toString('base64');
    lifecycle.get(other.sessionId)?.session.sessionManager.appendMessage({
      role: 'user',
      content: [{ type: 'image', data: otherBase64, mimeType: 'image/png' }],
      timestamp: Date.now(),
    });
    const otherHash = createHash('sha256').update('image/png').update('\0').update(otherBase64).digest('hex');
    expect(images.serve(other.sessionId, otherHash)?.mimeType).toBe('image/png');

    expect(images.serve(parent.sessionId, hash)?.mimeType).toBe('image/png');

    lifecycle.get(parent.sessionId)?.session.sessionManager.appendMessage({
      role: 'user',
      content: 'parent transcript',
      timestamp: Date.now(),
    });
    await expect(
      manager.delete({ directory: projectDir, sessionId: parent.sessionId }),
    ).resolves.toEqual({ deleted: true });
    expect(images.serve(parent.sessionId, hash)).toBeNull();
  });

  test('delete moves the transcript to the trash and removes it from the list', async () => {
    const { manager, trashed, deleted, lifecycle } = harness();
    const summary = await manager.create({ directory: projectDir });
    const entry = lifecycle.sessions.get(summary.sessionId);
    entry?.session.sessionManager.appendMessage({
      role: 'user',
      content: 'keep this transcript',
      timestamp: Date.now(),
    });
    const file = path.join(process.env.PI_CODING_AGENT_DIR ?? '', 'sessions');
    expect(fs.existsSync(file)).toBe(true);
    await expect(
      manager.delete({ directory: projectDir, sessionId: summary.sessionId }),
    ).resolves.toEqual({ deleted: true });
    expect(trashed).toHaveLength(1);
    expect(fs.existsSync(trashed[0] ?? '')).toBe(true);
    expect(deleted).toEqual([{ sessionId: summary.sessionId, directory: fs.realpathSync(projectDir) }]);
    const sessions = await manager.list({ directory: projectDir });
    expect(sessions.sessions.map((entry) => entry.sessionId)).not.toContain(summary.sessionId);
  });

  test('deleting a parent with a subsession needs a confirmed batch that trashes the child first', async () => {
    const { manager, lifecycle, trashed, deleted } = harness();
    const parent = await manager.create({ directory: projectDir });
    const child = await manager.create({ directory: projectDir });
    appendSessionLineage(lifecycle.mustGet(child.sessionId).session.sessionManager, {
      kind: 'subsession',
      parentSessionId: parent.sessionId,
    });
    lifecycle.mustGet(parent.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'parent transcript', timestamp: 1 });
    lifecycle.mustGet(child.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'child transcript', timestamp: 1 });
    const routes = createSessionDeletionRoutesFor({
      dataDir,
      lifecycle,
      sessionManager: manager,
      detachSubsession: async () => {},
    });
    const context = { clientKey: 'ui-1', interactive: true };
    const roots = [{ sessionId: parent.sessionId, directory: projectDir }];

    await expect(routes.handleRequest('session.delete', { directory: projectDir, sessionId: parent.sessionId }, context))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    const preview = z.object({ version: z.string(), subsessionCount: z.number() }).parse(
      await routes.handleRequest('session.previewDelete', { roots }, context),
    );
    expect(preview.subsessionCount).toBe(1);

    const result = await routes.handleRequest('session.confirmDelete', { roots, version: preview.version }, context);

    expect(result).toEqual({ batchId: expect.any(String), deletedIds: [child.sessionId, parent.sessionId], pendingIds: [] });
    expect(trashed).toHaveLength(2);
    expect(deleted.map((item) => item.sessionId)).toEqual([child.sessionId, parent.sessionId]);
    expect((await manager.list({ directory: projectDir })).sessions).toEqual([]);
    expect(lifecycle.isFrozen(parent.sessionId)).toBe(false);
  });

  test('reports a deleted session for pin cleanup even when it was attached cold', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.sessions.get(summary.sessionId)?.session.sessionManager.appendMessage({
      role: 'user',
      content: 'cold transcript',
      timestamp: Date.now(),
    });
    await first.manager.dispose(summary.sessionId);

    const reported: string[] = [];
    const second = harness(undefined, { onSessionDeleted: (sessionId) => { reported.push(sessionId); } });
    await expect(
      second.manager.delete({ directory: projectDir, sessionId: summary.sessionId }),
    ).resolves.toEqual({ deleted: true });
    expect(reported).toEqual([summary.sessionId]);
  });

  test('a disk-only session is read cold and can be deleted', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.sessions.get(summary.sessionId)?.session.sessionManager.appendMessage({
      role: 'user',
      content: 'disk-only transcript',
      timestamp: Date.now(),
    });
    await first.manager.dispose(summary.sessionId);
    expect(first.lifecycle.get(summary.sessionId)).toBeUndefined();

    const second = harness();
    const messages = await second.manager.getMessages({
      directory: projectDir,
      sessionId: summary.sessionId,
    });
    expect(messages.summary.live).toBe(false);
    expect(messages.messages.map((message) => ('content' in message ? message.content : null))).toEqual(['disk-only transcript']);
    expect(second.lifecycle.get(summary.sessionId)).toBeUndefined();
    await expect(
      second.manager.delete({ directory: projectDir, sessionId: summary.sessionId }),
    ).resolves.toEqual({ deleted: true });
    expect(second.trashed).toHaveLength(1);
  });

  test('model and thinking changes validate against the catalog', async () => {
    const { manager } = harness();
    const summary = await manager.create({ directory: projectDir });
    await expect(
      manager.setModel(summary.sessionId, { provider: 'missing', id: 'missing' }),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    const level = await manager.setThinkingLevel(summary.sessionId, 'max');
    expect(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).toContain(level.level);
    await expect(manager.reload(summary.sessionId)).resolves.toEqual({ reloaded: true });
  });

  test('queue operations are empty on an idle session and abort is a no-op', async () => {
    const { manager } = harness();
    const summary = await manager.create({ directory: projectDir });
    expect(manager.clearQueue(summary.sessionId)).toEqual({ steering: [], followUp: [] });
    await expect(manager.abort(summary.sessionId)).resolves.toBeUndefined();
  });

  test('an unknown session id fails with a typed error', async () => {
    const { manager } = harness();
    await expect(manager.getStats('missing')).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(
      manager.getMessages({ directory: projectDir, sessionId: 'missing' }),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(
      manager.getContextBreakdown({ directory: projectDir, sessionId: 'missing' }),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });

  test('getStats attaches a historical session by directory and totals reported reasoning', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const entry = first.lifecycle.sessions.get(summary.sessionId);
    expect(entry).toBeDefined();
    entry?.session.sessionManager.appendMessage({
      role: 'assistant',
      api: 'anthropic-messages',
      content: [{ type: 'text', text: 'a reply that reports reasoning tokens' }],
      provider: 'anthropic',
      model: 'claude-opus-4-1',
      stopReason: 'stop',
      usage: {
        input: 10,
        output: 5,
        cacheRead: 2,
        cacheWrite: 1,
        reasoning: 4,
        totalTokens: 18,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: Date.now(),
    });
    await first.manager.dispose(summary.sessionId);

    const withDirectory = await first.manager.getStats(summary.sessionId, projectDir);
    const discovered = await first.manager.getStats(summary.sessionId);
    expect(withDirectory.stats.totalMessages).toBe(1);
    expect(withDirectory.stats.tokens).toMatchObject({
      input: 10,
      output: 5,
      cacheRead: 2,
      cacheWrite: 1,
      reasoning: 4,
    });
    expect(discovered).toEqual(withDirectory);
    expect(first.lifecycle.get(summary.sessionId)).toBeUndefined();
  });

  test('getContextRequest attaches a historical session and returns its projected request', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const entry = first.lifecycle.sessions.get(summary.sessionId);
    expect(entry).toBeDefined();
    entry?.session.sessionManager.appendMessage({
      role: 'system',
      content: 'Base prompt',
      timestamp: 1,
    });
    entry?.session.sessionManager.appendMessage({
      role: 'user',
      content: 'Hello from the saved transcript',
      timestamp: 2,
    });
    entry?.session.sessionManager.appendMessage({
      role: 'assistant',
      api: 'anthropic-messages',
      content: [{ type: 'text', text: 'A saved reply' }],
      provider: 'anthropic',
      model: 'claude-opus-4-1',
      stopReason: 'stop',
      usage: {
        input: 10,
        output: 5,
        cacheRead: 2,
        cacheWrite: 1,
        totalTokens: 18,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: 3,
    });
    await first.manager.dispose(summary.sessionId);

    const snapshot = await first.manager.getContextRequest({ directory: projectDir, sessionId: summary.sessionId });
    expect(snapshot.selectedStepId).toBe('current');
    expect(snapshot.items.some((item) => item.kind === 'user')).toBe(true);
    expect(snapshot.items.filter((item) => item.kind === 'assistant')).toHaveLength(1);
  });

  test('an unavailable saved model gates runs until an explicit model is chosen', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const entry = first.lifecycle.sessions.get(summary.sessionId);
    expect(entry).toBeDefined();
    entry?.session.sessionManager.appendMessage({
      role: 'assistant',
      api: 'anthropic-messages',
      content: [{ type: 'text', text: 'a reply from a model that is now unavailable' }],
      provider: 'anthropic',
      model: 'claude-opus-4-1',
      stopReason: 'stop',
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: Date.now(),
    });
    await first.manager.dispose(summary.sessionId);

    const stubRuntime: typeof generation.runtime = Object.assign(
      Object.create(generation.runtime),
      { getModel: () => undefined },
    );
    const barren: PiRuntimeGeneration = {
      id: 2,
      runtime: stubRuntime,
      providerIds: new Set<string>(),
    };
    const second = harness(barren);
    const attached = await second.manager.getMessages({
      directory: projectDir,
      sessionId: summary.sessionId,
    });
    expect(attached.summary.model).toBeNull();
    await expect(
      second.manager.prompt(summary.sessionId, 'hello'),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    await expect(
      second.manager.steer(summary.sessionId, 'hello'),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    await expect(
      second.manager.followUp(summary.sessionId, 'hello'),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    await expect(
      second.manager.compact(summary.sessionId),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    await expect(
      second.manager.reload(summary.sessionId),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    const restored = await second.manager.setModel(summary.sessionId, {
      provider: 'anthropic',
      id: 'claude-opus-4-1',
    }).catch(() => null);
    if (restored !== null) {
      expect(restored.model.provider).toBe('anthropic');
    }
  });
});

describe('cold session reading', () => {
  const realpathProject = (): string => fs.realpathSync(projectDir);

  test('reads a transcript and its summary from disk without attaching the session', async () => {
    const first = harness();
    const model = firstCatalogModel();
    const summary = await first.manager.create({
      directory: projectDir,
      projectId: 'project-1',
      model: { provider: model.provider, id: model.id },
    });
    const entry = first.lifecycle.mustGet(summary.sessionId);
    const transcript = entry.session.sessionManager;
    const thinkingLevel = entry.session.thinkingLevel;
    transcript.appendMessage({ role: 'user', content: 'A cold question', timestamp: 1 });
    transcript.appendMessage(assistantMessage(model, [{ type: 'text', text: 'A cold answer' }], 'stop'));
    appendSessionLineage(transcript, { kind: 'subsession', parentSessionId: 'parent-1' });
    transcript.appendSessionInfo('Cold title');
    const pathname = transcript.getSessionFile();
    if (!pathname) throw new Error('Expected a persisted transcript');
    const mtimeMs = fs.statSync(pathname).mtimeMs;

    const second = harness();
    const page = await second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(page.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(page.summary).toMatchObject({
      sessionId: summary.sessionId,
      directory: realpathProject(),
      projectId: 'project-1',
      title: 'Cold title',
      firstPrompt: 'A cold question',
      model: { provider: model.provider, id: model.id },
      thinkingLevel,
      live: false,
      isStreaming: false,
      messageCount: 2,
      updatedAt: mtimeMs,
      lastSettlement: null,
      lineage: { kind: 'subsession', parentSessionId: 'parent-1' },
    });
    expect(page.summary.queue).toBeUndefined();
    expect(second.lifecycle.get(summary.sessionId)).toBeUndefined();
  });

  test('reports an unavailable saved model as null and keeps the session cold', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({
      role: 'assistant',
      api: 'anthropic-messages',
      content: [{ type: 'text', text: 'a reply from a model that is now unavailable' }],
      provider: 'anthropic',
      model: 'claude-opus-4-1',
      stopReason: 'stop',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      timestamp: Date.now(),
    });
    const stubRuntime: typeof generation.runtime = Object.assign(Object.create(generation.runtime), { getModel: () => undefined });
    const second = harness({ id: 2, runtime: stubRuntime, providerIds: new Set<string>() });

    const page = await second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });

    expect(page.summary.model).toBeNull();
    expect(page.summary.thinkingLevel).toBe('off');
    expect(second.lifecycle.get(summary.sessionId)).toBeUndefined();
  });

  test('cold stats equal the live stats across the whole tree, after compaction, and for context usage', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const usage = (input: number, output: number, cacheRead: number, cacheWrite: number, reasoning: number, cost: number) => ({
      input, output, cacheRead, cacheWrite, reasoning, totalTokens: input + output + cacheRead + cacheWrite,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
    });

    const compacted = await fixture.manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const compactedManager = fixture.lifecycle.mustGet(compacted.sessionId).session.sessionManager;
    compactedManager.appendMessage({ role: 'user', content: 'before compaction', timestamp: 1 });
    const beforeCompaction = compactedManager.appendMessage(assistantMessage(model, [{ type: 'text', text: 'a reply' }], 'stop'));
    compactedManager.appendCompaction('summary of the earlier turns', beforeCompaction, 100);
    const hotCompacted = await fixture.manager.getStats(compacted.sessionId);
    expect(hotCompacted.stats.contextUsage).toEqual({ tokens: null, contextWindow: model.contextWindow, percent: null });

    const full = await fixture.manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const fullManager = fixture.lifecycle.mustGet(full.sessionId).session.sessionManager;
    fullManager.appendMessage({ role: 'user', content: 'full question', timestamp: 1 });
    const firstUser = fullManager.getLeafId();
    if (!firstUser) throw new Error('Expected a persisted user entry');
    fullManager.appendUsage('cache_warm', model.provider, model.id, usage(3, 0, 0, 4, 0, 1));
    fullManager.branchWithSummary(firstUser, 'summary of the abandoned path', undefined, undefined, usage(2, 2, 1, 0, 1, 1));
    fullManager.appendMessage(assistantMessage(model, [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: {} }], 'toolUse'));
    fullManager.appendMessage({
      role: 'toolResult', toolCallId: 'call-1', toolName: 'read', content: [{ type: 'text', text: 'ok' }], isError: false, timestamp: 2,
      usage: usage(1, 1, 0, 0, 3, 1),
    });
    const hotFull = await fixture.manager.getStats(full.sessionId);
    expect(hotFull.stats.totalMessages).toBe(3);
    expect(hotFull.stats.tokens.reasoning).toBe(4);
    expect(hotFull.stats.cost).toBe(3);
    expect(hotFull.stats.contextUsage?.tokens).toBeGreaterThan(0);

    await fixture.manager.dispose(compacted.sessionId);
    await fixture.manager.dispose(full.sessionId);

    expect((await fixture.manager.getStats(compacted.sessionId, projectDir)).stats).toEqual(hotCompacted.stats);
    expect((await fixture.manager.getStats(full.sessionId, projectDir)).stats).toEqual(hotFull.stats);
    expect((await fixture.manager.getStats(full.sessionId)).stats).toEqual(hotFull.stats);
    expect(fixture.lifecycle.get(full.sessionId)).toBeUndefined();
  });

  test('a cold read that loses its file or meets a tombstone answers SESSION_NOT_FOUND', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'keep', timestamp: 1 });
    await first.manager.dispose(summary.sessionId);
    const directory = realpathProject();

    const second = harness();
    const findById = vi.spyOn(SessionManager, 'findById').mockReturnValue(path.join(root, 'gone.jsonl'));
    try {
      await expect(second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
      await expect(second.manager.getStats(summary.sessionId, projectDir)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    } finally {
      findById.mockRestore();
    }

    second.lifecycle.installTombstone(summary.sessionId, directory);
    await expect(second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(second.manager.getStats(summary.sessionId, projectDir)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    second.lifecycle.clearTombstone(summary.sessionId);
    expect((await second.manager.getStats(summary.sessionId, projectDir)).stats.totalMessages).toBe(1);
  });

  const imageVariants = (): string[] => {
    const base = Buffer.from(PNG_BASE64, 'base64');
    return [1, 2, 3].map((salt) => {
      const bytes = Buffer.from(base);
      bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ salt;
      return bytes.toString('base64');
    });
  };
  const hashOf = (base64: string): string => createHash('sha256').update('image/png').update('\0').update(base64).digest('hex');
  const userTextsOf = (messages: readonly TranscriptMessage[]): string[] => messages.flatMap((message) => {
    if (message.role !== 'user' || !('content' in message)) return [];
    const content: unknown = message.content;
    if (isString(content)) return [content];
    if (!Array.isArray(content)) return [];
    const blocks: readonly unknown[] = content;
    return [blocks.flatMap((block) => (isRecord(block) && block.type === 'text' && isString(block.text) ? [block.text] : [])).join('\n').trim()];
  });

  test('serves the images of a cold session from disk with one transcript parse per cache miss', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const images64 = imageVariants();
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({
      role: 'user',
      content: images64.map((data) => ({ type: 'image' as const, data, mimeType: 'image/png' })),
      timestamp: 1,
    });
    await first.manager.dispose(summary.sessionId);
    expect(first.images.isServable(summary.sessionId)).toBe(false);

    const second = harness();
    const page = await second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(page.summary.live).toBe(false);
    expect(second.images.isServable(summary.sessionId)).toBe(true);
    const open = vi.spyOn(SessionManager, 'open');
    const parsedBefore = open.mock.calls.length;
    second.images.forgetSession(summary.sessionId);
    for (const data of images64) {
      expect(second.images.serve(summary.sessionId, hashOf(data))?.mimeType).toBe('image/png');
    }
    expect(open.mock.calls.length).toBe(parsedBefore + 1);
    open.mockRestore();

    await expect(second.manager.delete({ directory: projectDir, sessionId: summary.sessionId })).resolves.toEqual({ deleted: true });
    expect(second.images.isServable(summary.sessionId)).toBe(false);
    expect(second.images.serve(summary.sessionId, hashOf(images64[0] ?? ''))).toBeNull();
  });

  test('keeps serving a relocated cold session from its new transcript', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const [data] = imageVariants();
    if (!data) throw new Error('Expected an image fixture');
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({
      role: 'user',
      content: [{ type: 'image', data, mimeType: 'image/png' }],
      timestamp: 1,
    });
    const moved = await first.manager.relocateSessionDirectory({
      sessionId: summary.sessionId,
      sourceDirectory: projectDir,
      destinationDirectory: trashDir,
    });
    expect(first.lifecycle.get(summary.sessionId)).toBeUndefined();

    expect(first.images.isServable(summary.sessionId)).toBe(true);
    first.images.forgetSession(summary.sessionId);
    expect(first.images.serve(summary.sessionId, hashOf(data))?.mimeType).toBe('image/png');
    const page = await first.manager.getMessages({ directory: trashDir, sessionId: summary.sessionId });
    expect(page.summary.directory).toBe(moved.to);
    expect(page.summary.live).toBe(false);
  });

  test('write and run entry points attach a cold session on demand', async () => {
    const first = harness();
    const model = firstCatalogModel();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'earlier', timestamp: 1 });
    await first.manager.dispose(summary.sessionId);

    const second = harness(authenticatedGeneration());
    expect(second.lifecycle.get(summary.sessionId)).toBeUndefined();
    await second.manager.sendHostMessage(summary.sessionId, { customType: 'note', content: 'a note', display: false, persistWhenIdle: true });
    expect(second.lifecycle.get(summary.sessionId)).toBeDefined();
    await expect(second.manager.setModel(summary.sessionId, { provider: model.provider, id: model.id })).resolves.toMatchObject({ model: { provider: model.provider, id: model.id } });
    await expect(second.manager.setThinkingLevel(summary.sessionId, 'low')).resolves.toMatchObject({ level: 'low' });
    await expect(second.manager.reload(summary.sessionId)).resolves.toEqual({ reloaded: true });
    const entry = second.lifecycle.mustGet(summary.sessionId);
    const replies: string[] = [];
    entry.session.agent.streamFunction = (_model, context) => {
      replies.push(JSON.stringify(context.messages));
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop');
    };
    await second.manager.prompt(summary.sessionId, 'after reattach');
    await waitForSettled(entry.session);
    expect(replies.at(-1)).toContain('earlier');
    await second.manager.dispose(summary.sessionId);
  });

  test('a stale cached directory falls back to disk discovery before attaching', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'to be moved', timestamp: 1 });
    await first.manager.dispose(summary.sessionId);

    const second = harness();
    await second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    const source = SessionManager.findById(fs.realpathSync(projectDir), summary.sessionId);
    if (!source) throw new Error('Expected a persisted transcript');
    const content = fs.readFileSync(source, 'utf8');
    const newline = content.indexOf('\n');
    const header = z.record(z.string(), z.unknown()).parse(JSON.parse(content.slice(0, newline)));
    const destination = fs.realpathSync(fs.mkdtempSync(path.join(root, 'moved')));
    const sessionDir = SessionManager.create(destination).getSessionDir();
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(path.join(sessionDir, path.basename(source)), `${JSON.stringify({ ...header, cwd: destination })}\n${content.slice(newline + 1)}`);
    fs.unlinkSync(source);

    await second.manager.ensureAttachedById(summary.sessionId);

    expect(second.lifecycle.mustGet(summary.sessionId).directory).toBe(destination);
    await second.manager.dispose(summary.sessionId);
  });

  test('queue operations on a cold session are empty no-ops that do not attach it', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    first.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'persisted', timestamp: 1 });
    await first.manager.dispose(summary.sessionId);

    const second = harness();
    await expect(second.manager.abort(summary.sessionId, true)).resolves.toEqual({ steering: [], followUp: [] });
    await expect(second.manager.abort(summary.sessionId)).resolves.toBeUndefined();
    await expect(second.manager.removeQueued(summary.sessionId, 'followUp', 0)).resolves.toEqual({
      removed: null,
      queue: { steering: [], followUp: [], queueRevision: 0 },
    });
    await expect(second.manager.removeQueued(summary.sessionId, 'followUp', 0, { queueRevision: 1 })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    await second.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(second.manager.clearQueue(summary.sessionId)).toEqual({ steering: [], followUp: [] });
    expect(() => second.manager.clearQueue('ses_never_seen')).toThrow(expect.objectContaining({ code: 'SESSION_NOT_FOUND' }));
    await expect(second.manager.abort('ses_never_seen')).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(second.manager.removeQueued('ses_never_seen', 'steering', 0)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect(second.lifecycle.get(summary.sessionId)).toBeUndefined();
  });

  test('reattaching keeps the unread completion receipt, the project id, and the listed activity time', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({
      directory: projectDir,
      projectId: 'project-1',
      model: { provider: model.provider, id: model.id },
    });
    const entry = fixture.lifecycle.mustGet(summary.sessionId);
    entry.session.agent.streamFunction = () => streamTurn(assistantMessage(model, [{ type: 'text', text: 'done' }], 'stop'), 'stop');
    const settled = waitForSettled(entry.session);
    await fixture.manager.prompt(summary.sessionId, 'finish this');
    await settled;
    expect(fixture.stateStore.get(summary.sessionId)).toMatchObject({
      projectId: 'project-1',
      state: { execution: 'idle', completionUnread: true, completion: { outcome: 'succeeded' } },
    });

    await fixture.lifecycle.dispose(summary.sessionId, undefined, async () => undefined);
    expect(fixture.lifecycle.get(summary.sessionId)).toBeUndefined();
    const listedCold = (await fixture.manager.list({ directory: projectDir })).sessions.find((item) => item.sessionId === summary.sessionId);
    if (!listedCold) throw new Error('Expected the session to stay listed');
    expect(listedCold.live).toBe(false);

    const reattached = await fixture.manager.ensureAttachedById(summary.sessionId);
    expect(reattached.projectId).toBe('project-1');
    expect(fixture.stateStore.get(summary.sessionId)?.state).toMatchObject({ completionUnread: true, completion: { outcome: 'succeeded' } });
    const page = await fixture.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(page.summary).toMatchObject({ live: true, projectId: 'project-1', state: { completionUnread: true }, updatedAt: listedCold.updatedAt });
    await fixture.manager.dispose(summary.sessionId);
  });

  test('the Lead lineage writer reaches a cold subsession on disk and a live one in memory', async () => {
    const fixture = harness();
    const cold = await fixture.manager.create({ directory: projectDir });
    fixture.lifecycle.mustGet(cold.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'cold child', timestamp: 1 });
    await fixture.manager.dispose(cold.sessionId);
    const live = await fixture.manager.create({ directory: projectDir });
    fixture.lifecycle.mustGet(live.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'live child', timestamp: 1 });
    const writer = createLineageWriter({ sessionEntry: (sessionId) => fixture.lifecycle.get(sessionId), coldManagerOf: coldSessionManagerOpener });

    await writer.appendManagedLineage(cold.sessionId, 'lead-1');
    await writer.appendManagedLineage(live.sessionId, 'lead-1');

    expect((await discoverSessions()).find((item) => item.id === cold.sessionId)?.lineage).toMatchObject({
      kind: 'subsession', parentSessionId: 'lead-1', ownership: 'managed',
    });
    expect(lineageOfManager(fixture.lifecycle.mustGet(live.sessionId).session.sessionManager)).toMatchObject({ parentSessionId: 'lead-1', ownership: 'managed' });

    await writer.rollBackLineage(cold.sessionId);

    expect((await discoverSessions()).find((item) => item.id === cold.sessionId)?.lineage).toBeUndefined();
    expect(lineageOfManager(fixture.lifecycle.mustGet(live.sessionId).session.sessionManager)).toMatchObject({ parentSessionId: 'lead-1' });
    await expect(writer.appendManagedLineage('ses_never_seen', 'lead-1')).rejects.toThrow('Unknown subsession');
    await fixture.manager.dispose(live.sessionId);
  });

  test('an idle sweep releases the session and a later message resumes it without losing state', async () => {
    const shutdowns: string[] = [];
    const fixture = harness(authenticatedGeneration(), {
      idleReaper: { idleTtlMs: 0 },
      stubAssistantReply: [{ type: 'text', text: 'here you go' }],
      inputExtension: (pi) => pi.on('session_shutdown', (_event, ctx) => { shutdowns.push(ctx.sessionManager.getSessionId()); }),
    });
    const summary = await fixture.manager.create({
      directory: projectDir,
      projectId: 'project-1',
      model: { provider: firstCatalogModel().provider, id: firstCatalogModel().id },
    });
    await fixture.manager.prompt(summary.sessionId, 'show me a picture', [{ type: 'image', data: PNG_BASE64, mimeType: 'image/png' }]);
    await vi.waitFor(() => expect(fixture.lifecycle.mustGet(summary.sessionId).lastSettlement).not.toBeNull());
    const hash = hashOf(PNG_BASE64);
    expect(fixture.images.serve(summary.sessionId, hash)?.mimeType).toBe('image/png');

    expect(await fixture.manager.sweepIdleSessions()).toEqual([summary.sessionId]);
    expect(shutdowns).toEqual([summary.sessionId]);
    expect(fixture.lifecycle.get(summary.sessionId)).toBeUndefined();
    expect(fixture.manager.knownDirectoryOf(summary.sessionId)).toBeDefined();
    const cold = await fixture.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(cold.summary).toMatchObject({ live: false, projectId: 'project-1', state: { completionUnread: true } });
    expect(fixture.images.serve(summary.sessionId, hash)?.mimeType).toBe('image/png');

    await fixture.manager.prompt(summary.sessionId, 'and now continue');
    await vi.waitFor(() => expect(fixture.lifecycle.mustGet(summary.sessionId).lastSettlement).not.toBeNull());
    expect(fixture.lifecycle.mustGet(summary.sessionId).projectId).toBe('project-1');
    expect(fixture.stateStore.get(summary.sessionId)?.projectId).toBe('project-1');
    const resumed = await fixture.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(resumed.summary).toMatchObject({ live: true, projectId: 'project-1' });
    expect(userTextsOf(resumed.messages)).toEqual(['show me a picture', 'and now continue']);
    await fixture.manager.dispose(summary.sessionId);
  });

  test('input queued after the sweep chose the session cancels the eviction at the lock', async () => {
    const fixture = harness(authenticatedGeneration(), { idleReaper: { idleTtlMs: 0 } });
    const summary = await fixture.manager.create({ directory: projectDir });
    const entry = fixture.lifecycle.mustGet(summary.sessionId);
    const sweep = fixture.manager.sweepIdleSessions();
    entry.queuedMessages.followUp.push({ id: 1, text: 'queued before the eviction locked' });
    expect(await sweep).toEqual([]);
    expect(fixture.lifecycle.get(summary.sessionId)).toBe(entry);
    entry.queuedMessages.followUp.length = 0;
    await fixture.manager.dispose(summary.sessionId);
  });

  test('a message sent in the same tick as the idle sweep is delivered and the sweep stands down', async () => {
    const fixture = harness(authenticatedGeneration(), { idleReaper: { idleTtlMs: 0 }, stubAssistantReply: [{ type: 'text', text: 'done' }] });
    const summary = await fixture.manager.create({ directory: projectDir });
    const swept = fixture.manager.sweepIdleSessions();
    const sending = fixture.manager.prompt(summary.sessionId, 'sent while the sweep starts');
    await expect(sending).resolves.toEqual({ accepted: true });
    expect(await swept).toEqual([]);
    await vi.waitFor(() => expect(fixture.lifecycle.mustGet(summary.sessionId).lastSettlement).not.toBeNull());
    const page = await fixture.manager.getMessages({ directory: projectDir, sessionId: summary.sessionId });
    expect(userTextsOf(page.messages)).toEqual(['sent while the sweep starts']);
    await fixture.manager.dispose(summary.sessionId);
  });

  test('a message sent during the idle teardown waits for it and resumes the session', async () => {
    const gate = deferred<void>();
    const fixture = harness(authenticatedGeneration(), {
      idleReaper: { idleTtlMs: 0 },
      stubAssistantReply: [{ type: 'text', text: 'done' }],
      onSessionShutdown: () => gate.promise,
    });
    const summary = await fixture.manager.create({ directory: projectDir });
    fixture.lifecycle.mustGet(summary.sessionId).session.sessionManager.appendMessage({ role: 'user', content: 'earlier', timestamp: 1 });

    const sweep = fixture.manager.sweepIdleSessions();
    await vi.waitFor(() => expect(fixture.lifecycle.tearingDownEntries.has(summary.sessionId)).toBe(true));
    let sendError: Error | undefined;
    const sent = fixture.manager.prompt(summary.sessionId, 'sent during teardown').catch((error: Error) => { sendError = error; });
    const settled = vi.waitFor(() => expect(fixture.lifecycle.mustGet(summary.sessionId).lastSettlement).not.toBeNull());
    gate.resolve();

    expect(await sweep).toEqual([summary.sessionId]);
    await sent;
    expect(sendError).toBeUndefined();
    await settled;
    const resumed = fixture.lifecycle.mustGet(summary.sessionId);
    expect(resumed.session.messages[resumed.session.messages.length - 1]?.role).toBe('assistant');
    await fixture.manager.dispose(summary.sessionId);
  });
});

describe('codemode activation', () => {
  interface SettingsFile {
    extensions?: string[];
    defaultTools?: string[];
    steeringMode?: 'one-at-a-time' | 'all';
    followUpMode?: 'one-at-a-time' | 'all';
  }
  const globalSettings = () => path.join(agentDir, 'settings.json');
  const projectSettings = () => path.join(projectDir, '.pi', 'settings.json');
  const writeGlobal = (settings: SettingsFile) => {
    fs.writeFileSync(globalSettings(), JSON.stringify(settings));
  };
  const writeProject = (settings: SettingsFile) => {
    fs.mkdirSync(path.dirname(projectSettings()), { recursive: true });
    fs.writeFileSync(projectSettings(), JSON.stringify(settings));
  };
  const loadedTools = (session: AgentSession) => session.getAllTools().map((tool) => tool.name);
  const activeTools = (session: AgentSession) => session.getActiveToolNames();

  async function createSession(options: { projectTrusted?: boolean } = {}) {
    const testHarness = harness(undefined, options);
    const summary = await testHarness.manager.create({ directory: projectDir });
    const entry = testHarness.lifecycle.get(summary.sessionId);
    if (!entry) throw new Error('session entry is missing');
    return { ...testHarness, session: entry.session };
  }

  test('a new session starts with the saved queue delivery modes', async () => {
    writeGlobal({ steeringMode: 'all', followUpMode: 'all' });
    const { session } = await createSession();
    expect(session.agent.steeringMode).toBe('all');
    expect(session.agent.followUpMode).toBe('all');
  });

  test('a default session loads and activates codemode', async () => {
    const { session } = await createSession();
    expect(loadedTools(session)).toContain('codemode');
    expect(activeTools(session)).toContain('codemode');
  });

  test('a global exclusion keeps codemode off', async () => {
    writeGlobal({ extensions: ['-builtin:codemode'] });
    const { session } = await createSession();
    expect(loadedTools(session)).not.toContain('codemode');
    expect(activeTools(session)).not.toContain('codemode');
  });

  test('a trusted project exclusion overrides the global default', async () => {
    writeProject({ extensions: ['-builtin:codemode'] });
    const { session } = await createSession({ projectTrusted: true });
    expect(loadedTools(session)).not.toContain('codemode');
    expect(activeTools(session)).not.toContain('codemode');
  });

  test('a trusted project inclusion overrides a global exclusion', async () => {
    writeGlobal({ extensions: ['-builtin:codemode'] });
    writeProject({ extensions: ['+builtin:codemode'] });
    const { session } = await createSession({ projectTrusted: true });
    expect(loadedTools(session)).toContain('codemode');
    expect(activeTools(session)).toContain('codemode');
  });

  test('an untrusted project inclusion is ignored', async () => {
    writeGlobal({ extensions: ['-builtin:codemode'] });
    writeProject({ extensions: ['+builtin:codemode'] });
    const { session } = await createSession();
    expect(loadedTools(session)).not.toContain('codemode');
    expect(activeTools(session)).not.toContain('codemode');
  });

  test('defaultTools can keep a loaded codemode inactive', async () => {
    writeGlobal({ defaultTools: ['-codemode'] });
    const { session } = await createSession();
    expect(loadedTools(session)).toContain('codemode');
    expect(activeTools(session)).not.toContain('codemode');
  });

  test('reload follows the current global setting', async () => {
    writeGlobal({ extensions: ['-builtin:codemode'] });
    const { session, manager } = await createSession();
    expect(loadedTools(session)).not.toContain('codemode');

    fs.rmSync(globalSettings());
    await manager.reload(session.sessionId);
    expect(loadedTools(session)).toContain('codemode');
    expect(activeTools(session)).toContain('codemode');

    writeGlobal({ extensions: ['-builtin:codemode'] });
    await manager.reload(session.sessionId);
    expect(loadedTools(session)).not.toContain('codemode');
    expect(activeTools(session)).not.toContain('codemode');
  });
});

describe('host completion messages and queue removal', () => {
  test('preserves prompt display through live delivery and reopening the transcript', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = fixture.lifecycle.get(summary.sessionId);
    if (!entry) throw new Error('session entry is missing');

    const firstTurn = deferred<void>();
    const releaseFirst = deferred<void>();
    const providerInputs: unknown[] = [];
    entry.session.agent.streamFunction = (_model, context) => {
      providerInputs.push(context.messages);
      const first = providerInputs.length === 1;
      if (first) firstTurn.resolve();
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop', first ? releaseFirst.promise : undefined);
    };
    const settled = waitForSettled(entry.session);
    const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iF24AAAAASUVORK5CYII=' };
    const text = 'Read @scripts/activate.sh and [image-1.png]';
    const inputDisplay = { text, fileMentions: [{ name: 'scripts/activate.sh', path: '/project/scripts/activate.sh' }], imageNames: ['image-1.png'] };
    await fixture.manager.prompt(summary.sessionId, 'First model input', [image], inputDisplay);
    await firstTurn.promise;
    const queuedDisplay = {
      text: 'Read pialo://session/child?message=answer',
      imageNames: ['second.png'],
      contextParts: [{
        metadata: { pialoContext: { kind: 'session-message', sessionId: 'child', messageId: 'answer', sessionTitle: 'Child', excerpt: 'The answer' } },
      }],
    };
    const queued = promptMessageParams.parse({ sessionId: summary.sessionId, text: 'Second model input', images: [image], inputDisplay: queuedDisplay });
    await fixture.manager.followUp(queued.sessionId, queued.text, queued.images, queued.inputDisplay);
    await fixture.manager.followUp(summary.sessionId, 'Remove this prompt');
    await fixture.manager.removeQueued(summary.sessionId, 'followUp', 1);
    releaseFirst.resolve();
    await settled;

    const liveMessages = fixture.events.flatMap(({ event }) => event.type === 'message_start' && event.message.role === 'user' ? [event.message] : []);
    expect(liveMessages.map((message) => message.inputDisplay)).toEqual([inputDisplay, queuedDisplay]);
    expect(JSON.stringify(providerInputs)).toContain('First model input');
    expect(JSON.stringify(providerInputs)).toContain('Second model input');
    expect(JSON.stringify(providerInputs)).not.toContain('Remove this prompt');
    expect(JSON.stringify(providerInputs)).not.toContain('inputDisplay');

    await fixture.manager.dispose(summary.sessionId);
    const page = await fixture.manager.getMessages({ sessionId: summary.sessionId, directory: projectDir });
    const historyMessages = page.messages.filter((message) => message.role === 'user');
    expect(historyMessages.map((message) => message.inputDisplay)).toEqual([inputDisplay, queuedDisplay]);
  });

  test('stamps a delivered follow-up with the time it reached the conversation', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = fixture.lifecycle.get(summary.sessionId);
    if (!entry) throw new Error('session entry is missing');

    const firstTurn = deferred<void>();
    const releaseFirst = deferred<void>();
    entry.session.agent.streamFunction = () => {
      firstTurn.resolve();
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop', releaseFirst.promise);
    };
    const settled = waitForSettled(entry.session);
    await fixture.manager.prompt(summary.sessionId, 'First prompt');
    await firstTurn.promise;

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const queuedAt = Date.now();
      await fixture.manager.followUp(summary.sessionId, 'Second prompt');
      const deliveredAt = queuedAt + 60_000;
      vi.setSystemTime(deliveredAt);
      releaseFirst.resolve();
      await settled;

      const liveUsers = fixture.events.flatMap(({ event }) => (
        event.type === 'message_start' && event.message.role === 'user' ? [event.message] : []
      ));
      expect(liveUsers).toHaveLength(2);
      expect(liveUsers[1]?.timestamp).toBe(deliveredAt);

      await fixture.manager.dispose(summary.sessionId);
      const page = await fixture.manager.getMessages({ sessionId: summary.sessionId, directory: projectDir });
      const historyUsers = page.messages.filter((message) => message.role === 'user');
      expect(historyUsers[1]?.timestamp).toBe(deliveredAt);
    } finally {
      vi.useRealTimers();
    }
  });

  test('keeps a sent queue item off the composer queue until Pi delivers it', async () => {
    let submittedInputCalls = 0;
    const { lifecycle, manager, events } = harness(authenticatedGeneration(), {
      inputExtension: (pi) => pi.on('input', (event) => {
        if (event.text === 'Send this' && ++submittedInputCalls === 4) return { action: 'handled' };
        if (event.images?.length) return { action: 'transform', text: event.text, images: [] };
        return { action: 'continue' };
      }),
    });
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const started = deferred<void>();
    const release = deferred<void>();
    const reply = () => assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop');
    entry.session.agent.streamFunction = () => {
      started.resolve();
      return streamTurn(reply(), 'stop', release.promise);
    };
    const settled = waitForSettled(entry.session);
    await manager.prompt(sessionId, 'Initial message');
    await started.promise;
    try {
      await manager.followUp(sessionId, 'Send this');
      await manager.removeQueued(sessionId, 'followUp', 0);
      await manager.steer(sessionId, 'Send this', [{ type: 'image', data: PNG_BASE64, mimeType: 'image/png' }], { text: 'Sent from the queue strip' }, true);
      await manager.steer(sessionId, 'Send this');

      const queueEvents = events.flatMap(({ event }) => event.type === 'queue_update' ? [event] : []);
      expect(queueEvents.at(-2)?.steering).toEqual([]);
      expect(queueEvents.at(-2)?.submittedSteering).toEqual(['Sent from the queue strip']);
      const visible = queueEvents.at(-1);
      if (!visible) throw new Error('queue update is missing');
      expect(visible.steering).toEqual(['Send this']);
      expect(visible.submittedSteering).toEqual(['Sent from the queue strip']);
      const page = await manager.getMessages({ directory: projectDir, sessionId });
      expect(page.summary.queue?.steering).toEqual(['Send this']);
      expect(page.summary.queue?.submittedSteering).toEqual(['Sent from the queue strip']);
      expect(() => manager.clearQueue(sessionId, true)).toThrow('Wait for the sent message');
      const { removed, queue } = await manager.removeQueued(sessionId, 'steering', 0, { queueRevision: visible.queueRevision, expectedText: 'Send this' });
      expect(removed).toEqual({ text: 'Send this' });
      expect(queue.steering).toEqual([]);
      expect(queue.submittedSteering).toEqual(['Sent from the queue strip']);
    } finally {
      release.resolve();
      await settled;
      await manager.dispose(sessionId);
    }
    const delivered = events.flatMap(({ event }) => event.type === 'message_start' && event.message.role === 'user' ? [event.message.inputDisplay] : []);
    expect(delivered).toEqual([undefined, { text: 'Sent from the queue strip' }]);
    expect(submittedInputCalls).toBe(3);
    const deliveredImages = events.flatMap(({ event }) => event.type === 'message_start' && event.message.role === 'user' && Array.isArray(event.message.content)
      ? event.message.content.filter((part) => part.type === 'image') : []);
    expect(deliveredImages).toEqual([]);
  });

  test('withdraws a pending submitted steering item without disturbing other steering items', async () => {
    const { lifecycle, manager, events } = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const started = deferred<void>();
    const release = deferred<void>();
    const reply = () => assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop');
    entry.session.agent.streamFunction = () => {
      started.resolve();
      return streamTurn(reply(), 'stop', release.promise);
    };
    const settled = waitForSettled(entry.session);
    await manager.prompt(sessionId, 'Initial message');
    await started.promise;
    try {
      await manager.steer(sessionId, 'Submitted note', undefined, { text: 'Submitted note' }, true);
      await manager.steer(sessionId, 'Queued steer');
      const queueEvents = events.flatMap(({ event }) => event.type === 'queue_update' ? [event] : []);
      const visible = queueEvents.at(-1);
      if (!visible) throw new Error('queue update is missing');
      expect(visible.submittedSteering).toEqual(['Submitted note']);
      expect(visible.steering).toEqual(['Queued steer']);

      const withdrawn = await manager.removeQueued(sessionId, 'steering', 0, {
        queueRevision: visible.queueRevision,
        expectedText: 'Submitted note',
        submitted: true,
      });
      expect(withdrawn.removed).toMatchObject({ text: 'Submitted note' });
      expect(withdrawn.queue.submittedSteering).toBeUndefined();
      expect(withdrawn.queue.steering).toEqual(['Queued steer']);

      const late = await manager.removeQueued(sessionId, 'steering', 0, {
        queueRevision: withdrawn.queue.queueRevision,
        expectedText: 'Submitted note',
        submitted: true,
      });
      expect(late.removed).toBeNull();
    } finally {
      release.resolve();
      await settled;
      await manager.dispose(sessionId);
    }
    const userTexts = events.flatMap(({ event }) => (
      event.type === 'message_start' && event.message.role === 'user' && Array.isArray(event.message.content)
        ? event.message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
        : []
    ));
    expect(userTexts).not.toContain('Submitted note');
    expect(userTexts).toContain('Queued steer');
  });

  test('delivers a submitted steering message when its input hook outlasts the active turn', async () => {
    const inputStarted = deferred<void>();
    const finishInput = deferred<void>();
    const { lifecycle, manager, events } = harness(authenticatedGeneration(), {
      inputExtension: (pi) => pi.on('input', async (event) => {
        if (event.text === 'Delayed input') {
          inputStarted.resolve();
          await finishInput.promise;
        }
        return { action: 'continue' };
      }),
    });
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const started = deferred<void>();
    const release = deferred<void>();
    entry.session.agent.streamFunction = () => {
      started.resolve();
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop', release.promise);
    };
    const firstSettled = waitForSettled(entry.session);
    await manager.prompt(sessionId, 'Initial message');
    await started.promise;
    const sent = manager.steer(sessionId, 'Delayed input', undefined, { text: 'Delayed input' }, true);
    await inputStarted.promise;
    release.resolve();
    await firstSettled;
    finishInput.resolve();
    await sent;
    await entry.session.waitForIdle();
    const userMessages = events.flatMap(({ event }) => event.type === 'message_start' && event.message.role === 'user' ? [event.message.inputDisplay] : []);
    expect(userMessages).toEqual([undefined, { text: 'Delayed input' }]);
    await manager.dispose(sessionId);
  });

  test('starts queued inputs with the new plugin setting after the current turn settles', async () => {
    let enabled = true;
    const { lifecycle, manager, events } = harness(authenticatedGeneration(), { delegationEnabled: () => enabled });
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const firstRequest = deferred<void>();
    const release = deferred<void>();
    const seen: boolean[] = [];
    const seenOldReport: boolean[] = [];
    entry.session.agent.streamFunction = (_model, context) => {
      seen.push(context.messages.some((message) => message.role === 'system' && JSON.stringify(message).includes('A subagent report is a statement, not proof')));
      seenOldReport.push(context.messages.some((message) => JSON.stringify(message).includes('FIXTURE_OLD_REPORT')));
      if (seen.length === 1) firstRequest.resolve();
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop', seen.length === 1 ? release.promise : undefined);
    };
    await manager.prompt(sessionId, 'First message');
    await firstRequest.promise;
    const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iF24AAAAASUVORK5CYII=' };
    await manager.followUp(sessionId, 'Queued message', [image], { imageNames: ['fixture.png'] });
    const controller = createDelegationSettingController({
      isEnabled: { subagents: () => enabled, subsessions: () => enabled },
      stopActive: async () => {},
      sessions: () => lifecycle.sessions.values(),
      inputQueue: () => manager.inputQueue,
      onChanged: () => {},
      sendCompletion: async ({ session }, content, details) => {
        await manager.sendHostMessage(session.sessionId, { customType: 'subagent-completion', content, details, display: false, wakeIfIdle: true });
      },
    });
    controller.enqueueSubagentCompletion(entry, {
      childSessionId: 'old-child',
      role: 'worker',
      description: 'old run',
      execution: { executionId: 'old-execution', status: 'completed', startedAt: 0 },
      report: 'FIXTURE_OLD_REPORT',
    });
    enabled = false;
    await controller.apply(false);
    expect(controller.activationState()).toBe('applying');
    await manager.followUp(sessionId, 'During apply');
    release.resolve();
    await vi.waitFor(() => expect(seen).toEqual([true, false, false]));
    expect(seenOldReport).toEqual([false, false, false]);
    expect(controller.activationState()).toBe('disabled');
    const replayed = events.flatMap(({ event }) => event.type === 'message_start' && event.message.role === 'user' ? [event.message.inputDisplay] : []);
    expect(replayed[1]?.imageNames).toEqual(['fixture.png']);
    const messages = entry.session.sessionManager.getEntries().flatMap((item) => (
      item.type === 'message' && item.message.role === 'user' ? [JSON.stringify(item.message.content)] : []
    ));
    expect(messages).toHaveLength(3);
    expect(messages[1]).toContain('Queued message');
    expect(messages[1]).toContain('image/png');
    expect(messages[2]).toContain('During apply');
    await manager.dispose(sessionId);
  });

  test('clearing the queue cancels the replay waiting for the first title', async () => {
    const titleStarted = deferred<void>();
    const releaseTitle = deferred<void>();
    const { lifecycle, manager } = harness(authenticatedGeneration(), {
      claimFirstInput: async () => { titleStarted.resolve(); await releaseTitle.promise; },
    });
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const releaseReload = deferred<void>();
    const reload = entry.session.reload.bind(entry.session);
    vi.spyOn(entry.session, 'reload').mockImplementationOnce(async () => { await releaseReload.promise; await reload(); });
    const controller = createDelegationSettingController({
      isEnabled: { subagents: () => false, subsessions: () => false },
      stopActive: async () => {},
      sessions: () => lifecycle.sessions.values(),
      inputQueue: () => manager.inputQueue,
      onChanged: () => {},
    });
    const applying = controller.apply(false);
    await manager.prompt(sessionId, 'Canceled before replay');
    releaseReload.resolve();
    await titleStarted.promise;
    expect(manager.clearQueue(sessionId).followUp).toEqual([{ text: 'Canceled before replay' }]);
    releaseTitle.resolve();
    await applying;
    expect(entry.session.messages.filter((message) => message.role === 'user')).toEqual([]);
    expect(controller.activationState()).toBe('disabled');
    await manager.dispose(sessionId);
  });

  test('a failed reload stays failed and can be retried without skipping healthy sessions', async () => {
    let enabled = true;
    const { lifecycle, manager } = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const create = () => manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const first = lifecycle.mustGet((await create()).sessionId);
    const healthy = lifecycle.mustGet((await create()).sessionId);
    vi.spyOn(first.session, 'reload').mockRejectedValueOnce(new Error('Fixture reload failure'));
    const healthyReload = vi.spyOn(healthy.session, 'reload');
    const controller = createDelegationSettingController({
      isEnabled: { subagents: () => enabled, subsessions: () => enabled },
      stopActive: async () => {},
      sessions: () => lifecycle.sessions.values(),
      inputQueue: () => manager.inputQueue,
      onChanged: () => {},
    });
    enabled = false;
    const applying = controller.apply(false);
    expect(controller.activationState()).toBe('applying');
    await applying;
    expect(controller.activationState()).toBe('failed');
    expect(healthyReload).toHaveBeenCalledTimes(1);
    await expect(manager.prompt(first.session.sessionId, 'Wait for the retry')).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    await controller.apply(false);
    expect(controller.activationState()).toBe('disabled');
    await manager.dispose(first.session.sessionId);
    await manager.dispose(healthy.session.sessionId);
  });

  test('a host notification wakes an idle session and reaches the model once', async () => {
    const { lifecycle, manager } = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const contextSeen: string[] = [];
    entry.session.agent.streamFunction = (_model, context) => {
      contextSeen.push(JSON.stringify(context.messages));
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop');
    };

    await manager.prompt(sessionId, 'Start the parent run');
    await entry.session.waitForIdle();
    await manager.sendHostMessage(sessionId, {
      customType: 'subagent-completion',
      content: 'FIXTURE_IDLE_REPORT',
      display: false,
      wakeIfIdle: true,
    });
    await entry.session.waitForIdle();

    expect(contextSeen).toHaveLength(2);
    expect(contextSeen[1]).toContain('FIXTURE_IDLE_REPORT');
    const reports = entry.session.sessionManager.getBranch()
      .filter((item) => item.type === 'custom_message' && item.customType === 'subagent-completion');
    expect(reports).toHaveLength(1);
  });

  test('sendHostMessage with wakeIfIdle resolves as soon as the wake turn starts instead of waiting for it to finish', async () => {
    const { lifecycle, manager } = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    const wakeStarted = deferred<void>();
    const releaseWake = deferred<void>();
    entry.session.agent.streamFunction = () => {
      wakeStarted.resolve();
      return streamTurn(
        assistantMessage(model, [{ type: 'text', text: 'woken reply' }], 'stop'),
        'stop',
        releaseWake.promise,
      );
    };

    await manager.sendHostMessage(sessionId, {
      customType: 'side-sessions-event',
      content: 'FIXTURE_WAKE_EVENT',
      display: false,
      wakeIfIdle: true,
    });
    await wakeStarted.promise;
    expect(entry.session.isStreaming).toBe(true);
    releaseWake.resolve();
    await entry.session.waitForIdle();
  });

  test('readTranscriptPage reads a cold session without attaching it and enforces strictCursor', async () => {
    const { lifecycle, manager } = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const { sessionId } = await manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } });
    const entry = lifecycle.mustGet(sessionId);
    entry.session.agent.streamFunction = () => streamTurn(assistantMessage(model, [{ type: 'text', text: 'cold reply' }], 'stop'), 'stop');

    await manager.prompt(sessionId, 'cold question');
    await entry.session.waitForIdle();
    await manager.dispose(sessionId);
    expect(lifecycle.get(sessionId)).toBeUndefined();

    const page = await manager.readTranscriptPage({ directory: projectDir, sessionId, limit: 10, strictCursor: true });
    expect(page.messages.length).toBeGreaterThanOrEqual(2);
    expect(lifecycle.get(sessionId)).toBeUndefined();

    await expect(
      manager.readTranscriptPage({ directory: projectDir, sessionId, beforeEntryId: 'missing-entry-id', strictCursor: true }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('removing a queued message while a host notification is pending does not duplicate it or start an extra turn', async () => {
    const testHarness = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await testHarness.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = testHarness.lifecycle.get(summary.sessionId);
    if (!entry) throw new Error('session entry is missing');

    const turnOneStarted = deferred<void>();
    const releaseTurnOne = deferred<void>();
    const providerCalls: number[] = [];

    entry.session.agent.streamFunction = () => {
      const callIndex = providerCalls.length + 1;
      providerCalls.push(callIndex);
      if (callIndex === 1) {
        turnOneStarted.resolve();
        return streamTurn(
          assistantMessage(model, [{ type: 'text', text: 'first reply' }], 'stop'),
          'stop',
          releaseTurnOne.promise,
        );
      }
      return streamTurn(
        assistantMessage(model, [{ type: 'text', text: `reply ${callIndex}` }], 'stop'),
        'stop',
      );
    };

    const settled = waitForSettled(entry.session);
    await testHarness.manager.prompt(summary.sessionId, 'first prompt');
    await turnOneStarted.promise;

    await testHarness.manager.sendHostMessage(summary.sessionId, {
      customType: 'subagent-completion',
      content: 'Subagent audit finished with status completed.',
      display: false,
      details: { childSessionId: 'child-1' },
    });
    await testHarness.manager.followUp(summary.sessionId, 'keep me');
    await testHarness.manager.followUp(summary.sessionId, 'drop me');
    await testHarness.manager.removeQueued(summary.sessionId, 'followUp', 1, {
      expectedText: 'drop me',
    });

    releaseTurnOne.resolve();
    await settled;

    expect(providerCalls).toEqual([1, 2]);
    const branch = entry.session.sessionManager.getBranch();
    const userTexts = branch.flatMap((branchEntry) => {
      if (branchEntry.type !== 'message' || branchEntry.message.role !== 'user') return [];
      const { content } = branchEntry.message;
      return [
        Array.isArray(content)
          ? content.filter((part) => part.type === 'text').map((part) => part.text).join('')
          : content,
      ];
    });
    expect(userTexts).toEqual(['first prompt', 'keep me']);
    const customEntries = branch
      .filter((branchEntry) => branchEntry.type === 'custom_message' && branchEntry.customType === 'subagent-completion');
    expect(customEntries).toHaveLength(1);
    expect(customEntries[0]).toMatchObject({
      type: 'custom_message',
      customType: 'subagent-completion',
      content: 'Subagent audit finished with status completed.',
      details: { childSessionId: 'child-1' },
    });
  });

  test('removing a queued message after a host notification was already flushed does not revive it as a new turn', async () => {
    const testHarness = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await testHarness.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = testHarness.lifecycle.get(summary.sessionId);
    if (!entry) throw new Error('session entry is missing');

    const turnOneStarted = deferred<void>();
    const releaseTurnOne = deferred<void>();
    const turnTwoStarted = deferred<void>();
    const releaseTurnTwo = deferred<void>();
    const providerCalls: number[] = [];

    entry.session.agent.streamFunction = () => {
      const callIndex = providerCalls.length + 1;
      providerCalls.push(callIndex);
      if (callIndex === 1) {
        turnOneStarted.resolve();
        return streamTurn(
          assistantMessage(
            model,
            [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'missing.txt' } }],
            'toolUse',
          ),
          'toolUse',
          releaseTurnOne.promise,
        );
      }
      if (callIndex === 2) {
        turnTwoStarted.resolve();
        return streamTurn(
          assistantMessage(model, [{ type: 'text', text: 'final report' }], 'stop'),
          'stop',
          releaseTurnTwo.promise,
        );
      }
      return streamTurn(
        assistantMessage(model, [{ type: 'text', text: `unexpected turn ${callIndex}` }], 'stop'),
        'stop',
      );
    };

    const settled = waitForSettled(entry.session);
    await testHarness.manager.prompt(summary.sessionId, 'review');
    await turnOneStarted.promise;

    await testHarness.manager.sendHostMessage(summary.sessionId, {
      customType: 'subagent-completion',
      content: 'Subagent audit finished with status completed.',
      display: false,
      details: { childSessionId: 'child-1' },
    });

    releaseTurnOne.resolve();
    await turnTwoStarted.promise;

    await testHarness.manager.followUp(summary.sessionId, 'cancel this');
    await testHarness.manager.removeQueued(summary.sessionId, 'followUp', 0, {
      expectedText: 'cancel this',
    });

    releaseTurnTwo.resolve();
    await settled;

    expect(providerCalls).toEqual([1, 2]);
    const customEntries = entry.session.sessionManager
      .getBranch()
      .filter((branchEntry) => branchEntry.type === 'custom_message' && branchEntry.customType === 'subagent-completion');
    expect(customEntries).toHaveLength(1);
    expect(customEntries[0]).toMatchObject({
      type: 'custom_message',
      customType: 'subagent-completion',
      details: { childSessionId: 'child-1' },
    });
  });
});

describe('delegated sessions', () => {
  const scoutConfig = (): ResolvedDelegationConfig => ({
    role: {
      source: 'builtin:scout',
      scope: 'builtin',
      file: null,
      name: 'scout',
      description: 'Read-only scout.',
      prompt: 'You are a read-only scout.',
      version: null,
      effective: true,
    },
    model: { provider: 'fixture', id: 'parent' },
    thinking: 'off',
    toolCeiling: { kind: 'readOnly', allowed: ['read', 'grep', 'find', 'ls'] },
    maxTurns: undefined,
  });

  const ceilingLoaded = (loader: DefaultResourceLoader | undefined): boolean =>
    (loader?.getExtensions().extensions ?? []).some((extension) => extension.path === `<inline:${DELEGATION_CEILING_EXTENSION_NAME}>`);
  const rolePromptLoaded = (loader: DefaultResourceLoader | undefined): boolean =>
    (loader?.getExtensions().extensions ?? []).some((extension) => extension.path === `<inline:${DELEGATION_ROLE_INSTRUCTIONS_EXTENSION_NAME}>`);

  test('the extension host installs the role tool ceiling and instructions only for a delegated session', async () => {
    const extensions = createExtensionsHost({ toolResponses: createToolResponseRegistry() });
    const settings = buildSessionSettings(projectDir, false, () => true);
    const delegated = await extensions.buildResourceLoader(projectDir, settings, 'delegated-1', scoutConfig());
    expect(ceilingLoaded(delegated)).toBe(true);
    expect(rolePromptLoaded(delegated)).toBe(true);
    const plain = await extensions.buildResourceLoader(projectDir, settings, 'plain-1');
    expect(ceilingLoaded(plain)).toBe(false);
    expect(rolePromptLoaded(plain)).toBe(false);
  });

  test('a delegated session publishes lineage and title on creation but never brings its historical role ceiling back after reopen', async () => {
    const loaders: DefaultResourceLoader[] = [];
    let enabled = true;
    const { manager, lifecycle, created: publishedCreated } = harness(authenticatedGeneration(), {
      resourceLoaders: loaders,
      delegationEnabled: () => enabled,
    });
    const delegation = scoutConfig();
    const model = firstCatalogModel();
    const lineage = { kind: 'subsession' as const, parentSessionId: 'parent-1', sourceSubagentId: 'tool-1' };

    const created = await manager.create({
      directory: projectDir,
      title: 'Scout review',
      model: { provider: model.provider, id: model.id },
      thinkingLevel: 'off',
      lineage,
      delegation,
    });
    expect(created.title).toBe('Scout review');
    expect(created.lineage).toEqual(lineage);
    expect(publishedCreated[0]).toMatchObject({ sessionId: created.sessionId, title: 'Scout review', lineage });
    expect(readDelegationConfig(lifecycle.mustGet(created.sessionId).session.sessionManager.getBranch())).toEqual(delegation);
    expect(ceilingLoaded(loaders[0])).toBe(true);
    expect(rolePromptLoaded(loaders[0])).toBe(true);

    const seenPrompts: string[] = [];
    const installCapture = (session: AgentSession): void => {
      session.agent.streamFunction = () => {
        seenPrompts.push(session.systemPrompt);
        return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop');
      };
    };

    const entry = lifecycle.mustGet(created.sessionId);
    installCapture(entry.session);
    const firstSettled = waitForSettled(entry.session);
    await manager.prompt(created.sessionId, 'first turn');
    await firstSettled;
    expect(seenPrompts[0]).toContain('You are a read-only scout.');

    enabled = false;
    const pausedSettled = waitForSettled(entry.session);
    await manager.prompt(created.sessionId, 'paused turn');
    await pausedSettled;
    expect(seenPrompts[1]).not.toContain('You are a read-only scout.');

    enabled = true;
    await manager.dispose(created.sessionId);
    await manager.ensureAttached(created.sessionId, created.directory);
    const reopened = lifecycle.mustGet(created.sessionId);
    expect(readDelegationConfig(reopened.session.sessionManager.getBranch())).toEqual(delegation);
    expect(ceilingLoaded(loaders[1])).toBe(false);
    expect(rolePromptLoaded(loaders[1])).toBe(false);
    installCapture(reopened.session);
    const reopenedSettled = waitForSettled(reopened.session);
    await manager.prompt(created.sessionId, 'after reopen');
    await reopenedSettled;
    expect(seenPrompts[2]).not.toContain('You are a read-only scout.');

    const plain = await manager.create({ directory: projectDir });
    expect(readDelegationConfig(lifecycle.mustGet(plain.sessionId).session.sessionManager.getBranch())).toBeNull();
    expect(ceilingLoaded(loaders[2])).toBe(false);
    expect(rolePromptLoaded(loaders[2])).toBe(false);
  });

  test('publishCreated stamps briefOwed when readBriefOwed returns true', async () => {
    const { manager, created } = harness(undefined, {
      readBriefOwed: () => true,
    });
    const summary = await manager.create({
      id: 'brief-owed-child',
      directory: projectDir,
      lineage: { kind: 'subsession', parentSessionId: 'parent-session' },
    });
    expect(summary.briefOwed).toBe(true);
    expect(created[0]).toMatchObject({ sessionId: 'brief-owed-child', briefOwed: true });
  });

  test('sendHostMessage persistWhenIdle writes idle note immediately, agent followUp skips onUserInputQueued, and dispose passes entry', async () => {
    const queuedForUser: string[] = [];
    const disposedCalls: Array<{ sessionId: string; entryDefined: boolean; duringDisposeLifecycleHasEntry: boolean }> = [];
    interface LifecycleRef {
      current?: ReturnType<typeof createSessionLifecycle>;
    }
    const lifecycleRef: LifecycleRef = {};
    const testHarness = harness(authenticatedGeneration(), {
      onUserInputQueued: (sessionId) => { queuedForUser.push(sessionId); },
      onSessionDisposed: (sessionId, entry) => {
        disposedCalls.push({
          sessionId,
          entryDefined: entry !== undefined && entry.session.sessionManager.getEntries().length > 0,
          duringDisposeLifecycleHasEntry: lifecycleRef.current?.get(sessionId) !== undefined,
        });
      },
    });
    lifecycleRef.current = testHarness.lifecycle;

    const model = firstCatalogModel();
    const summary = await testHarness.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
      thinkingLevel: 'off',
    });
    const entry = testHarness.lifecycle.mustGet(summary.sessionId);

    // 1. persistWhenIdle while idle appends the custom message immediately without starting a turn.
    let modelCalls = 0;
    const turnStarted = deferred<void>();
    const releaseTurn = deferred<void>();
    entry.session.agent.streamFunction = () => {
      modelCalls += 1;
      turnStarted.resolve();
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop', releaseTurn.promise);
    };

    await testHarness.manager.sendHostMessage(summary.sessionId, {
      customType: 'subsession-parent-deleted',
      content: '<system-reminder>\nDetached\n</system-reminder>',
      display: false,
      persistWhenIdle: true,
    });
    expect(modelCalls).toBe(0);
    expect(entry.session.isStreaming).toBe(false);
    const persisted = entry.session.sessionManager.getBranch()
      .filter((item) => item.type === 'custom_message' && item.customType === 'subsession-parent-deleted');
    expect(persisted).toHaveLength(1);

    // 2. While streaming, followUp(..., 'agent') skips onUserInputQueued; user followUp fires it.
    const settled = waitForSettled(entry.session);
    await testHarness.manager.prompt(summary.sessionId, 'run turn');
    await turnStarted.promise;
    await testHarness.manager.followUp(summary.sessionId, 'from subsession', undefined, undefined, 'agent');
    expect(queuedForUser).toEqual([]);
    await testHarness.manager.followUp(summary.sessionId, 'from user');
    expect(queuedForUser).toEqual([summary.sessionId]);
    releaseTurn.resolve();
    await settled;

    // 3. dispose passes the torn-down entry even after lifecycle.sessions removes it.
    await testHarness.manager.dispose(summary.sessionId);
    expect(disposedCalls).toEqual([{
      sessionId: summary.sessionId,
      entryDefined: true,
      duringDisposeLifecycleHasEntry: false,
    }]);
  });
});

describe('relocating a session directory', () => {
  test('disposes the live session and moves its transcript to the destination', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const destination = path.join(root, 'relocated-project');
    fs.mkdirSync(destination, { recursive: true });
    const liveEntry = fixture.lifecycle.get(summary.sessionId);
    liveEntry?.session.sessionManager.appendMessage({
      role: 'user',
      content: 'keep this message',
      timestamp: 1,
    });
    const liveFile = liveEntry?.session.sessionManager.getSessionFile();
    expect(liveFile && fs.existsSync(liveFile)).toBe(true);

    const moved = await fixture.manager.relocateSessionDirectory({
      sessionId: summary.sessionId,
      sourceDirectory: projectDir,
      destinationDirectory: destination,
    });

    const canonicalDestination = fs.realpathSync(destination);
    expect(moved.to).toBe(canonicalDestination);
    expect(fixture.lifecycle.get(summary.sessionId)).toBeUndefined();
    expect(await fixture.manager.directoryOf(summary.sessionId)).toBe(canonicalDestination);
    const listed = await fixture.manager.list({ directory: canonicalDestination });
    expect(listed.sessions.map((session) => session.sessionId)).toContain(summary.sessionId);

    const original = await fixture.manager.list({ directory: fs.realpathSync(projectDir) });
    expect(original.sessions.map((session) => session.sessionId)).not.toContain(summary.sessionId);
  });

  test('relocating an unsaved live session retains stateStore and closes canonical realpath', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const realSource = path.join(root, 'real-relocate-src');
    const symlinkSource = path.join(root, 'link-relocate-src');
    const destination = path.join(root, 'relocated-unsaved-dest');
    fs.mkdirSync(realSource, { recursive: true });
    fs.mkdirSync(destination, { recursive: true });
    fs.symlinkSync(realSource, symlinkSource, 'dir');

    const summary = await fixture.manager.create({
      directory: symlinkSource,
      model: { provider: model.provider, id: model.id },
    });
    expect(fixture.stateStore.get(summary.sessionId)?.directory).toBe(fs.realpathSync(realSource));
    const closeSpy = vi.spyOn(fixture.lifecycle, 'closeDirectory');
    const reopenSpy = vi.spyOn(fixture.lifecycle, 'reopenDirectory');

    const moved = await fixture.manager.relocateSessionDirectory({
      sessionId: summary.sessionId,
      sourceDirectory: symlinkSource,
      destinationDirectory: destination,
    });

    const canonicalDestination = fs.realpathSync(destination);
    expect(moved.to).toBe(canonicalDestination);
    expect(fixture.stateStore.get(summary.sessionId)?.directory).toBe(canonicalDestination);
    expect(closeSpy).toHaveBeenCalledWith(path.resolve(symlinkSource));
    expect(closeSpy).toHaveBeenCalledWith(fs.realpathSync(realSource));
    expect(reopenSpy).toHaveBeenCalledWith(path.resolve(symlinkSource));
    expect(reopenSpy).toHaveBeenCalledWith(fs.realpathSync(realSource));
  });
});

describe('turn-boundary relocation', () => {
  test('a same-directory move keeps the live session and writes no relocation entry', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = fixture.lifecycle.mustGet(summary.sessionId);

    const moved = await fixture.manager.relocateSessionDirectory({
      sessionId: summary.sessionId,
      sourceDirectory: projectDir,
      destinationDirectory: projectDir,
    });

    expect(moved.to).toBe(fs.realpathSync(projectDir));
    expect(fixture.lifecycle.get(summary.sessionId)).toBe(entry);
    const relocations = entry.session.sessionManager.getBranch().filter((branchEntry) => (
      branchEntry.type === 'custom' && branchEntry.customType === 'pialo.session.directory-relocation'
    ));
    expect(relocations).toHaveLength(0);
  });

  test('a stale source directory still moves the transcript from its recorded directory', async () => {
    const writer = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await writer.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = writer.lifecycle.mustGet(summary.sessionId);
    entry.session.sessionManager.appendMessage({
      role: 'user',
      content: 'keep this transcript',
      timestamp: 1,
    });
    const recorded = writer.stateStore.get(summary.sessionId)?.directory;
    expect(recorded).toBeDefined();
    const destination = path.join(root, 'moved-from-stale-source');
    fs.mkdirSync(destination, { recursive: true });
    const staleSource = path.join(root, 'removed-checkout-path');

    const restarted = harness(authenticatedGeneration());
    const moved = await restarted.manager.relocateSessionDirectory({
      sessionId: summary.sessionId,
      sourceDirectory: staleSource,
      destinationDirectory: destination,
      lockDirectory: false,
    });

    expect(moved.from).toBe(recorded);
    const canonicalDestination = fs.realpathSync(destination);
    const page = await restarted.manager.getMessages({ directory: canonicalDestination, sessionId: summary.sessionId });
    expect(page.messages.some((message) => (
      message.role === 'user'
      && JSON.stringify(message.content ?? '').includes('keep this transcript')
    ))).toBe(true);
    const original = await restarted.manager.list({ directory: fs.realpathSync(projectDir) });
    expect(original.sessions.map((session) => session.sessionId)).not.toContain(summary.sessionId);
  });

  test('a cold session whose source directory was deleted still moves to the primary project', async () => {
    const writer = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await writer.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const recorded = writer.stateStore.get(summary.sessionId)?.directory;
    expect(recorded).toBeDefined();

    const restarted = harness(authenticatedGeneration());
    expect(restarted.lifecycle.get(summary.sessionId)).toBeUndefined();
    expect(restarted.stateStore.get(summary.sessionId)?.directory).toBe(recorded);
    const destination = path.join(root, 'deleted-source-primary');
    fs.mkdirSync(destination, { recursive: true });
    fs.rmSync(projectDir, { recursive: true, force: true });

    const moved = await restarted.manager.relocateSessionDirectory({
      sessionId: summary.sessionId,
      sourceDirectory: projectDir,
      destinationDirectory: destination,
      lockDirectory: false,
    });

    expect(moved.to).toBe(fs.realpathSync(destination));
    expect(moved.from).toBe(recorded);
    expect(restarted.stateStore.get(summary.sessionId)?.directory).toBe(fs.realpathSync(destination));
  });

  test('lockDirectory: false keeps the source directory accepting other sessions during the move', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const moving = await fixture.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const destination = path.join(root, 'relocated-concurrent');
    fs.mkdirSync(destination, { recursive: true });
    const closeSpy = vi.spyOn(fixture.lifecycle, 'closeDirectory');

    const [moved, created] = await Promise.all([
      fixture.manager.relocateSessionDirectory({
        sessionId: moving.sessionId,
        sourceDirectory: projectDir,
        destinationDirectory: destination,
        lockDirectory: false,
      }),
      fixture.manager.create({ directory: projectDir, model: { provider: model.provider, id: model.id } }),
    ]);

    expect(moved.to).toBe(fs.realpathSync(destination));
    expect(created.sessionId).not.toBe(moving.sessionId);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(fixture.lifecycle.get(created.sessionId)?.directory).toBe(fs.realpathSync(projectDir));
  });
});

describe('worktree turn ending', () => {
  test('the armed finishTurn hook ends the turn while a worktree transition is pending', async () => {
    const pending = true;
    const fixture = harness(authenticatedGeneration(), { shouldEndTurn: () => pending });
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = fixture.lifecycle.mustGet(summary.sessionId);
    const finishTurn = entry.session.agent.finishTurn;
    expect(finishTurn).toBeDefined();
    // SAFETY: the hook reads only the pending transition flag and never inspects the turn context.
    const turn = {} as Parameters<NonNullable<typeof finishTurn>>[0];

    await expect(finishTurn?.(turn)).resolves.toEqual({ action: 'end' });
  });
});

describe('after-settlement hook and wake turn origin', () => {
  test('onAfterSessionSettled runs after the settled event and the published state', async () => {
    const observed = deferred<{ settledEvents: number; lastExecution: string | undefined; aborted: boolean }>();
    let events: SessionEventPayload[] = [];
    let records: SessionStateRecord[] = [];
    const fixture = harness(authenticatedGeneration(), {
      onAfterSessionSettled: (_sessionId, info) => {
        observed.resolve({
          settledEvents: events.filter((payload) => payload.event.type === 'agent_settled').length,
          lastExecution: records.at(-1)?.state.execution,
          aborted: info.aborted,
        });
      },
    });
    events = fixture.events;
    records = fixture.records;
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = fixture.lifecycle.mustGet(summary.sessionId);
    entry.session.agent.streamFunction = () => streamTurn(
      assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'),
      'stop',
    );

    const settled = waitForSettled(entry.session);
    await fixture.manager.prompt(summary.sessionId, 'run turn');
    await settled;

    const result = await observed.promise;
    expect(result).toEqual({ settledEvents: 1, lastExecution: 'idle', aborted: false });
  });

  test('a host wake turn reports the agent as the active turn origin', async () => {
    const fixture = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await fixture.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = fixture.lifecycle.mustGet(summary.sessionId);
    const started = deferred<void>();
    const release = deferred<void>();
    entry.session.agent.streamFunction = () => {
      started.resolve();
      return streamTurn(assistantMessage(model, [{ type: 'text', text: 'ok' }], 'stop'), 'stop', release.promise);
    };

    const settled = waitForSettled(entry.session);
    const wake = fixture.manager.sendHostMessage(summary.sessionId, {
      customType: 'subsession-completion',
      content: '<side-sessions-event>done</side-sessions-event>',
      display: false,
      wakeIfIdle: true,
    });
    await started.promise;
    expect(entry.activeTurnOrigin).toBe('agent');
    release.resolve();
    await Promise.all([wake, settled]);
  });
});

describe('turn_end entry ids', () => {
  test('a turn that ends on a tool result reports the assistant entry id of every turn', async () => {
    const testHarness = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await testHarness.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = testHarness.lifecycle.mustGet(summary.sessionId);
    let callCount = 0;
    entry.session.agent.streamFunction = () => {
      callCount += 1;
      return callCount === 1
        ? streamTurn(
          assistantMessage(model, [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'missing.txt' } }], 'toolUse'),
          'toolUse',
        )
        : streamTurn(assistantMessage(model, [{ type: 'text', text: 'final report' }], 'stop'), 'stop');
    };

    const settled = waitForSettled(entry.session);
    await testHarness.manager.prompt(summary.sessionId, 'inspect the file');
    await settled;

    const branch = entry.session.sessionManager.getBranch();
    const entryIdsOf = (role: 'assistant' | 'toolResult' | 'user'): string[] => branch
      .flatMap((branchEntry) => (
        branchEntry.type === 'message' && branchEntry.message.role === role ? [branchEntry.id] : []
      ));
    const assistantIds = entryIdsOf('assistant');
    const toolResultIds = entryIdsOf('toolResult');
    const userIds = entryIdsOf('user');
    const turnEntryIds = testHarness.events.flatMap((payload) => (
      payload.event.type === 'turn_end' ? [payload.event.entryId] : []
    ));

    expect(assistantIds).toHaveLength(2);
    expect(toolResultIds).toHaveLength(1);
    expect(turnEntryIds).toEqual(assistantIds);
    expect(turnEntryIds.some((entryId) => toolResultIds.includes(entryId ?? ''))).toBe(false);
    expect(turnEntryIds.some((entryId) => userIds.includes(entryId ?? ''))).toBe(false);
  });
});

describe('cold context breakdown and non-blocking cold reads', () => {
  test('getContextBreakdown reads a cold historical session without attaching an AgentSession', async () => {
    const first = harness(authenticatedGeneration());
    const model = firstCatalogModel();
    const summary = await first.manager.create({
      directory: projectDir,
      model: { provider: model.provider, id: model.id },
    });
    const entry = first.lifecycle.mustGet(summary.sessionId);
    entry.session.sessionManager.appendMessage({
      role: 'user',
      content: 'summarize this architecture',
      timestamp: Date.now() - 1_000,
    });
    entry.session.sessionManager.appendMessage({
      role: 'assistant',
      api: 'anthropic-messages',
      content: [{ type: 'text', text: 'Here is a breakdown of the module layout.' }],
      provider: model.provider,
      model: model.id,
      stopReason: 'stop',
      usage: {
        input: 1200,
        output: 300,
        cacheRead: 400,
        cacheWrite: 100,
        totalTokens: 2000,
        cost: { input: 0.01, output: 0.02, cacheRead: 0.001, cacheWrite: 0.002, total: 0.033 },
      },
      timestamp: Date.now(),
    });
    await first.manager.shutdown();

    const second = harness(authenticatedGeneration());
    const breakdown = await second.manager.getContextBreakdown({
      directory: projectDir,
      sessionId: summary.sessionId,
    });
    expect(second.lifecycle.sessions.has(summary.sessionId)).toBe(false);
    expect(breakdown.model).toBe(`${model.provider}/${model.id}`);
    expect(breakdown.usedTokens).toBe(2000);
    expect(breakdown.measured).toBe(true);
    expect(breakdown.compacted).toBe(false);
    expect(breakdown.systemTools?.map((tool) => tool.name)).toEqual(expect.arrayContaining(['read', 'bash', 'edit', 'write']));
    expect(breakdown.trendSteps).toHaveLength(1);
    await second.manager.shutdown();
  });

  test('getContextBreakdown rejects with SESSION_BUSY while the session is tearing down', async () => {
    const teardownStarted = deferred<void>();
    const teardownGate = deferred<void>();
    const fixture = harness(authenticatedGeneration(), {
      onSessionShutdown: async () => {
        teardownStarted.resolve();
        await teardownGate.promise;
      },
    });
    const summary = await fixture.manager.create({ directory: projectDir });

    const disposing = fixture.manager.dispose(summary.sessionId);
    await teardownStarted.promise;

    await expect(
      fixture.manager.getContextBreakdown({ directory: summary.directory, sessionId: summary.sessionId }),
    ).rejects.toMatchObject({ code: 'SESSION_BUSY' });

    teardownGate.resolve();
    await disposing;
    await fixture.manager.shutdown();
  });

  test('getMessages and getStats read from disk without waiting on an in-flight attach', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const entry = first.lifecycle.mustGet(summary.sessionId);
    entry.session.sessionManager.appendMessage({
      role: 'user',
      content: 'hello before restart',
      timestamp: Date.now(),
    });
    await first.manager.shutdown();

    const attachGate = deferred<void>();
    const attachStarted = deferred<void>();
    const second = harness(undefined, {
      inputExtension: (pi) => {
        pi.on('session_start', async () => {
          attachStarted.resolve();
          await attachGate.promise;
        });
      },
    });

    const attaching = second.manager.ensureAttached(summary.sessionId, summary.directory);
    await attachStarted.promise;

    const page = await second.manager.getMessages({
      directory: summary.directory,
      sessionId: summary.sessionId,
      limit: 10,
    });
    const stats = await second.manager.getStats(summary.sessionId, summary.directory);
    expect(page.messages).toHaveLength(1);
    expect(stats.stats.totalMessages).toBe(1);
    expect(second.lifecycle.sessions.has(summary.sessionId)).toBe(false);

    attachGate.resolve();
    await attaching;
    expect(second.lifecycle.sessions.has(summary.sessionId)).toBe(true);
    await second.manager.shutdown();
  });

  test('getMessages only projects images for messages selected into the returned page', async () => {
    const first = harness();
    const summary = await first.manager.create({ directory: projectDir });
    const entry = first.lifecycle.mustGet(summary.sessionId);
    const oldBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex').toString('base64');
    const recentBytes = Buffer.from('89504e470d0a1a0a0000000d494844520000000200000002080600000072b60d240000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex').toString('base64');
    entry.session.sessionManager.appendMessage({
      role: 'user',
      content: [{ type: 'image', data: oldBytes, mimeType: 'image/png' }],
      timestamp: Date.now() - 3_000,
    });
    entry.session.sessionManager.appendMessage({
      role: 'user',
      content: 'middle text',
      timestamp: Date.now() - 2_000,
    });
    entry.session.sessionManager.appendMessage({
      role: 'user',
      content: [{ type: 'image', data: recentBytes, mimeType: 'image/png' }],
      timestamp: Date.now() - 1_000,
    });
    await first.manager.shutdown();

    const second = harness();
    const projectedCalls: number[] = [];
    const originalProject = second.images.project.bind(second.images);
    second.images.project = (<Value,>(value: Value, sessionId: string): Value => {
      projectedCalls.push(1);
      return originalProject(value, sessionId);
    });

    const page = await second.manager.getMessages({
      directory: projectDir,
      sessionId: summary.sessionId,
      limit: 1,
    });
    expect(page.messages).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    expect(projectedCalls).toHaveLength(1);
    await second.manager.shutdown();
  });
});
