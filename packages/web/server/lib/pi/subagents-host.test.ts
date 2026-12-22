import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';

import { SessionManager, type ExtensionAPI, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { WS_MAX_FRAME_BYTES } from '@pialo/contracts';

import { createImageStore } from './image-store.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { createSubagentsRuntime, type SubagentsDependencies } from './subagents-host.js';
import { createVisualizationStateStore } from '../visualize/state-store.js';
import { createVisualizationStore } from '../visualize/store.js';
import { SUBAGENT_EXECUTION_ENTRY_TYPE } from './subagents-persisted.js';
import { buildSessionSettings } from './settings-view.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-subagents-'));
  tempDirs.push(dir);
  return dir;
}

function runtimeFor(
  dataDir: string,
  resolveOwnerDirectory: SubagentsDependencies['resolveOwnerDirectory'] = async (ownerId, directory) => (
    ownerId === 'owner-1' ? directory : null
  ),
  isDelegationEnabled = () => true,
  visualizations?: SubagentsDependencies['visualizations'],
) {
  return createSubagentsRuntime({
    dataDir,
    agentDir: '/tmp',
    trust: createProjectTrustRuntime({ dataDir: '/tmp' }),
    images: createImageStore(),
    getParent: () => undefined,
    rootSessionId: (sessionId) => sessionId,
    buildSettings: buildSessionSettings,
    publishResources: () => {},
    attachSession: async () => {},
    findSession: async () => null,
    isSessionRemoved: () => false,
    isDeletionFrozen: () => false,
    publishCreated: () => {},
    sendCompletion: () => {},
    resolveOwnerDirectory,
    isDelegationEnabled,
    visualizations,
    loadDefinitions: async () => ({ directory: null, projectTrusted: false, definitions: [], diagnostics: [] }),
  });
}

function childTranscript(dataDir: string, ownerSessionId: string) {
  const sessionDir = path.join(dataDir, 'subagents', ownerSessionId);
  fs.mkdirSync(sessionDir, { recursive: true });
  const transcript = SessionManager.create(tempDir(), sessionDir);
  return { transcript, childSessionId: transcript.getSessionId(), sessionDir };
}

afterEach(() => {
  let dir = tempDirs.pop();
  while (dir !== undefined) {
    fs.rmSync(dir, { recursive: true, force: true });
    dir = tempDirs.pop();
  }
});

