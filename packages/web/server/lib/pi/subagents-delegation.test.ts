import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';

import type { SessionSummary, SubagentExecutionRef, SubagentExecutionResult } from '@pialo/contracts';

import { createAgentDefinitions } from './agent-definitions.js';
import { appendDelegationConfig, DELEGATION_CONFIG_ENTRY_TYPE, resolveDelegationConfig } from './delegation-config.js';
import { createDelegationSettingController } from './delegation-settings.js';
import { createFixtureProvider } from './delegation-provider.test-support.js';
import { createDelegationExtension, ROLE_CATALOG_MESSAGE_TYPE } from './extensions/delegation.js';
import { PiHostError } from './errors.js';
import { isRecord } from '../shared/object-guards.js';
import { createHostEnvironmentRuntime } from './host-env.js';
import { createImageStore } from './image-store.js';
import { createPiHost } from './server-wiring.js';
import { createProjectTrustRuntime, type ProjectTrustRuntime } from './project-trust.js';
import { lineageOfManager } from './session-lineage.js';
import { displayTranscriptOf } from './session-disk.js';
import { discoverSessions } from './session-scan.js';
import {
  createSubagentsRuntime,
  type SubagentParent,
  type SubagentsDependencies,
  type SubagentsRuntime,
} from './subagents-host.js';
import { appendSubagentPromotion, readSubagentPromotion } from './subagents-persisted.js';
import { PROMOTION_STAGING_DIR } from './subagent-promotion.js';
import { withOwnerTreeLock } from './delegation-wiring.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import type { SubagentWorktreePort } from './subagent-worktree.js';
import { createResourcesRoutes } from './resources-routes.js';
import { withSessionTreeLock } from './session-deletion-batches.js';
import { buildSessionSettings } from './settings-view.js';

const provider = createFixtureProvider();
const replies = provider.replies;
const captured = provider.captured;
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalOffline = process.env.PI_OFFLINE;

let root = '';
let projectDir = '';
let agentDir = '';
let sessionsDir = '';
let modelsJson = '';
let subagents: SubagentsRuntime;
let runtime: ModelRuntime | undefined;
let definitions: ReturnType<typeof createAgentDefinitions> | undefined;
let trust: ProjectTrustRuntime;
const roleCatalogTexts = (session: AgentSession): string[] => session.sessionManager.getBranch().flatMap((entry) => (
  entry.type === 'custom_message' && entry.customType === ROLE_CATALOG_MESSAGE_TYPE ? [String(entry.content)] : []
));

const parents = new Map<string, SubagentParent>();
const roots = new Map<string, string>();
const openedSessions: AgentSession[] = [];
let resolveCompletion: ((execution: SubagentExecutionResult) => void) | null = null;
// 宿主的会话查找与挂载：副本落在 Pi 的默认会话目录里，摘要从磁盘上的副本读回
const knownSessions = new Map<string, SessionSummary>();
const created: SessionSummary[] = [];
const attached: string[] = [];
let attachFailure: Error | null = null;
let attachStarted: (() => void) | null = null;
let attachGate: Promise<void> | null = null;
// 被用户删除的会话：宿主里的墓碑
const removed = new Set<string>();
// 未完成的删除批次里的会话
const frozen = new Set<string>();
// 子智能体与子会话插件的开关
let delegationEnabled = true;
let worktreePort: SubagentWorktreePort | null = null;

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

const usageEntries = (session: AgentSession): number =>
  session.sessionManager.getEntries().filter((entry) => entry.type === 'usage').length;

beforeAll(async () => {
  await provider.start();
});

afterAll(async () => {
  await provider.stop();
});

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-subagents-delegation-')));
  projectDir = path.join(root, 'project');
  agentDir = path.join(root, 'agent');
  sessionsDir = path.join(root, 'sessions');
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
          { id: 'parent', name: 'Parent Fixture', cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } },
          { id: 'child', name: 'Child Fixture', cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } },
        ],
      },
    },
  }));
  replies.length = 0;
  provider.modelReplies.clear();
  captured.length = 0;
  provider.hold = false;
  provider.holdModels = undefined;
  provider.resetMetrics();
  parents.clear();
  roots.clear();
  resolveCompletion = null;
  knownSessions.clear();
  created.length = 0;
  attached.length = 0;
  attachFailure = null;
  attachStarted = null;
  attachGate = null;
  removed.clear();
  frozen.clear();
  delegationEnabled = true;
  worktreePort = null;
  runtime = undefined;
  definitions = undefined;
});

