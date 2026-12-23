import { z } from 'zod';

import type { LeadDigest } from '@pialo/contracts';
import type { Metadata, Session } from '@/lib/pi/model';

const leadDigestTaskSchema = z.object({
  title: z.string(),
  status: z.enum(['active', 'waiting', 'blocked', 'done', 'failed']).optional(),
  dependsOn: z.array(z.string()).optional(),
  elapsedMs: z.number().optional(),
  evidence: z.array(z.string()).optional(),
  sessionId: z.string().optional(),
});

const leadDigestSchema = z.object({
  updatedAt: z.number(),
  needsYou: z.array(z.object({
    question: z.string(),
    options: z.array(z.string()),
    recommended: z.string().optional(),
  })),
  now: z.array(z.string()),
  news: z.array(z.string()),
  suggestions: z.array(z.string()),
  tasks: z.array(leadDigestTaskSchema).optional(),
});

const leadMetadataSchema = z.object({
  active: z.boolean(),
  at: z.number(),
  digest: leadDigestSchema.optional(),
  dismissedSuggestions: z.array(z.string()).optional(),
  approvedModels: z.array(z.string()).optional(),
});

const leadCarrierSchema = z.object({ pialo: z.object({ lead: leadMetadataSchema }).optional() });

export type LeadMetadata = z.infer<typeof leadMetadataSchema>;

export const leadMetadataOf = (metadata: Metadata | undefined): LeadMetadata | null => {
  const parsed = leadCarrierSchema.safeParse(metadata);
  return parsed.success ? parsed.data.pialo?.lead ?? null : null;
};

export const isActiveLeadSession = (session: Pick<Session, 'metadata' | 'parentID'> | undefined | null): boolean => {
  if (session === undefined || session === null) return false;
  if (session.parentID !== undefined) return false;
  return leadMetadataOf(session.metadata)?.active === true;
};

export const getLeadDigest = (metadata: Metadata | undefined): LeadDigest | null => (
  leadMetadataOf(metadata)?.digest ?? null
);
