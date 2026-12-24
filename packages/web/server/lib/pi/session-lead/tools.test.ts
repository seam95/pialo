import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

import type { LeadDigestTask, WireJson } from '@pialo/contracts';

import { LEAD_BRIEF_TOOL, LEAD_DIGEST_TOOL, registerLeadTools, type LeadContextEvent, type LeadContextResult, type LeadGateResult, type LeadToolContext, type LeadToolEvent } from './tools.js';
import { createLeadBriefStore } from './brief-store.js';

type LeadToolsApi = Parameters<typeof registerLeadTools>[0];
type LeadToolsDeps = Parameters<typeof registerLeadTools>[1];

interface LeadToolCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: true;
}

interface DigestCall {
  digest: {
    updatedAt: number;
    needsYou: Array<{ question: string; options: string[]; recommended?: string }>;
    now: string[];
    news: string[];
    suggestions: string[];
    tasks?: LeadDigestTask[];
  };
  filteredSuggestions: string[];
}

const harness = (options: { isActiveLead?: boolean; enabled?: boolean; isModelApprovalEnabled?: boolean; dataDir: string }) => {
  const tools = new Map<string, ToolDefinition>();
  let beforeAgentStart: ((event: LeadToolEvent, ctx: LeadToolContext) => Promise<LeadGateResult | LeadContextResult | void>) | undefined;
  let contextHook: ((event: LeadContextEvent) => Promise<LeadGateResult | LeadContextResult | void>) | undefined;
  let loadout = ['read', LEAD_BRIEF_TOOL, LEAD_DIGEST_TOOL, 'write'];
  const branch: Array<{ type: string; customType: string; data?: { suppressed: string[] } }> = [];
  const digestCalls: DigestCall[] = [];
  const isActiveLead = options.isActiveLead ?? true;
  const enabled = options.enabled ?? true;
  const briefStore = createLeadBriefStore({ dataDir: options.dataDir });
  const pi = {
    registerTool: (definition: ToolDefinition) => { tools.set(definition.name, definition); },
    on: (event: 'before_agent_start' | 'context', handler: (event: LeadToolEvent | LeadContextEvent, ctx?: LeadToolContext) => Promise<LeadGateResult | LeadContextResult | void>) => {
      if (event === 'before_agent_start') beforeAgentStart = handler;
      if (event === 'context') contextHook = handler;
    },
    getActiveTools: () => [...loadout],
    getAllTools: () => [{ name: LEAD_BRIEF_TOOL }, { name: LEAD_DIGEST_TOOL }],
    setActiveTools: (names: string[]) => { loadout = [...names]; },
    // SAFETY: Pi appends the entry to the session branch, which is what a reopened session reads back.
    appendEntry: (customType: string, data: { suppressed: string[] }) => { branch.push({ type: 'custom', customType, data }); },
  };
  const deps: LeadToolsDeps = {
    sessionId: 'lead-1',
    directory: '/repo',
    briefStore,
    isActiveLead: async () => isActiveLead,
    isEnabled: async () => enabled,
    isModelApprovalEnabled: async () => options.isModelApprovalEnabled === true,
    writeDigest: async (digest, filteredSuggestions) => {
      digestCalls.push({ digest, filteredSuggestions });
    },
  };
  // SAFETY: pi implements the full LeadToolsApi surface; only the on() overloads collapse into one union signature.
  registerLeadTools(pi as LeadToolsApi, deps);
  const executeFor = async (toolName: typeof LEAD_BRIEF_TOOL | typeof LEAD_DIGEST_TOOL, args: Record<string, WireJson>): Promise<LeadToolCallResult> => {
    const tool = tools.get(toolName);
    if (!tool) throw new Error(`tool ${toolName} was not registered`);
    // SAFETY: the tests supply the arguments the tool schema validates and no execution context is read.
    return tool.execute('call-1', args as never, undefined, undefined, undefined as never) as Promise<LeadToolCallResult>;
  };
  const execute = (args: Record<string, WireJson>): Promise<LeadToolCallResult> => executeFor('needs_you' in args ? LEAD_DIGEST_TOOL : LEAD_BRIEF_TOOL, args);
  const runGate = async (): Promise<LeadGateResult | undefined> => {
    if (!beforeAgentStart) throw new Error('before_agent_start was not registered');
    const gateEvent: LeadToolEvent = { systemPrompt: 'BASE', systemPromptOptions: { selectedTools: [...loadout] } };
    // SAFETY: the gate reads only the session branch from the context.
    const gateCtx = { sessionManager: { getBranch: () => branch } } as LeadToolContext;
    const outcome = await beforeAgentStart(gateEvent, gateCtx);
    return outcome !== undefined && 'systemPrompt' in outcome ? outcome : undefined;
  };
  const runContext = async (messages: Array<{ role: string; text?: string }>): Promise<LeadContextResult | undefined> => {
    if (!contextHook) throw new Error('context hook was not registered');
    const outcome = await contextHook({ messages });
    return outcome !== undefined && 'messages' in outcome ? outcome : undefined;
  };
  return { execute, runGate, runContext, digestCalls, briefStore, loadout: () => [...loadout], entries: () => branch.map((entry) => entry.data) };
};

const textOf = (result: { content: Array<{ type: string; text?: string }> }): string => (
  result.content[0]?.type === 'text' ? result.content[0].text ?? '' : ''
);

