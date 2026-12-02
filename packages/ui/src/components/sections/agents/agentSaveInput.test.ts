import { describe, expect, test } from 'bun:test';

import type { AgentDefinition, WireModel } from '@pialo/contracts';

import { ALL_THINKING_LEVELS } from '@/lib/modelEfforts';
import {
  agentEditorTargetOf,
  agentRemoveInputOf,
  agentSaveInputOf,
  modelThinkingLevelsOf,
  removableDefinitionOf,
  resolveThinkingForModelChange,
  type AgentEditorDraft,
  type AgentEditorTarget,
} from './agentSaveInput';

const stored: AgentDefinition = {
  source: 'user:agents/worker.md',
  scope: 'user',
  file: 'agents/worker.md',
  name: 'worker',
  description: 'Fixes the fixture',
  prompt: 'FIXER PROMPT',
  model: 'fixture/child',
  thinking: 'medium',
  tools: ['read', 'edit'],
  maxTurns: 12,
  version: 'v1',
  effective: true,
};

const draft = (overrides: Partial<AgentEditorDraft> = {}): AgentEditorDraft => ({
  name: 'worker',
  description: 'Fixes the fixture',
  prompt: 'FIXER PROMPT',
  model: 'fixture/parent',
  thinking: 'medium',
  tools: ['read', 'edit'],
  ...overrides,
});

describe('agentSaveInputOf', () => {
  test('edits a stored role under its version and keeps the fields the form does not show', () => {
    const target: AgentEditorTarget = { kind: 'edit', scope: 'user', definition: stored, directory: '/repo/alpha' };

    expect(agentSaveInputOf(target, draft({ description: ' Reviews the fixture ', prompt: 'REVIEW PROMPT' }))).toEqual({
      scope: 'user',
      directory: '/repo/alpha',
      sourceName: 'worker',
      expectedVersion: 'v1',
      definition: {
        name: 'worker',
        description: 'Reviews the fixture',
        prompt: 'REVIEW PROMPT',
        model: 'fixture/parent',
        thinking: 'medium',
        tools: ['read', 'edit'],
        maxTurns: 12,
      },
    });
  });

  test('writes the selected thinking level, or leaves the field out when inheriting', () => {
    const target: AgentEditorTarget = { kind: 'edit', scope: 'user', definition: stored, directory: null };
    expect(agentSaveInputOf(target, draft({ thinking: 'high' })).definition.thinking).toBe('high');
    expect(agentSaveInputOf(target, draft({ model: null, thinking: 'low' })).definition).toEqual({
      name: 'worker',
      description: 'Fixes the fixture',
      prompt: 'FIXER PROMPT',
      thinking: 'low',
      tools: ['read', 'edit'],
      maxTurns: 12,
    });
    expect(agentSaveInputOf(target, draft({ thinking: null })).definition).not.toHaveProperty('thinking');
  });

  test('writes the tool selection as the file says it, or leaves the field out when the role inherits', () => {
    const target: AgentEditorTarget = { kind: 'edit', scope: 'user', definition: stored, directory: null };
    expect(agentSaveInputOf(target, draft({ tools: [] })).definition.tools).toEqual([]);
    expect(agentSaveInputOf(target, draft({ tools: ['bash'] })).definition.tools).toEqual(['bash']);
    const { tools: _dropped, ...inherited } = agentSaveInputOf(target, draft({ tools: null })).definition;
    expect(inherited).not.toHaveProperty('tools');
  });

  test('creates a role and overrides a built-in one without a source or a version', () => {
    expect(agentSaveInputOf({ kind: 'create', scope: 'user', directory: null }, draft({ name: 'librarian', model: null, thinking: null, tools: null }))).toEqual({
      scope: 'user',
      definition: { name: 'librarian', description: 'Fixes the fixture', prompt: 'FIXER PROMPT' },
    });

    const builtin: AgentDefinition = { ...stored, source: 'builtin:worker', scope: 'builtin', file: null, version: null };
    delete builtin.model;
    delete builtin.thinking;
    delete builtin.tools;
    delete builtin.maxTurns;
    expect(agentSaveInputOf({ kind: 'edit', scope: 'project', definition: builtin, directory: '/repo/alpha' }, draft({ thinking: null, tools: ['read'] }))).toEqual({
      scope: 'project',
      directory: '/repo/alpha',
      definition: {
        name: 'worker',
        description: 'Fixes the fixture',
        prompt: 'FIXER PROMPT',
        model: 'fixture/parent',
        tools: ['read'],
      },
    });
  });

  test('saves a project role into the directory the editor was opened with', () => {
    const auditor: AgentDefinition = {
      ...stored,
      source: 'project:.agents/agents/auditor.md',
      scope: 'project',
      file: '.agents/agents/auditor.md',
      name: 'auditor',
      version: 'p1',
    };

    expect(agentSaveInputOf({ kind: 'edit', scope: 'project', definition: auditor, directory: '/repo/alpha' }, draft({ name: 'auditor' })))
      .toMatchObject({ scope: 'project', directory: '/repo/alpha', sourceName: 'auditor', expectedVersion: 'p1' });
  });
});

