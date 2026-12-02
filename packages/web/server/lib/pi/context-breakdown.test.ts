import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { SessionManager, type Skill, type ToolInfo } from '@earendil-works/pi-coding-agent';

import { computeSessionContextBreakdown, type ContextBreakdownSessionInput } from './context-breakdown.js';

function makeTool(
  name: string,
  exposure: ToolInfo['exposure'],
  description = `Tool ${name}`,
  namespace?: ToolInfo['namespace'],
): Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'> {
  const tool: Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'> = {
    name,
    description,
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    exposure,
  };
  if (namespace) tool.namespace = namespace;
  return tool;
}

function makeSkill(name: string, filePath: string, source: string, disableModelInvocation = false): Skill {
  return {
    name,
    description: `Description for ${name}`,
    filePath,
    baseDir: path.dirname(filePath),
    disableModelInvocation,
    sourceInfo: {
      path: filePath,
      source,
      scope: source === 'project' ? 'project' : 'user',
      origin: 'top-level',
    },
  };
}

describe('computeSessionContextBreakdown', () => {
  const cwd = '/repo/app';

  test('reconciles messages against authoritative usage without double-counting prompt sections', () => {
    const manager = SessionManager.inMemory(cwd);
    const systemMsg = {
      role: 'system' as const,
      content: '',
      sections: {
        preamble: 'You are a coding assistant.',
        rules: '- Be concise.',
        project_context: '<project_context>\nGlobal rule\nProject rule\n</project_context>',
        skills: '<skills>\n<skill><name>review</name></skill>\n</skills>',
        mcp_servers: '<mcp_servers>\nMCP servers whose tools are not declared to you.\n- mcp__my_server (codemode): Custom tools\n- mcp__linear (tool_search): Issue tracking\n</mcp_servers>',
      },
      timestamp: 1,
    };
    const userMsg = {
      role: 'user' as const,
      content: [{ type: 'text' as const, text: 'Hello' }],
      timestamp: 2,
    };
    const assistantMsg = {
      role: 'assistant' as const,
      content: [{ type: 'text' as const, text: 'Hi there' }],
      api: 'anthropic-messages' as const,
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      usage: {
        input: 1000,
        output: 50,
        cacheRead: 4000,
        cacheWrite: 0,
        totalTokens: 5050,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop' as const,
      timestamp: 3,
    };
    manager.appendMessage(systemMsg);
    manager.appendMessage(userMsg);
    manager.appendMessage(assistantMsg);

    const tools = [
      makeTool('read', 'direct'),
      makeTool('bash', 'direct'),
      makeTool('deferred_builtin', 'deferred'),
      makeTool('mcp__github__get_pr', 'direct'),
      makeTool('mcp__my_server__list_items', 'codemode', 'List items', {
        name: 'mcp__my_server',
        aliases: ['my-server'],
      }),
      makeTool('mcp__context7__query_docs', 'deferred'),
      makeTool('secret_hidden', 'hidden'),
    ];

    const session: ContextBreakdownSessionInput = {
      model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [systemMsg, userMsg, assistantMsg],
      resourceLoader: {
        getAgentsFiles: () => ({
          agentsFiles: [
            { path: '/Users/dev/.pi/agent/AGENTS.md', content: 'A'.repeat(40) },
            { path: '/repo/app/AGENTS.md', content: 'B'.repeat(80) },
          ],
        }),
        getSkills: () => ({
          skills: [
            makeSkill('review', '/repo/app/.agents/skills/review/SKILL.md', 'project'),
            makeSkill('hidden-skill', '/repo/app/.agents/skills/hidden/SKILL.md', 'project', true),
          ],
          diagnostics: [],
        }),
      },
      sessionManager: manager,
      getAllTools: () => tools,
      getActiveToolNames: () => ['read', 'bash', 'mcp__github__get_pr'],
      getContextUsage: () => ({ tokens: 5050, contextWindow: 200_000, percent: 2.525 }),
    };

    const result = computeSessionContextBreakdown(session, cwd);
    expect(result.model).toBe('anthropic/claude-sonnet-4-6');
    expect(result.contextWindow).toBe(200_000);
    expect(result.measured).toBe(true);
    expect(result.compacted).toBe(false);
    expect(result.usedTokens).toBe(5050);

    const usedSum = result.categories
      .filter((cat) => cat.kind === 'used')
      .reduce((sum, cat) => sum + cat.tokens, 0);
    expect(usedSum).toBe(5050);

    const freeCat = result.categories.find((cat) => cat.id === 'free_space');
    expect(freeCat).toEqual({ id: 'free_space', kind: 'free', tokens: 200_000 - 5050 });

    expect(result.memoryFiles).toEqual([
      { path: '/repo/app/AGENTS.md', scope: 'project', tokens: 20 },
      { path: '/Users/dev/.pi/agent/AGENTS.md', scope: 'global', tokens: 10 },
    ]);
    expect(result.categories.find((cat) => cat.id === 'memory_files')?.tokens).toBe(30);

    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]?.scope).toBe('project');
    expect(result.skills[0]?.tokens).toBe(result.categories.find((cat) => cat.id === 'skills')?.tokens);

    expect(result.mcpInstructions.map((i) => i.serverName).sort()).toEqual(['linear', 'my-server']);
    expect(result.mcpInstructions.reduce((s, i) => s + i.tokens, 0)).toBe(
      result.categories.find((cat) => cat.id === 'mcp_instructions')?.tokens,
    );

    expect(result.mcpTools.map((t) => t.name)).not.toContain('secret_hidden');
    expect(result.mcpTools.find((t) => t.name === 'mcp__github__get_pr')).toMatchObject({
      serverName: 'github',
      toolName: 'get_pr',
      exposure: 'direct',
      loaded: true,
    });
    expect(result.mcpTools.find((t) => t.name === 'mcp__my_server__list_items')).toMatchObject({
      serverName: 'my-server',
      toolName: 'list_items',
      exposure: 'codemode',
      loaded: false,
    });
    expect(result.categories.find((cat) => cat.id === 'mcp_tools_deferred')?.tokens).toBeGreaterThan(0);
    expect(result.categories.find((cat) => cat.id === 'system_tools_deferred')?.tokens).toBeGreaterThan(0);
  });

  test('handles fresh sessions without transcript system message and compacted sessions', () => {
    const manager = SessionManager.inMemory(cwd);
    const promptWithTags = [
      'Base system instructions',
      '<project_context>\nProject rules\n</project_context>',
      '<skills>\n<skill><name>alpha</name></skill>\n</skills>',
      '<mcp_servers>\n- tavily (codemode): Search\n</mcp_servers>',
    ].join('\n\n');

    const baseSession: ContextBreakdownSessionInput = {
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 100_000 },
      routedModel: undefined,
      systemPrompt: promptWithTags,
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [{ path: '/repo/app/.claude/CLAUDE.md', content: 'Project rules' }] }),
        getSkills: () => ({ skills: [makeSkill('alpha', '/repo/app/.claude/skills/alpha/SKILL.md', 'alias')], diagnostics: [] }),
      },
      sessionManager: manager,
      getAllTools: () => [makeTool('read', 'direct')],
      getActiveToolNames: () => ['read'],
      getContextUsage: () => ({ tokens: 120, contextWindow: 100_000, percent: 0.12 }),
    };

    const fresh = computeSessionContextBreakdown(baseSession, cwd);
    expect(fresh.measured).toBe(false);
    expect(fresh.compacted).toBe(false);
    expect(fresh.skills[0]?.scope).toBe('alias');
    expect(fresh.memoryFiles[0]?.scope).toBe('project');
    expect(fresh.mcpInstructions).toHaveLength(1);
    expect(fresh.categories.some((c) => c.id === 'messages')).toBe(false);

    const compactedSession: ContextBreakdownSessionInput = {
      ...baseSession,
      getContextUsage: () => ({ tokens: null, contextWindow: 100_000, percent: null }),
    };
    const compacted = computeSessionContextBreakdown(compactedSession, cwd);
    expect(compacted.compacted).toBe(true);
    expect(compacted.measured).toBe(false);
    expect(compacted.categories.some((c) => c.id === 'free_space')).toBe(false);
    expect(compacted.categories.some((c) => c.id === 'messages')).toBe(false);

    const compactBranchManager = SessionManager.inMemory(cwd);
    const uId = compactBranchManager.appendMessage({
      role: 'user',
      content: [{ type: 'text', text: 'Before compact' }],
      timestamp: 10,
    });
    compactBranchManager.appendCompaction('Compacted summary', uId, 12_000);
    const modelLessCompacted = computeSessionContextBreakdown(
      {
        ...baseSession,
        model: undefined,
        routedModel: undefined,
        messages: [
          {
            role: 'compactionSummary',
            summary: 'Compacted summary',
            tokensBefore: 12_000,
            timestamp: 11,
          },
        ],
        sessionManager: compactBranchManager,
        getContextUsage: () => undefined,
      },
      cwd,
    );
    expect(modelLessCompacted.compacted).toBe(true);
    expect(modelLessCompacted.measured).toBe(false);
    expect(modelLessCompacted.categories.some((c) => c.id === 'free_space')).toBe(false);
    expect(modelLessCompacted.categories.some((c) => c.id === 'messages')).toBe(false);
  });
});
