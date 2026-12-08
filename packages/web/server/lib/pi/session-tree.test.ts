import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, test } from 'vitest';
import { WebSocket, type RawData } from 'ws';

import { type ExtensionAPI, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { PROTOCOL_VERSION, type SessionSummary, type WireJson } from '@pialo/contracts';

import { createExtensionsHost } from './extensions-host.js';
import { createImageStore } from './image-store.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { createSessionDisk } from './session-disk.js';
import { createSessionLifecycle } from './session-lifecycle.js';
import { createPiSessionManager } from './session-manager.js';
import { createVisualizationStateStore } from '../visualize/state-store.js';
import { createVisualizationStore, VisualizationStoreError } from '../visualize/store.js';
import { createSessionStateStore } from './session-state.js';
import { buildSessionSettings } from './settings-view.js';
import { createSessionTreeRuntime } from './session-tree.js';
import type { SessionForkOptions } from './session-tree.js';
import { SESSION_LINEAGE_ENTRY_TYPE, hasAnySessionLineageHistory, lineageOfManager } from './session-lineage.js';
import { SUBSESSION_FORK_ENTRY_TYPE } from './session-fork-snapshot.js';
import { createToolResponseRegistry } from './tool-responses.js';
import { createWebUiRuntime } from './web-ui-context.js';
import { createPiWsServer } from './ws-server.js';
import type { PiRuntimeGeneration } from './runtime-generation.js';

let root = '';
let project = '';
let data = '';
let runtime: ModelRuntime;
let generation: PiRuntimeGeneration;

beforeAll(async () => {
  process.env.PI_OFFLINE = '1';
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-tree-runtime-'));
  process.env.PI_CODING_AGENT_DIR = path.join(base, 'agent');
  fs.mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
  runtime = await ModelRuntime.create({ allowModelNetwork: false, modelsPath: null });
  generation = { id: 1, runtime, providerIds: new Set(runtime.getProviders().map((provider) => provider.id)) };
});

afterAll(() => {
  const agent = process.env.PI_CODING_AGENT_DIR;
  delete process.env.PI_OFFLINE;
  delete process.env.PI_CODING_AGENT_DIR;
  if (agent) fs.rmSync(path.dirname(agent), { recursive: true, force: true });
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-tree-'));
  project = path.join(root, 'project');
  data = path.join(root, 'data');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

type HarnessExtension = ReturnType<NonNullable<Parameters<typeof createExtensionsHost>[0]['additionalFactories']>>[number];

async function harness(extension?: HarnessExtension) {
  const lifecycle = createSessionLifecycle();
  const stateStore = createSessionStateStore({ dataDir: data });
  stateStore.initialize();
  const disk = createSessionDisk({
    validateDirectoryPath: async (candidate) => ({ ok: true, directory: await fs.promises.realpath(candidate) }),
    buildSettings: buildSessionSettings,
    getGeneration: async () => generation,
    lifecycle,
    readState: (sessionId) => stateStore.get(sessionId)?.state,
    readArchivedSessions: async () => ({ ok: true, archivedAtById: new Map() }),
  });
  const toolResponses = createToolResponseRegistry();
  const visualizations = createVisualizationStore({ dataDir: data, sessions: disk });
  const visualizationStates = createVisualizationStateStore({ dataDir: data, publish: () => {}, canWriteSession: () => true });
  const visualizationForks = { ...visualizations, cloneStatesForFork: visualizationStates.cloneStatesForFork };
  const manager = createPiSessionManager({
    lifecycle,
    disk,
    images: createImageStore(),
    visualizations: visualizationForks,
    stateStore,
    generation: {
      getGeneration: async () => generation,
      settleCredentialWrites: async () => ({ settled: true, timedOut: false, failed: 0 }),
      refreshCatalogs: async () => ({ completed: true }),
      reset: () => {},
    },
    extensions: createExtensionsHost({
      toolResponses,
      additionalFactories: () => (extension ? [extension] : []),
    }),
    toolResponses,
    webUiRuntime: createWebUiRuntime({ publish: () => {}, notifyState: () => {} }),
    titles: {
      claimFirstInput: async () => {},
      startFirstTurn: async () => {},
      afterSettled: async () => {},
      runManualRename: async (_sessionId, run) => { await run(); },
    },
    buildSettings: buildSessionSettings,
    isPiResourceTrusted: () => false,
    publishEvent: () => {},
    publishState: () => {},
    publishCreated: () => {},
    publishDeleted: () => {},
    trash: async () => {},
  });
  const created: SessionSummary[] = [];
  const trust = createProjectTrustRuntime({ dataDir: data });
  const tree = createSessionTreeRuntime({
    sessionManager: manager,
    trust,
    agentDir: process.env.PI_CODING_AGENT_DIR ?? '',
    validateDirectory: async (candidate) => fs.promises.realpath(candidate),
    publishCreated: (summary) => created.push(summary),
    visualizations: visualizationForks,
  });
  return { manager, tree, created, visualizations, visualizationStates };
}

type Manager = ReturnType<typeof createPiSessionManager>;

// Every case here forks from a valid entry with no cancelling extension, so a
// cancelled result is a failure of the case, not a branch to handle.
const forkOk = async (tree: Awaited<ReturnType<typeof harness>>['tree'], sessionId: string, entryId: string, options: SessionForkOptions = {}) => {
  const forked = await tree.fork(sessionId, entryId, options);
  if (forked.cancelled) throw new Error('the fork was cancelled');
  return forked.session;
};

const usage = () => ({
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

const appendUser = (manager: Manager, sessionId: string, text: string): string => {
  const entry = manager.sessionEntry(sessionId);
  if (!entry) throw new Error('missing entry');
  return entry.session.sessionManager.appendMessage({
    role: 'user',
    content: [{ type: 'text', text }],
    timestamp: Date.now(),
  });
};

const appendAnswer = (manager: Manager, sessionId: string, text: string): string => {
  const entry = manager.sessionEntry(sessionId);
  if (!entry) throw new Error('missing entry');
  return entry.session.sessionManager.appendMessage({
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-responses',
    provider: 'openai',
    model: 'test',
    usage: usage(),
    stopReason: 'stop',
    timestamp: Date.now(),
  });
};

const appendToolCall = (manager: Manager, sessionId: string): string => {
  const entry = manager.sessionEntry(sessionId);
  if (!entry) throw new Error('missing entry');
  return entry.session.sessionManager.appendMessage({
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: {} }],
    api: 'openai-responses',
    provider: 'openai',
    model: 'test',
    usage: usage(),
    stopReason: 'toolUse',
    timestamp: Date.now(),
  });
};

const textMessages = (manager: Manager, sessionId: string): string[] => {
  const entry = manager.sessionEntry(sessionId);
  if (!entry) throw new Error('missing forked entry');
  return entry.session.sessionManager.buildSessionContext().messages.flatMap((message) => {
    if (message.role !== 'user' && message.role !== 'assistant') return [];
    const content = message.content;
    if (!Array.isArray(content)) return [content];
    return content.flatMap((part) => (part.type === 'text' ? [part.text] : []));
  });
};

const seedTwoTurns = (manager: Manager, sessionId: string) => {
  appendUser(manager, sessionId, 'first question');
  const firstAnswer = appendAnswer(manager, sessionId, 'first answer');
  appendUser(manager, sessionId, 'second question');
  const secondAnswer = appendAnswer(manager, sessionId, 'second answer');
  return { firstAnswer, secondAnswer };
};

describe('session tree runtime', () => {
  test('navigates before a user message that is the current leaf', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const target = appendUser(manager, summary.sessionId, 'first question');
    const result = await tree.navigateTree(summary.sessionId, target);
    expect(result).toEqual({ cancelled: false, editorText: 'first question' });
    expect(textMessages(manager, summary.sessionId)).toEqual([]);
  });

  test('refuses navigation when the expected leaf has changed', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const first = appendUser(manager, summary.sessionId, 'first question');
    const last = appendAnswer(manager, summary.sessionId, 'first answer');
    await expect(tree.navigateTree(summary.sessionId, first, { expectedLeafId: first })).rejects.toThrow();
    expect((await tree.getTree(summary.sessionId, project)).leafId).toBe(last);
  });

  test('reports the original leaf to tree extensions when editing the current user message', async () => {
    let oldLeafId: string | null | undefined;
    const { manager, tree } = await harness({
      name: 'observe-tree',
      factory: (pi: ExtensionAPI) => { pi.on('session_before_tree', (event) => { oldLeafId = event.preparation.oldLeafId; }); },
    });
    const summary = await manager.create({ directory: project });
    const target = appendUser(manager, summary.sessionId, 'first question');
    await tree.navigateTree(summary.sessionId, target);
    expect(oldLeafId).toBe(target);
  });

  test('blocks another prompt while a tree extension is preparing navigation', async () => {
    let release: () => void = () => {};
    let entered: () => void = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const { manager, tree } = await harness({
      name: 'hold-tree',
      factory: (pi: ExtensionAPI) => { pi.on('session_before_tree', async () => { entered(); await waiting; }); },
    });
    const summary = await manager.create({ directory: project });
    const target = appendUser(manager, summary.sessionId, 'first question');
    const navigating = tree.navigateTree(summary.sessionId, target);
    await started;
    await expect(manager.prompt(summary.sessionId, 'another prompt')).rejects.toThrow();
    release();
    expect((await navigating).cancelled).toBe(false);
  });

  test('keeps the current user message if an extension cancels navigation', async () => {
    const { manager, tree } = await harness({
      name: 'cancel-tree',
      factory: (pi: ExtensionAPI) => { pi.on('session_before_tree', async () => ({ cancel: true })); },
    });
    const summary = await manager.create({ directory: project });
    const target = appendUser(manager, summary.sessionId, 'first question');
    const result = await tree.navigateTree(summary.sessionId, target);
    expect(result.cancelled).toBe(true);
    expect(textMessages(manager, summary.sessionId)).toEqual(['first question']);
  });

  test('projects tree nodes, navigates and forks a new session', async () => {
    const { manager, tree, created } = await harness();
    const summary = await manager.create({ directory: project });
    appendUser(manager, summary.sessionId, 'first question');
    const assistantId = appendAnswer(manager, summary.sessionId, 'first answer');

    const projection = await tree.getTree(summary.sessionId, project);
    expect(projection.tree.length).toBeGreaterThanOrEqual(2);
    expect(projection.leafId).toBe(assistantId);
    expect(projection.tree.some((node) => node.preview === 'first question')).toBe(true);

    const forked = await forkOk(tree, summary.sessionId, assistantId, {});
    expect(forked.sessionId).not.toBe(summary.sessionId);
    expect(created.some((candidate) => candidate.sessionId === forked.sessionId)).toBe(true);
    const forkedEntry = manager.sessionEntry(forked.sessionId);
    if (!forkedEntry) throw new Error('missing forked entry');
    const branch = forkedEntry.session.sessionManager.getBranch();
    const boundaryIndex = branch.findIndex((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE);
    expect(boundaryIndex).toBeGreaterThan(0);
    expect(branch.slice(0, boundaryIndex).some((entry) => entry.type === 'message')).toBe(true);
  });

  test('forks at an earlier completed answer without the later turns', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);

    const forked = await forkOk(tree, summary.sessionId, firstAnswer, {});
    expect(textMessages(manager, forked.sessionId)).toEqual(['first question', 'first answer']);
    expect(textMessages(manager, summary.sessionId)).toEqual([
      'first question',
      'first answer',
      'second question',
      'second answer',
    ]);
  });

  test('a fork clones only the snapshots of the branch it copies', async () => {
    const { manager, tree, visualizations } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer, secondAnswer } = seedTwoTurns(manager, summary.sessionId);
    const workDir = path.join(data, 'visualizations', 'sessions', summary.sessionId);
    fs.mkdirSync(workDir, { recursive: true });
    const firstFile = path.join(workDir, 'first.html');
    const secondFile = path.join(workDir, 'second.html');
    fs.writeFileSync(firstFile, '<div>first</div>');
    fs.writeFileSync(secondFile, '<div>second</div>');
    const fenceOf = (file: string) => `\`\`\`pialo-visualize\n${JSON.stringify({ path: file })}\n\`\`\``;
    await visualizations.captureTurnSnapshots({
      sessionId: summary.sessionId,
      directory: project,
      messages: [
        { entryId: firstAnswer, content: [{ type: 'text', text: fenceOf(firstFile) }] },
        { entryId: secondAnswer, content: [{ type: 'text', text: fenceOf(secondFile) }] },
      ],
    });

    const forked = await forkOk(tree, summary.sessionId, firstAnswer, {});
    const kept = await visualizations.resolveForMessage({
      sessionId: forked.sessionId, directory: project, entryId: firstAnswer, refIndex: 0, path: firstFile,
    });
    expect(kept.status).toBe('ready');
    await expect(visualizations.resolveForMessage({
      sessionId: forked.sessionId, directory: project, entryId: secondAnswer, refIndex: 0, path: secondFile,
    })).rejects.toBeInstanceOf(VisualizationStoreError);
  });

  test('inherits the latest source title and adds one fork suffix', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    await manager.rename({ directory: project, sessionId: summary.sessionId, title: 'Renamed after the answer' });

    const forked = await forkOk(tree, summary.sessionId, firstAnswer, {});
    expect(forked.title).toBe('Renamed after the answer (fork)');

    await manager.rename({ directory: project, sessionId: summary.sessionId, title: 'Renamed after the answer (fork)' });
    const alreadySuffixed = await forkOk(tree, summary.sessionId, firstAnswer, {});
    expect(alreadySuffixed.title).toBe('Renamed after the answer (fork)');
  });

  test('uses an explicit title and leaves an untitled source untitled', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);

    const custom = await forkOk(tree, summary.sessionId, firstAnswer, { title: '  Custom direction  ' });
    expect(custom.title).toBe('Custom direction');

    const untitled = await manager.create({ directory: project });
    appendUser(manager, untitled.sessionId, 'only question');
    const untitledAnswer = appendAnswer(manager, untitled.sessionId, 'only answer');
    const inheritedNothing = await forkOk(tree, untitled.sessionId, untitledAnswer, {});
    expect(inheritedNothing.title).toBe('Untitled');
  });

  test('forks an unattached historical session by its directory', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    await manager.dispose(summary.sessionId);

    const forked = await forkOk(tree, summary.sessionId, firstAnswer, { directory: project });
    expect(forked.sessionId).not.toBe(summary.sessionId);
    expect(textMessages(manager, forked.sessionId)).toEqual(['first question', 'first answer']);
  });

  test('forks an earlier answer while the source runs a new tool call', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    appendUser(manager, summary.sessionId, 'third question');
    appendToolCall(manager, summary.sessionId);
    const entry = manager.sessionEntry(summary.sessionId);
    if (!entry) throw new Error('missing entry');
    Object.defineProperty(entry.session, 'isStreaming', { configurable: true, value: true });
    expect(entry.session.isStreaming).toBe(true);

    const forked = await forkOk(tree, summary.sessionId, firstAnswer, {});
    expect(textMessages(manager, forked.sessionId)).toEqual(['first question', 'first answer']);
  });

  test('asks the source extensions before a fork and starts the fork with reason fork', async () => {
    const seen: Array<{ type: string; entryId?: string; position?: string; reason?: string; previous?: string }> = [];
    const { manager, tree, created } = await harness({
      name: 'test-fork-hooks',
      factory: (pi: ExtensionAPI) => {
        pi.on('session_before_fork', (event) => { seen.push(event); });
        pi.on('session_start', (event) => { seen.push(event); });
      },
    });
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    const sourceFile = manager.sessionEntry(summary.sessionId)?.session.sessionManager.getSessionFile();
    seen.length = 0;

    const forked = await forkOk(tree, summary.sessionId, firstAnswer, {});

    expect(seen).toEqual([
      { type: 'session_before_fork', entryId: firstAnswer, position: 'at' },
      { type: 'session_start', reason: 'fork', previousSessionFile: sourceFile },
    ]);
    expect(created.map((candidate) => candidate.sessionId)).toContain(forked.sessionId);
  });

  test('an extension that cancels the fork leaves no new session behind', async () => {
    const { manager, tree, created } = await harness({
      name: 'test-fork-cancel',
      factory: (pi: ExtensionAPI) => { pi.on('session_before_fork', () => ({ cancel: true })); },
    });
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    created.length = 0;
    const sourceFile = manager.sessionEntry(summary.sessionId)?.session.sessionManager.getSessionFile();
    if (!sourceFile) throw new Error('missing session file');
    const sessionDir = path.dirname(sourceFile);
    const before = fs.readdirSync(sessionDir).length;

    const forked = await tree.fork(summary.sessionId, firstAnswer, {});

    expect(forked).toEqual({ session: null, cancelled: true });
    expect(created).toEqual([]);
    expect(fs.readdirSync(sessionDir).length).toBe(before);
  });

  test('reports a safe fork point before an unanswered tool call', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    appendUser(manager, summary.sessionId, 'first question');
    const answer = appendAnswer(manager, summary.sessionId, 'first answer');
    const prompt = appendUser(manager, summary.sessionId, 'second question');
    const toolCall = appendToolCall(manager, summary.sessionId);

    const projection = await tree.getTree(summary.sessionId, project);
    expect(projection.leafId).toBe(toolCall);
    expect(projection.safeForkEntryId).toBe(prompt);
    expect(answer).not.toBe(prompt);
    if (!projection.safeForkEntryId) throw new Error('missing safe fork point');
    const forked = await forkOk(tree, summary.sessionId, projection.safeForkEntryId);
    expect(textMessages(manager, forked.sessionId)).toEqual(['first question', 'first answer', 'second question']);
  });

  test('detaches an inherited subsession lineage when the user forks a session', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({
      directory: project,
      lineage: { kind: 'subsession', parentSessionId: 'parent-1', sharedCheckout: true },
    });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    expect(summary.lineage?.parentSessionId).toBe('parent-1');

    const forked = await forkOk(tree, summary.sessionId, firstAnswer);
    expect(forked.lineage).toBeUndefined();
    const forkedEntry = manager.sessionEntry(forked.sessionId);
    if (!forkedEntry) throw new Error('missing forked entry');
    expect(lineageOfManager(forkedEntry.session.sessionManager)).toBeNull();
    expect(hasAnySessionLineageHistory(forkedEntry.session.sessionManager)).toBe(true);
    const branch = forkedEntry.session.sessionManager.getBranch();
    const boundaryIndex = branch.findIndex((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE);
    const lineageIndex = branch.findLastIndex((entry) => entry.type === 'custom' && entry.customType === SESSION_LINEAGE_ENTRY_TYPE);
    expect(boundaryIndex).toBeGreaterThan(0);
    expect(boundaryIndex).toBeLessThan(lineageIndex);
  });

  test('rejects a target that ends in an unanswered tool call or does not exist', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    appendUser(manager, summary.sessionId, 'question');
    const toolCall = appendToolCall(manager, summary.sessionId);

    await expect(tree.fork(summary.sessionId, toolCall, {})).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(tree.fork(summary.sessionId, 'missing-entry', {})).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('forks an unattached session through the WebSocket gateway and reports invalid entries', async () => {
    const { manager, tree } = await harness();
    const summary = await manager.create({ directory: project });
    const { firstAnswer } = seedTwoTurns(manager, summary.sessionId);
    const toolCall = appendToolCall(manager, summary.sessionId);
    await manager.rename({ directory: project, sessionId: summary.sessionId, title: 'Gateway source' });
    await manager.dispose(summary.sessionId);

    const server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    // SAFETY: a listening server always reports an address object here.
    const address = server.address() as AddressInfo;
    const gateway = createPiWsServer({
      server,
      uiAuthController: null,
      tunnelAuthController: null,
      isRequestOriginAllowed: async () => true,
      rejectWebSocketUpgrade: () => {},
      welcome: () => ({
        protocolVersion: PROTOCOL_VERSION,
        hostInstanceId: 'host-1',
        hostPlatform: 'linux',
        appVersion: 'test',
      }),
      handleRequest: async (request) => {
        // SAFETY: this test sends only the session.fork parameter shape.
        const params = request.params as { sessionId: string; entryId: string; directory?: string; title?: string };
        const options: SessionForkOptions = {};
        if (params.directory !== undefined) options.directory = params.directory;
        if (params.title !== undefined) options.title = params.title;
        // SAFETY: the gateway's request boundary serializes session.fork's result to JSON.
        return JSON.parse(JSON.stringify(await tree.fork(params.sessionId, params.entryId, options))) as WireJson;
      },
      heartbeatIntervalMs: 60_000,
      reconcileIntervalMs: 60_000,
      clientRetentionMs: 50,
    });
    const client = new WebSocket(`ws://127.0.0.1:${address.port}/api/pi/ws?client=fork-test&protocol=1`);
    const messages: WireJson[] = [];
    const waiters: Array<(value: WireJson) => void> = [];
    client.on('message', (data: RawData) => {
      // SAFETY: every frame the gateway sends is JSON.
      const parsed = JSON.parse(String(data)) as WireJson;
      const waiter = waiters.shift();
      if (waiter) waiter(parsed);
      else messages.push(parsed);
    });
    const next = () => {
      const queued = messages.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise<WireJson>((resolve) => waiters.push(resolve));
    };

    try {
      await new Promise<void>((resolve, reject) => {
        client.once('open', resolve);
        client.once('error', reject);
      });
      await next();
      client.send(JSON.stringify({
        id: 'fork-custom',
        method: 'session.fork',
        params: { sessionId: summary.sessionId, entryId: firstAnswer, directory: project, title: 'Custom direction' },
      }));
      await expect(next()).resolves.toMatchObject({
        id: 'fork-custom',
        ok: true,
        result: { session: { title: 'Custom direction' } },
      });

      client.send(JSON.stringify({
        id: 'fork-inherited',
        method: 'session.fork',
        params: { sessionId: summary.sessionId, entryId: firstAnswer, directory: project },
      }));
      await expect(next()).resolves.toMatchObject({
        id: 'fork-inherited',
        ok: true,
        result: { session: { title: 'Gateway source (fork)' } },
      });

      for (const [id, entryId] of [['fork-dangling', toolCall], ['fork-missing', 'missing-entry']] as const) {
        client.send(JSON.stringify({
          id,
          method: 'session.fork',
          params: { sessionId: summary.sessionId, entryId, directory: project },
        }));
        await expect(next()).resolves.toMatchObject({ id, ok: false, errorCode: 'INVALID_PARAMS' });
      }
    } finally {
      client.terminate();
      await gateway.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
