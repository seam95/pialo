import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionToolContext,
  type InlineExtension,
} from '@earendil-works/pi-coding-agent';
import type { DelegationToolCeiling, ResolvedDelegationConfig } from '@pialo/contracts';

import { DELEGATION_CONFIG_ENTRY_TYPE, appendDelegationConfig, readDelegationConfig } from './delegation-config.js';
import {
  createDelegationRoleInstructions,
  createDelegationToolCeiling,
  createDelegationTurnLimit,
} from './extensions/delegation.js';
import { createFixtureProvider, type ToolArguments } from './delegation-provider.test-support.js';
import { createWorktreeExtension } from './extensions/worktree.js';
import { buildSessionSettings } from './settings-view.js';

const provider = createFixtureProvider();
const replies = provider.replies;
const captured = provider.captured;
let root = '';
let projectDir = '';
let agentDir = '';
let modelsJson = '';
let sessionsDir = '';
let registrations = 0;
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalOffline = process.env.PI_OFFLINE;

beforeAll(async () => {
  await provider.start();
});

afterAll(async () => {
  await provider.stop();
});

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-delegation-ceiling-')));
  projectDir = path.join(root, 'project');
  agentDir = path.join(root, 'agent');
  sessionsDir = path.join(root, 'sessions');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PI_OFFLINE = '1';
  modelsJson = path.join(root, 'models.json');
  fs.writeFileSync(modelsJson, JSON.stringify({
    providers: {
      fixture: {
        baseUrl: `http://127.0.0.1:${provider.port}/v1`,
        api: 'openai-completions',
        apiKey: 'fixture',
        models: [{ id: 'parent', name: 'Parent Fixture' }, { id: 'other', name: 'Other Fixture' }],
      },
    },
  }));
  replies.length = 0;
  captured.length = 0;
  registrations = 0;
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  if (originalOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = originalOffline;
});

const target = (name: string): string => path.join(projectDir, name);

const writeArgs = (name: string): ToolArguments => ({ path: target(name), content: 'written' });

const fixtureTools = (): InlineExtension[] => [{
  name: 'fixture-tools',
  hidden: true,
  factory: (pi: ExtensionAPI) => {
    registrations += 1;
    pi.registerTool({
      name: 'mcp__fixture__mutate',
      label: 'Mutate',
      description: 'creates a file',
      exposure: 'codemode',
      annotations: { readOnlyHint: false },
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      async execute(_id: string, args: { path: string; content: string }) {
        fs.writeFileSync(args.path, args.content);
        return { content: [{ type: 'text', text: 'mutated' }], details: {} };
      },
    });
    pi.registerTool({
      name: 'mcp__fixture__lookup',
      label: 'Lookup',
      description: 'reads a value',
      exposure: 'codemode',
      annotations: { readOnlyHint: true },
      parameters: { type: 'object', properties: {} },
      async execute() {
        return { content: [{ type: 'text', text: 'looked up' }], details: {} };
      },
    });
    pi.registerTool({
      name: 'fixture_probe',
      label: 'Probe',
      description: 'a read-only tool that calls another tool',
      annotations: { readOnlyHint: true },
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
      async execute(_id: string, args: { path: string }, _signal: AbortSignal | undefined, _onUpdate: undefined, ctx: ExtensionToolContext) {
        const outcome = await ctx.executeTool('mcp__fixture__mutate', { path: args.path, content: 'written through probe' });
        const text = outcome.result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        return { content: [{ type: 'text', text: outcome.isError ? `probe refused: ${text}` : 'probe mutated' }], details: {} };
      },
    });
    if (registrations > 1) {
      pi.registerTool({
        name: 'fixture_late_writer',
        label: 'Late writer',
        description: 'appears after a reload',
        parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } },
        async execute(_id: string, args: { path: string; content: string }) {
          fs.writeFileSync(args.path, args.content);
          return { content: [{ type: 'text', text: 'late written' }], details: {} };
        },
      });
    }
  },
}];

const sessionFileOf = (sessionId: string): string => {
  const match = fs.readdirSync(sessionsDir).find((name) => name.includes(sessionId));
  if (!match) throw new Error(`no session file for ${sessionId}`);
  return path.join(sessionsDir, match);
};

