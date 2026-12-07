import type { WireBackgroundCommand, WireSubagentSummary } from '@pialo/contracts';

import { isRecord } from '../shared/object-guards.js';

export interface OwnWorkProbeResult {
  running: string[];
  waitsOnAnswer: boolean;
}

export interface OwnWorkProbeSources {
  backgroundSnapshot: (sessionId: string) => readonly WireBackgroundCommand[];
  subagentList: (sessionId: string) => Promise<readonly WireSubagentSummary[]>;
}

const COMMAND_PREVIEW_CHARS = 120;

export function createOwnWorkProbe(sources: OwnWorkProbeSources): (childSessionId: string) => Promise<OwnWorkProbeResult | null> {
  return async (childSessionId) => {
    const running: string[] = [];
    for (const command of await sources.backgroundSnapshot(childSessionId)) {
      if (command.status !== 'running') continue;
      const seconds = Math.max(1, Math.round((Date.now() - command.startedAt) / 1000));
      running.push(`${command.command.slice(0, COMMAND_PREVIEW_CHARS)} (${seconds}s)`);
    }
    for (const subagent of await sources.subagentList(childSessionId)) {
      if (subagent.status === 'running' || subagent.status === 'queued') {
        running.push(`hidden subagent ${subagent.name ?? subagent.childSessionId}`);
      }
    }
    return { running, waitsOnAnswer: false };
  };
}

export function parentBranchHasDeliveryId(branch: Iterable<unknown>, deliveryId: string): boolean {
  for (const item of branch) {
    if (!isRecord(item)) continue;
    // SAFETY: Pi persists custom-message branch entries with these two optional fields.
    const entry = item as { type?: unknown; customType?: unknown; details?: unknown };
    if (entry.type !== 'custom_message' || entry.customType !== 'subsession-report') continue;
    // SAFETY: the delivery details carry the id the dispatch store persisted before sending.
    const details = entry.details as { deliveryId?: unknown } | undefined;
    if (details?.deliveryId === deliveryId) return true;
  }
  return false;
}
