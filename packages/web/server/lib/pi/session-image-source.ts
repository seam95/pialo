import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { SessionManager } from '@earendil-works/pi-coding-agent';

import { findImageBlock, isImageBlock, type ImageBlock, type ImageSource, type ImageSourceLookup } from './image-store.js';
import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import type { SubagentImageFallback } from './subagent-image-fallback.js';

const HASH = /^[0-9a-f]{64}$/;

export type ColdTranscriptLocator = (sessionId: string) => string | null;

function imageBlocksOf(message: AgentMessage): ImageBlock[] {
  const content: unknown = 'content' in message ? message.content : undefined;
  if (!Array.isArray(content)) return [];
  return content.filter(isImageBlock);
}

export const createSessionImageSource = (
  lifecycle: SessionLifecycle,
  subagentImageFallback?: SubagentImageFallback,
  locateColdTranscript?: ColdTranscriptLocator,
): ImageSource => {
  const unavailable = (sessionId: string): boolean => lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId) !== null;

  const liveLookup = (entry: PiSessionEntry, hash: string): ImageSourceLookup => {
    const messages: AgentMessage[] = [
      ...entry.session.messages,
      ...entry.session.sessionManager.getEntries().flatMap((candidate) => (candidate.type === 'message' ? [candidate.message] : [])),
    ];
    for (const message of messages) {
      const found = findImageBlock(imageBlocksOf(message), hash);
      if (found) return { found };
    }
    return { found: null };
  };

  const coldLookup = (sessionId: string, hash: string): ImageSourceLookup => {
    const filePath = locateColdTranscript?.(sessionId);
    if (!filePath) return { found: null };
    let manager: SessionManager;
    try {
      manager = SessionManager.open(filePath);
    } catch {
      return { found: null };
    }
    if (manager.getSessionId() !== sessionId) return { found: null };
    const discovered = manager.getEntries().flatMap((entry) => (entry.type === 'message' ? imageBlocksOf(entry.message) : []));
    return { found: findImageBlock(discovered, hash), discovered };
  };

  const lookup = (sessionId: string, hash: string): ImageSourceLookup => {
    if (!HASH.test(hash)) return { found: null };
    const entry = lifecycle.get(sessionId);
    if (entry) return liveLookup(entry, hash);
    return coldLookup(sessionId, hash);
  };

  return {
    isServable: (sessionId) => !unavailable(sessionId)
      && (lifecycle.get(sessionId) !== undefined || locateColdTranscript?.(sessionId) != null),
    find: (sessionId, hash) => lookup(sessionId, hash).found ?? subagentImageFallback?.find(sessionId, hash) ?? null,
    findAll: (sessionId, hash) => {
      const result = lookup(sessionId, hash);
      if (result.found || !HASH.test(hash)) return result;
      const fallback = subagentImageFallback?.find(sessionId, hash);
      return fallback ? { ...result, found: fallback } : result;
    },
  };
};