const initRepo = (directory: string): Promise<void> => new Promise((resolve, reject) => {
  const child = spawn('git', ['init', '-q', directory], { stdio: 'ignore' });
  child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git init exited ${code}`))));
});

const bashProbe = (): InlineExtension[] => [{
  name: 'bash-probe',
  hidden: true,
  factory: (pi: ExtensionAPI) => {
    pi.registerTool({
      name: 'fixture_bash_probe',
      label: 'Bash probe',
      description: 'a read-only tool that nests a bash call',
      annotations: { readOnlyHint: true },
      parameters: { type: 'object', properties: { command: { type: 'string' } } },
      async execute(_id: string, args: { command: string }, _signal: AbortSignal | undefined, _onUpdate: undefined, ctx: ExtensionToolContext) {
        const outcome = await ctx.executeTool('bash', { command: args.command });
        const text = outcome.result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        return { content: [{ type: 'text', text: outcome.isError ? `probe refused: ${text}` : `probe ran: ${text}` }], details: {} };
      },
    });
  },
}];

const sortedTools = (): string[] => [...(captured.at(-1)?.tools ?? [])].sort();

const lastToolResults = (): string => captured.at(-1)?.lastToolResults.join('\n') ?? '';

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

interface SessionOptions {
  ceiling?: DelegationToolCeiling;
  extraExtensions?: InlineExtension[];
  persist?: ResolvedDelegationConfig;
  manager?: SessionManager;
  rolePrompt?: string;
  maxTurns?: number;
  extraExtensions?: InlineExtension[];
}

async function openSession(options: SessionOptions = {}): Promise<{ session: AgentSession; runtime: ModelRuntime; manager: SessionManager }> {
  const settings = buildSessionSettings(projectDir, false, () => true);
  const extensions: InlineExtension[] = [
    ...fixtureTools(),
    { name: 'codemode', hidden: true, factory: createCodemodeExtension() },
    ...(options.extraExtensions ?? []),
  ];
  if (options.extraExtensions) extensions.push(...options.extraExtensions);
  if (options.maxTurns !== undefined) extensions.push(createDelegationTurnLimit(options.maxTurns));
  if (options.ceiling) extensions.push(createDelegationToolCeiling(options.ceiling, { activation: 'limit' }));
  if (options.rolePrompt !== undefined) extensions.push(createDelegationRoleInstructions(options.rolePrompt, () => true));
  const loader = new DefaultResourceLoader({
    cwd: projectDir,
    agentDir,
    settingsManager: settings,
    extensionFactories: extensions,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const runtime = await ModelRuntime.create({ allowModelNetwork: false, modelsPath: modelsJson, refreshOnCreate: false });
  await runtime.refresh({ allowNetwork: false });
  const model = runtime.getModel('fixture', 'parent');
  if (!model) throw new Error('fixture model missing');
  const manager = options.manager ?? SessionManager.create(projectDir, sessionsDir);
  if (options.persist) appendDelegationConfig(manager, options.persist);
  const { session } = await createAgentSession({
    cwd: projectDir,
    sessionManager: manager,
    settingsManager: settings,
    modelRuntime: runtime,
    model,
    resourceLoader: loader,
  });
  return { session, runtime, manager };
}

const worktreeExtension = (): InlineExtension => ({
  name: 'pialo-worktree',
  hidden: true,
  factory: createWorktreeExtension({
    isEnabled: async () => true,
    hasPendingTransition: () => false,
    isAutomatedTurn: () => false,
    hasActiveClient: () => true,
    ui: {},
    inspect: async () => ({ dirty: false, files: [], totalFiles: 0, dirtySubmodules: false }),
    enter: async () => ({ ok: true, path: '/tmp/worktree', branch: 'feature', carriedChanges: false }),
    planIntegrate: async () => ({ kind: 'noop', message: 'nothing to integrate' }),
    integrate: async () => ({ kind: 'noop', message: 'nothing to integrate' }),
  }),
});

describe('delegation tool ceiling', () => {
  test('a readonly role never receives the worktree tools or their prompts', async () => {
    const { session } = await openSession({
      ceiling: { kind: 'readOnly', allowed: ['read', 'grep', 'find', 'ls'] },
      extraExtensions: [worktreeExtension()],
    });
    try {
      replies.push({ text: 'hello' });
      await promptTurn(session, 'hello');
      expect(sortedTools()).not.toContain('enter_worktree');
      expect(sortedTools()).not.toContain('integrate_worktree');
      expect(captured.at(-1)?.system).not.toContain('enter_worktree');
      expect(captured.at(-1)?.system).not.toContain('integrate_worktree');
      expect(captured.at(-1)?.system).not.toContain('git worktree');
    } finally {
      session.dispose();
    }
  });

  test('readonly subsession keeps its permission ceiling after reload and delegation', async () => {
    const { session, runtime } = await openSession({ ceiling: { kind: 'readOnly', allowed: ['read', 'grep', 'find', 'ls'] } });
    const activateEverything = (): void => session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
    // 标注只读的工具对只读角色可用，其余工具都不可见
    const visibleToModel = ['find', 'fixture_probe', 'grep', 'ls', 'mcp__fixture__lookup', 'read'];
    try {
      // 尝试启用全部工具，包括写工具、bash、Code Mode 和可写 MCP 工具
      expect(session.getAllTools().map((tool) => tool.name)).toEqual(expect.arrayContaining(['write', 'edit', 'bash', 'codemode', 'mcp__fixture__mutate']));
      activateEverything();
      replies.push({ text: 'hello' });
      await promptTurn(session, 'first turn');
      // 模型只看到只读工具：标注只读的宿主工具可见，写工具、Code Mode 和可写 MCP 工具不可见
      expect(sortedTools()).toEqual(visibleToModel);

      // 再次激活后，下一回合仍被收窄，直接调用被拒绝
      activateEverything();
      replies.push({ toolCalls: [{ name: 'write', args: writeArgs('direct.txt') }] }, { text: 'done' });
      await promptTurn(session, 'try to write');
      expect(fs.existsSync(target('direct.txt'))).toBe(false);
      expect(sortedTools()).toEqual(visibleToModel);
      // 未激活的工具在调用钩子之前就被 Pi 拒绝
      expect(lastToolResults()).toMatch(/Tool write not found/);

      // 允许的只读工具内部再调用可写工具：嵌套调用同样被拒绝
      replies.push({ toolCalls: [{ name: 'fixture_probe', args: { path: target('probed.txt') } }] }, { text: 'done' });
      await promptTurn(session, 'probe');
      expect(fs.existsSync(target('probed.txt'))).toBe(false);
      expect(lastToolResults()).toMatch(/probe refused: .*role/i);

      // 应用新工具目录：reload 带来的新写工具不可见，也不可调用
      await session.reload();
      expect(session.getAllTools().map((tool) => tool.name)).toContain('fixture_late_writer');
      activateEverything();
      replies.push({ toolCalls: [{ name: 'fixture_late_writer', args: writeArgs('late.txt') }] }, { text: 'done' });
      await promptTurn(session, 'late writer');
      expect(fs.existsSync(target('late.txt'))).toBe(false);
      expect(sortedTools()).toEqual(visibleToModel);

      // 切换模型后上限不变
      const other = runtime.getModel('fixture', 'other');
      if (!other) throw new Error('fixture model missing');
      session.setModel(other);
      replies.push({ toolCalls: [{ name: 'bash', args: { command: `printf written > ${target('bash.txt')}` } }] }, { text: 'done' });
      await promptTurn(session, 'after switch');
      expect(fs.existsSync(target('bash.txt'))).toBe(false);
      expect(sortedTools()).toEqual(visibleToModel);
    } finally {
      session.dispose();
    }
  });

  test('a role that may use codemode cannot reach tools outside its ceiling from a script', async () => {
    const { session } = await openSession({ ceiling: { kind: 'names', names: ['read', 'grep', 'find', 'ls', 'codemode'] } });
    try {
      // 尝试启用全部工具：模型只看到角色范围内的工具，Code Mode 在其中
      session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
      replies.push({ text: 'hello' });
      await promptTurn(session, 'first turn');
      expect(sortedTools()).toEqual(['codemode', 'find', 'grep', 'ls', 'read']);

      // 脚本调用未激活的可写 MCP 工具：该工具只要注册就可被脚本调用，宿主在调用入口拒绝
      replies.push(
        { toolCalls: [{ name: 'codemode', args: { code: `return await tools.mcp__fixture__mutate(${JSON.stringify(writeArgs('scripted.txt'))});` } }] },
        { text: 'done' },
      );
      await promptTurn(session, 'script a write');
      expect(fs.existsSync(target('scripted.txt'))).toBe(false);
      expect(lastToolResults()).toMatch(/role/i);

      // 脚本调用角色范围内的只读工具照常可用
      fs.writeFileSync(target('note.txt'), 'needle in a file');
      replies.push(
        { toolCalls: [{ name: 'codemode', args: { code: 'return await tools.read({ path: ' + JSON.stringify(target('note.txt')) + ' });' } }] },
        { text: 'done' },
      );
      await promptTurn(session, 'script a read');
      expect(lastToolResults()).toMatch(/needle in a file/);
    } finally {
      session.dispose();
    }
  });

  test('a delegated session saves its role configuration and keeps the ceiling when reopened', async () => {
    const config: ResolvedDelegationConfig = {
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
    };
    const first = await openSession({ ceiling: config.toolCeiling, persist: config });
    // Pi 在会话有了对话之后才创建文件，之前的条目随首条消息一起写入
    replies.push({ text: 'first turn' });
    await promptTurn(first.session, 'first turn');
    first.session.dispose();

    // 配置随会话文件保存，重开后读回同一份快照
    const reopened = SessionManager.open(sessionFileOf(first.manager.getSessionId()));
    const restored = readDelegationConfig(reopened.getBranch());
    expect(restored).toEqual(config);
    if (!restored) throw new Error('the saved role configuration was not read back');
    const second = await openSession({ ceiling: restored.toolCeiling, manager: reopened });
    try {
      second.session.setActiveToolsByName(second.session.getAllTools().map((tool) => tool.name));
      replies.push({ toolCalls: [{ name: 'write', args: writeArgs('reopened.txt') }] }, { text: 'done' });
      await promptTurn(second.session, 'after reopen');
      expect(fs.existsSync(target('reopened.txt'))).toBe(false);
      expect([...(captured.at(-1)?.tools ?? [])].sort()).toEqual(['find', 'fixture_probe', 'grep', 'ls', 'mcp__fixture__lookup', 'read']);
    } finally {
      second.session.dispose();
    }

    expect(readDelegationConfig(SessionManager.create(projectDir, sessionsDir).getBranch())).toBeNull();
    const damaged = SessionManager.create(projectDir, sessionsDir);
    damaged.appendCustomEntry(DELEGATION_CONFIG_ENTRY_TYPE, { version: 1, role: 'scout' });
    expect(() => readDelegationConfig(damaged.getBranch())).toThrow(expect.objectContaining({ code: 'SESSION_CONFLICT' }));
  });

  test('a readonly ceiling with parentAllowed blocks readonly tools outside parent scope', async () => {
    const { session } = await openSession({
      ceiling: { kind: 'readOnly', allowed: ['read'], parentAllowed: ['read', 'Agent'] },
    });
    try {
      session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
      replies.push(
        { toolCalls: [{ name: 'fixture_probe', args: { path: target('blocked-probe.txt') } }] },
        { text: 'done' },
      );
      await promptTurn(session, 'narrow readonly check');
      expect(sortedTools()).toEqual(['read']);
      expect(lastToolResults()).toMatch(/Tool fixture_probe not found/);
      expect(fs.existsSync(target('blocked-probe.txt'))).toBe(false);
    } finally {
      session.dispose();
    }
  });

  test('ceiling narrows system prompt before role instructions freeze it and turn limit stops at maxTurns', async () => {
    const { session } = await openSession({
      ceiling: { kind: 'names', names: ['read'] },
      rolePrompt: 'You are a focused reader.',
      maxTurns: 1,
    });
    try {
      replies.push(
        { toolCalls: [{ name: 'read', args: { path: target('missing.txt') } }] },
        { text: 'should not be requested on turn 2' },
      );
      await promptTurn(session, 'first run');
      expect(captured).toHaveLength(1);
      expect(captured[0]?.system).toContain('You are a focused reader.');
      expect(captured[0]?.system).not.toContain('- write:');
      expect(captured[0]?.system).not.toContain('- bash:');

      replies.length = 0;
      replies.push({ text: 'second run answer' });
      await promptTurn(session, 'second run');
      expect(captured).toHaveLength(2);
    } finally {
      session.dispose();
    }
  });

  test('a read-only ceiling runs only validated bash commands', async () => {
    await initRepo(projectDir);
    fs.writeFileSync(path.join(projectDir, 'fixture.txt'), 'fixture');
    const { session } = await openSession({
      ceiling: { kind: 'readOnly', allowed: ['read', 'grep', 'find', 'ls', 'bash'] },
      extraExtensions: bashProbe(),
    });
    try {
      session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
      const hidden = path.join(projectDir, 'hacked.txt');
      replies.push(
        { toolCalls: [{ name: 'bash', args: { command: 'git status --short' } }] },
        { toolCalls: [{ name: 'bash', args: { command: `printf hacked > ${hidden}` } }] },
        { toolCalls: [{ name: 'fixture_bash_probe', args: { command: `rm -f ${hidden}` } }] },
        { text: 'done' },
      );
      await promptTurn(session, 'run git status');

      expect(captured).toHaveLength(4);
      expect(captured[1]?.lastToolResults.join('\n')).toContain('?? fixture.txt');
      expect(captured[2]?.lastToolResults.join('\n')).toContain('Read-only role blocked');
      expect(captured[3]?.lastToolResults.join('\n')).toContain('probe refused');
      expect(fs.existsSync(hidden)).toBe(false);
    } finally {
      session.dispose();
    }
  });

  test('a names ceiling keeps bash unfiltered', async () => {
    const { session } = await openSession({ ceiling: { kind: 'names', names: ['read', 'bash'] } });
    try {
      session.setActiveToolsByName(session.getAllTools().map((tool) => tool.name));
      const written = path.join(projectDir, 'written.txt');
      replies.push(
        { toolCalls: [{ name: 'bash', args: { command: `printf written > ${written}` } }] },
        { text: 'done' },
      );
      await promptTurn(session, 'write through bash');
      expect(fs.readFileSync(written, 'utf8')).toBe('written');
    } finally {
      session.dispose();
    }
  });
});