afterEach(async () => {
  await subagents?.shutdownAll();
  for (const session of openedSessions) session.dispose();
  openedSessions.length = 0;
  parents.clear();
  roots.clear();
  fs.rmSync(root, { recursive: true, force: true });
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  if (originalOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = originalOffline;
});

const writeRole = (name: string, frontmatter: string, prompt: string): void => {
  fs.writeFileSync(path.join(agentDir, 'agents', `${name}.md`), `---\n${frontmatter}---\n\n${prompt}\n`);
};

async function ensureFixtureRuntime(): Promise<void> {
  if (runtime) return;
  runtime = await ModelRuntime.create({ allowModelNetwork: false, modelsPath: modelsJson, refreshOnCreate: false });
  trust = createProjectTrustRuntime({ dataDir: root });
  definitions = createAgentDefinitions({ agentDir, dataDir: root, trust });
  subagents = startRuntime();
}

async function openParent(toolsRuntime?: SubagentsRuntime): Promise<AgentSession> {
  await ensureFixtureRuntime();
  const modelRuntime = runtime;
  if (!modelRuntime) throw new Error('The fixture runtime is not open');
  await modelRuntime.refresh({ allowNetwork: false });
  const model = modelRuntime.getModel('fixture', 'parent');
  if (!model) throw new Error('fixture model missing');
  const settings = buildSessionSettings(projectDir, false, () => true);
  const manager = SessionManager.create(projectDir, sessionsDir);
  const parentId = manager.getSessionId();
  const loader = new DefaultResourceLoader({
    cwd: projectDir,
    agentDir,
    settingsManager: settings,
    extensionFactories: [createDelegationExtension({
      isEnabled: () => true,
      registerTools: (pi) => (toolsRuntime ?? subagents).registerTools(pi, parentId, projectDir),
      announceRoles: () => subagents.beginTurn(parentId, projectDir),
    })],
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const { session } = await createAgentSession({
    cwd: projectDir,
    sessionManager: manager,
    settingsManager: settings,
    modelRuntime,
    model,
    resourceLoader: loader,
  });
  parents.set(parentId, { session, runtime: modelRuntime });
  openedSessions.push(session);
  knownSessions.set(parentId, {
    sessionId: parentId,
    directory: projectDir,
    title: 'Parent chat',
    model: null,
    thinkingLevel: 'off',
    isStreaming: false,
    messageCount: 0,
    updatedAt: 1,
    live: true,
  });
  return session;
}

function startRuntime(): SubagentsRuntime {
  return withOwnerTreeLock(root, createSubagentsRuntime(hostDependencies()));
}

function hostDependencies(): SubagentsDependencies {
  const store = definitions;
  if (!store || !trust) throw new Error('The fixture runtime is not open');
  return {
    dataDir: root,
    agentDir,
    trust,
    images: createImageStore(),
    getParent: (sessionId) => parents.get(sessionId),
    rootSessionId: (sessionId) => roots.get(sessionId) ?? sessionId,
    buildSettings: buildSessionSettings,
    publishResources: () => {},
    attachSession: async (sessionId, directory) => {
      attachStarted?.();
      if (attachGate) await attachGate;
      if (removed.has(sessionId)) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      if (attachFailure) throw attachFailure;
      const copy = copyOnDisk(sessionId);
      if (!copy) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      attached.push(sessionId);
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
      const lineage = lineageOfManager(copy);
      if (lineage) summary.lineage = lineage;
      knownSessions.set(sessionId, summary);
    },
    findSession: async (sessionId, directory) => {
      const known = knownSessions.get(sessionId);
      return known?.directory === directory ? known : null;
    },
    isSessionRemoved: (sessionId) => removed.has(sessionId),
    isDeletionFrozen: (sessionId) => frozen.has(sessionId),
    publishCreated: (summary) => { created.push(summary); },
    sendCompletion: (_sessionId, execution) => resolveCompletion?.(execution),
    resolveOwnerDirectory: async (ownerId, directory) => (parents.has(ownerId) ? directory : null),
    loadDefinitions: (directory) => store.load(directory),
    isDelegationEnabled: () => delegationEnabled,
    worktree: worktreePort ?? undefined,
  };
}

function restartedRuntime(): SubagentsRuntime {
  return startRuntime();
}

async function promptTurn(session: AgentSession, text: string): Promise<void> {
  const settled = new Promise<void>((resolve) => {
    const unsubscribe = session.subscribe((event) => {
      if (event.type !== 'agent_settled') return;
      unsubscribe();
      resolve();
    });
  });
  await session.prompt(text);
  await settled;
}

const sortedTools = (request: { tools: string[] } | undefined): string[] => [...(request?.tools ?? [])].sort();

const lastToolResults = (): string => captured.at(-1)?.lastToolResults.join('\n') ?? '';

describe('delegating to a subagent', () => {
  test('a task that names the Agent tool is dispatched with the role model while the parent keeps its model', async () => {
    writeRole('explorer', 'name: explorer\ndescription: Maps the fixture repository\nmodel: fixture/child\ntools:\n  - read\n  - grep\n', 'EXPLORER ROLE PROMPT');
    const session = await openParent();
    // 父会话激活全部工具，角色的白名单才能与父会话取到搜索工具
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    // 父会话让模型调用 Agent，任务正文里就写着 Agent 这个词
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'Ask the Agent tool to map the fixture', role: 'explorer', description: 'map the fixture' } }] },
      { text: 'CHILD REPORT' },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'map the fixture');

    // 子会话用角色的模型、角色的工具范围和角色的提示词，任务正文按字面传入
    const childRequest = captured.find((request) => request.model.includes('child'));
    expect(childRequest).toBeDefined();
    expect(sortedTools(childRequest)).toEqual(['grep', 'read']);
    expect(childRequest?.system).toContain('EXPLORER ROLE PROMPT');
    expect(childRequest?.lastToolResults.join('\n')).toContain('Ask the Agent tool to map the fixture');

    // 父会话的提示词列出本回合的角色，拿到子会话的报告，并且保持自己的模型
    const parentRequests = captured.filter((request) => request.model.includes('parent'));
    expect(roleCatalogTexts(session)[0]).toContain('- explorer: Maps the fixture repository');
    expect(roleCatalogTexts(session)[0]).toContain('- General-purpose:');
    expect(parentRequests[0]?.tools).toContain('Agent');
    expect(parentRequests.at(-1)?.system).not.toContain('EXPLORER ROLE PROMPT');
    expect(parentRequests.at(-1)?.lastToolResults.join('\n')).toContain('CHILD REPORT');
    expect(session.model?.id).toBe('parent');
    expect(subagents.list(session.sessionId)).toMatchObject([{ role: 'explorer', status: 'completed' }]);
  });

  test('an unknown role, an untrusted project role or an unavailable model fails before a record is created', async () => {
    const session = await openParent();
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'research', model: 'fixture/missing' } }] }, { text: 'done' });
    await promptTurn(session, 'missing model');
    expect(lastToolResults()).toMatch(/Unknown or unavailable model: fixture\/missing/);

    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'research', role: 'nobody' } }] }, { text: 'done' });
    await promptTurn(session, 'unknown role');
    expect(lastToolResults()).toMatch(/Unknown subagent "nobody"/);

    // 未受信任的项目里写的角色不生效；授信后在下一回合生效
    const projectRole = path.join(projectDir, '.agents', 'agents', 'auditor.md');
    fs.mkdirSync(path.dirname(projectRole), { recursive: true });
    fs.writeFileSync(projectRole, '---\nname: auditor\ndescription: Audits the fixture\n---\n\nPROJECT AUDITOR PROMPT\n');
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'audit', role: 'auditor' } }] }, { text: 'done' });
    await promptTurn(session, 'untrusted project role');
    expect(lastToolResults()).toMatch(/Unknown subagent "auditor"/);
    expect(subagents.list(session.sessionId)).toEqual([]);

    trust.setPiResourceTrust(projectDir, 'granted');
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'audit', role: 'auditor' } }] },
      { text: 'PROJECT AUDIT' },
      { text: 'done' },
    );
    await promptTurn(session, 'trusted project role');
    expect(captured.find((request) => request.system.includes('PROJECT AUDITOR PROMPT'))).toBeDefined();
    expect(subagents.list(session.sessionId)).toMatchObject([{ role: 'auditor', status: 'completed' }]);

    // 角色文件在两回合之间被改坏：下一回合读取到的是无效定义，请求被拒绝而不是沿用旧的
    fs.writeFileSync(projectRole, '---\nname: auditor\nmax_turns: ten\n---\n\nBroken.\n');
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'audit again', role: 'auditor' } }] }, { text: 'done' });
    await promptTurn(session, 'broken project role');
    expect(lastToolResults()).toMatch(/cannot run because its definition is invalid/);
    expect(subagents.list(session.sessionId)).toHaveLength(1);
  });

  test('a read-only role keeps read-only tools even when the parent can write', async () => {
    writeRole('Explore', 'name: Explore\ndescription: Explore override\ntools:\n  - read\n  - grep\n  - write\n  - bash\n', 'EXPLORE OVERRIDE PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    const target = path.join(projectDir, 'explore.txt');
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'inspect', role: 'Explore' } }] },
      { toolCalls: [{ name: 'write', args: { path: target, content: 'written' } }] },
      { text: 'EXPLORE REPORT' },
      { text: 'done' },
    );
    await promptTurn(session, 'inspect');

    const childRequests = captured.filter((request) => request.system.includes('EXPLORE OVERRIDE PROMPT'));
    expect(childRequests).toHaveLength(2);
    expect(sortedTools(childRequests[0])).toEqual(['bash', 'grep', 'read']);
    expect(childRequests[1]?.lastToolResults.join('\n')).toMatch(/Tool write not found/);
    expect(fs.existsSync(target)).toBe(false);
    expect(subagents.list(session.sessionId)).toMatchObject([{ role: 'Explore', status: 'completed' }]);
  });

  test('a read-only role searches with the built-in tools the parent leaves inactive', async () => {
    fs.writeFileSync(path.join(projectDir, 'fixture.txt'), 'fixture');
    const session = await openParent();
    // 父会话保持 Pi 的默认激活集，里面没有 grep、find、ls
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'review the fixture', role: 'reviewer' } }] },
      { toolCalls: [{ name: 'ls', args: {} }] },
      { text: 'REVIEW REPORT' },
      { text: 'done' },
    );
    await promptTurn(session, 'review the fixture');

    // 只读角色拿到五个只读工具，ls 在调用边界也被放行并真的列出了文件
    const childRequests = captured.filter((request) => request.system.includes('You are a code reviewer'));
    expect(childRequests).toHaveLength(2);
    expect(sortedTools(childRequests[0])).toEqual(['bash', 'find', 'grep', 'ls', 'read']);
    expect(childRequests[1]?.lastToolResults.join('\n')).toContain('fixture.txt');
  });

  test('a settled execution records its own execution id and usage', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'write the report', role: 'reporter' } }] },
      { text: 'EXECUTION REPORT' },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'delegate the report');

    const [live] = subagents.list(session.sessionId);
    expect(live?.executionId).toBeTruthy();
    expect(live).toMatchObject({ role: 'reporter', status: 'completed' });
    expect(live?.cost ?? 0).toBeGreaterThan(0);
    expect(live?.tokens ?? 0).toBeGreaterThan(0);

    // 重启后从执行边界读回同一个执行号与费用，不重新累计
    const restarted = restartedRuntime();
    const persisted = await restarted.listAll(session.sessionId);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      childSessionId: live?.childSessionId,
      executionId: live?.executionId,
      role: 'reporter',
      status: 'completed',
      cost: live?.cost,
      tokens: live?.tokens,
    });
    await restarted.shutdownAll();
  });

  test('max_turns stops the provider at the limit and keeps the final answer', async () => {
    const fixture = path.join(projectDir, 'fixture.txt');
    fs.writeFileSync(fixture, 'needle in the fixture');
    writeRole(
      'bounded',
      'name: bounded\ndescription: Runs one turn only\nmodel: fixture/child\ntools:\n  - read\nmax_turns: 1\n',
      'BOUNDED PROMPT',
    );
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'read the fixture', role: 'bounded' } }] },
      { toolCalls: [{ name: 'read', args: { path: fixture } }] },
      { text: 'second child request must not happen' },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'bounded run');

    const childRequests = captured.filter((request) => request.model.includes('child'));
    expect(childRequests).toHaveLength(1);
    const [summary] = subagents.list(session.sessionId);
    expect(summary).toMatchObject({ role: 'bounded', status: 'completed' });
    const record = await subagents.transcript(session.sessionId, summary?.childSessionId ?? '');
    const text = JSON.stringify(record?.messages ?? []);
    expect(text).toMatch(/turn limit/i);
    expect(record?.messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
  });

  test('resume keeps the transcript and queries each execution independently', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'first run', role: 'reporter' } }] },
      { text: 'FIRST REPORT' },
      { text: 'parent one' },
    );
    await promptTurn(session, 'start the reporter');
    const [first] = subagents.list(session.sessionId);
    const childSessionId = first?.childSessionId ?? '';
    expect(first?.status).toBe('completed');

    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'second run', resumeChildSessionId: childSessionId } }] },
      { text: 'SECOND REPORT' },
      { text: 'parent two' },
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'third run', role: 'reporter', resumeChildSessionId: childSessionId } }] },
      { text: 'parent three' },
    );
    await promptTurn(session, 'resume the reporter');
    const [second] = subagents.list(session.sessionId);
    expect(second?.childSessionId).toBe(childSessionId);
    expect(second?.executionId).not.toBe(first?.executionId);
    expect(second?.status).toBe('completed');
    expect(captured.filter((request) => request.model.includes('parent')).at(-1)?.lastToolResults.join('\n'))
      .toContain('SECOND REPORT');

    const latest = await subagents.result(session.sessionId, childSessionId);
    expect(latest?.report).toBe('SECOND REPORT');
    expect(latest?.execution.executionId).toBe(second?.executionId);
    const earlier = await subagents.result(session.sessionId, childSessionId, first?.executionId ?? '');
    expect(earlier?.report).toBe('FIRST REPORT');
    expect(earlier?.execution.executionId).toBe(first?.executionId);
    expect(earlier?.execution.status).toBe('completed');

    const transcript = await subagents.transcript(session.sessionId, childSessionId);
    const text = JSON.stringify(transcript?.messages);
    expect(text).toContain('first run');
    expect(text).toContain('second run');
    expect(text).toContain('FIRST REPORT');
    expect(text).toContain('SECOND REPORT');

    // role 与续跑互斥，拒绝时父会话拿到可读原因
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'fourth run', role: 'reporter', resumeChildSessionId: childSessionId } }] },
      { text: 'parent four' },
    );
    await promptTurn(session, 'reject role with resume');
    expect(captured.at(-1)?.lastToolResults.join('\n')).toMatch(/role and name cannot be combined with resumeChildSessionId/);
  });

  test('foreground reads only the bounded final report and survives a restart', async () => {
    const largeFile = path.join(projectDir, 'large.txt');
    fs.writeFileSync(largeFile, Array.from({ length: 12_000 }, (_, index) => `FILLER line ${index}`).join('\n'));
    writeRole(
      'reader',
      'name: reader\ndescription: Reads a large fixture\nmodel: fixture/child\ntools:\n  - read\n',
      'READER PROMPT',
    );
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'read the large fixture', role: 'reader' } }] },
      { toolCalls: [{ name: 'read', args: { path: largeFile } }] },
      { text: 'FINAL BRIEF' },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'read the fixture');

    const toolText = captured.at(-1)?.lastToolResults.join('\n') ?? '';
    expect(toolText).toContain('FINAL BRIEF');
    expect(toolText).not.toContain('FILLER FILLER FILLER');
    const [summary] = subagents.list(session.sessionId);
    const transcript = await subagents.transcript(session.sessionId, summary?.childSessionId ?? '');
    expect(JSON.stringify(transcript?.messages)).toContain('FILLER line 0');

    const restarted = restartedRuntime();
    const result = await restarted.result(session.sessionId, summary?.childSessionId ?? '');
    expect(result?.report).toBe('FINAL BRIEF');
    await restarted.shutdownAll();
  });

  test('a report larger than the wire bound is truncated', async () => {
    writeRole('verbose', 'name: verbose\ndescription: Writes a huge report\nmodel: fixture/child\n', 'VERBOSE PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'write everything', role: 'verbose' } }] },
      { text: 'X'.repeat(200_000) },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'write the huge report');

    const [summary] = subagents.list(session.sessionId);
    const result = await subagents.result(session.sessionId, summary?.childSessionId ?? '');
    expect(Buffer.byteLength(result?.report ?? '', 'utf8')).toBeLessThan(17 * 1024);
    expect(result?.report).toContain('report was truncated');
  });

  test('resume refuses an unknown, promoted or already claimed source', async () => {
    const session = await openParent();
    const parentSessionId = session.sessionId;
    await expect(subagents.resumeSubagent({
      parentSessionId,
      childSessionId: 'missing-child',
      task: 'run again',
    })).rejects.toThrow(/Unknown subagent/);

    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    const config = resolveDelegationConfig({
      definitions: await store.load(projectDir),
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
    const promoted = SessionManager.create(projectDir, path.join(root, 'subagents', parentSessionId), { id: 'promoted-child' });
    promoted.appendMessage({ role: 'user', content: 'Task: earlier run', timestamp: 1 });
    appendDelegationConfig(promoted, config);
    appendSubagentPromotion(promoted, 'subsession-1', 'done');
    await expect(subagents.resumeSubagent({
      parentSessionId,
      childSessionId: 'promoted-child',
      task: 'run again',
    })).rejects.toThrow(/converted to a subsession/);

    const resumable = SessionManager.create(projectDir, path.join(root, 'subagents', parentSessionId), { id: 'resumable-child' });
    resumable.appendMessage({ role: 'user', content: 'Task: earlier run', timestamp: 1 });
    appendDelegationConfig(resumable, config);
    provider.hold = true;
    const first = await subagents.resumeSubagent({
      parentSessionId,
      childSessionId: 'resumable-child',
      task: 'hold this run',
    });
    expect(first.executionId).toBeTruthy();
    await expect(subagents.resumeSubagent({
      parentSessionId,
      childSessionId: 'resumable-child',
      task: 'second run',
    })).rejects.toThrow(/running, resuming or being converted/);
    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 0);
  });

  test('promotion copies a settled transcript once and blocks resume', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'write the report', role: 'reporter' } }] },
      { text: 'EXECUTION REPORT' },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'delegate the report');
    const [live] = subagents.list(session.sessionId);
    if (!live) throw new Error('The subagent did not run');

    const promoted = await subagents.promoteSubagent({
      ownerSessionId: session.sessionId,
      ownerDirectory: projectDir,
      childSessionId: live.childSessionId,
    });
    expect(promoted.sessionId).not.toBe(live.childSessionId);
    expect(promoted.lineage?.parentSessionId).toBe(session.sessionId);

    const again = await subagents.promoteSubagent({
      ownerSessionId: session.sessionId,
      ownerDirectory: projectDir,
      childSessionId: live.childSessionId,
    });
    expect(again.sessionId).toBe(promoted.sessionId);

    await expect(subagents.resumeSubagent({
      parentSessionId: session.sessionId,
      childSessionId: live.childSessionId,
      task: 'run again',
    })).rejects.toThrow(/converted to a subsession/);
  });

  async function runReporter(): Promise<{ session: AgentSession; childId: string }> {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'write the report', role: 'reporter' } }] },
      { text: 'EXECUTION REPORT' },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'delegate the report');
    const [live] = subagents.list(session.sessionId);
    if (!live) throw new Error('The subagent did not run');
    return { session, childId: live.childSessionId };
  }

  test('promotion cleans up a failed attach copy, keeps resume unblocked, and reuses the reserved target on retry', async () => {
    const { session, childId } = await runReporter();
    const input = { ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId };
    const usageBefore = usageEntries(session);

    attachFailure = new Error('fixture: attach failed');
    await expect(subagents.promoteSubagent(input)).rejects.toThrow(/attach failed/);

    expect(sessionFiles()).toEqual([]);
    expect(attached).toEqual([]);
    expect(created).toEqual([]);
    expect((await subagents.listAll(session.sessionId))[0]?.promotedSessionId).toBeUndefined();
    expect((await subagents.transcript(session.sessionId, childId))?.messages.length).toBeGreaterThan(0);

    // An unfinished reservation does not permanently block resuming the subagent.
    const completedResume = new Promise<SubagentExecutionResult>((resolve) => { resolveCompletion = resolve; });
    replies.push({ text: 'RESUMED REPORT' });
    const resumed = await subagents.resumeSubagent({
      parentSessionId: session.sessionId,
      childSessionId: childId,
      task: 'run again',
      background: true,
    });
    const settledResume = await completedResume;
    resolveCompletion = null;
    expect(resumed.executionId).toBeTruthy();
    expect(settledResume.execution.status).toBe('completed');

    // Retry after restart reuses the same reserved target ID and does not duplicate parent usage.
    const sourceManager = SessionManager.open(
      fs.readdirSync(path.join(root, 'subagents', session.sessionId))
        .map((name) => path.join(root, 'subagents', session.sessionId, name))
        .find((file) => file.endsWith(`_${childId}.jsonl`)) ?? '',
    );
    const reservedTargetId = readSubagentPromotion(sourceManager.getEntries())?.sessionId;
    expect(reservedTargetId).toBeTruthy();

    attachFailure = null;
    const restarted = restartedRuntime();
    const promoted = await restarted.promoteSubagent(input);
    const lineage = { kind: 'subsession' as const, parentSessionId: session.sessionId, sourceSubagentId: childId, startedBy: 'promoted' as const };
    expect(promoted.sessionId).toBe(reservedTargetId);
    expect(promoted.lineage).toEqual(lineage);
    expect(sessionFiles()).toHaveLength(1);
    expect(await restarted.listAll(session.sessionId)).toMatchObject([{ childSessionId: childId, promotedSessionId: promoted.sessionId }]);
    expect(created).toEqual([promoted]);
    expect(usageEntries(session)).toBe(usageBefore + 1);
  });

  test('promotion strips a saved delegation config before moving a file into sessionsDir', async () => {
    const session = await openParent();
    const broken = SessionManager.create(projectDir, path.join(root, 'subagents', session.sessionId), { id: 'corrupt-child' });
    broken.appendMessage({ role: 'user', content: 'Task: inspect', timestamp: 1 });
    broken.appendCustomEntry(DELEGATION_CONFIG_ENTRY_TYPE, { version: 1, role: 'broken' });

    const promoted = await subagents.promoteSubagent({
      ownerSessionId: session.sessionId,
      ownerDirectory: projectDir,
      childSessionId: 'corrupt-child',
    });
    const copy = copyOnDisk(promoted.sessionId);
    expect(copy?.getBranch().some((entry) => entry.type === 'custom' && entry.customType === DELEGATION_CONFIG_ENTRY_TYPE)).toBe(false);
    expect(sessionFiles()).toHaveLength(1);
  });

  test('a promotion whose copy cannot be written leaves no session behind and the record stays readable', async () => {
    const { session, childId } = await runReporter();
    const input = { ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId };
    // 暂存目录建不出来，等同于会话目录写不进去
    const blocker = path.join(SessionManager.create(projectDir).getSessionDir(), PROMOTION_STAGING_DIR);
    fs.mkdirSync(path.dirname(blocker), { recursive: true });
    fs.writeFileSync(blocker, 'not a directory');

    await expect(subagents.promoteSubagent(input)).rejects.toThrow();
    expect(sessionFiles()).toEqual([]);
    expect(attached).toEqual([]);
    expect(created).toEqual([]);
    expect(await subagents.listAll(session.sessionId)).toMatchObject([{ childSessionId: childId, status: 'completed' }]);
    expect((await subagents.transcript(session.sessionId, childId))?.messages.length).toBeGreaterThan(0);

    // 写入恢复后重试成功，会话目录里只有一份副本
    fs.rmSync(blocker);
    const promoted = await subagents.promoteSubagent(input);
    expect(promoted.lineage?.sourceSubagentId).toBe(childId);
    expect(sessionFiles()).toHaveLength(1);
  });

  test('a staged copy is not listed as a session', async () => {
    await openParent();
    const stage = path.join(SessionManager.create(projectDir).getSessionDir(), PROMOTION_STAGING_DIR);
    SessionManager.create(projectDir, stage, { id: 'staged-copy' }).appendMessage({ role: 'user', content: 'staged', timestamp: 1 });

    expect((await SessionManager.list(projectDir)).map((info) => info.id)).not.toContain('staged-copy');
    expect((await discoverSessions()).map((entry) => entry.id)).not.toContain('staged-copy');
  });

  test('a subagent of a subsession or of another directory cannot be converted', async () => {
    const { session, childId } = await runReporter();
    const owner = knownSessions.get(session.sessionId);
    if (!owner) throw new Error('The owner is missing');
    const input = { ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId };

    knownSessions.set(session.sessionId, { ...owner, lineage: { kind: 'subsession', parentSessionId: 'top-session' } });
    await expect(subagents.promoteSubagent(input)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });

    knownSessions.set(session.sessionId, owner);
    await expect(subagents.promoteSubagent({ ...input, ownerDirectory: path.join(root, 'elsewhere') }))
      .rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });

    expect(sessionFiles()).toEqual([]);
    expect(attached).toEqual([]);
  });

  test('promotion and resume share the same source claim', async () => {
    const { session, childId } = await runReporter();
    const input = { ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId };
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    attachStarted = enter;
    attachGate = new Promise<void>((resolve) => { release = resolve; });

    const first = subagents.promoteSubagent(input);
    await entered;
    await expect(subagents.resumeSubagent({ parentSessionId: session.sessionId, childSessionId: childId, task: 'run again' }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    // 同时到达的重复转换在父会话的树锁上排队
    const second = subagents.promoteSubagent(input).then((summary) => summary, (error: Error) => error);

    release();
    const promoted = await first;
    attachStarted = null;

    // 获准的请求返回的目标，就是排队的重复请求和之后的重复请求拿到的同一个
    expect(await second).toMatchObject({ sessionId: promoted.sessionId });
    expect((await subagents.promoteSubagent(input)).sessionId).toBe(promoted.sessionId);
    expect(sessionFiles()).toHaveLength(1);
  });

  test('a conversion that reaches its parent after a deletion froze it leaves no copy', async () => {
    const { session, childId } = await runReporter();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // 另一个请求正持有父会话的树锁，例如一次删除批次
    const holding = withSessionTreeLock(root, session.sessionId, () => held);
    const conversion = subagents
      .promoteSubagent({ ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId })
      .then(() => null, (error: Error) => error);

    frozen.add(session.sessionId);
    release();
    await holding;

    await expect(conversion).resolves.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(sessionFiles()).toEqual([]);
    expect(created).toEqual([]);
  });

  test('a reserved target the user deleted is not rebuilt under its id', async () => {
    const { session, childId } = await runReporter();
    const input = { ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId };
    attachFailure = new Error('fixture: attach failed');
    await expect(subagents.promoteSubagent(input)).rejects.toThrow(/attach failed/);
    const sourceFile = fs.readdirSync(path.join(root, 'subagents', session.sessionId))
      .map((name) => path.join(root, 'subagents', session.sessionId, name))
      .find((file) => file.endsWith(`_${childId}.jsonl`));
    if (!sourceFile) throw new Error('The source record is missing');
    const strayId = readSubagentPromotion(SessionManager.open(sourceFile).getEntries())?.sessionId;
    if (!strayId) throw new Error('The reserved target ID is missing');

    removed.add(strayId);
    attachFailure = null;

    const promoted = await subagents.promoteSubagent(input);

    expect(promoted.sessionId).not.toBe(strayId);
    expect(promoted.lineage?.sourceSubagentId).toBe(childId);
    expect(sessionFiles()).toHaveLength(1);
  });

  test('a converted session the user deleted converts again under a new id', async () => {
    const { session, childId } = await runReporter();
    const input = { ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId };
    const first = await subagents.promoteSubagent(input);

    knownSessions.delete(first.sessionId);
    removed.add(first.sessionId);
    const [file] = sessionFiles();
    if (!file) throw new Error('The converted session is missing');
    fs.rmSync(file);

    const again = await subagents.promoteSubagent(input);

    expect(again.sessionId).not.toBe(first.sessionId);
    expect(again.lineage?.sourceSubagentId).toBe(childId);
    expect(sessionFiles()).toHaveLength(1);
    expect(await subagents.listAll(session.sessionId)).toMatchObject([{ childSessionId: childId, promotedSessionId: again.sessionId }]);
    // 原记录转换过，仍然不能续跑
    await expect(subagents.resumeSubagent({ parentSessionId: session.sessionId, childSessionId: childId, task: 'run again' }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
  });

  test('a session inside an unfinished deletion batch takes no new delegation', async () => {
    const { session, childId } = await runReporter();
    frozen.add(session.sessionId);

    await expect(subagents.resumeSubagent({ parentSessionId: session.sessionId, childSessionId: childId, task: 'again' }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(subagents.promoteSubagent({ ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: childId }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { task: 'frozen delegation' } }] },
      { text: 'done' },
    );
    await promptTurn(session, 'start a subagent');

    expect(lastToolResults()).toMatch(/Subagent delegation is unavailable/);
    expect(created).toEqual([]);
  });

  test('promotion keeps the tool pairs, image and cost of an old record', async () => {
    const session = await openParent();
    const legacy = SessionManager.create(projectDir, path.join(root, 'subagents', session.sessionId), { id: 'legacy-child' });
    const usage = (tokens: number, cost: number) => ({
      input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
    });
    const assistant = (timestamp: number, stopReason: 'toolUse' | 'stop', cost: number, content: AssistantMessage['content']) => ({
      role: 'assistant' as const,
      timestamp,
      api: 'openai-completions',
      provider: 'openai',
      model: 'fixture',
      stopReason,
      usage: usage(10, cost),
      content,
    });
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    legacy.appendMessage({ role: 'user', content: 'Task: inspect the fixture', timestamp: 1 });
    legacy.appendMessage(assistant(2, 'toolUse', 0.1, [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'notes.txt' } }]));
    legacy.appendMessage({
      role: 'toolResult', toolCallId: 'call-1', toolName: 'read', content: [{ type: 'text', text: 'FILE BODY' }], isError: false, timestamp: 3,
    });
    legacy.appendMessage({
      role: 'user', timestamp: 4, content: [{ type: 'text', text: 'and this picture' }, { type: 'image', mimeType: 'image/png', data: png }],
    });
    legacy.appendMessage(assistant(5, 'stop', 0.2, [{ type: 'text', text: 'LEGACY REPORT' }]));
    const sourceFile = legacy.getSessionFile();
    if (!sourceFile) throw new Error('The legacy record was not written');
    const sourceBefore = fs.readFileSync(sourceFile, 'utf8');

    const promoted = await subagents.promoteSubagent({
      ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: 'legacy-child',
    });

    const copy = copyOnDisk(promoted.sessionId);
    expect(copy ? displayTranscriptOf(copy) : []).toMatchObject([
      { role: 'user' },
      { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: 'read' }] },
      { role: 'toolResult', toolCallId: 'call-1', content: [{ type: 'text', text: 'FILE BODY' }] },
      { role: 'user', content: [{ type: 'text', text: 'and this picture' }, { type: 'image', mimeType: 'image/png', data: png }] },
      { role: 'assistant', content: [{ type: 'text', text: 'LEGACY REPORT' }] },
    ]);
    // 费用没有重复累计，原记录只追加了转换标记
    expect(await subagents.listAll(session.sessionId)).toMatchObject([{ childSessionId: 'legacy-child', cost: 0.1 + 0.2, promotedSessionId: promoted.sessionId }]);
    expect(fs.readFileSync(sourceFile, 'utf8').startsWith(sourceBefore)).toBe(true);
  });

  test('role edits are effective in the next turn and preserve external edits on conflict', async () => {
    const builtinGeneralPurposePrompt = 'You are a general-purpose agent. Given the task, use the tools available to complete it.';
    const session = await openParent();
    const store = definitions;
    if (!store) throw new Error('The fixture runtime is not open');
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));

    // 第一回合用内置的 General-purpose：继承父会话的模型
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'first task' } }] }, { text: 'FIRST REPORT' }, { text: 'done' });
    await promptTurn(session, 'first task');
    const [first] = subagents.list(session.sessionId);
    const firstChildSessionId = first?.childSessionId ?? '';
    const firstChild = captured.find((request) => request.system.includes(builtinGeneralPurposePrompt));
    expect(firstChild?.model).toContain('parent');

    // 设置页保存：个人范围的 General-purpose 覆盖内置，带描述、提示词和自定义模型
    const saved = await store.save({
      scope: 'user',
      definition: { name: 'General-purpose', description: 'Fixes the fixture', prompt: 'FIXER PROMPT', model: 'fixture/child' },
    });
    expect(saved).toMatchObject({ source: 'user:agents/General-purpose.md', scope: 'user', effective: true });

    // 下一回合：角色目录列出新的描述，新的子智能体采用新定义
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'second task' } }] },
      { text: 'SECOND REPORT' },
      { text: 'done' },
    );
    await promptTurn(session, 'second task');
    const editedChild = captured.find((request) => request.system.includes('FIXER PROMPT'));
    expect(editedChild?.model).toContain('child');

    // 已接收的任务仍用当时的配置：续跑第一个任务，用的是内置角色和父会话的模型
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'first task again', resumeChildSessionId: firstChildSessionId } }] },
      { text: 'FIRST REPORT AGAIN' },
      { text: 'done' },
    );
    await promptTurn(session, 'resume the first task');
    const resumedChild = captured.filter((request) => request.system.includes(builtinGeneralPurposePrompt)).at(-1);
    expect(resumedChild?.model).toContain('parent');
    expect(resumedChild?.system).not.toContain('FIXER PROMPT');

    // 文件在磁盘上被外部改了：再保存被拒，磁盘保留外部版本，外部版本在下一回合生效
    if (saved.version === null) throw new Error('A saved role file has a version');
    const generalPurposeFile = path.join(agentDir, 'agents', 'General-purpose.md');
    fs.writeFileSync(generalPurposeFile, '---\nname: General-purpose\ndescription: Edited elsewhere\n---\n\nEXTERNAL PROMPT\n');
    await expect(store.save({
      scope: 'user',
      sourceName: 'General-purpose',
      expectedVersion: saved.version,
      definition: { name: 'General-purpose', description: 'Mine', prompt: 'MY PROMPT', model: 'fixture/child' },
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(generalPurposeFile, 'utf8')).toContain('EXTERNAL PROMPT');
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'third task' } }] }, { text: 'THIRD REPORT' }, { text: 'done' });
    await promptTurn(session, 'third task');
    expect(captured.some((request) => request.system.includes('EXTERNAL PROMPT'))).toBe(true);

    // 插件关闭时角色仍可保存；重新开启后的下一回合才用到它
    delegationEnabled = false;
    const external = (await store.load()).definitions.find((entry) => entry.source === 'user:agents/General-purpose.md');
    if (!external?.version) throw new Error('The role file on disk has a version');
    await store.save({
      scope: 'user',
      sourceName: 'General-purpose',
      expectedVersion: external.version,
      definition: { name: 'General-purpose', description: 'Fixes the fixture', prompt: 'FIXER PROMPT', model: 'fixture/child' },
    });
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'blocked task' } }] }, { text: 'done' });
    await promptTurn(session, 'blocked task');
    expect(lastToolResults()).toContain('Subagent delegation is unavailable for this turn.');
    delegationEnabled = true;
    replies.push({ toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'fourth task' } }] }, { text: 'FOURTH REPORT' }, { text: 'done' });
    await promptTurn(session, 'fourth task');
    expect(captured.filter((request) => request.system.includes('FIXER PROMPT'))).toHaveLength(2);
    const catalogs = roleCatalogTexts(session);
    expect(catalogs[0]).toContain('- General-purpose: General-purpose agent for researching');
    expect(catalogs.at(-1)).toContain('- General-purpose: Fixes the fixture');
  });

  test('a background run delivers its report once', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the background report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    const delivered = new Promise<SubagentExecutionResult>((resolve) => {
      resolveCompletion = resolve;
    });
    provider.modelReplies.set('child', [{ text: 'BACKGROUND REPORT' }]);
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { task: 'background report', role: 'reporter', run_in_background: true } }] },
      { text: 'parent is done' },
    );
    await promptTurn(session, 'start in background');

    const execution = await delivered;
    const parentResult = captured.filter((request) => request.model.includes('parent')).at(-1)?.lastToolResults.join('\n');
    expect(parentResult).toContain(execution.childSessionId);
    expect(parentResult).toContain(execution.execution.executionId);
    expect(execution.report).toBe('BACKGROUND REPORT');
    expect(execution.execution.executionId).toBe(subagents.list(session.sessionId)[0]?.executionId);
    expect(execution.childSessionId).toBe(subagents.list(session.sessionId)[0]?.childSessionId);
  });

  test('concurrent cold resume and promotion claims allow only one winner', async () => {
    const session = await openParent();
    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    const config = resolveDelegationConfig({
      definitions: await store.load(projectDir),
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
    const cold = SessionManager.create(projectDir, path.join(root, 'subagents', session.sessionId), { id: 'cold-race-child' });
    cold.appendMessage({ role: 'user', content: 'Task: initial', timestamp: 1 });
    appendDelegationConfig(cold, config);

    provider.hold = true;
    replies.push({ text: 'COLD RESUME REPORT' });
    const firstCompleted = new Promise<SubagentExecutionResult>((resolve) => { resolveCompletion = resolve; });
    const [resumeA, resumeB] = await Promise.allSettled([
      subagents.resumeSubagent({ parentSessionId: session.sessionId, childSessionId: 'cold-race-child', task: 'first resume', background: true }),
      subagents.resumeSubagent({ parentSessionId: session.sessionId, childSessionId: 'cold-race-child', task: 'second resume', background: true }),
    ]);
    const outcomes = [resumeA, resumeB];
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' ? rejected.reason : null).toMatchObject({ code: 'SESSION_CONFLICT' });

    await provider.waitUntil(() => provider.waiting === 1);
    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 0);
    await firstCompleted;
    resolveCompletion = null;

    const fresh = restartedRuntime();
    try {
      provider.hold = true;
      replies.push({ text: 'RACE REPORT' });
      const [coldResume, coldPromote] = await Promise.allSettled([
        fresh.resumeSubagent({ parentSessionId: session.sessionId, childSessionId: 'cold-race-child', task: 'race resume', background: true }),
        fresh.promoteSubagent({ ownerSessionId: session.sessionId, ownerDirectory: projectDir, childSessionId: 'cold-race-child' }),
      ]);
      const pair = [coldResume, coldPromote];
      expect(pair.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(pair.filter((result) => result.status === 'rejected')).toHaveLength(1);
    } finally {
      provider.hold = false;
      while (provider.waiting > 0) provider.releaseNext();
      await provider.waitUntil(() => provider.waiting === 0);
      await fresh.shutdownAll();
    }
  });

  test('tools registered while a parent is deletion-frozen work immediately once the freeze clears without reload', async () => {
    await openParent();
    const modelRuntime = runtime;
    if (!modelRuntime) throw new Error('The fixture runtime is not open');
    const model = modelRuntime.getModel('fixture', 'parent');
    if (!model) throw new Error('fixture model missing');
    const settings = buildSessionSettings(projectDir, false, () => true);
    const manager = SessionManager.create(projectDir, sessionsDir);
    const parentId = manager.getSessionId();
    frozen.add(parentId);
    const loader = new DefaultResourceLoader({
      cwd: projectDir,
      agentDir,
      settingsManager: settings,
      extensionFactories: [createDelegationExtension({
        isEnabled: () => true,
        registerTools: (pi) => subagents.registerTools(pi, parentId, projectDir),
        announceRoles: () => subagents.beginTurn(parentId, projectDir),
      })],
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    });
    await loader.reload();
    const { session } = await createAgentSession({
      cwd: projectDir,
      sessionManager: manager,
      settingsManager: settings,
      modelRuntime,
      model,
      resourceLoader: loader,
    });
    parents.set(parentId, { session, runtime: modelRuntime });
    openedSessions.push(session);

    expect(session.getAllTools().map((tool) => tool.name)).toContain('Agent');
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'blocked while frozen' } }] },
      { text: 'still frozen' },
    );
    await promptTurn(session, 'try while frozen');
    expect(lastToolResults()).toMatch(/Subagent delegation is unavailable/);

    frozen.delete(parentId);
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'runs after unfreeze' } }] },
      { text: 'UNFROZEN REPORT' },
      { text: 'done after unfreeze' },
    );
    await promptTurn(session, 'try after unfreeze');
    expect(lastToolResults()).toContain('UNFROZEN REPORT');
    expect(subagents.list(parentId)).toMatchObject([{ status: 'completed' }]);
  });
});

