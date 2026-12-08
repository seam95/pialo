import { PiHostError } from './errors.js';
import type { SubsessionDispatchRuntime } from './subsession-dispatch.js';
import {
  appendDetachedSessionLineage,
  hasAnySessionLineageHistory,
  readSessionLineage,
} from './session-lineage.js';
import type { SessionLineageChangedPush, WireJson } from '@pialo/contracts';

import type { SessionManager } from '@earendil-works/pi-coding-agent';

type LineageManager = Pick<SessionManager, 'getEntries' | 'appendCustomEntry'>;

export interface OperatorChildMetadataPort {
  mirrorOperatorChild: (childSessionId: string, parentSessionId: string, directory: string) => Promise<void>;
  clearOperatorChild: (sessionId: string, directory: string) => Promise<Record<string, WireJson>>;
  clearLeadMetadata?: ((sessionId: string, directory: string) => Promise<void>) | undefined;
}

export type OperatorChildMetadataPortOption = OperatorChildMetadataPort | null | undefined;

export interface SubsessionTakeOverDependencies {
  dispatch: Pick<SubsessionDispatchRuntime, 'releaseAndRemoveChild'>;
  managerOf: (sessionId: string) => LineageManager | null;
  metadata: OperatorChildMetadataPortOption;
  publishMetadataChanged: (sessionId: string, directory: string, metadata: Record<string, WireJson>) => void;
  publishLineageChanged?: ((payload: SessionLineageChangedPush) => void) | undefined;
}

export interface SubsessionTakeOverInput {
  sessionId: string;
  directory: string;
}

export interface SubsessionTakeOverResult {
  detached: true;
  parentSessionId: string | null;
}

export function createSubsessionTakeOver(dependencies: SubsessionTakeOverDependencies) {
  return async (input: SubsessionTakeOverInput): Promise<SubsessionTakeOverResult> => {
    const manager = dependencies.managerOf(input.sessionId);
    if (manager === null) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
    }
    const lineage = readSessionLineage(manager.getEntries());
    if (lineage === null) {
      if (hasAnySessionLineageHistory(manager)) return { detached: true, parentSessionId: null };
      throw new PiHostError('INVALID_PARAMS', 'Only a subsession can be taken over');
    }
    appendDetachedSessionLineage(manager, { reason: 'user_takeover', parentSessionId: lineage.parentSessionId });
    dependencies.publishLineageChanged?.({ sessionId: input.sessionId, directory: input.directory, lineage: null });
    if (dependencies.metadata != null) {
      const metadata = await dependencies.metadata.clearOperatorChild(input.sessionId, input.directory);
      dependencies.publishMetadataChanged(input.sessionId, input.directory, metadata);
    }
    await dependencies.dispatch.releaseAndRemoveChild(input.sessionId);
    return { detached: true, parentSessionId: lineage.parentSessionId };
  };
}
