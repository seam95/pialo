import type { SessionStats, SessionSummary, TranscriptMessage } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { ImageStore } from './image-store.js';
import { paginateTranscript, sessionSummaryOf, type SessionDisk } from './session-disk.js';
import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import { sumReportedReasoningTokens } from './session-usage.js';

export interface SessionReaderDependencies {
  lifecycle: SessionLifecycle;
  disk: SessionDisk;
  images: ImageStore;
  attaching: ReadonlyMap<string, Promise<void>>;
  resolveDirectory: (sessionId: string) => Promise<string | null>;
  remember?: (sessionId: string, directory: string, filePath?: string) => void;
  touch?: (entry: PiSessionEntry) => void;
}

export interface SessionReader {
  getMessages: (input: {
    directory: string;
    sessionId: string;
    beforeEntryId?: string;
    limit?: number;
    maxBytes?: number;
  }) => Promise<{
    summary: SessionSummary;
    messages: TranscriptMessage[];
    hasMore: boolean;
    oldestEntryId: string | null;
  }>;
  getStats: (sessionId: string, directory?: string) => Promise<{ stats: SessionStats }>;
}

type ColdSessionData = Awaited<ReturnType<SessionDisk['readColdSession']>>;

type ReadTarget = { entry: PiSessionEntry; cold?: undefined } | { entry?: undefined; cold: NonNullable<ColdSessionData> };

export function createSessionReader(dependencies: SessionReaderDependencies): SessionReader {
  const { lifecycle, disk, images } = dependencies;

  const targetOf = async (sessionId: string, directory: string | undefined): Promise<ReadTarget | null> => {
    if (lifecycle.tearingDownEntries.has(sessionId)) {
      throw new PiHostError('SESSION_BUSY', 'Session teardown is still in progress');
    }
    await dependencies.attaching.get(sessionId)?.catch(() => undefined);
    const live = lifecycle.get(sessionId);
    if (live) {
      if (directory !== undefined && live.directory !== directory) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      }
      dependencies.touch?.(live);
      return { entry: live };
    }
    const resolved = directory ?? await dependencies.resolveDirectory(sessionId);
    if (resolved === null) return null;
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId) !== null) return null;
    const located = disk.locateColdTranscriptFileSync(sessionId, resolved);
    if (located !== null) dependencies.remember?.(sessionId, resolved, located);
    const cold = await disk.readColdSession(sessionId, resolved);
    return cold ? { cold } : null;
  };

  const requireTarget = async (sessionId: string, directory: string | undefined): Promise<ReadTarget> => {
    const target = await targetOf(sessionId, directory);
    if (!target) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    return target;
  };

  return {
    getMessages: async (input) => {
      const target = await requireTarget(input.sessionId, await disk.normalizeDirectory(input.directory));
      if (target.cold) {
        const page = paginateTranscript(images.project(target.cold.transcript, input.sessionId), input);
        return {
          summary: await disk.presentSummary(target.cold.summary),
          messages: page.messages,
          hasMore: page.hasMore,
          oldestEntryId: page.oldestEntryId,
        };
      }
      const projected = images.project(disk.transcriptOf(target.entry.session.sessionManager), input.sessionId);
      const page = paginateTranscript(projected, input);
      return {
        summary: await disk.presentSummary(sessionSummaryOf(target.entry)),
        messages: page.messages,
        hasMore: page.hasMore,
        oldestEntryId: page.oldestEntryId,
      };
    },
    getStats: async (sessionId, directory) => {
      const target = await requireTarget(sessionId, directory === undefined ? undefined : await disk.normalizeDirectory(directory));
      if (target.cold) {
        const stats = await disk.readColdStats(sessionId, target.cold.summary.directory);
        if (!stats) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
        return { stats };
      }
      const stats = target.entry.session.getSessionStats();
      const reasoning = sumReportedReasoningTokens(target.entry.session);
      const tokens: SessionStats['tokens'] = { ...stats.tokens };
      if (reasoning !== undefined) tokens.reasoning = reasoning;
      const projected: SessionStats = {
        sessionId: stats.sessionId,
        totalMessages: stats.totalMessages,
        tokens,
        cost: stats.cost,
      };
      if (stats.contextUsage !== undefined) projected.contextUsage = stats.contextUsage;
      return { stats: projected };
    },
  };
}