describe('stopping an execution', () => {
  const configOf = async (session: AgentSession, role?: string) => {
    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    return resolveDelegationConfig({
      definitions: await store.load(projectDir),
      role,
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
  };
  const routesOf = () => createResourcesRoutes({
    subagents,
    subsessions: { promoteSubagent: (input) => subagents.promoteSubagent(input) },
    background: { snapshot: () => [], stop: async () => false, output: async () => null },
  });
  const settled = async (sessionId: string, childSessionId: string, executionId: string) => {
    await vi.waitFor(async () => {
      const result = await subagents.result(sessionId, childSessionId, executionId);
      if (!result || result.execution.status === 'queued' || result.execution.status === 'running') {
        throw new Error('The execution did not settle yet');
      }
    }, { timeout: 10_000, interval: 10 });
    const result = await subagents.result(sessionId, childSessionId, executionId);
    if (!result) throw new Error('The execution did not settle');
    return result;
  };
  const resumeWhenFree = async (input: {
    parentSessionId: string;
    childSessionId: string;
    task: string;
    background?: boolean;
  }): Promise<SubagentExecutionRef> => {
    let resumed: SubagentExecutionRef | null = null;
    await vi.waitFor(async () => {
      try {
        resumed = await subagents.resumeSubagent(input);
      } catch (error) {
        if (!(error instanceof PiHostError) || error.code !== 'SESSION_CONFLICT') throw error;
        throw new Error('The resumed execution did not start yet');
      }
    }, { timeout: 5_000, interval: 10 });
    if (!resumed) throw new Error('The resumed execution did not start');
    return resumed;
  };
  const drain = async () => {
    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 0);
  };
  const waitForCondition = async (predicate: () => boolean, timeoutMs = 5_000): Promise<void> => {
    await vi.waitFor(() => {
      if (!predicate()) throw new Error('The condition did not become true yet');
    }, { timeout: timeoutMs, interval: 10 });
  };

  test('an obsolete execution id cannot stop the execution that replaced it', async () => {
    const session = await openParent();
    const config = await configOf(session);
    provider.modelReplies.set('child', [{ text: 'FIRST REPORT' }]);
    const first = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'first run',
      description: 'first run',
      background: true,
      config,
    });
    await settled(session.sessionId, first.childSessionId, first.executionId);
    expect(subagents.list(session.sessionId)[0]).toMatchObject({ executionId: first.executionId, status: 'completed' });

    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'SECOND REPORT' }]);
    const second = await resumeWhenFree({
      parentSessionId: session.sessionId,
      childSessionId: first.childSessionId,
      task: 'second run',
      background: true,
    });
    await provider.waitUntil(() => provider.waiting === 1);
    const routes = routesOf();

    await expect(routes.handleRequest('subagent.stop', {
      sessionId: session.sessionId,
      childSessionId: first.childSessionId,
      executionId: first.executionId,
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(subagents.list(session.sessionId)[0]).toMatchObject({
      executionId: second.executionId,
      status: 'running',
    });

    await expect(routes.handleRequest('subagent.stop', {
      sessionId: session.sessionId,
      childSessionId: first.childSessionId,
      executionId: second.executionId,
    })).resolves.toEqual({ stopped: true });
    const stopped = await settled(session.sessionId, first.childSessionId, second.executionId);
    expect(stopped.execution).toMatchObject({ status: 'stopped', stoppedBy: 'user' });
    expect(stopped.execution.endedAt).toBeDefined();

    await routes.handleRequest('subagent.stop', {
      sessionId: session.sessionId,
      childSessionId: first.childSessionId,
      executionId: second.executionId,
    });
    expect((await subagents.result(session.sessionId, first.childSessionId, second.executionId))?.execution)
      .toMatchObject({ status: 'stopped', stoppedBy: 'user' });

    provider.modelReplies.set('child', [{ text: 'THIRD REPORT' }]);
    const third = await resumeWhenFree({
      parentSessionId: session.sessionId,
      childSessionId: first.childSessionId,
      task: 'third run',
      background: true,
    });
    await provider.waitUntil(() => provider.waiting === 1);
    await expect(routes.handleRequest('subagent.stop', {
      sessionId: session.sessionId,
      childSessionId: first.childSessionId,
    })).resolves.toEqual({ stopped: true });
    expect((await settled(session.sessionId, first.childSessionId, third.executionId)).execution)
      .toMatchObject({ status: 'stopped', stoppedBy: 'user' });
    await drain();
  });

  test('a queued fifth execution is stopped once and keeps its attribution across a restart', async () => {
    const session = await openParent();
    const config = await configOf(session);
    provider.hold = true;
    const runs: SubagentExecutionRef[] = [];
    for (let index = 0; index < 5; index += 1) {
      runs.push(await subagents.startSubagent({
        parentSessionId: session.sessionId,
        directory: projectDir,
        task: `slot task ${index}`,
        description: `slot task ${index}`,
        background: true,
        config,
      }));
    }
    await provider.waitUntil(() => provider.waiting === 4);
    const fifth = runs[4];
    if (!fifth) throw new Error('The fifth task did not queue');
    expect(subagents.list(session.sessionId).find((item) => item.executionId === fifth.executionId))
      .toMatchObject({ status: 'queued' });
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);

    expect(subagents.stop(session.sessionId, fifth.childSessionId, fifth.executionId, 'user')).toBe(true);
    const stopped = await settled(session.sessionId, fifth.childSessionId, fifth.executionId);
    expect(stopped.execution).toMatchObject({ status: 'stopped', stoppedBy: 'user' });
    await waitForCondition(() => completions.some((execution) => execution.execution.executionId === fifth.executionId));
    expect(completions.filter((execution) => execution.execution.executionId === fifth.executionId)).toHaveLength(1);
    expect(completions.find((execution) => execution.execution.executionId === fifth.executionId)?.execution)
      .toMatchObject({ status: 'stopped', stoppedBy: 'user' });
    expect(subagents.stop(session.sessionId, fifth.childSessionId, fifth.executionId, 'user')).toBe(false);

    const restarted = restartedRuntime();
    expect((await restarted.result(session.sessionId, fifth.childSessionId, fifth.executionId))?.execution)
      .toMatchObject({ status: 'stopped', stoppedBy: 'user' });
    await drain();
  });
});

