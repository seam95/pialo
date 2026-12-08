import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';

import type { AgentDefinition, AgentDefinitionsSnapshot, ResolvedDelegationConfig } from '@pialo/contracts';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { Model } from '@earendil-works/pi-ai';

import {
  hiddenToolCeiling,
  resolveDelegationConfig,
  resumeDelegationConfig,
  type DelegationConfigInput,
} from './delegation-config.js';
import { READ_ONLY_ROLE_TOOLS } from './agent-definitions.js';

const definition = (name: string, extra: Partial<AgentDefinition> = {}): AgentDefinition => ({
  source: `user:agents/${name}.md`,
  scope: 'user',
  file: `agents/${name}.md`,
  name,
  description: `${name} description`,
  prompt: `${name} prompt`,
  version: 'a'.repeat(64),
  effective: true,
  ...extra,
});

const builtin = (name: string): AgentDefinition => ({
  source: `builtin:${name}`,
  scope: 'builtin',
  file: null,
  name,
  description: `${name} description`,
  prompt: `${name} builtin prompt`,
  version: null,
  effective: true,
});

const snapshotWith = (...custom: AgentDefinition[]): AgentDefinitionsSnapshot => {
  const customNames = new Set(custom.map((entry) => entry.name));
  const builtins = [builtin('General-purpose'), builtin('Explore')].map((entry) => (
    customNames.has(entry.name) ? { ...entry, effective: false } : entry
  ));
  return {
    directory: null,
    projectTrusted: false,
    definitions: [...custom, ...builtins],
    diagnostics: [],
  };
};

const allTools = ['read', 'grep', 'find', 'ls', 'bash', 'edit', 'write', 'codemode', 'Agent', 'get_subagent_result'];
const parent = { model: { provider: 'fixture', id: 'parent' }, thinking: 'medium', activeTools: allTools } satisfies DelegationConfigInput['parent'];

let models: readonly Model<string>[] = [];

beforeAll(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-delegation-config-'));
  const modelsPath = path.join(root, 'models.json');
  fs.writeFileSync(modelsPath, JSON.stringify({
    providers: {
      fixture: {
        baseUrl: 'http://127.0.0.1:1/v1',
        api: 'openai-completions',
        apiKey: 'fixture',
        models: [
          { id: 'parent', name: 'Parent', reasoning: true },
          { id: 'child', name: 'Child', reasoning: true },
          { id: 'plain', name: 'Plain' },
          { id: 'team/nested', name: 'Nested', reasoning: true },
        ],
      },
    },
  }));
  const runtime = await ModelRuntime.create({ allowModelNetwork: false, modelsPath, refreshOnCreate: false });
  // 宿主在解析模型前刷新过目录，可用快照才会包含带凭据的提供方
  await runtime.refresh({ allowNetwork: false });
  models = runtime.getAvailableSnapshot();
  fs.rmSync(root, { recursive: true, force: true });
});


