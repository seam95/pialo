import { z } from 'zod';

import type { SessionLeadMetadata, WireJson } from '@pialo/contracts';

const leadQuestionSchema = z.object({
  question: z.string().min(1).max(400),
  options: z.array(z.string().min(1).max(200)).max(4),
  recommended: z.string().min(1).max(200).optional(),
});

const leadDigestSchema = z.object({
  updatedAt: z.number(),
  needsYou: z.array(leadQuestionSchema).max(3),
  now: z.array(z.string().max(300)).max(8),
  news: z.array(z.string().max(300)).max(5),
  suggestions: z.array(z.string().max(300)).max(3),
});

const leadMetadataSchema = z.object({
  active: z.boolean(),
  at: z.number(),
  digest: leadDigestSchema.optional(),
  dismissedSuggestions: z.array(z.string().max(300)).max(50).optional(),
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

export const leadMetadataOf = (metadata: WireJson): SessionLeadMetadata | null => {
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
  }
  if (raw.dismissedSuggestions !== undefined) lead.dismissedSuggestions = [...raw.dismissedSuggestions];
  return lead;
};

export const enableLeadPatch = (at: number): WireJson => ({ pialo: { lead: { active: true, at } } });

export const disableLeadPatch = (): WireJson => ({ pialo: { lead: { active: false } } });

export const digestPatch = (digest: SessionLeadMetadata['digest']): WireJson => {
  // SAFETY: tools.ts schema-checks the digest and the metadata store serializes it as JSON.
  const wireDigest = (digest ?? null) as WireJson;
  return { pialo: { lead: { digest: wireDigest } } };
};

export const dismissedSuggestionsPatch = (dismissedSuggestions: string[]): WireJson => ({
  pialo: { lead: { dismissedSuggestions } },
});