describe('subagent progress and partial reports', () => {
  const configOf = async (session: AgentSession, role?: string) => {
    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    return resolveDelegationConfig({
      definitions: await store.load(projectDir),
      role,
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
  };
  const waitFor = async (predicate: () => boolean, timeoutMs = 5_000): Promise<void> => {
    await vi.waitFor(() => {
      if (!predicate()) throw new Error('The condition did not become true yet');
    }, { timeout: timeoutMs, interval: 10 });
  };
  const settled = async (sessionId: string, childSessionId: string, executionId: string) => {
    await waitFor(() => {
      const live = subagents.progress(sessionId, childSessionId, executionId);
      return live !== null && live.summary.endedAt !== undefined && live.summary.status !== 'queued' && live.summary.status !== 'running';
    }, 10_000);
    const result = await subagents.result(sessionId, childSessionId, executionId);
    if (!result) throw new Error('The execution did not settle');
    return result;
  };

  test('progress shows a running tool once and keeps the newest steps', async () => {
    writeRole('probe', 'name: probe\ndescription: Probes the progress\nmodel: fixture/child\n', 'PROBE PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    const config = await configOf(session, 'probe');
    const fixture = path.join(projectDir, 'fixture.txt');
    fs.writeFileSync(fixture, 'needle in the fixture');
    provider.modelReplies.set('child', [
      { toolCalls: [{ name: 'bash', args: { command: 'sleep 0.3 && echo slow' } }] },
      ...Array.from({ length: 12 }, () => ({ toolCalls: [{ name: 'read', args: { path: fixture } }] })),
      { text: 'PROGRESS DONE' },
    ]);
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'measure progress',
      description: 'measure progress',
      background: true,
      config,
    });

    await waitFor(() => (subagents.progress(session.sessionId, run.childSessionId, run.executionId)?.activeTools.length ?? 0) > 0);
    const active = subagents.progress(session.sessionId, run.childSessionId, run.executionId);
    expect(active?.activeTools[0]).toMatchObject({ name: 'bash' });
    expect(active?.activeTools[0]?.preview).toContain('sleep 0.3');
    expect(active?.toolUses).toBe(0);

    await settled(session.sessionId, run.childSessionId, run.executionId);
    const done = subagents.progress(session.sessionId, run.childSessionId, run.executionId);
    expect(done?.toolUses).toBe(13);
    expect(done?.activeTools).toEqual([]);
    expect(done?.recentSteps).toHaveLength(10);
    expect(done?.recentSteps.some((step) => step.startsWith('read:'))).toBe(true);
    expect(subagents.progress(session.sessionId, run.childSessionId, run.executionId, 3)?.recentSteps).toHaveLength(3);
    expect(subagents.progress(session.sessionId, run.childSessionId, run.executionId, 0)?.recentSteps).toHaveLength(1);
    expect(subagents.progress(session.sessionId, run.childSessionId, run.executionId, 99)?.recentSteps).toHaveLength(14);
    expect(subagents.progress(session.sessionId, run.childSessionId, 'other-execution')).toBeNull();
  });

  test('a run cut off by max turns reports the reason and its recent steps', async () => {
    writeRole(
      'bounded',
      'name: bounded\ndescription: Runs one turn only\nmodel: fixture/child\ntools:\n  - read\nmax_turns: 1\n',
      'BOUNDED PROMPT',
    );
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    const fixture = path.join(projectDir, 'fixture.txt');
    fs.writeFileSync(fixture, 'needle in the fixture');
    provider.modelReplies.set('child', [{ toolCalls: [{ name: 'read', args: { path: fixture } }] }]);
    const config = await configOf(session, 'bounded');
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'read once',
      description: 'read once',
      background: true,
      config,
    });

    const result = await settled(session.sessionId, run.childSessionId, run.executionId);
    expect(result.report).toContain('No assistant text was produced by this execution.');
    expect(result.report).toMatch(/turn limit/i);
    const steps = result.report.split('\n').filter((line) => line.startsWith('- '));
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.length).toBeLessThanOrEqual(8);
    expect(result.report).toContain('recent steps:');
  });

  test('a failed model request becomes a failed execution', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    const config = await configOf(session, 'reporter');
    provider.modelReplies.set('child', [{ error: { status: 401, message: 'fixture rejected the request' } }]);
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'use the rejected model',
      description: 'use the rejected model',
      background: true,
      config,
    });

    const result = await settled(session.sessionId, run.childSessionId, run.executionId);
    expect(result.execution.status).toBe('failed');
    expect(result.execution.error).toContain('fixture rejected the request');
    expect(result.report).toContain('fixture rejected the request');
  });

  test('a resumed run without assistant text does not repeat the earlier report', async () => {
    writeRole('probe', 'name: probe\ndescription: Probes the progress\nmodel: fixture/child\n', 'PROBE PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    const config = await configOf(session, 'probe');
    const fixture = path.join(projectDir, 'fixture.txt');
    fs.writeFileSync(fixture, 'needle in the fixture');
    provider.modelReplies.set('child', [{ text: 'FIRST REPORT' }]);
    const first = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'write the first report',
      description: 'write the first report',
      background: true,
      config,
    });
    await settled(session.sessionId, first.childSessionId, first.executionId);

    provider.modelReplies.set('child', [
      { toolCalls: [{ name: 'read', args: { path: fixture } }] },
      { text: '' },
    ]);
    const second = await subagents.resumeSubagent({
      parentSessionId: session.sessionId,
      childSessionId: first.childSessionId,
      task: 'read only',
      background: true,
    });
    const result = await settled(session.sessionId, first.childSessionId, second.executionId);
    expect(result.report).not.toContain('FIRST REPORT');
    expect(result.report).toContain('read');
    expect(result.report).toContain('No assistant text was produced by this execution.');
    expect(result.report).not.toContain(root);
  });
});

