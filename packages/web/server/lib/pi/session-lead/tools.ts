import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type { LeadDigest, LeadDigestTask, LeadQuestion, WireJson } from '@pialo/contracts';

import { applyToolSettingGate, type ToolGateContext, type ToolGateEvent, type ToolLoadoutApi } from '../extensions/tool-setting-gate.js';
import type { LeadBriefStore } from './brief-store.js';
import { leadBriefEntry, leadGuidance } from './guidance.js';

export const LEAD_BRIEF_TOOL = 'lead_brief';
export const LEAD_DIGEST_TOOL = 'lead_digest';

const LEAD_TOOLS_ENTRY = 'pialo-lead-tools';

const DIGEST_LINE_MAX = 300;

const leadBriefParameters = {
  type: 'object',
  properties: {
    brief: { type: 'string', description: 'Rewrites the free part of the brief (everything outside the strand section).' },
    edits: {
      type: 'array',
      description: 'Unique find/replace edits applied to the whole brief; any miss or double match rejects the whole call.',
      items: {
        type: 'object',
        properties: { find: { type: 'string' }, replace: { type: 'string' } },
        required: ['find', 'replace'],
        additionalProperties: false,
      },
    },
    strands: {
      type: 'array',
      description: 'Open a new strand, update its text, or close (remove) an existing one.',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' }, close: { type: 'boolean' } },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

const leadDigestParameters = {
  type: 'object',
  properties: {
    needs_you: {
      type: 'array',
      maxItems: 3,
      description: 'Decisions the user must make; at most 3, each with at most 4 options.',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, maxItems: 4 },
          recommended: { type: 'string' },
        },
        required: ['question', 'options'],
        additionalProperties: false,
      },
    },
    now: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Currently active work lines.' },
    news: { type: 'array', items: { type: 'string' }, maxItems: 5, description: 'Key changes since the last digest.' },
    suggestions: { type: 'array', items: { type: 'string' }, maxItems: 3, description: 'Optional next moves.' },
    tasks: {
      type: 'array',
      maxItems: 12,
      description: 'Structured work items with status, dependencies, elapsed milliseconds, evidence, and child session id.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          status: { type: 'string', enum: ['active', 'waiting', 'blocked', 'done', 'failed'] },
          depends_on: { type: 'array', items: { type: 'string' }, maxItems: 6 },
          elapsed_ms: { type: 'number' },
          evidence: { type: 'array', items: { type: 'string' }, maxItems: 5 },
          session_id: { type: 'string' },
        },
        required: ['title'],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const briefToolParameters = leadBriefParameters as ToolDefinition['parameters'];
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const digestToolParameters = leadDigestParameters as ToolDefinition['parameters'];

const briefEditSchema = z.object({ find: z.string().min(1), replace: z.string() }).strict();
const briefStrandSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().max(2_000).optional(),
  close: z.boolean().optional(),
}).strict();
const briefArgsSchema = z.object({
  brief: z.string().max(12_000).optional(),
  edits: z.array(briefEditSchema).max(20).optional(),
  strands: z.array(briefStrandSchema).max(20).optional(),
}).strict();

const digestLine = z.string().min(1).max(DIGEST_LINE_MAX);
const digestQuestionSchema = z.object({
  question: z.string().min(1).max(400),
  options: z.array(z.string().min(1).max(200)).min(1).max(4),
  recommended: z.string().min(1).max(200).optional(),
}).strict();
const digestTaskSchema = z.object({
  title: z.string().min(1).max(200),
  status: z.enum(['active', 'waiting', 'blocked', 'done', 'failed']).optional(),
  depends_on: z.array(z.string().min(1).max(160)).max(6).optional(),
  elapsed_ms: z.number().finite().nonnegative().optional(),
  evidence: z.array(z.string().min(1).max(300)).max(5).optional(),
  session_id: z.string().min(1).max(128).optional(),
}).strict();
const digestArgsSchema = z.object({
  needs_you: z.array(digestQuestionSchema).max(3).optional(),
  now: z.array(digestLine).max(8).optional(),
  news: z.array(digestLine).max(5).optional(),
  suggestions: z.array(digestLine).max(3).optional(),
  tasks: z.array(digestTaskSchema).max(12).optional(),
}).strict();

interface LeadToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: WireJson;
  isError?: true;
}

const fail = (text: string): LeadToolResult => ({ content: [{ type: 'text', text }], details: {}, isError: true });
const ok = (text: string, details: WireJson = {}): LeadToolResult => ({ content: [{ type: 'text', text }], details });