describe('role removal', () => {
  test('edits a built-in role as a user override and offers no removal for the built-in itself', () => {
    const builtin: AgentDefinition = { ...stored, source: 'builtin:worker', scope: 'builtin', file: null, version: null };
    expect(agentEditorTargetOf(builtin, 'user', null)).toEqual({ kind: 'edit', scope: 'user', definition: builtin, directory: null });
    expect(agentEditorTargetOf(builtin, 'project', '/repo/alpha')).toEqual({ kind: 'edit', scope: 'project', definition: builtin, directory: '/repo/alpha' });
    expect(removableDefinitionOf(agentEditorTargetOf(builtin, 'user', null))).toBeNull();
    // 有文件的角色总是改回它自己的层
    expect(agentEditorTargetOf({ ...stored, scope: 'project', source: 'project:.agents/agents/worker.md' }, 'user', '/repo/alpha').scope).toBe('project');
  });

  test('removes a file-backed role of its own scope under the version that was read', () => {
    const target = agentEditorTargetOf(stored, 'user', '/repo/alpha');
    const removable = removableDefinitionOf(target);
    if (!removable) throw new Error('expected a removable role');
    expect(agentRemoveInputOf(target, removable, null)).toEqual({ scope: 'user', sourceName: 'worker', expectedVersion: 'v1' });
    expect(agentRemoveInputOf(target, removable, '/repo/alpha')).toEqual({ scope: 'user', directory: '/repo/alpha', sourceName: 'worker', expectedVersion: 'v1' });
    expect(removableDefinitionOf({ kind: 'create', scope: 'user', directory: null })).toBeNull();
  });
});

describe('thinking level helpers', () => {
  const reasoningModel: WireModel = {
    id: 'sonnet',
    provider: 'anthropic',
    name: 'Sonnet',
    contextWindow: 200_000,
    reasoning: true,
    thinkingLevels: ['off', 'low', 'medium', 'high'],
  };
  const plainModel: WireModel = {
    id: 'chat',
    provider: 'deepseek',
    name: 'Chat',
    contextWindow: 64_000,
    reasoning: false,
    thinkingLevels: ['off'],
  };

  test('lists every level while the model is inherited, and the levels the model reports otherwise', () => {
    expect(modelThinkingLevelsOf(null)).toEqual(ALL_THINKING_LEVELS);
    expect(modelThinkingLevelsOf(reasoningModel)).toEqual(['off', 'low', 'medium', 'high']);
    expect(modelThinkingLevelsOf(plainModel)).toEqual(['off']);
  });

  test('keeps supported levels and resets unsupported ones when switching models', () => {
    expect(resolveThinkingForModelChange('high', reasoningModel)).toEqual({ thinking: 'high', cleared: false });
    expect(resolveThinkingForModelChange('xhigh', reasoningModel)).toEqual({ thinking: null, cleared: true });
    expect(resolveThinkingForModelChange('medium', plainModel)).toEqual({ thinking: null, cleared: true });
    expect(resolveThinkingForModelChange(null, plainModel)).toEqual({ thinking: null, cleared: false });
    expect(resolveThinkingForModelChange('xhigh', null)).toEqual({ thinking: 'xhigh', cleared: false });
  });

  test('keeps off on a model without reasoning, because the host runs it as off', () => {
    expect(resolveThinkingForModelChange('off', plainModel)).toEqual({ thinking: 'off', cleared: false });
  });
});