describe('subagent control tools', () => {
  const toolsFor = (parentSessionId: string): Map<string, ToolDefinition> => {
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: registerSubagentTools only calls registerTool on the extension API.
    const recorder = Object.assign({} as ExtensionAPI, {
      registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); },
    });
    subagents.registerTools(recorder, parentSessionId, projectDir);
    return tools;
  };
  const runTool = async (
    tools: Map<string, ToolDefinition>,
    name: string,
    args: Record<string, string | number | boolean>,
    signal?: AbortSignal,
  ): Promise<{
    content: Array<{ type: string; text?: string }>;
    details: import('./subagents-tools.js').SubagentToolResult['details'];
    isError?: boolean;
  }> => {
    const tool = tools.get(name);
    if (!tool) throw new Error(`Missing tool ${name}`);
    // SAFETY: the tool returns text content and JSON details; the context is unused by these paths.
    return tool.execute('call-1', args, signal, undefined, {} as never) as never;
  };
  const textOf = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): string =>
    result.content
      .flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
      .join('\n');
  const waitFor = async (predicate: () => boolean, timeoutMs = 5_000): Promise<void> => {
    await vi.waitFor(() => {
      if (!predicate()) throw new Error('The condition did not become true yet');
    }, { timeout: timeoutMs, interval: 10 });
  };
  const settled = async (sessionId: string, childSessionId: string, executionId: string) => {
    await waitFor(() => {
      const live = subagents.progress(sessionId, childSessionId, executionId);
      return live !== null && live.summary.endedAt !== undefined
        && live.summary.status !== 'queued' && live.summary.status !== 'running';
    }, 10_000);
    return subagents.result(sessionId, childSessionId, executionId);
  };
  const startOptions = (session: AgentSession, name: string) => ({
    parentSessionId: session.sessionId,
    directory: projectDir,
    task: 'control fixture task',
    description: 'control fixture task',
    background: true,
    name,
  });
  const configOf = async (session: AgentSession, role: string) => {
    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    return resolveDelegationConfig({
      definitions: await store.load(projectDir),
      role,
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
  };

  test('Agent tool schema omits kind and wake_when_done and rejects subsession mode', async () => {
    const session = await openParent();
    const tool = toolsFor(session.sessionId).get('Agent');
    if (!tool) throw new Error('The Agent tool is not registered');
    const schema: unknown = JSON.parse(JSON.stringify(tool.parameters));
    const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
    expect(Object.keys(properties)).not.toContain('kind');
    expect(Object.keys(properties)).not.toContain('wake_when_done');
    expect(isRecord(schema) ? schema.additionalProperties : undefined).toBe(false);
  });

  test('rejects worktree isolation when resuming an existing subagent', async () => {
    const session = await openParent();
    const result = await runTool(toolsFor(session.sessionId), 'Agent', {
      task: 'continue',
      resumeChildSessionId: 'previous-child',
      isolation: 'worktree',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/isolation.*resumeChildSessionId/i);
  });

  test('a default dispatch returns background metadata and answers by name', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const fixture = path.join(projectDir, 'fixture.txt');
    fs.writeFileSync(fixture, 'needle in the fixture');
    provider.hold = true;
    provider.modelReplies.set('child', [
      { toolCalls: [{ name: 'read', args: { path: fixture } }] },
      { text: 'CONTROL REPORT' },
    ]);
    const receipt = await runTool(tools, 'Agent', {
      task: 'write the control report',
      description: 'control report',
      role: 'reporter',
      name: 'alpha',
      run_in_background: true,
    });
    expect(receipt.details).toMatchObject({ background: true, name: 'alpha' });
    const childSessionId = String(receipt.details.childSessionId);
    const executionId = String(receipt.details.executionId);
    expect(textOf(receipt)).toContain(childSessionId);
    expect(textOf(receipt)).toContain(executionId);
    expect(textOf(receipt)).toContain('Use target "alpha"');
    await provider.waitUntil(() => provider.waiting === 1);
    provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 1);

    const running = await runTool(tools, 'subagent_list', { include_completed: false });
    expect(textOf(running)).toContain('alpha');
    expect(textOf(running)).toContain('tools=1');
    const live = await runTool(tools, 'subagent_result', { target: 'alpha' });
    expect(live.details).toMatchObject({ childSessionId, live: true });
    expect(textOf(live)).toContain('[Subagent progress]');

    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await settled(session.sessionId, childSessionId, executionId);
    const report = await runTool(tools, 'subagent_result', { target: 'alpha', execution_id: executionId });
    expect(textOf(report)).toContain('[Subagent hand-back]');
    expect(textOf(report)).toContain('CONTROL REPORT');
    const finished = await runTool(tools, 'subagent_stop', { target: 'alpha' });
    expect(finished.details).toMatchObject({ status: 'completed' });
    expect(textOf(finished)).toContain('already finished');
    const all = await runTool(tools, 'subagent_list', {});
    expect(textOf(all)).toContain('alpha');

    const byId = await runTool(tools, 'subagent_result', { target: childSessionId });
    expect(byId.details).toMatchObject({ childSessionId });
    const restarted = restartedRuntime();
    expect(await restarted.resolve(session.sessionId, 'alpha')).toMatchObject({ childSessionId, name: 'alpha' });
    const otherParent = await openParent();
    expect(await restarted.resolve(otherParent.sessionId, 'alpha')).toBeNull();
  });

  test('unnamed background receipts point to childSessionId and unknown targets guide recovery', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'UNNAMED REPORT' }]);

    const description = 'Review work-status subagents UI diff';
    const receipt = await runTool(tools, 'Agent', {
      task: 'review the diff',
      description,
      role: 'reporter',
      run_in_background: true,
    });
    const childSessionId = String(receipt.details.childSessionId);
    const executionId = String(receipt.details.executionId);
    expect(textOf(receipt)).toContain(`Use target "${childSessionId}"`);
    await provider.waitUntil(() => provider.waiting === 1);

    const missingResult = await runTool(tools, 'subagent_result', { target: description });
    const missingStop = await runTool(tools, 'subagent_stop', { target: description });
    const missingSend = await runTool(tools, 'subagent_send', { target: description, message: 'ping' });
    for (const failed of [missingResult, missingStop, missingSend]) {
      expect(failed.isError).toBe(true);
      expect(textOf(failed)).toContain('Unknown subagent.');
      expect(textOf(failed)).toContain('name or childSessionId');
      expect(textOf(failed)).toContain('subagent_list');
    }

    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await settled(session.sessionId, childSessionId, executionId);
  });

  test('a bad or active duplicate name is rejected while a finished name is reused', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'HELD REPORT' }]);
    const invalid = await runTool(tools, 'Agent', { task: 'bad name', name: 'bad name!', run_in_background: true });
    expect(textOf(invalid)).toMatch(/starts with a letter or digit/);
    const reserved = await runTool(tools, 'Agent', { task: 'reserved', name: 'Main', run_in_background: true });
    expect(textOf(reserved)).toMatch(/reserved name/);

    const config = await configOf(session, 'reporter');
    const first = subagents.startSubagent({ ...startOptions(session, 'alpha'), config });
    await provider.waitUntil(() => provider.waiting === 1);
    const running = await first;
    await expect(subagents.startSubagent({ ...startOptions(session, 'alpha'), config }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });

    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await settled(session.sessionId, running.childSessionId, running.executionId);
    provider.modelReplies.set('child', [{ text: 'SECOND REPORT' }]);
    const second = await subagents.startSubagent({ ...startOptions(session, 'alpha'), config });
    expect(second.executionId).not.toBe(running.executionId);
    await settled(session.sessionId, second.childSessionId, second.executionId);
  });

  test('send steers a running subagent and resumes a finished one', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const config = await configOf(session, 'reporter');
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'RESUMED REPORT' }, { text: 'FIRST REPORT' }]);
    const running = await subagents.startSubagent({ ...startOptions(session, 'alpha'), config });
    await provider.waitUntil(() => provider.waiting === 1);

    const steered = await runTool(tools, 'subagent_send', { target: 'alpha', message: 'correct the direction' });
    expect(steered.details).toMatchObject({ delivery: 'active' });
    expect(textOf(steered)).toContain('not finished');
    const followed = await runTool(tools, 'subagent_send', {
      target: 'alpha',
      message: 'then check the fixture',
      delivery: 'follow_up',
    });
    expect(followed.details).toMatchObject({ delivery: 'queued' });
    await expect(runTool(tools, 'subagent_send', {
      target: 'alpha',
      message: 'wait for this',
      run_in_background: false,
    })).resolves.toMatchObject({ isError: true });

    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await settled(session.sessionId, running.childSessionId, running.executionId);

    provider.modelReplies.set('child', [{ text: 'FRONT REPORT' }]);
    const resumed = await runTool(tools, 'subagent_send', {
      target: 'alpha',
      message: 'run again in front',
      run_in_background: false,
    });
    expect(resumed.isError).toBeUndefined();
    expect(textOf(resumed)).toContain('[Subagent hand-back]');
    expect(textOf(resumed)).toContain('FRONT REPORT');
  });

  test('queued sends are bounded and stop after a new dispatch', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const config = await configOf(session, 'reporter');
    provider.hold = true;
    provider.modelReplies.set('child', Array.from({ length: 5 }, () => ({ text: 'SLOT REPORT' })));
    const runs: SubagentExecutionRef[] = [];
    for (let index = 0; index < 5; index += 1) {
      runs.push(await subagents.startSubagent({
        parentSessionId: session.sessionId,
        directory: projectDir,
        task: `slot ${index}`,
        description: `slot ${index}`,
        background: true,
        config,
        name: `slot-${index}`,
      }));
    }
    await provider.waitUntil(() => provider.waiting === 4);
    for (let index = 0; index < 16; index += 1) {
      const queued = await runTool(tools, 'subagent_send', { target: 'slot-4', message: `queued ${index}` });
      expect(queued.details).toMatchObject({ delivery: 'queued' });
    }
    const overflow = await runTool(tools, 'subagent_send', { target: 'slot-4', message: 'queued 17' });
    expect(overflow.isError).toBe(true);
    expect(textOf(overflow)).toMatch(/16 queued messages/);

    const fifth = runs[4];
    if (!fifth) throw new Error('The fifth task did not queue');
    expect(subagents.stop(session.sessionId, fifth.childSessionId, fifth.executionId, 'user')).toBe(true);
    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 0);
  });

});

