import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { SessionManager, type Skill, type ToolInfo } from '@earendil-works/pi-coding-agent';
import type {
  BranchSummaryEntry,
  CompactionEntry,
  FileEntry,
  ModelChangeEntry,
  SessionMessageEntry,
} from '@earendil-works/pi-coding-agent';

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

  test('keeps MCP server instructions in the MCP category when the codemode section lists them', () => {
    const codemodeSection = [
      '<codemode>',
      'Namespaces of tools scripts can call; a namespace is not a tool, api("<namespace>") shows its tools:',
      '- mcp__docs: Documentation lookup',
      '- session_management: Cross-session ops',
      '</codemode>',
    ].join('\n');
    const connectingCodemodeSection = [
      '<codemode>',
      '- mcp__blender (connecting: its tools are not listed yet; a call to one by name waits for it): Blender control',
      '- mcp__docs: Documentation lookup',
      '</codemode>',
    ].join('\n');
    const serversSection = '<mcp_servers>\n- mcp__linear (tool_search): Issue tracking\n</mcp_servers>';
    const linearCodemodeSection = '<codemode>\n- mcp__linear: Issue tracking\n</codemode>';
    const tools = [
      makeTool('codemode', 'model-only'),
      makeTool('session_list', 'deferred', 'List sessions', { name: 'session_management' }),
      makeTool('mcp__docs__search', 'codemode', 'Search docs', { name: 'mcp__docs', aliases: ['docs'] }),
      makeTool('mcp__linear__issue', 'deferred', undefined, { name: 'mcp__linear' }),
    ];
    const run = (sections: Record<string, string>) => {
      const manager = SessionManager.inMemory(cwd);
      const systemMsg = {
        role: 'system' as const,
        content: '',
        sections,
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
      return computeSessionContextBreakdown({
        model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
        routedModel: undefined,
        systemPrompt: '',
        messages: [systemMsg, userMsg, assistantMsg],
        resourceLoader: {
          getAgentsFiles: () => ({ agentsFiles: [] }),
          getSkills: () => ({ skills: [], diagnostics: [] }),
        },
        sessionManager: manager,
        getAllTools: () => tools,
        getActiveToolNames: () => ['codemode'],
        getContextUsage: () => ({ tokens: 5050, contextWindow: 200_000, percent: 2.525 }),
      }, cwd);
    };
    const tokensOf = (result: { mcpInstructions: Array<{ serverName: string; tokens: number }> }, serverName: string) =>
      result.mcpInstructions.find((item) => item.serverName === serverName)?.tokens ?? 0;

    const result = run({ preamble: 'You are a coding assistant.', codemode: codemodeSection, mcp_servers: serversSection });
    const serverNames = result.mcpInstructions.map((item) => item.serverName);
    expect(serverNames).toContain('docs');
    expect(serverNames).toContain('linear');
    expect(serverNames).not.toContain('session_management');

    const docsTokens = tokensOf(result, 'docs');
    expect(docsTokens).toBeGreaterThan(0);
    expect(result.categories.find((cat) => cat.id === 'mcp_instructions')?.tokens).toBe(
      result.mcpInstructions.reduce((sum, item) => sum + item.tokens, 0),
    );
    const codemodeSectionTokens = result.systemPromptSections?.find((section) => section.name === 'codemode')?.tokens ?? 0;
    expect(codemodeSectionTokens).toBeGreaterThan(docsTokens);
    const usedSum = result.categories
      .filter((cat) => cat.kind === 'used')
      .reduce((sum, cat) => sum + cat.tokens, 0);
    expect(usedSum).toBe(5050);

    const fromServers = run({ mcp_servers: serversSection });
    const fromCodemode = run({ codemode: linearCodemodeSection });
    const both = run({ codemode: linearCodemodeSection, mcp_servers: serversSection });
    expect(both.mcpInstructions.filter((item) => item.serverName === 'linear')).toHaveLength(1);
    expect(tokensOf(both, 'linear')).toBe(tokensOf(fromServers, 'linear') + tokensOf(fromCodemode, 'linear'));

    const plainPrompt = ['You are a coding assistant.', codemodeSection].join('\n\n');
    const plain = computeSessionContextBreakdown({
      model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: plainPrompt,
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: SessionManager.inMemory(cwd),
      getAllTools: () => tools,
      getActiveToolNames: () => ['codemode'],
      getContextUsage: () => ({ tokens: 5050, contextWindow: 200_000, percent: 2.525 }),
    }, cwd);
    expect(plain.mcpInstructions.map((item) => item.serverName)).toEqual(['docs']);
    expect(plain.mcpInstructions[0]?.tokens).toBe(docsTokens);
    expect(plain.categories.find((cat) => cat.id === 'system_prompt')?.tokens).toBeGreaterThan(docsTokens);

    const exampleInProjectContext = [
      'Base system instructions',
      '<project_context>\n' + codemodeSection + '\n</project_context>',
    ].join('\n\n');
    const quoted = computeSessionContextBreakdown({
      model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: exampleInProjectContext,
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: SessionManager.inMemory(cwd),
      getAllTools: () => tools,
      getActiveToolNames: () => ['codemode'],
      getContextUsage: () => ({ tokens: 5050, contextWindow: 200_000, percent: 2.525 }),
    }, cwd);
    expect(quoted.mcpInstructions).toEqual([]);

    const connecting = run({ codemode: connectingCodemodeSection });
    expect(connecting.mcpInstructions.map((item) => item.serverName)).toEqual(['blender', 'docs']);
    expect(connecting.mcpInstructions.every((item) => item.tokens > 0)).toBe(true);
    const connectingSectionTokens = connecting.systemPromptSections?.find((section) => section.name === 'codemode')?.tokens ?? 0;
    expect(connectingSectionTokens).toBeGreaterThan(0);
    expect(connectingSectionTokens).toBeLessThan(connecting.mcpInstructions.reduce((sum, item) => sum + item.tokens, 0));
  });

  test('keeps inlined tool declarations and their descriptions out of the MCP instructions', () => {
    const description = 'Search the docs.\n\n- mcp__docs__search: usage note inside a description';
    const inlinedSection = [
      '<codemode>',
      'Namespaces of tools scripts can call; a namespace is not a tool, api("<namespace>") shows its tools:',
      '- mcp__docs: Documentation lookup',
      '',
      '### `mcp__docs__search`',
      description,
      '',
      'codemode tool declaration:',
      '```ts',
      'declare const tools: { mcp__docs__search(args: {',
      '  // query',
      '  q?: string;',
      '}): Promise<string>; };',
      '```',
      '- session_management: Cross-session ops',
      '</codemode>',
    ].join('\n');
    const tools = [
      makeTool('codemode', 'model-only'),
      makeTool('session_list', 'deferred', 'List sessions', { name: 'session_management' }),
      makeTool(
        'mcp__docs__search',
        'codemode',
        description,
        { name: 'mcp__docs', aliases: ['docs'] },
      ),
    ];
    const result = computeSessionContextBreakdown({
      model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [
        {
          role: 'system',
          content: '',
          sections: { codemode: inlinedSection },
          timestamp: 1,
        },
      ],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: SessionManager.inMemory(cwd),
      getAllTools: () => tools,
      getActiveToolNames: () => ['codemode'],
      getContextUsage: () => ({ tokens: 5050, contextWindow: 200_000, percent: 2.525 }),
    }, cwd);
    expect(result.mcpInstructions.map((item) => item.serverName)).toEqual(['docs']);
    expect(result.categories.find((cat) => cat.id === 'mcp_instructions')?.tokens).toBeGreaterThan(0);
    expect(result.systemPromptSections?.find((section) => section.name === 'codemode')?.tokens).toBeGreaterThan(0);
  });

  test('splits the messages category into four reconciled parts and ranks tool footprints', () => {
    const manager = SessionManager.inMemory(cwd);
    const userMsg = {
      role: 'user' as const,
      content: [{ type: 'text' as const, text: 'Please inspect the repository' }],
      timestamp: 1,
    };
    const assistantMsg = {
      role: 'assistant' as const,
      content: [
        { type: 'thinking' as const, thinking: 'I should read the files first' },
        { type: 'text' as const, text: 'Reading the files now' },
        { type: 'toolCall' as const, id: 'call-1', name: 'read', arguments: { path: '/repo/app/src/index.ts' } },
      ],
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
      timestamp: 2,
    };
    const toolResult = (toolName: string, length: number) => ({
      role: 'toolResult' as const,
      toolCallId: `call-${toolName}-${length}`,
      toolName,
      content: [{ type: 'text' as const, text: 'x'.repeat(length) }],
      isError: false,
      timestamp: 3,
    });
    const messages = [
      userMsg,
      assistantMsg,
      toolResult('bash', 40),
      toolResult('bash', 400),
      toolResult('read', 80),
      toolResult('grep', 800),
      toolResult('edit', 160),
      toolResult('write', 320),
    ];
    for (const message of messages) manager.appendMessage(message);

    const result = computeSessionContextBreakdown({
      model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages,
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: manager,
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => ({ tokens: 1000, contextWindow: 200_000, percent: 0.5 }),
    }, cwd);

    const messagesTokens = result.categories.find((category) => category.id === 'messages')?.tokens;
    expect(messagesTokens).toBe(1000);
    const split = result.messageBreakdown;
    expect(split).toBeDefined();
    expect(
      (split?.toolResults ?? 0)
      + (split?.assistantTextAndCalls ?? 0)
      + (split?.reasoning ?? 0)
      + (split?.userAndAttachments ?? 0),
    ).toBe(messagesTokens);
    expect(split?.reasoning).toBeGreaterThan(0);
    expect(split?.topTools).toHaveLength(5);
    expect(split?.topTools.map((tool) => tool.name)).toEqual(['grep', 'bash', 'write', 'edit', 'read']);
    expect((split?.topTools ?? []).reduce((sum, tool) => sum + tool.tokens, 0)).toBeLessThanOrEqual(split?.toolResults ?? 0);
    expect(split?.topTools[1]).toMatchObject({ name: 'bash', calls: 2 });
  });

  test('projects branch lifecycle events with model switches, compaction recovery, and truncation', () => {
    const modelChange = (
      id: string,
      parentId: string | null,
      timestamp: string,
      provider: string,
      modelId: string,
    ): ModelChangeEntry => ({ id, parentId, timestamp, type: 'model_change', provider, modelId });
    const compaction = (
      id: string,
      parentId: string | null,
      timestamp: string,
      summary: string,
      tokensBefore: number,
    ): CompactionEntry => ({
      id,
      parentId,
      timestamp,
      type: 'compaction',
      summary,
      firstKeptEntryId: 'u1',
      tokensBefore,
    });
    const assistantEntry = (
      id: string,
      parentId: string | null,
      timestamp: string,
      input: number,
      cacheRead: number,
    ): SessionMessageEntry => ({
      id,
      parentId,
      timestamp,
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'A reply after compaction' }],
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        usage: {
          input,
          output: 10,
          cacheRead,
          cacheWrite: 0,
          totalTokens: input + cacheRead + 10,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: 1,
      },
    });
    const branchSummary = (id: string, parentId: string | null, timestamp: string): BranchSummaryEntry => ({
      id,
      parentId,
      timestamp,
      type: 'branch_summary',
      fromId: 'u1',
      summary: 'Branch summary text',
    });
    const entries: FileEntry[] = [
      modelChange('m1', null, '2026-01-01T00:00:00.000Z', 'anthropic', 'claude-sonnet-4-6'),
      modelChange('m2', 'm1', '2026-01-01T00:01:00.000Z', 'openai', 'gpt-5'),
      compaction('c1', 'm2', '2026-01-01T00:02:00.000Z', 'S'.repeat(200), 50_000),
      assistantEntry('a1', 'c1', '2026-01-01T00:03:00.000Z', 1_000, 2_000),
      branchSummary('b1', 'a1', 'not-a-date'),
    ];
    const manager = SessionManager.inMemory(cwd, undefined, entries);

    const result = computeSessionContextBreakdown({
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: manager,
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => ({ tokens: 3_000, contextWindow: 200_000, percent: 1.5 }),
    }, cwd);

    const events = result.events ?? [];
    expect(events.map((event) => event.kind)).toEqual(['model_switch', 'compaction', 'branch_summary']);
    expect(events[0]).toMatchObject({
      id: 'm2',
      fromModel: 'anthropic/claude-sonnet-4-6',
      toModel: 'openai/gpt-5',
      timestamp: Date.parse('2026-01-01T00:01:00.000Z'),
    });
    expect(events[1]).toMatchObject({ tokensBefore: 50_000, tokensAfter: 3_000 });
    expect(events[1]?.summary).toHaveLength(160);
    expect(events[2]).toMatchObject({ timestamp: 0, summary: 'Branch summary text' });

    const abortedEntries: FileEntry[] = [
      compaction('c2', null, '2026-01-01T00:00:00.000Z', 'Aborted recovery', 40_000),
      {
        id: 'a2',
        parentId: 'c2',
        timestamp: '2026-01-01T00:01:00.000Z',
        type: 'message',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'stopped' }],
          api: 'anthropic-messages',
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'aborted',
          timestamp: 1,
        },
      },
    ];
    const aborted = computeSessionContextBreakdown({
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: SessionManager.inMemory(cwd, undefined, abortedEntries),
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => undefined,
    }, cwd);
    expect(aborted.events?.[0]).toMatchObject({ kind: 'compaction' });
    expect(aborted.events?.[0]?.tokensAfter).toBeUndefined();

    const longBranch: FileEntry[] = [];
    let parentId: string | null = null;
    for (let index = 0; index < 31; index += 1) {
      const id = `c${index}`;
      longBranch.push(compaction(id, parentId, `2026-01-01T00:${String(index).padStart(2, '0')}:00.000Z`, `Summary ${index}`, 1_000 + index));
      parentId = id;
    }
    const truncated = computeSessionContextBreakdown({
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: SessionManager.inMemory(cwd, undefined, longBranch),
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => undefined,
    }, cwd);
    expect(truncated.events).toHaveLength(30);
    expect(truncated.events?.[0]?.id).toBe('c1');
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
    expect(compacted.messageBreakdown).toBeUndefined();

    const compactBranchManager = SessionManager.inMemory(cwd);
    const uId = compactBranchManager.appendMessage({
      role: 'user',
      content: [{ type: 'text', text: 'Before compact' }],
      timestamp: 10,
    });
    compactBranchManager.appendCompaction('Compacted summary', uId, 12_000);
    const unknownWindow = computeSessionContextBreakdown({
      ...baseSession,
      model: { id: 'unknown-model', provider: 'local', contextWindow: 0 },
      getContextUsage: () => undefined,
    }, cwd);
    expect(unknownWindow.contextWindow).toBe(200_000);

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

  test('lists named prompt sections by size and ignores the empty base prompt', () => {
    const manager = SessionManager.inMemory(cwd);
    const systemMsg = {
      role: 'system' as const,
      content: '',
      sections: {
        preamble: 'You are a coding assistant and you help with long structural work.',
        delegation: 'Delegate research to a subagent when it helps.',
        'pialo-todos': 'Track work.',
        project_context: '<project_context>\nProject rules\n</project_context>',
        skills: '<skills><skill><name>alpha</name></skill></skills>',
        mcp_servers: '<mcp_servers>\n- tavily (codemode): Search\n</mcp_servers>',
      },
      timestamp: 1,
    };
    const session: ContextBreakdownSessionInput = {
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [systemMsg],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: manager,
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => undefined,
    };
    const structured = computeSessionContextBreakdown(session, cwd);
    expect(structured.systemPromptSections?.map((section) => section.name)).toEqual([
      'preamble',
      'delegation',
      'pialo-todos',
    ]);
    const ordered = [...(structured.systemPromptSections ?? [])].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
    expect(structured.systemPromptSections).toEqual(ordered);
    expect(structured.systemPromptSections?.some((section) => section.name === 'base')).toBe(false);

    const plain = computeSessionContextBreakdown({ ...session, messages: [], systemPrompt: 'A plain prompt' }, cwd);
    expect(plain.systemPromptSections).toEqual([{ name: 'base', tokens: 4 }]);
  });

  test('lists non-MCP system tools with active ones first and larger ones ahead', () => {
    const manager = SessionManager.inMemory(cwd);
    const session: ContextBreakdownSessionInput = {
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: manager,
      getAllTools: () => [
        makeTool('read', 'direct', 'Read a file'),
        makeTool('bash', 'direct', 'Run a command with a long description that costs more tokens'),
        makeTool('todo_write', 'deferred', 'Write todos'),
        makeTool('mcp__linear__issue', 'direct', 'Linear issue'),
        makeTool('hidden_tool', 'hidden', 'Never declared'),
      ],
      getActiveToolNames: () => ['read'],
      getContextUsage: () => undefined,
    };
    const result = computeSessionContextBreakdown(session, cwd);
    expect(result.systemTools?.map((tool) => tool.name)).toEqual(['read', 'bash', 'todo_write']);
    expect(result.systemTools?.find((tool) => tool.name === 'bash')).toMatchObject({ loaded: false, exposure: 'direct' });
    expect(result.systemTools?.find((tool) => tool.name === 'read')).toMatchObject({ loaded: true });
  });

  test('keeps structural events when cache misses flood the branch and caps misses separately', () => {
    const branch: unknown[] = [];
    const base = Date.parse('2026-12-01T10:00:00.000Z');
    const at = (offset: number) => new Date(base + offset).toISOString();
    branch.push({
      type: 'message',
      id: 'a0',
      parentId: null,
      timestamp: at(0),
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'start' }],
        api: 'openai-responses',
        provider: 'openai',
        model: 'gpt-5',
        usage: {
          input: 1_000,
          output: 10,
          cacheRead: 9_000,
          cacheWrite: 0,
          totalTokens: 10_010,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: base,
      },
    });
    for (let index = 1; index <= 20; index += 1) {
      branch.push({
        type: 'message',
        id: `a${index}`,
        parentId: null,
        timestamp: at(index * 60_000),
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'turn' }],
          api: 'openai-responses',
          provider: 'openai',
          model: 'gpt-5',
          usage: {
            input: 10_000,
            output: 10,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 10_010,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: base + index * 60_000,
        },
      });
    }
    for (let index = 1; index <= 3; index += 1) {
      branch.push({
        type: 'compaction',
        id: `c${index}`,
        parentId: null,
        timestamp: at(2_000_000 + index * 1_000),
        summary: `compact ${index}`,
        firstKeptEntryId: 'kept',
        tokensBefore: 50_000 * index,
      });
    }
    const session: ContextBreakdownSessionInput = {
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: {
        // SAFETY: the fixture branch contains only entries the breakdown scanner reads.
        getBranch: () => branch as never,
        buildSessionProjection: () => ({
          entries: [],
          messages: [],
          thinkingLevel: 'off',
          model: null,
        }),
      },
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => undefined,
    };
    const result = computeSessionContextBreakdown(session, cwd);
    const events = result.events ?? [];
    expect(events.filter((event) => event.kind === 'compaction')).toHaveLength(3);
    expect(events.filter((event) => event.kind === 'cache_miss')).toHaveLength(10);
    expect(events.filter((event) => event.kind === 'cache_miss').map((event) => event.entryId)).toEqual([
      'a11', 'a12', 'a13', 'a14', 'a15', 'a16', 'a17', 'a18', 'a19', 'a20',
    ]);
    expect(events.every((event) => event.entryId !== undefined)).toBe(true);
    expect(result.cacheWaste).toEqual({
      missedTokens: 200_000,
      missedCost: 0,
      missCount: 20,
    });
  });

  test('projects trend steps with real entry ids, per-step cost, and a sixty-step tail', () => {
    const branch: unknown[] = [];
    const base = Date.parse('2026-12-01T10:00:00.000Z');
    for (let index = 0; index < 70; index += 1) {
      branch.push({
        type: 'message',
        id: `a${index}`,
        parentId: null,
        timestamp: new Date(base + index * 60_000).toISOString(),
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'ok' }],
          api: 'openai-responses',
          provider: 'openai',
          model: 'gpt-5',
          usage: {
            input: 1_000 + index,
            output: 10,
            cacheRead: 5_000,
            cacheWrite: 100,
            totalTokens: 6_110 + index,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: index / 1000 },
          },
          stopReason: 'stop',
          durationMs: 1_000 + index,
          timestamp: base + index * 60_000,
        },
      });
    }
    const session: ContextBreakdownSessionInput = {
      model: { id: 'gpt-5', provider: 'openai', contextWindow: 200_000 },
      routedModel: undefined,
      systemPrompt: '',
      messages: [],
      resourceLoader: {
        getAgentsFiles: () => ({ agentsFiles: [] }),
        getSkills: () => ({ skills: [], diagnostics: [] }),
      },
      sessionManager: {
        // SAFETY: the fixture branch contains only entries the breakdown scanner reads.
        getBranch: () => branch as never,
        buildSessionProjection: () => ({
          entries: [],
          messages: [],
          thinkingLevel: 'off',
          model: null,
        }),
      },
      getAllTools: () => [],
      getActiveToolNames: () => [],
      getContextUsage: () => undefined,
    };
    const result = computeSessionContextBreakdown(session, cwd);
    const steps = result.trendSteps ?? [];
    expect(steps).toHaveLength(60);
    expect(steps[0]?.entryId).toBe('a10');
    expect(steps[59]?.entryId).toBe('a69');
    expect(steps[59]).toMatchObject({
      index: 69,
      role: 'assistant',
      windowTokens: 1_069 + 5_000 + 100,
      cacheReadTokens: 5_000,
      cacheWriteTokens: 100,
      uncachedInputTokens: 1_069,
      durationMs: 1_069,
      cost: 0.069,
    });
    expect(steps[59]?.cacheHitPercent).toBeCloseTo((5_000 / 6_169) * 100, 5);
    expect(steps[59]?.delta).toBe(1);
  });
});