describe('subagents runtime', () => {
  test('deleting a parent session removes the visualizations of its subagents', async () => {
    const dataDir = tempDir();
    const visualizations = createVisualizationStore({
      dataDir,
      sessions: { readMessageByEntryId: async () => null, directoryOf: async () => null },
      networkPolicy: () => ({ offlineOnly: false, locked: false, lockReason: null }),
    });
    const states = createVisualizationStateStore({ dataDir, publish: () => {}, canWriteSession: () => true });
    const runtime = runtimeFor(dataDir, undefined, undefined, {
      cloneSnapshotsForFork: visualizations.cloneSnapshotsForFork,
      cloneStatesForFork: states.cloneStatesForFork,
      removeSession: (sessionId) => Promise.all([
        visualizations.removeSession(sessionId),
        states.removeSession(sessionId),
      ]).then(() => undefined),
    });
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    transcript.appendMessage({ role: 'user', content: [{ type: 'text', text: 'task' }], timestamp: Date.now() });
    const workDir = path.join(dataDir, 'visualizations', 'sessions', childSessionId);
    fs.mkdirSync(workDir, { recursive: true });
    const chart = path.join(workDir, 'chart.html');
    fs.writeFileSync(chart, '<div>chart</div>');
    await visualizations.captureTurnSnapshots({
      sessionId: childSessionId,
      directory: dataDir,
      messages: [{
        entryId: 'entry-child',
        content: [{ type: 'text', text: `\`\`\`pialo-visualize\n${JSON.stringify({ path: chart })}\n\`\`\`` }],
      }],
    });
    await states.setState({
      sessionId: childSessionId,
      entryId: 'entry-child',
      refIndex: 0,
      state: { modelContent: { filter: 'errors' }, privateContent: null },
    });

    await runtime.remove('owner-1');

    expect(fs.existsSync(path.join(dataDir, 'subagents', 'owner-1'))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'visualizations', 'snapshots', childSessionId))).toBe(false);
    expect(fs.existsSync(workDir)).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'visualizations', 'states', `${childSessionId}.json`))).toBe(false);
  });

  test('a failed directory removal still clears the visualizations of the subagents', async () => {
    const dataDir = tempDir();
    const visualizations = createVisualizationStore({
      dataDir,
      sessions: { readMessageByEntryId: async () => null, directoryOf: async () => null },
      networkPolicy: () => ({ offlineOnly: false, locked: false, lockReason: null }),
    });
    const states = createVisualizationStateStore({ dataDir, publish: () => {}, canWriteSession: () => true });
    const runtime = runtimeFor(dataDir, undefined, undefined, {
      cloneSnapshotsForFork: visualizations.cloneSnapshotsForFork,
      cloneStatesForFork: states.cloneStatesForFork,
      removeSession: (sessionId) => Promise.all([
        visualizations.removeSession(sessionId),
        states.removeSession(sessionId),
      ]).then(() => undefined),
    });
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    transcript.appendMessage({ role: 'user', content: [{ type: 'text', text: 'task' }], timestamp: Date.now() });
    const childSnapshots = path.join(dataDir, 'visualizations', 'snapshots', childSessionId);
    const childState = path.join(dataDir, 'visualizations', 'states', `${childSessionId}.json`);
    fs.mkdirSync(childSnapshots, { recursive: true });
    fs.mkdirSync(path.dirname(childState), { recursive: true });
    fs.writeFileSync(childState, JSON.stringify({ version: 1, entries: {} }));
    const root = path.join(dataDir, 'subagents', 'owner-1');
    fs.chmodSync(root, 0o500);

    try {
      await expect(runtime.remove('owner-1')).rejects.toThrow();
    } finally {
      fs.chmodSync(root, 0o700);
    }

    expect(fs.existsSync(childSnapshots)).toBe(false);
    expect(fs.existsSync(childState)).toBe(false);
  });

  test('registers the five delegation tools without exposing nested recursion', async () => {
    const runtime = runtimeFor('/tmp');
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: the extension factory only calls registerTool and on, which this recorder implements.
    const pi = Object.assign({} as ExtensionAPI, {
      registerTool: (tool: ToolDefinition) => {
        tools.set(tool.name, tool);
      },
      on: () => () => {},
    });
    for (const factory of runtime.factories('parent', '/tmp')) {
      if ('factory' in factory) factory.factory(pi);
      else factory(pi);
    }
    expect([...tools.keys()].sort()).toEqual(['Agent', 'subagent_list', 'subagent_result', 'subagent_send', 'subagent_stop']);
    expect(runtime.list('parent')).toEqual([]);
    await expect(runtime.listAll('parent')).resolves.toEqual([]);
    await expect(runtime.transcript('parent', 'missing')).resolves.toBeNull();
    expect(runtime.stop('parent', 'missing')).toBe(false);
  });

  test('shutdownAll settles an empty runtime without waiting', async () => {
    const runtime = runtimeFor('/tmp');
    await expect(runtime.shutdownAll(50)).resolves.toEqual({
      settled: true,
      timedOut: false,
      failed: 0,
    });
  });

  test('an already registered tool cannot dispatch after the plugin is disabled', async () => {
    const trust = createProjectTrustRuntime({ dataDir: tempDir() });
    const runtime = runtimeFor(tempDir(), undefined, () => trust.isDelegationEnabled());
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: the factory uses the recorder only to register the tools.
    const recorder = Object.assign({} as ExtensionAPI, { registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); } });
    runtime.registerTools(recorder, 'parent', '/tmp');
    trust.setResourceEnabled('builtin:subagents', 'global', null, false);
    const tool = tools.get('Agent');
    if (!tool) throw new Error('Expected Agent to be registered');
    // SAFETY: the disabled workflow returns before consulting the context.
    const result = await tool.execute('call-1', { task: 'Summarize the fixture', run_in_background: true }, undefined, undefined, {} as never);
    expect(result.isError).toBe(true);
    await runtime.stopActive();
    trust.setResourceEnabled('builtin:subagents', 'global', null, true);
    // SAFETY: a tool registered before the setting change returns before consulting the context.
    const stale = await tool.execute('call-2', { task: 'Summarize the fixture' }, undefined, undefined, {} as never);
    expect(stale.isError).toBe(true);
    expect(runtime.list('parent')).toEqual([]);
  });

  test('reads a target from a persisted child transcript before and after a restart', async () => {
    const dataDir = tempDir();
    const ownerDirectory = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    const target = transcript.appendMessage({ role: 'user', content: 'needle in the history', timestamp: 1 });
    transcript.appendMessage({ role: 'user', content: 'later message', timestamp: 2 });

    const request = { ownerSessionId: 'owner-1', ownerDirectory, childSessionId, entryId: target };
    const first = await runtimeFor(dataDir).readTarget(request);
    expect(first?.messages.map((message) => message.entryId)).toContain(target);
    expect(first?.targetEntryId).toBe(target);

    const restarted = await runtimeFor(dataDir).readTarget(request);
    expect(restarted?.messages.map((message) => message.entryId)).toContain(target);
  });

  test('keeps the target inside one frame when the whole transcript is larger than a frame', async () => {
    const dataDir = tempDir();
    const ownerDirectory = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    const filler = 'x'.repeat(64 * 1024);
    let target = '';
    for (let index = 0; index < 300; index += 1) {
      const id = transcript.appendMessage({
        role: 'user',
        content: index === 150 ? `needle ${filler}` : `message ${index} ${filler}`,
        timestamp: index,
      });
      if (index === 150) target = id;
    }
    const window = await runtimeFor(dataDir).readTarget({
      ownerSessionId: 'owner-1',
      ownerDirectory,
      childSessionId,
      entryId: target,
    });
    expect(window?.messages.map((message) => message.entryId)).toContain(target);
    expect(window?.hasMoreBefore).toBe(true);
    expect(window?.hasMoreAfter).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(window), 'utf8')).toBeLessThan(WS_MAX_FRAME_BYTES);
  });

  test('lists and reads transcripts from persisted child sessions after a restart', async () => {
    const dataDir = tempDir();
    const first = childTranscript(dataDir, 'owner-1');
    first.transcript.appendSessionInfo('Review settings UI');
    const now = Date.now();
    first.transcript.appendCustomEntry('pialo:subagent', {
      childSessionId: first.childSessionId,
      role: 'reviewer',
      model: { provider: 'openai', id: 'fixture' },
      thinking: 'high',
      description: 'Review settings UI',
      status: 'completed',
      startedAt: now + 10_000,
      endedAt: now + 20_000,
      tokens: 420,
      cost: 0.012,
    });
    first.transcript.appendMessage({ role: 'user', content: 'Task: Review settings UI', timestamp: now + 10_001 });

    const legacy = childTranscript(dataDir, 'owner-1');
    legacy.transcript.appendMessage({
      role: 'user',
      content: 'You are a code reviewer. Inspect the change and report concrete correctness, security, and maintainability findings with file and line context. Do not modify files.\n\nTask: Find sidebar panels',
      timestamp: 500,
    });

    const unknown = childTranscript(dataDir, 'owner-1');
    unknown.transcript.appendMessage({
      role: 'user',
      content: 'A prompt that names no built-in role.\n\nTask: Untitled work',
      timestamp: 600,
    });

    const retired = childTranscript(dataDir, 'owner-1');
    retired.transcript.appendMessage({
      role: 'user',
      content: 'You are a read-only scout. Inspect the repository, gather facts, and report findings with file paths. Do not modify files.\n\nTask: Old scouting',
      timestamp: 700,
    });

    const restarted = runtimeFor(dataDir);
    const list = await restarted.listAll('owner-1');
    expect(list).toHaveLength(4);
    const byChild = new Map(list.map((item) => [item.childSessionId, item]));
    expect(byChild.get(first.childSessionId)).toMatchObject({
      role: 'reviewer',
      model: { provider: 'openai', id: 'fixture' },
      thinking: 'high',
      description: 'Review settings UI',
      status: 'completed',
      tokens: 420,
      cost: 0.012,
    });
    expect(byChild.get(retired.childSessionId)).toMatchObject({
      role: 'scout',
      description: 'Old scouting',
    });
    expect(byChild.get(unknown.childSessionId)).toMatchObject({
      role: 'General-purpose',
      description: 'Untitled work',
    });
    expect(byChild.get(legacy.childSessionId)).toMatchObject({
      role: 'reviewer',
      description: 'Find sidebar panels',
    });

    const loaded = await restarted.transcript('owner-1', first.childSessionId);
    expect(loaded?.summary.childSessionId).toBe(first.childSessionId);
    expect(loaded?.messages).toHaveLength(1);

    await restarted.stopActive();
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: the factory uses the recorder only to register the tools.
    const recorder = Object.assign({} as ExtensionAPI, { registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); } });
    restarted.registerTools(recorder, 'owner-1', '/tmp');
    const tool = tools.get('subagent_result');
    if (!tool) throw new Error('Expected the result tool to be registered');
    // SAFETY: result lookup uses the registered parent and does not consult the context.
    const report = await tool.execute('call-result', { target: first.childSessionId }, undefined, undefined, {} as never);
    expect(report.isError).toBeUndefined();
    expect(report.content).toEqual([{
      type: 'text',
      text: expect.stringContaining('[Subagent hand-back]'),
    }]);
    expect(report.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('(no report text)') });
  });

  test('cold summary reconciles a nonterminal persisted execution to interrupted', async () => {
    const dataDir = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    transcript.appendSessionInfo('Interrupted review');
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1,
      executionId: 'execution-1',
      phase: 'started',
      status: 'running',
      startedAt: 1_000,
    });
    transcript.appendMessage({ role: 'user', content: 'Task: review the fixture', timestamp: 1_001 });
    transcript.appendMessage({
      role: 'assistant',
      timestamp: 1_002,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'stop',
      usage: {
        input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 21,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.02 },
      },
      content: [{ type: 'text', text: 'PARTIAL REPORT' }],
    });

    const restarted = runtimeFor(dataDir);
    const list = await restarted.listAll('owner-1');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      childSessionId,
      executionId: 'execution-1',
      status: 'interrupted',
      tokens: 21,
      cost: 0.02,
    });

    const record = await restarted.transcript('owner-1', childSessionId);
    expect(record?.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(JSON.stringify(record?.messages)).toContain('PARTIAL REPORT');
  });

  test('a cold record treats an active worktree as kept', async () => {
    const dataDir = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1,
      executionId: 'execution-1',
      phase: 'started',
      status: 'running',
      startedAt: 1_000,
      worktree: {
        path: '/tmp/worktrees/cold',
        branch: 'pialo/cold',
        baseCommit: 'abc1234',
        status: 'active',
      },
    });
    transcript.appendMessage({ role: 'user', content: 'Task: cold run', timestamp: 1_001 });
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1,
      executionId: 'execution-1',
      phase: 'settled',
      status: 'completed',
      startedAt: 1_000,
      endedAt: 2_000,
      worktree: {
        path: '/tmp/worktrees/cold',
        branch: 'pialo/cold',
        baseCommit: 'abc1234',
        status: 'active',
      },
    });

    const [summary] = await runtimeFor(dataDir).listAll('owner-1');
    expect(summary?.worktree).toMatchObject({ status: 'kept' });
    const result = await runtimeFor(dataDir).result('owner-1', childSessionId, 'execution-1');
    expect(result?.worktree).toMatchObject({ status: 'kept' });
  });

  test('bounds a persisted multibyte report including its truncation notice', async () => {
    const dataDir = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-1', phase: 'started', status: 'queued', startedAt: 1,
    });
    transcript.appendMessage({ role: 'user', content: 'Task', timestamp: 1 });
    transcript.appendMessage({
      role: 'assistant', timestamp: 2, api: 'openai-completions', provider: 'fixture', model: 'fixture',
      stopReason: 'stop',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      content: [{ type: 'text', text: '😀'.repeat(4101) }],
    });
    const result = await runtimeFor(dataDir).result('owner-1', childSessionId, 'execution-1');
    expect(result?.report).toContain('truncated');
    expect(Buffer.byteLength(result?.report ?? '', 'utf8')).toBeLessThanOrEqual(16 * 1024);
    expect(result?.report).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  test('each execution keeps its own stop reason, usage and worktree', async () => {
    const dataDir = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    const started = (executionId: string, startedAt: number) => transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1,
      executionId,
      phase: 'started',
      status: 'queued',
      startedAt,
    });
    const assistant = (text: string, tokens: number, cost: number, timestamp: number) => ({
      role: 'assistant' as const,
      timestamp,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'stop' as const,
      usage: {
        input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
      },
      content: [{ type: 'text' as const, text }],
    });

    started('execution-1', 1_000);
    transcript.appendMessage({ role: 'user', content: 'Task: first run', timestamp: 1_001 });
    transcript.appendMessage(assistant('FIRST REPORT', 10, 0.1, 1_002));
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1,
      executionId: 'execution-1',
      phase: 'settled',
      status: 'stopped',
      startedAt: 1_000,
      endedAt: 1_500,
      stoppedBy: 'user',
      toolUses: 3,
      durationMs: 500,
      name: 'alpha',
      contextMode: 'fork',
      worktree: {
        path: '/tmp/worktrees/alpha',
        branch: 'pialo/alpha',
        baseCommit: 'abc1234',
        status: 'kept',
      },
    });
    started('execution-2', 2_000);
    transcript.appendMessage({ role: 'user', content: 'Task: second run', timestamp: 2_001 });
    transcript.appendMessage(assistant('SECOND REPORT', 30, 0.3, 2_002));

    const first = await runtimeFor(dataDir).result('owner-1', childSessionId, 'execution-1');
    expect(first).toMatchObject({
      childSessionId,
      name: 'alpha',
      report: 'FIRST REPORT',
      execution: {
        executionId: 'execution-1',
        status: 'stopped',
        stoppedBy: 'user',
        toolUses: 3,
        durationMs: 500,
        tokens: 10,
        cost: 0.1,
      },
      worktree: {
        path: '/tmp/worktrees/alpha',
        branch: 'pialo/alpha',
        baseCommit: 'abc1234',
        status: 'kept',
      },
    });

    const latest = await runtimeFor(dataDir).result('owner-1', childSessionId);
    expect(latest?.execution.executionId).toBe('execution-2');
    expect(latest?.execution.stoppedBy).toBeUndefined();
    expect(latest?.execution.toolUses).toBeUndefined();
    expect(latest?.name).toBeUndefined();
    expect(latest?.worktree).toBeUndefined();

    const listed = await runtimeFor(dataDir).listAll('owner-1');
    expect(listed[0]).toMatchObject({
      executionId: 'execution-2',
      status: 'interrupted',
    });
    expect(listed[0]?.stoppedBy).toBeUndefined();
  });

  test('a later execution reports only its own usage', async () => {
    const dataDir = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    const assistant = (text: string, tokens: number, cost: number, timestamp: number) => ({
      role: 'assistant' as const,
      timestamp,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'stop' as const,
      usage: {
        input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
      },
      content: [{ type: 'text' as const, text }],
    });
    transcript.appendCustomEntry('pialo:subagent', {
      childSessionId, role: 'reviewer', model: { provider: 'openai', id: 'gpt-5' }, thinking: 'low',
      description: 'First run', status: 'queued', startedAt: 1_000,
    });
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-1', phase: 'started', status: 'running', startedAt: 1_000,
    });
    transcript.appendMessage({ role: 'user', content: 'Task: first run', timestamp: 1_001 });
    transcript.appendMessage(assistant('FIRST REPORT', 10, 0.1, 1_002));
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-1', phase: 'settled', status: 'completed', startedAt: 1_000, endedAt: 1_003,
    });
    transcript.appendCustomEntry('pialo:subagent', {
      childSessionId, role: 'reviewer', model: { provider: 'anthropic', id: 'claude-sonnet-4-5' }, thinking: 'medium',
      description: 'Second run', status: 'queued', startedAt: 2_000,
    });
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-2', phase: 'started', status: 'running', startedAt: 2_000,
    });
    transcript.appendMessage({ role: 'user', content: 'Task: second run', timestamp: 2_001 });
    transcript.appendMessage(assistant('SECOND REPORT', 30, 0.3, 2_002));

    const list = await runtimeFor(dataDir).listAll('owner-1');
    expect(list[0]).toMatchObject({
      childSessionId,
      executionId: 'execution-2',
      role: 'reviewer',
      model: { provider: 'anthropic', id: 'claude-sonnet-4-5' },
      thinking: 'medium',
      status: 'interrupted',
      startedAt: 2_000,
      tokens: 30,
      cost: 0.3,
    });
  });

  test('refuses an unknown owner, a wrong parent and a transcript outside the owner directory', async () => {
    const dataDir = tempDir();
    const ownerDirectory = tempDir();
    const { childSessionId } = childTranscript(dataDir, 'owner-1');
    const runtime = runtimeFor(dataDir);

    await expect(runtime.readTarget({
      ownerSessionId: 'owner-2',
      ownerDirectory,
      childSessionId,
      entryId: 'missing',
    })).resolves.toBeNull();
    await expect(runtime.readTarget({
      ownerSessionId: 'owner-1',
      ownerDirectory,
      childSessionId: 'other-child',
      entryId: 'missing',
    })).resolves.toBeNull();

    const outside = path.join(dataDir, 'outside.jsonl');
    const transcript = SessionManager.create(tempDir(), path.join(dataDir, 'subagents', 'owner-2'));
    const outsideTarget = transcript.appendMessage({ role: 'user', content: 'outside', timestamp: 1 });
    const source = transcript.getSessionFile();
    if (!source) throw new Error('Expected a persisted child transcript');
    fs.copyFileSync(source, outside);
    const link = path.join(dataDir, 'subagents', 'owner-1', `${transcript.getSessionId()}.jsonl`);
    fs.symlinkSync(outside, link);
    await expect(runtime.readTarget({
      ownerSessionId: 'owner-1',
      ownerDirectory,
      childSessionId: transcript.getSessionId(),
      entryId: outsideTarget,
    })).resolves.toBeNull();
  });

  test('persisted results ignore failed attempts removed by context edits', async () => {
    const dataDir = tempDir();
    const { transcript, childSessionId } = childTranscript(dataDir, 'owner-1');
    const usage = {
      input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-1', phase: 'started', status: 'running', startedAt: 1_000,
    });
    transcript.appendMessage({ role: 'user', content: 'Task: inspect', timestamp: 1_001 });
    const droppedAssistant = transcript.appendMessage({
      role: 'assistant',
      timestamp: 1_002,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'error',
      errorMessage: 'transient reset',
      usage,
      content: [
        { type: 'text', text: 'STALE PARTIAL' },
        { type: 'toolCall', id: 'call-stale', name: 'read', arguments: { path: 'stale.txt' } },
      ],
    });
    const droppedToolResult = transcript.appendMessage({
      role: 'toolResult',
      toolCallId: 'call-stale',
      toolName: 'read',
      content: [{ type: 'text', text: 'stale output' }],
      isError: false,
      timestamp: 1_003,
    });
    transcript.appendContextEdit(droppedAssistant, null);
    transcript.appendContextEdit(droppedToolResult, null);
    transcript.appendMessage({
      role: 'assistant',
      timestamp: 1_004,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'error',
      errorMessage: 'final backend error',
      usage,
      content: [],
    });
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-1', phase: 'settled', status: 'failed', startedAt: 1_000, endedAt: 1_005,
    });

    const result = await runtimeFor(dataDir).result('owner-1', childSessionId, 'execution-1');
    expect(result?.execution.status).toBe('failed');
    expect(result?.execution.error).toBe('final backend error');
    expect(result?.report).not.toContain('STALE PARTIAL');
    expect(result?.report).not.toContain('stale.txt');
    expect(result?.report).toContain('completed_tool_uses: 0');

    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-2', phase: 'started', status: 'running', startedAt: 2_000,
    });
    const replacedAssistant = transcript.appendMessage({
      role: 'assistant',
      timestamp: 2_001,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'stop',
      usage,
      content: [{ type: 'text', text: 'ORIGINAL REPORT' }],
    });
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'execution-2', phase: 'settled', status: 'completed', startedAt: 2_000, endedAt: 2_002,
    });
    transcript.appendContextEdit(replacedAssistant, { content: 'EDITED REPORT' });

    const edited = await runtimeFor(dataDir).result('owner-1', childSessionId, 'execution-2');
    expect(edited?.report).toBe('EDITED REPORT');
  });

  test('clamps subagents to read-only and blocks worktree isolation while parent is in Plan mode', async () => {
    const { applyPlanModeToDelegationConfig, assertPlanModeAllowsLiveSend, assertPlanModeAllowsResume, assertPlanModeAllowsStart, clampCeilingForPlanMode, resolveHostReviewConfig } = await import('./plan-mode/subagent-policy.js');
    expect(clampCeilingForPlanMode({ kind: 'names', names: ['read', 'write', 'edit', 'bash'] }))
      .toEqual({ kind: 'readOnly', allowed: ['read', 'bash'] });
    expect(clampCeilingForPlanMode({ kind: 'readOnly', allowed: ['read'] }))
      .toEqual({ kind: 'readOnly', allowed: ['read'] });
    expect(applyPlanModeToDelegationConfig({
      role: { source: 'builtin:General-purpose', scope: 'builtin', file: null, path: null, name: 'General-purpose', description: 'general', prompt: 'p', version: null, effective: true },
      model: { provider: 'openai', id: 'gpt-5' },
      thinking: 'medium',
      toolCeiling: { kind: 'names', names: ['read', 'write', 'edit'] },
      maxTurns: undefined,
    }, true).toolCeiling).toEqual({ kind: 'readOnly', allowed: ['read'] });
    expect(() => assertPlanModeAllowsStart({ parentInPlanMode: true, isolation: 'worktree' })).toThrow(/worktree/i);
    expect(() => assertPlanModeAllowsResume({
      parentInPlanMode: true,
      worktree: { path: '/tmp/wt', branch: 'b', baseCommit: 'abc', status: 'kept' },
    })).toThrow(/worktree/i);
    expect(() => assertPlanModeAllowsLiveSend({
      parentInPlanMode: true,
      toolCeiling: { kind: 'names', names: ['write'] },
    })).toThrow(/writable/i);
    expect(() => assertPlanModeAllowsLiveSend({
      parentInPlanMode: false,
      toolCeiling: { kind: 'readOnly', allowed: ['read'] },
      isPlanReviewOrigin: true,
    })).toThrow(/review/i);
    expect(() => assertPlanModeAllowsResume({
      parentInPlanMode: false,
      isPlanReviewOrigin: true,
    })).toThrow(/review/i);
    const reviewConfig = resolveHostReviewConfig({
      models: [{
        id: 'gpt-5', name: 'GPT-5', api: 'openai-completions', provider: 'openai', baseUrl: 'https://example.invalid',
        reasoning: true, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096,
      }],
      parentModel: { provider: 'openai', id: 'gpt-5' },
      parentThinking: 'high',
      maxTurns: 20,
    });
    expect(reviewConfig.role.name).toBe('reviewer');
    expect(reviewConfig.toolCeiling.kind).toBe('readOnly');
    expect(reviewConfig.maxTurns).toBe(20);
  });

  test('startHostReviewSubagent bypasses disabled delegation and delivers untruncated raw report', async () => {
    const dataDir = tempDir();
    const { readPersistedSubagentRawReport } = await import('./subagents-persisted.js');
    const { transcript } = childTranscript(dataDir, 'owner-1');
    const bigText = `HEAD-${'x'.repeat(20 * 1024)}-TAIL`;
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'exec-big', phase: 'started', status: 'queued', startedAt: 1,
    });
    transcript.appendMessage({
      role: 'assistant',
      timestamp: 2,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason: 'stop',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      content: [{ type: 'text', text: bigText }],
    });
    transcript.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, {
      version: 1, executionId: 'exec-big', phase: 'settled', status: 'completed', startedAt: 1, endedAt: 3,
    });
    expect(readPersistedSubagentRawReport(transcript, 'exec-big')).toBe(bigText);

    const disabledRuntime = runtimeFor(dataDir, undefined, () => false);
    await expect(disabledRuntime.startHostReviewSubagent({
      parentSessionId: 'owner-1',
      directory: dataDir,
      task: 'review',
      description: 'Plan review',
      onSettled: () => {},
    })).rejects.toThrow(/parent session is not live/i);
  });
});