describe('role catalog in the first turn', () => {
  test('keeps a stable catalog and announces a change once', async () => {
    const session = await openParent();
    const store = definitions;
    if (!store) throw new Error('The fixture runtime is not open');
    const first = await subagents.beginTurn(session.sessionId, projectDir);
    expect(first.catalog).toContain('Roles:');
    expect(first.catalog).toContain('tools:');
    const same = await subagents.beginTurn(session.sessionId, projectDir);
    expect(same).toEqual(first);

    await store.save({ scope: 'user', definition: { name: 'extra', description: 'Extra role', prompt: 'EXTRA PROMPT' } });
    const changed = await subagents.beginTurn(session.sessionId, projectDir);
    expect(changed.catalog).toContain('- extra: Extra role');
    expect(changed.signature).not.toEqual(first.signature);
  });
});

describe('foreground release', () => {
  const toolsFor = (parentSessionId: string, runtime: SubagentsRuntime = subagents): Map<string, ToolDefinition> => {
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: registerSubagentTools only calls registerTool on the extension API.
    const recorder = Object.assign({} as ExtensionAPI, {
      registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); },
    });
    runtime.registerTools(recorder, parentSessionId, projectDir);
    return tools;
  };
  const runTool = async (
    tools: Map<string, ToolDefinition>,
    name: string,
    args: Record<string, string | number | boolean>,
    signal?: AbortSignal,
  ): Promise<{
    content: Array<{ type: string; text?: string }>;
    details: import('./subagents-tools.js').SubagentToolResult['details'];
    isError?: boolean;
  }> => {
    const tool = tools.get(name);
    if (!tool) throw new Error(`Missing tool ${name}`);
    // SAFETY: the tool returns text content and JSON details; the context is unused by these paths.
    return tool.execute('call-1', args, signal, undefined, {} as never) as never;
  };
  const textOf = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): string =>
    result.content
      .flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
      .join('\n');
  const waitFor = async (predicate: () => boolean, timeoutMs = 8_000): Promise<void> => {
    await vi.waitFor(() => {
      if (!predicate()) throw new Error('The condition did not become true yet');
    }, { timeout: timeoutMs, interval: 10 });
  };
  const drain = async () => {
    provider.hold = false;
    while (provider.waiting > 0) provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 0);
  };
  const configOf = async (session: AgentSession) => {
    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    return resolveDelegationConfig({
      definitions: await store.load(projectDir),
      role: 'reporter',
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
  };

  const queueScenarios = ['follow-up', 'withdrawn steer', 'delivered steer'] as const;
  test.each(queueScenarios)('the parent can wait for a report with a queued %s', async (scenario: typeof queueScenarios[number]) => {
    fs.copyFileSync(modelsJson, path.join(agentDir, 'models.json'));
    const server = http.createServer();
    const host = createPiHost({
      server,
      dataDir: root,
      appVersion: 'test',
      hostEnvironment: createHostEnvironmentRuntime({ dataDir: root }),
      validateDirectoryPath: async (candidate) => ({ ok: true, directory: fs.realpathSync(candidate) }),
      isRequestOriginAllowed: async () => true,
      rejectWebSocketUpgrade: () => {},
      readArchivedSessions: async () => ({ ok: true, archivedAtById: new Map() }),
    });
    const manager = host.sessionManager;
    const interrupt = scenario === 'delivered steer';
    provider.hold = true;
    provider.holdModels = new Set(['parent', 'child']);
    provider.modelReplies.set('parent', [
      { toolCalls: [{ name: 'Agent', args: { name: 'review', role: 'Explore', task: 'review', model: 'fixture/child', run_in_background: false } }] },
      ...(interrupt ? [{ toolCalls: [{ name: 'subagent_result', args: { target: 'review', wait: true } }] }] : []),
      { text: 'reviewed' },
      { text: 'followed up' },
    ]);
    provider.modelReplies.set('child', [{ text: 'CHILD REPORT' }]);
    try {
      const { sessionId } = await manager.create({ directory: projectDir, model: { provider: 'fixture', id: 'parent' } });
      const session = manager.sessionEntry(sessionId)?.session;
      if (!session) throw new Error('Missing parent session');
      const tools: string[] = [];
      session.subscribe((event) => {
        if (event.type === 'tool_execution_start') tools.push(event.toolName);
      });
      await manager.prompt(sessionId, 'start');
      await waitFor(() => provider.waiting === 1);
      await manager.followUp(sessionId, 'after the report');
      if (scenario === 'withdrawn steer') {
        await manager.steer(sessionId, 'withdraw me', undefined, undefined, true);
        await manager.removeQueued(sessionId, 'steering', 0, { submitted: true });
      }
      provider.holdModels = new Set(['child']);
      provider.releaseModel('parent');
      await waitFor(() => provider.waiting === 1);
      if (interrupt) {
        await manager.steer(sessionId, 'check the report');
        await waitFor(() => tools.includes('subagent_result'));
      }
      await drain();
      await waitFor(() => session.isIdle);
      const turns = captured.filter((request) => request.model === 'parent');
      expect(tools).toEqual(interrupt ? ['Agent', 'subagent_result'] : ['Agent']);
      if (interrupt) expect(turns[1]?.history).toContain('check the report');
      expect(turns.at(-2)?.lastToolResults.join('\n')).toContain('CHILD REPORT');
      expect(turns.at(-1)?.history).toContain('after the report');
      expect(turns.at(-1)?.history).not.toContain('withdraw me');
    } finally {
      await drain();
      await host.shutdown();
      server.close();
    }
  });

  test('a foreground run returns its report and sends no notification', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    provider.modelReplies.set('child', [{ text: 'FRONT REPORT' }]);

    const receipt = await runTool(tools, 'Agent', {
      task: 'write the front report',
      role: 'reporter',
      run_in_background: false,
    });
    expect(textOf(receipt)).toContain('FRONT REPORT');
    expect(receipt.details).toMatchObject({ status: 'completed' });
    expect(completions).toHaveLength(0);
  });

  test('a queued user message releases every foreground wait into one notification each', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'A REPORT' }, { text: 'B REPORT' }]);

    const first = runTool(tools, 'Agent', { task: 'first front run', role: 'reporter', run_in_background: false });
    const second = runTool(tools, 'Agent', { task: 'second front run', role: 'reporter', run_in_background: false });
    await provider.waitUntil(() => provider.waiting === 2);
    subagents.backgroundForeground(session.sessionId);
    const receipts = await Promise.all([first, second]);
    for (const receipt of receipts) {
      expect(receipt.details).toMatchObject({ background: true, backgrounded: true });
      const childSessionId = String(receipt.details.childSessionId);
      expect(textOf(receipt)).toContain(`childSessionId: ${childSessionId}`);
      expect(textOf(receipt)).toContain(`Use target "${childSessionId}"`);
    }
    await drain();
    await waitFor(() => completions.length === 2);
    expect(completions.map((execution) => execution.execution.status)).toEqual(['completed', 'completed']);
  });

  test('a user stop ends the foreground run without a background notification', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'STOPPED REPORT' }]);

    const pending = runTool(tools, 'Agent', { task: 'stop this front run', role: 'reporter', run_in_background: false });
    await provider.waitUntil(() => provider.waiting === 1);
    const [live] = subagents.list(session.sessionId);
    if (!live) throw new Error('The front run did not start');
    expect(subagents.stop(session.sessionId, live.childSessionId, live.executionId, 'user')).toBe(true);
    const receipt = await pending;
    expect(textOf(receipt)).toContain('status: stopped');
    expect(textOf(receipt)).toContain('stoppedBy: user');
    expect(completions).toHaveLength(0);
    await drain();
  });

  test('a user message accepted before tool execution releases the foreground run', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    await subagents.beginTurn(session.sessionId, projectDir);
    subagents.backgroundForeground(session.sessionId);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'LATE DISPATCH REPORT' }]);
    const receipt = await runTool(tools, 'Agent', { task: 'dispatch after input', role: 'reporter', run_in_background: false });
    expect(receipt.details).toMatchObject({ background: true, backgrounded: true });
    await provider.waitUntil(() => provider.waiting === 1);
    await drain();
    await waitFor(() => completions.length === 1);
    expect(completions[0]?.execution.status).toBe('completed');
  });

  test('a user message during preparation moves the run to the background', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'PREPARED REPORT' }]);

    const pending = runTool(tools, 'Agent', { task: 'prepare in front', role: 'reporter', run_in_background: false });
    subagents.backgroundForeground(session.sessionId);
    const receipt = await pending;
    expect(receipt.details).toMatchObject({ backgrounded: true, background: true });
    await drain();
    await waitFor(() => completions.length === 1);
    expect(completions[0]?.execution.status).toBe('completed');
  });

  test('a user message releases a foreground run that still waits for a slot', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    const config = await configOf(session);
    provider.hold = true;
    provider.modelReplies.set('child', Array.from({ length: 5 }, (_, index) => ({ text: `SLOT REPORT ${index}` })));
    for (let index = 0; index < 4; index += 1) {
      void subagents.startSubagent({
        parentSessionId: session.sessionId,
        directory: projectDir,
        task: `held slot ${index}`,
        description: `held slot ${index}`,
        background: true,
        config,
        name: `held-${index}`,
      });
    }
    await provider.waitUntil(() => provider.waiting === 4);

    const pending = runTool(tools, 'Agent', { task: 'queued front', role: 'reporter', run_in_background: false });
    await waitFor(() => subagents.list(session.sessionId).some((item) => item.status === 'queued'));
    subagents.backgroundForeground(session.sessionId);
    const receipt = await pending;
    expect(receipt.details).toMatchObject({ backgrounded: true });
    await drain();
    await waitFor(() => completions.length === 5, 10_000);
  });

  test('cancelling the parent turn after the hand-off keeps the run alive', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'HANDOFF REPORT' }]);
    const controller = new AbortController();

    const pending = runTool(tools, 'Agent', {
      task: 'hand off this run',
      role: 'reporter',
      run_in_background: false,
    }, controller.signal);
    await provider.waitUntil(() => provider.waiting === 1);
    subagents.backgroundForeground(session.sessionId);
    const receipt = await pending;
    expect(receipt.details).toMatchObject({ backgrounded: true });
    controller.abort();
    await drain();
    await waitFor(() => completions.length === 1);
    expect(completions[0]?.execution.status).toBe('completed');
  });

  const flush = async (): Promise<void> => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  };

  test('a blocking wait settles with the final report and dedupes the notification', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const notifications: string[] = [];
    const setting = createDelegationSettingController({
      isEnabled: { subagents: () => true, subsessions: () => true },
      stopActive: async () => {},
      sessions: () => [],
      inputQueue: () => ({ holdInputs: () => {}, resumeInputs: async () => {} }),
      onChanged: () => {},
      sendCompletion: async (_target, text) => { notifications.push(text); },
    });
    await ensureFixtureRuntime();
    const local = await withOwnerTreeLock(root, createSubagentsRuntime({
      ...hostDependencies(),
      sendCompletion: (_sessionId, execution) => {
        const entry = sessionEntryOf();
        if (entry) setting.enqueueSubagentCompletion(entry, execution);
      },
      acknowledgeCompletion: (_sessionId, executionId) => {
        const entry = sessionEntryOf();
        if (entry) setting.acknowledgeSubagentResult(entry, executionId);
      },
    }));
    let parentSession: AgentSession | null = null;
    const sessionEntryOf = (): PiSessionEntry | undefined => {
      const session = parentSession;
      if (!session) return undefined;
      // SAFETY: the completion queue reads only session.sessionId, session.isIdle and disposed.
      return {
        session: { sessionId: session.sessionId, get isIdle() { return session.isIdle; } },
        disposed: false,
      } as PiSessionEntry;
    };
    const session = await openParent(local);
    parentSession = session;
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    session.subscribe((event) => {
      if (event.type === 'tool_execution_start' && event.toolName === 'subagent_result') {
        provider.hold = false;
        while (provider.waiting > 0) provider.releaseNext();
      }
      if (event.type === 'turn_end') local.confirmResultReads(session.sessionId, session, event.toolResults);
    });
    provider.hold = true;
    provider.holdModels = new Set(['child']);
    provider.modelReplies.set('child', [{ text: 'WAITED REPORT' }]);
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { task: 'write the waited report', role: 'reporter', run_in_background: true, name: 'waiter' } }] },
      { toolCalls: [{ name: 'subagent_result', args: { target: 'waiter', wait: true } }] },
      { text: 'the parent saw the waited report' },
    );
    await promptTurn(session, 'wait for the waited report');

    const transcript = JSON.stringify(session.sessionManager.getBranch());
    expect(transcript).toContain('WAITED REPORT');
    const [summary] = local.list(session.sessionId);
    expect(summary).toMatchObject({ status: 'completed' });

    setting.onSessionSettled(sessionEntryOf());
    vi.useFakeTimers();
    try {
      await vi.advanceTimersByTimeAsync(150);
      expect(notifications).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a blocking wait returns backgrounded when the user releases the foreground', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    const config = await configOf(session);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'RELEASED REPORT' }]);
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'write the released report',
      description: 'write the released report',
      background: true,
      config,
      name: 'releasable',
    });
    await provider.waitUntil(() => provider.waiting === 1);

    const waited = runTool(tools, 'subagent_result', { target: 'releasable', wait: true });
    await flush();
    subagents.backgroundForeground(session.sessionId);
    const receipt = await waited;
    expect(receipt.details).toMatchObject({ live: true, backgrounded: true });
    await drain();
    await waitFor(() => completions.length === 1);
    expect(completions[0]?.execution.status).toBe('completed');
    expect(run.childSessionId).toBe(String(receipt.details.childSessionId));
  });

  test('aborting a blocking wait leaves the background subagent running', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const tools = toolsFor(session.sessionId);
    const completions: SubagentExecutionResult[] = [];
    resolveCompletion = (execution) => completions.push(execution);
    const config = await configOf(session);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'UNWAIVED REPORT' }]);
    await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'write the unwavering report',
      description: 'write the unwavering report',
      background: true,
      config,
      name: 'abortable',
    });
    await provider.waitUntil(() => provider.waiting === 1);

    const controller = new AbortController();
    const waited = runTool(tools, 'subagent_result', { target: 'abortable', wait: true }, controller.signal);
    await flush();
    controller.abort();
    const receipt = await waited;
    expect(receipt.details).toMatchObject({ live: true });
    expect(textOf(receipt)).toMatch(/cancel/i);
    await drain();
    await waitFor(() => completions.length === 1);
    expect(completions[0]?.execution.status).toBe('completed');
  });

  test('a settled blocking wait reads the awaited execution even after a concurrent resume', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    const local = startRuntime();
    const tools = toolsFor(session.sessionId, local);
    const config = await configOf(session);
    provider.hold = true;
    provider.modelReplies.set('child', [{ text: 'FIRST WAITED REPORT' }]);
    const run = await local.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'write the first waited report',
      description: 'write the first waited report',
      background: true,
      config,
      name: 'resumable',
    });
    await provider.waitUntil(() => provider.waiting === 1);

    const waited = runTool(tools, 'subagent_result', { target: 'resumable', wait: true });
    provider.hold = false;
    provider.releaseNext();
    await provider.waitUntil(() => provider.waiting === 0);
    await waitFor(() => {
      const live = local.progress(session.sessionId, run.childSessionId, run.executionId);
      return live !== null && live.summary.endedAt !== undefined;
    }, 10_000);

    provider.modelReplies.set('child', [{ text: 'SECOND REPORT' }]);
    await local.resumeSubagent({
      parentSessionId: session.sessionId,
      childSessionId: run.childSessionId,
      task: 'write the second report',
      background: true,
    });
    await drain();
    await waitFor(() => {
      const live = local.progress(session.sessionId, run.childSessionId);
      return live !== null && live.summary.executionId !== undefined
        && live.summary.executionId !== run.executionId && live.summary.endedAt !== undefined;
    }, 10_000);

    const receipt = await waited;
    expect(textOf(receipt)).toContain('FIRST WAITED REPORT');
    expect(receipt.details.executionId).toBe(run.executionId);
    const resumed = await runTool(tools, 'subagent_result', { target: 'resumable' });
    expect(textOf(resumed)).toContain('SECOND REPORT');
    const first = await runTool(tools, 'subagent_result', { target: 'resumable', execution_id: run.executionId });
    expect(textOf(first)).toContain('FIRST WAITED REPORT');
    await local.shutdownAll();
  });
});

