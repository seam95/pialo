import { z } from 'zod';
import { isString } from './inputs.js';
import type { JsonValue, StoredSessionMetadata } from './contracts.js';

export const buildSessionDeepLinkUrl = (sessionId: string | undefined, messageId?: string | undefined) => {
  if (!sessionId) return '/';
  const session = `/?session=${encodeURIComponent(sessionId)}`;
  return messageId ? `${session}&message=${encodeURIComponent(messageId)}` : session;
};

type TargetMetadata = StoredSessionMetadata | JsonValue | undefined;

const btwSessionSchema = z.object({ pialo: z.object({ kind: z.literal('btw'), originalSessionID: z.string().min(1) }) });

export const resolveReplyTarget = async (
  rawMessageId: string | undefined,
  readMetadata: (() => Promise<TargetMetadata>) | null,
): Promise<string | undefined> => {
  const messageId = isString(rawMessageId) ? rawMessageId.trim() : '';
  if (!messageId || !readMetadata) return undefined;
  const metadata = await readMetadata().catch(() => null);
  return metadata != null && !btwSessionSchema.safeParse(metadata).success ? messageId : undefined;
};