describe('resolveDelegationConfig', () => {
  const resolve = (input: Partial<DelegationConfigInput> = {}) => resolveDelegationConfig({ definitions: snapshotWith(), models, parent, ...input });

  test('resolve uses explicit role parent precedence per field', () => {
    const analyst = definition('analyst', { model: 'fixture/child', thinking: 'low' });
    const definitions = snapshotWith(analyst);

    // 省略角色、模型和 thinking：General-purpose、父会话的模型与 thinking
    expect(resolve()).toMatchObject({
      role: { name: 'General-purpose', prompt: 'General-purpose builtin prompt' },
      model: { provider: 'fixture', id: 'parent' },
      thinking: 'medium',
      toolCeiling: { kind: 'names', names: allTools },
    });
    // 省略调用值：取角色值
    expect(resolve({ definitions, role: 'analyst' })).toMatchObject({ model: { id: 'child' }, thinking: 'low' });
    // 调用值覆盖角色值
    expect(resolve({ definitions, role: 'analyst', model: 'fixture/parent' })).toMatchObject({
      model: { provider: 'fixture', id: 'parent' },
      thinking: 'low',
    });
    expect(resolve({ definitions, role: 'analyst', model: 'fixture/parent', thinking: 'high' })).toMatchObject({
      model: { id: 'parent' },
      thinking: 'high',
    });
    // 角色省略时取父会话值
    expect(resolve({ role: 'General-purpose', model: 'fixture/child' })).toMatchObject({ model: { id: 'child' }, thinking: 'medium' });

    // 模型 ID 自带斜杠：按第一个斜杠区分 provider
    expect(resolve({ model: 'fixture/team/nested' }).model).toEqual({ provider: 'fixture', id: 'team/nested' });
    expect(resolve({ model: 'fixture/team/nested' }).role.name).toBe('General-purpose');

    // 不可用的模型和缺少 provider 的写法在创建记录前失败
    expect(() => resolve({ model: 'fixture/missing' })).toThrow(expect.objectContaining({ code: 'MODEL_UNAVAILABLE' }));
    expect(() => resolve({ model: 'parent' })).toThrow(expect.objectContaining({ code: 'INVALID_PARAMS' }));
    expect(() => resolve({ model: '' })).toThrow(expect.objectContaining({ code: 'INVALID_PARAMS' }));
    const gone = snapshotWith(definition('auditor', { model: 'fixture/gone' }));
    expect(() => resolve({ definitions: gone, role: 'auditor' })).toThrow(expect.objectContaining({ code: 'MODEL_UNAVAILABLE' }));

    // 明确的 thinking 被模型能力收敛，输出是实际值
    expect(resolve({ model: 'fixture/plain', thinking: 'high' })).toMatchObject({ model: { id: 'plain' }, thinking: 'off' });
    const writer = snapshotWith(definition('writer', { model: 'fixture/plain', thinking: 'medium' }));
    expect(resolve({ definitions: writer, role: 'writer' })).toMatchObject({ model: { id: 'plain' }, thinking: 'off' });
    expect(resolve({ model: 'fixture/child', thinking: 'max' }).thinking).toBe('high');

    // 未知或无效的角色不能执行
    expect(() => resolve({ role: 'missing' })).toThrow(expect.objectContaining({ code: 'INVALID_PARAMS' }));
    const broken: AgentDefinitionsSnapshot = {
      ...snapshotWith(),
      diagnostics: [{ source: 'project:.agents/agents/General-purpose.md', file: '.agents/agents/General-purpose.md', name: 'General-purpose', reason: 'max_turns: expected number' }],
    };
    expect(() => resolve({ definitions: broken })).toThrow(expect.objectContaining({ code: 'INVALID_PARAMS' }));

    // 轮数限制来自角色
    expect(resolve().maxTurns).toBeUndefined();
    expect(resolve({ definitions: snapshotWith(definition('sprint', { maxTurns: 3 })), role: 'sprint' }).maxTurns).toBe(3);
  });

  test('the tool ceiling comes from the role and the parent session', () => {
    expect(READ_ONLY_ROLE_TOOLS).toEqual(['read', 'grep', 'find', 'ls', 'bash']);
    expect(resolve({ role: 'Explore' }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['read', 'grep', 'find', 'ls', 'bash'],
      parentAllowed: allTools,
    });
    const override = snapshotWith(definition('Explore', { tools: ['write', 'bash', 'codemode'] }));
    expect(resolve({ definitions: override, role: 'Explore' }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['bash'],
      parentAllowed: ['write', 'bash', 'codemode'],
    });
    const emptyOverride = snapshotWith(definition('Explore', { tools: ['write', 'edit', 'codemode'] }));
    expect(resolve({ definitions: emptyOverride, role: 'Explore' }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: [],
      parentAllowed: ['write', 'edit', 'codemode'],
    });
    const narrowOverride = snapshotWith(definition('Explore', { tools: ['read', 'write'] }));
    expect(resolve({ definitions: narrowOverride, role: 'Explore' }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['read'],
      parentAllowed: ['read', 'write'],
    });
    const projectOverride = { ...override, definitions: [...override.definitions, definition('Plan', { scope: 'project', tools: ['edit', 'write'] })] };
    expect(resolve({ definitions: projectOverride, role: 'Plan' }).toolCeiling.kind).toBe('readOnly');

    const librarian = snapshotWith(definition('librarian', { tools: ['read', 'grep', 'bash', 'mcp__catalog__search'] }));
    expect(resolve({ definitions: librarian, role: 'librarian' }).toolCeiling).toEqual({
      kind: 'names',
      names: ['read', 'grep', 'bash'],
    });
    const narrowParent = { ...parent, activeTools: ['read', 'grep', 'Agent'] };
    expect(resolve({ definitions: librarian, role: 'librarian', parent: narrowParent }).toolCeiling).toEqual({ kind: 'names', names: ['read', 'grep'] });
    expect(resolve({ role: 'Explore', parent: narrowParent }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['read', 'grep', 'find', 'ls', 'bash'],
      parentAllowed: ['read', 'grep', 'Agent'],
    });
    // Pi 默认只激活 read、bash、edit、write：只读白名单不随父会话收窄，角色自己的 tools 才能收窄它
    const defaultParent = { ...parent, activeTools: ['read', 'bash', 'edit', 'write'] };
    expect(resolve({ role: 'Explore', parent: defaultParent }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['read', 'grep', 'find', 'ls', 'bash'],
      parentAllowed: ['read', 'bash', 'edit', 'write'],
    });
    expect(resolve({ definitions: narrowOverride, role: 'Explore', parent: defaultParent }).toolCeiling).toMatchObject({
      allowed: ['read'],
    });
    expect(resolve({ parent: narrowParent }).toolCeiling).toEqual({ kind: 'names', names: ['read', 'grep', 'Agent'] });
    const resolved = resolve({ role: 'librarian', definitions: librarian });
    expect(JSON.parse(JSON.stringify(resolved))).toEqual(resolved);
    expect(resolved.model).toEqual({ provider: 'fixture', id: 'parent' });
  });

  test('resume keeps the saved role and narrows the ceiling to the current parent', () => {
    const analyst = definition('analyst', {
      model: 'fixture/child',
      thinking: 'low',
      tools: ['read', 'grep', 'bash'],
      maxTurns: 2,
    });
    const saved = resolveDelegationConfig({ definitions: snapshotWith(analyst), models, parent, role: 'analyst' });

    expect(resumeDelegationConfig({ saved, models, parentActiveTools: ['read', 'grep'] })).toMatchObject({
      role: { name: 'analyst' },
      model: { id: 'child' },
      thinking: 'low',
      maxTurns: 2,
      toolCeiling: { kind: 'names', names: ['read', 'grep'] },
    });
    expect(resumeDelegationConfig({ saved, models, parentActiveTools: allTools, model: 'fixture/plain', thinking: 'high' }))
      .toMatchObject({ model: { id: 'plain' }, thinking: 'off' });
    expect(() => resumeDelegationConfig({ saved, models, parentActiveTools: allTools, model: 'fixture/missing' }))
      .toThrow(expect.objectContaining({ code: 'MODEL_UNAVAILABLE' }));

    const savedExplore = resolveDelegationConfig({ definitions: snapshotWith(), models, parent, role: 'Explore' });
    expect(resumeDelegationConfig({ saved: savedExplore, models, parentActiveTools: ['read', 'mcp__fixture__lookup'] }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['read', 'grep', 'find', 'ls', 'bash'],
      parentAllowed: ['read'],
    });
    // 保存的上限只信任内置只读名单里的名字，记录被改过也不会给只读角色写工具
    const tampered: ResolvedDelegationConfig = {
      ...savedExplore,
      toolCeiling: { kind: 'readOnly', allowed: ['read', 'write'], parentAllowed: allTools },
    };
    expect(resumeDelegationConfig({ saved: tampered, models, parentActiveTools: allTools }).toolCeiling).toEqual({
      kind: 'readOnly',
      allowed: ['read'],
      parentAllowed: allTools,
    });
  });
});

describe('hidden delegation tools', () => {
  test('removes every delegation tool and the legacy result alias from a subagent ceiling', () => {
    expect(hiddenToolCeiling({
      kind: 'names',
      names: ['read', 'Agent', 'subagent_result', 'subagent_send', 'subagent_list', 'subagent_stop', 'get_subagent_result'],
    })).toEqual({ kind: 'names', names: ['read'] });
    expect(hiddenToolCeiling({
      kind: 'readOnly',
      allowed: ['read', 'Agent'],
      parentAllowed: ['read', 'subagent_stop', 'get_subagent_result'],
    })).toEqual({ kind: 'readOnly', allowed: ['read'], parentAllowed: ['read'] });
  });
});