describe('worktree isolation', () => {
  const fakePort = (isDirty: boolean) => {
    let directory = '';
    let branch = '';
    const port: SubagentWorktreePort = {
      headCommit: async () => 'base-commit',
      hasChangesOrCommits: async () => isDirty,
      branchCommit: async () => 'base-commit',
      waitForReady: async () => {},
      create: async ({ projectDirectory, branch: requested }) => {
        directory = fs.mkdtempSync(path.join(projectDirectory, '..', 'wt-'));
        branch = requested;
        return { directory, branch: requested };
      },
      list: async () => (directory.length > 0 && fs.existsSync(directory)
        ? [{ path: directory, branch }]
        : []),
      remove: async () => {
        fs.rmSync(directory, { recursive: true, force: true });
      },
    };
    return { port, directory: () => directory };
  };
  const gatedPort = () => {
    let directory = '';
    let branch = '';
    let openGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => { openGate = resolve; });
    const port: SubagentWorktreePort = {
      headCommit: async () => 'base-commit',
      hasChangesOrCommits: () => gate.then(() => false),
      branchCommit: async () => 'base-commit',
      waitForReady: async () => {},
      create: async ({ projectDirectory, branch: requested }) => {
        directory = fs.mkdtempSync(path.join(projectDirectory, '..', 'wt-'));
        branch = requested;
        return { directory, branch: requested };
      },
      list: async () => (directory.length > 0 && fs.existsSync(directory)
        ? [{ path: directory, branch }]
        : []),
      remove: async () => {
        fs.rmSync(directory, { recursive: true, force: true });
      },
    };
    return { port, directory: () => directory, open: () => openGate?.() };
  };
  const runResultTool = async (
    tools: Map<string, ToolDefinition>,
    args: Record<string, string | number | boolean>,
  ): Promise<{ content: ReadonlyArray<{ type: string; text?: string }> }> => {
    const tool = tools.get('subagent_result');
    if (!tool) throw new Error('Missing tool subagent_result');
    // SAFETY: the tool returns text content and JSON details; the context is unused by these paths.
    return tool.execute('call-result-wait', args, undefined, undefined, {} as never) as never;
  };
  const textOf = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): string =>
    result.content
      .flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : []))
      .join('\n');
  const configOf = async (session: AgentSession) => {
    const store = definitions;
    const modelRuntime = runtime;
    if (!store || !modelRuntime) throw new Error('The fixture runtime is not open');
    return resolveDelegationConfig({
      definitions: await store.load(projectDir),
      role: 'reporter',
      parent: {
        model: { provider: 'fixture', id: 'parent' },
        thinking: 'off',
        activeTools: session.getActiveToolNames(),
      },
      models: modelRuntime.getAvailableSnapshot(),
    });
  };
  const settled = async (sessionId: string, childSessionId: string, executionId: string) => {
    await vi.waitFor(() => {
      const live = subagents.progress(sessionId, childSessionId, executionId);
      if (!live || live.summary.endedAt === undefined
        || live.summary.status === 'queued' || live.summary.status === 'running') {
        throw new Error('The execution did not settle yet');
      }
    }, { timeout: 10_000, interval: 10 });
    return subagents.result(sessionId, childSessionId, executionId);
  };

  test('a running execution reports its worktree as active', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const fake = fakePort(false);
    worktreePort = fake.port;
    const session = await openParent();
    const config = await configOf(session);
    provider.hold = true;
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'held work',
      description: 'held work',
      background: true,
      config,
      isolation: 'worktree',
      toolCallId: 'call-held-worktree',
    });
    try {
      await provider.waitUntil(() => provider.waiting > 0);
      const result = await subagents.result(session.sessionId, run.childSessionId, run.executionId);
      expect(result?.execution.status).toBe('running');
      expect(result?.worktree?.status).toBe('active');
    } finally {
      provider.hold = false;
      while (provider.waiting > 0) provider.releaseNext();
      await settled(session.sessionId, run.childSessionId, run.executionId);
    }
  });

  test('a blocking wait spans the worktree settle window and returns the final worktree state', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const fake = gatedPort();
    worktreePort = fake.port;
    const session = await openParent();
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: registerSubagentTools only calls registerTool on the extension API.
    const recorder = Object.assign({} as ExtensionAPI, {
      registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); },
    });
    subagents.registerTools(recorder, session.sessionId, projectDir);
    const config = await configOf(session);
    provider.modelReplies.set('child', [{ text: 'GATED REPORT' }]);
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'gated work',
      description: 'gated work',
      background: true,
      config,
      isolation: 'worktree',
      toolCallId: 'call-gated',
    });
    await vi.waitFor(() => {
      const live = subagents.progress(session.sessionId, run.childSessionId, run.executionId);
      if (!live || live.summary.status !== 'completed' || live.summary.endedAt === undefined) {
        throw new Error('The child turn has not reached the worktree settle window yet');
      }
    }, { timeout: 10_000, interval: 10 });
    expect(subagents.progress(session.sessionId, run.childSessionId, run.executionId)?.summary.worktree)
      .toMatchObject({ status: 'active' });

    let finished = false;
    const waited = runResultTool(tools, { target: run.childSessionId, wait: true })
      .then((receipt) => { finished = true; return receipt; });
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
    expect(finished).toBe(false);

    fake.open();
    const receipt = await waited;
    expect(textOf(receipt)).toContain('GATED REPORT');
    const final = await subagents.result(session.sessionId, run.childSessionId, run.executionId);
    expect(final?.execution.status).toBe('completed');
    expect(final?.worktree).toMatchObject({ status: 'cleaned' });
  });

  test('a clean isolated run removes its worktree and reports cleaned', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const fake = fakePort(false);
    worktreePort = fake.port;
    const session = await openParent();
    const config = await configOf(session);
    provider.modelReplies.set('child', [{ text: 'CLEAN REPORT' }]);
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'clean work',
      description: 'clean work',
      background: true,
      config,
      isolation: 'worktree',
      toolCallId: 'call-clean',
    });
    const result = await settled(session.sessionId, run.childSessionId, run.executionId);
    expect(result?.worktree).toMatchObject({ status: 'cleaned', baseCommit: 'base-commit' });
    expect(fs.existsSync(fake.directory())).toBe(false);
  });

  test('a changed isolated run keeps its worktree and refuses a missing one on resume', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const fake = fakePort(true);
    worktreePort = fake.port;
    const session = await openParent();
    const config = await configOf(session);
    provider.modelReplies.set('child', [{ text: 'DIRTY REPORT' }]);
    const run = await subagents.startSubagent({
      parentSessionId: session.sessionId,
      directory: projectDir,
      task: 'dirty work',
      description: 'dirty work',
      background: true,
      config,
      isolation: 'worktree',
      toolCallId: 'call-dirty',
    });
    const result = await settled(session.sessionId, run.childSessionId, run.executionId);
    expect(result?.worktree).toMatchObject({ status: 'kept' });
    expect(fs.existsSync(fake.directory())).toBe(true);

    provider.modelReplies.set('child', [{ text: 'KEPT RESUME' }]);
    const resumed = await subagents.resumeSubagent({
      parentSessionId: session.sessionId,
      childSessionId: run.childSessionId,
      task: 'continue in the kept worktree',
    });
    expect(resumed.childSessionId).toBe(run.childSessionId);
    await settled(session.sessionId, resumed.childSessionId, resumed.executionId);

    fs.rmSync(fake.directory(), { recursive: true, force: true });
    await expect(subagents.resumeSubagent({
      parentSessionId: session.sessionId,
      childSessionId: run.childSessionId,
      task: 'missing worktree',
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
  });
});

