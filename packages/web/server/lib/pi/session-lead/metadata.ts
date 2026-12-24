import { z } from 'zod';

import type { SessionLeadMetadata, WireJson } from '@pialo/contracts';

const leadQuestionSchema = z.object({
  question: z.string().min(1).max(400),
  options: z.array(z.string().min(1).max(200)).max(4),
  recommended: z.string().min(1).max(200).optional(),
});

const leadDigestTaskSchema = z.object({
  title: z.string().min(1).max(200),
  status: z.enum(['active', 'waiting', 'blocked', 'done', 'failed']).optional(),
  dependsOn: z.array(z.string().min(1).max(160)).max(6).optional(),
  elapsedMs: z.number().finite().nonnegative().optional(),
  evidence: z.array(z.string().min(1).max(300)).max(5).optional(),
  sessionId: z.string().min(1).max(128).optional(),
});

const leadDigestSchema = z.object({
  updatedAt: z.number(),
  needsYou: z.array(leadQuestionSchema).max(3),
  now: z.array(z.string().max(300)).max(8),
  news: z.array(z.string().max(300)).max(5),
  suggestions: z.array(z.string().max(300)).max(3),
  tasks: z.array(leadDigestTaskSchema).max(12).optional(),
});

const leadMetadataSchema = z.object({
  active: z.boolean(),
  at: z.number(),
  digest: leadDigestSchema.optional(),
  dismissedSuggestions: z.array(z.string().max(300)).max(50).optional(),
  approvedModels: z.array(z.string().min(1).max(200)).max(32).optional(),
});

const leadCarrierSchema = z.object({ pialo: z.object({ lead: leadMetadataSchema }).optional() });

type WireLeadQuestion = {
  question: string;
  options: string[];
  recommended?: string;
};

const wireQuestion = (question: z.infer<typeof leadQuestionSchema>): WireLeadQuestion => {
  const item: WireLeadQuestion = { question: question.question, options: [...question.options] };
  if (question.recommended !== undefined) item.recommended = question.recommended;
  return item;
};

import type { LeadCarrierRecord } from './metadata-store.js';

export const leadMetadataOf = (metadata: LeadCarrierRecord | null): SessionLeadMetadata | null => {
  const parsed = leadCarrierSchema.safeParse(metadata);
  const raw = parsed.success ? parsed.data.pialo?.lead : undefined;
  if (raw === undefined) return null;
  const lead: SessionLeadMetadata = { active: raw.active, at: raw.at };
  if (raw.digest !== undefined) {
    lead.digest = {
      updatedAt: raw.digest.updatedAt,
      needsYou: raw.digest.needsYou.map(wireQuestion),
      now: [...raw.digest.now],
      news: [...raw.digest.news],
      suggestions: [...raw.digest.suggestions],
    };
    if (raw.digest.tasks !== undefined) {
      lead.digest.tasks = raw.digest.tasks.map((task) => {
        const normalized: NonNullable<SessionLeadMetadata['digest']>['tasks'] extends Array<infer Item> | undefined ? Item : never = {
          title: task.title,
        };
        if (task.status !== undefined) normalized.status = task.status;
        if (task.dependsOn !== undefined) normalized.dependsOn = [...task.dependsOn];
        if (task.elapsedMs !== undefined) normalized.elapsedMs = task.elapsedMs;
        if (task.evidence !== undefined) normalized.evidence = [...task.evidence];
        if (task.sessionId !== undefined) normalized.sessionId = task.sessionId;
        return normalized;
      });
    }
  }
  if (raw.dismissedSuggestions !== undefined) lead.dismissedSuggestions = [...raw.dismissedSuggestions];
  if (raw.approvedModels !== undefined) lead.approvedModels = [...raw.approvedModels];
  return lead;
};

export type LeadPatch = { pialo: WireJson };

export const enableLeadPatch = (at: number): LeadPatch => ({ pialo: { lead: { active: true, at } } });

export const disableLeadPatch = (): LeadPatch => ({ pialo: { lead: { active: false } } });

export const digestPatch = (digest: SessionLeadMetadata['digest']): LeadPatch => {
  // SAFETY: tools.ts schema-checks the digest; the store serializes it as JSON.
  const wireDigest = (digest ?? null) as WireJson;
  return { pialo: { lead: { digest: wireDigest } } };
};

export const dismissedSuggestionsPatch = (dismissedSuggestions: string[]): LeadPatch => ({
  pialo: { lead: { dismissedSuggestions } },
});

export const approvedModelsPatch = (approvedModels: string[]): LeadPatch => ({
  pialo: { lead: { approvedModels } },
});