export interface LeadToolsDependencies {
  sessionId: string;
  directory: string;
  briefStore: LeadBriefStore;
  isActiveLead: () => Promise<boolean>;
  isEnabled: () => Promise<boolean>;
  isModelApprovalEnabled?: (() => Promise<boolean> | boolean) | undefined;
  readDismissedSuggestions?: (() => Promise<string[]>) | undefined;
  writeDigest: (digest: LeadDigest, filteredSuggestions: string[]) => Promise<void>;
  writeDismissedSuggestions?: ((dismissed: string[]) => Promise<void>) | undefined;
  handleBeforeCompact?: ((sessionId: string, preparation: { firstKeptEntryId: string }) => Promise<{ cancel?: true; compaction?: SleepCompactionResult }>) | undefined;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface SleepCompactionResult {
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
}

export interface LeadToolEvent extends ToolGateEvent {
  systemPrompt: string;
}

export type LeadToolContext = ToolGateContext;

export interface LeadGateResult {
  systemPrompt: string;
}

export interface LeadContextEvent {
  messages: Array<{ role: string; text?: string }>;
}

export interface LeadContextResult {
  messages: Array<{ role: string; text?: string }>;
}

const normalizeQuestion = (question: z.infer<typeof digestQuestionSchema>): LeadQuestion => {
  const item: LeadQuestion = { question: question.question, options: [...question.options] };
  if (question.recommended !== undefined) item.recommended = question.recommended;
  return item;
};

const normalizeTask = (task: z.infer<typeof digestTaskSchema>): LeadDigestTask => {
  const item: LeadDigestTask = { title: task.title };
  if (task.status !== undefined) item.status = task.status;
  if (task.depends_on !== undefined) item.dependsOn = [...task.depends_on];
  if (task.elapsed_ms !== undefined) item.elapsedMs = task.elapsed_ms;
  if (task.evidence !== undefined) item.evidence = [...task.evidence];
  if (task.session_id !== undefined) item.sessionId = task.session_id;
  return item;
};

const digestArgsError = (issues: z.ZodIssue[]): string => (
  issues.map((issue) => `${issue.path.join('.') || 'argument'}: ${issue.message}`).join('; ')
);

export const registerLeadTools = (pi: ToolLoadoutApi & {
  registerTool: (tool: ToolDefinition) => void;
  on: {
    (event: 'before_agent_start', handler: (event: LeadToolEvent, ctx: LeadToolContext) => Promise<LeadGateResult | void>): void;
    (event: 'context', handler: (event: LeadContextEvent) => Promise<LeadContextResult | void>): void;
    (event: 'session_before_compact', handler: (event: { preparation: { firstKeptEntryId: string } }) => Promise<{ cancel?: true; compaction?: SleepCompactionResult } | void>): void;
  };
}, dependencies: LeadToolsDependencies): void => {
  pi.registerTool({
    name: LEAD_BRIEF_TOOL,
    label: 'Lead brief',
    description: 'Read or atomically edit your durable brief. No arguments reads it; brief/edits/strands update it and return the file path, character usage and open strands.',
    parameters: briefToolParameters,
    executionMode: 'sequential',
    async execute(_toolCallId, rawArguments): Promise<LeadToolResult> {
      if (!(await dependencies.isActiveLead())) return fail('Only the active Lead session can use lead_brief.');
      const parsed = briefArgsSchema.safeParse(rawArguments);
      if (!parsed.success) return fail(`Invalid lead_brief arguments — ${digestArgsError(parsed.error.issues)}`);
      const input = parsed.data;
      try {
        if (input.brief === undefined && input.edits === undefined && input.strands === undefined) {
          const current = await dependencies.briefStore.read(dependencies.sessionId);
          if (current === null) return ok('The brief is empty. Call lead_brief with { brief } to write the free part, and strands to open work lines.', { chars: 0, strands: [] });
          return ok(`Brief (${current.chars} chars):\n\n${current.text}`, { chars: current.chars });
        }
        const result = await dependencies.briefStore.applyUpdate(dependencies.sessionId, {
          brief: input.brief,
          edits: input.edits,
          strands: input.strands,
        });
        if (!result.ok) return fail(result.error);
        const warnLine = result.warn ? `\n\nWarning: the brief passed ${result.chars} chars; prune strands you closed or fold finished notes into the digest.` : '';
        return ok(
          `Brief saved to ${result.path} (${result.chars} chars).\nOpen strands: ${result.strands.length === 0 ? 'none' : result.strands.join(', ')}.${warnLine}`,
          { path: result.path, chars: result.chars, strands: result.strands },
        );
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    },
  });

  pi.registerTool({
    name: LEAD_DIGEST_TOOL,
    label: 'Lead digest',
    description: 'Publish the user-facing status digest (decisions needed, active work, news, suggestions). Requires a non-empty brief; ignored suggestions are filtered out automatically.',
    parameters: digestToolParameters,
    executionMode: 'sequential',
    async execute(_toolCallId, rawArguments): Promise<LeadToolResult> {
      if (!(await dependencies.isActiveLead())) return fail('Only the active Lead session can use lead_digest.');
      const parsed = digestArgsSchema.safeParse(rawArguments);
      if (!parsed.success) return fail(`Invalid lead_digest arguments — ${digestArgsError(parsed.error.issues)}`);
      const input = parsed.data;
      try {
        const brief = await dependencies.briefStore.read(dependencies.sessionId);
        if (brief === null) {
          return fail(`Write a non-empty brief with ${LEAD_BRIEF_TOOL} before publishing a digest; the digest never replaces the brief.`);
        }
        const dismissed = (await dependencies.readDismissedSuggestions?.()) ?? [];
        const dismissedSet = new Set(dismissed);
        const suggestions = (input.suggestions ?? []).filter((suggestion) => !dismissedSet.has(suggestion));
        const filtered = (input.suggestions ?? []).filter((suggestion) => dismissedSet.has(suggestion));
        const digest: LeadDigest = {
          updatedAt: Date.now(),
          needsYou: (input.needs_you ?? []).map(normalizeQuestion),
          now: input.now ?? [],
          news: input.news ?? [],
          suggestions,
        };
        if (input.tasks !== undefined) digest.tasks = input.tasks.map(normalizeTask);
        await dependencies.writeDigest(digest, filtered);
        const filteredNote = filtered.length === 0
          ? ''
          : `\n\nSkipped ${filtered.length} suggestion(s) the user already dismissed: ${filtered.map((suggestion) => `"${suggestion}"`).join(', ')}.`;
        return ok(
          `Digest published: ${digest.needsYou.length} decision(s), ${digest.now.length} active, ${digest.news.length} news, ${digest.suggestions.length} suggestion(s).${filteredNote}`,
          { needsYou: digest.needsYou.length, now: digest.now.length, news: digest.news.length, suggestions: digest.suggestions.length },
        );
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    },
  });

  pi.on('before_agent_start', async (event, ctx): Promise<LeadGateResult | void> => {
    try {
      const active = (await dependencies.isEnabled()) && (await dependencies.isActiveLead());
      await applyToolSettingGate(pi, event, ctx, {
        enabled: Promise.resolve(active),
        toolNames: [LEAD_BRIEF_TOOL, LEAD_DIGEST_TOOL],
        entryType: LEAD_TOOLS_ENTRY,
      });
      if (!active) return undefined;
      const requireModelApproval = await dependencies.isModelApprovalEnabled?.() === true;
      return { systemPrompt: `${event.systemPrompt}\n\n${leadGuidance({ requireModelApproval })}` };
    } catch (error) {
      dependencies.log?.warn('Lead tool gate failed', error instanceof Error ? error : new Error(String(error)));
      return undefined;
    }
  });

  pi.on('context', async (event: LeadContextEvent): Promise<LeadContextResult | void> => {
    if (!(await dependencies.isEnabled()) || !(await dependencies.isActiveLead())) return undefined;
    const tail = event.messages[event.messages.length - 1];
    if (tail?.role === 'toolResult') return undefined;
    if (event.messages.some((message) => JSON.stringify(message).includes('pialo-lead-brief'))) {
      return undefined;
    }
    let entry = await dependencies.briefStore.readEntry(dependencies.sessionId);
    if (entry === null) {
      await dependencies.briefStore.syncEntrySnapshot(dependencies.sessionId);
      entry = await dependencies.briefStore.readEntry(dependencies.sessionId);
    }
    if (entry === null || entry.trim().length === 0) return undefined;
    const injected = { role: 'custom', customType: 'pialo-lead-brief', content: leadBriefEntry(entry) };
    return { messages: [injected, ...event.messages] };
  });

  pi.on('session_before_compact', async (event): Promise<{ cancel?: true; compaction?: SleepCompactionResult } | void> => {
    if (!(await dependencies.isEnabled()) || !(await dependencies.isActiveLead())) return undefined;
    const handler = dependencies.handleBeforeCompact;
    if (handler === undefined) return undefined;
    try {
      return await handler(dependencies.sessionId, { firstKeptEntryId: event.preparation.firstKeptEntryId });
    } catch (error) {
      dependencies.log?.warn('Lead sleep compaction failed', error instanceof Error ? error : new Error(String(error)));
      return { cancel: true };
    }
  });
};