describe('fork context', () => {
  test('a fork starts from the parent conversation at the dispatch point', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    provider.modelReplies.set('child', [{ text: 'FORKED REPORT' }]);
    replies.push({ text: 'PARENT HISTORY' });
    await promptTurn(session, 'remember this');
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'fork now', role: 'reporter', context: 'fork' } }] },
      { text: 'done' },
    );
    await promptTurn(session, 'fork the conversation');

    const child = captured.find((request) => request.model.includes('child'));
    const history = child?.history.join('\n') ?? '';
    expect(history).toContain('remember this');
    expect(history).toContain('PARENT HISTORY');
    expect(history).toContain('fork now');
    expect(lastToolResults()).toContain('FORKED REPORT');
    const [summary] = subagents.list(session.sessionId);
    expect(summary).toMatchObject({ contextMode: 'fork', status: 'completed', tokens: 36 });

    const childDirectory = path.join(root, 'subagents', session.sessionId);
    const childFile = fs.readdirSync(childDirectory).find((name) => name.includes(summary?.childSessionId ?? ''));
    if (!childFile) throw new Error('The forked child was not persisted');
    const persisted = fs.readFileSync(path.join(childDirectory, childFile), 'utf8');
    expect(persisted).not.toContain('"type":"usage"');
    expect(persisted).toContain('pialo:subagent-fork');
  });

  test('a fresh dispatch keeps the parent conversation out of the child', async () => {
    writeRole('reporter', 'name: reporter\ndescription: Writes the fixture report\nmodel: fixture/child\n', 'REPORTER PROMPT');
    const session = await openParent();
    session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    provider.modelReplies.set('child', [{ text: 'FRESH REPORT' }]);
    replies.push({ text: 'PARENT HISTORY' });
    await promptTurn(session, 'remember this');
    replies.push(
      { toolCalls: [{ name: 'Agent', args: { run_in_background: false, task: 'fresh now', role: 'reporter', context: 'fresh' } }] },
      { text: 'done' },
    );
    await promptTurn(session, 'start a fresh task');

    const child = captured.find((request) => request.model.includes('child'));
    expect(child?.history.join('\n')).not.toContain('PARENT HISTORY');
    expect(lastToolResults()).toContain('FRESH REPORT');
    expect(subagents.list(session.sessionId)[0]).toMatchObject({ contextMode: 'fresh' });
  });
});