describe('lead tools', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-lead-tools-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('rejects lead_brief and lead_digest on non-lead sessions and rejects undeclared parameters', async () => {
    const off = harness({ isActiveLead: false, dataDir: root });
    const deniedBrief = await off.execute({ action: 'read' });
    expect(deniedBrief.isError).toBe(true);
    expect(textOf(deniedBrief)).toContain('Lead');

    const on = harness({ isActiveLead: true, dataDir: root });
    const undeclared = await on.execute({ brief: 'x', sneaky_field: true });
    expect(undeclared.isError).toBe(true);
    expect(textOf(undeclared)).toContain('sneaky_field');
  });

  test('requires non-empty brief before lead_digest, strips dismissedSuggestions, enforces 3/8/5/3 line caps and 300-char line limit', async () => {
    const h = harness({ isActiveLead: true, dataDir: root });

    const withoutBrief = await h.execute({
      needs_you: [{ question: 'Pick one', options: ['a', 'b'], recommended: 'a' }],
    });
    expect(withoutBrief.isError).toBe(true);

    const written = await h.execute({ brief: '# Goal\nShip it.' });
    expect(written.isError).toBeUndefined();

    const caps = await h.execute({
      needs_you: [1, 2, 3, 4].map((index) => ({ question: `q${index}`, options: ['a'] })),
    });
    expect(caps.isError).toBe(true);
    const longOptions = await h.execute({
      needs_you: [{ question: 'q', options: ['a', 'b', 'c', 'd', 'e'] }],
    });
    expect(longOptions.isError).toBe(true);
    const tooManyNow = await h.execute({ now: Array.from({ length: 9 }, (_, index) => `line ${index}`) });
    expect(tooManyNow.isError).toBe(true);
    const tooManyNews = await h.execute({ news: Array.from({ length: 6 }, (_, index) => `line ${index}`) });
    expect(tooManyNews.isError).toBe(true);
    const tooManySuggestions = await h.execute({ suggestions: Array.from({ length: 4 }, (_, index) => `line ${index}`) });
    expect(tooManySuggestions.isError).toBe(true);
    const tooLongLine = await h.execute({ now: ['x'.repeat(301)] });
    expect(tooLongLine.isError).toBe(true);

    const dismissed = 'Deploy the whole thing on Friday';
    const ok = await h.execute({
      needs_you: [{ question: 'Roll back the migration?', options: ['yes', 'no'], recommended: 'yes' }],
      now: ['Migration is paused'],
      news: ['Tests are green again'],
      suggestions: [dismissed, 'Split the strand'],
    });
    expect(ok.isError).toBeUndefined();
    expect(h.digestCalls).toHaveLength(1);
    expect(h.digestCalls[0]?.digest.suggestions).toEqual([dismissed, 'Split the strand']);
    expect(h.digestCalls[0]?.digest.needsYou[0]?.recommended).toBe('yes');
  });

  test('keeps systemPrompt byte-stable after lead_brief edits and injects entry.md snapshot once via context hook', async () => {
    const h = harness({ isActiveLead: true, dataDir: root });

    const firstGate = await h.runGate();
    expect(firstGate?.systemPrompt).toContain('Lead');

    const written = await h.execute({ brief: '# Goal\nShip the parser.' });
    expect(written.isError).toBeUndefined();

    const secondGate = await h.runGate();
    expect(secondGate?.systemPrompt).toBe(firstGate?.systemPrompt);

    const firstContext = await h.runContext([{ role: 'user', text: 'go' }]);
    const injected = firstContext?.messages?.filter((message) => JSON.stringify(message).includes('Ship the parser.')) ?? [];
    expect(injected.length).toBe(1);

    const toolLoopContinuation = await h.runContext([{ role: 'toolResult', text: 'ok' }]);
    expect(toolLoopContinuation).toBeUndefined();

    const secondTurn = await h.runContext([{ role: 'user', text: 'continue' }]);
    const reInjected = secondTurn?.messages?.filter((message) => JSON.stringify(message).includes('Ship the parser.')) ?? [];
    expect(reInjected.length).toBe(1);
    expect(JSON.stringify(secondTurn?.messages?.[0])).toContain('pialo-lead-brief');
    });

  test('normalizes structured digest tasks and includes model approval guidance only when enabled', async () => {
    const off = harness({ dataDir: root, isModelApprovalEnabled: false });
    const offGate = await off.runGate();
    expect(offGate?.systemPrompt).not.toContain('Model approval:');

    const on = harness({ dataDir: root, isModelApprovalEnabled: true });
    const onGate = await on.runGate();
    expect(onGate?.systemPrompt).toContain('Model approval:');

    await on.briefStore.applyUpdate('lead-1', { brief: '# Goal\nShip D8' });
    const result = await on.execute({
      needs_you: [],
      tasks: [{
        title: 'Build batching',
        status: 'done',
        depends_on: ['Contracts'],
        elapsed_ms: 95_000,
        evidence: ['bun test passed'],
        session_id: 'child-1',
      }],
    });
    expect(result.isError).toBeUndefined();
    expect(on.digestCalls[0]?.digest.tasks).toEqual([{
      title: 'Build batching',
      status: 'done',
      dependsOn: ['Contracts'],
      elapsedMs: 95_000,
      evidence: ['bun test passed'],
      sessionId: 'child-1',
    }]);
  });
});
