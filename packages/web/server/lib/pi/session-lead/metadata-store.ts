import type { SessionLeadMetadata, WireJson } from '@pialo/contracts';

import type { createSessionMetadataStore } from '../../host-sessions/session-metadata-store.js';

export interface LeadCarrierRecord {
  pialo?: { lead?: SessionLeadMetadata };
}

type RealStore = Pick<ReturnType<typeof createSessionMetadataStore>, 'get' | 'setSessionMetadata'>;

export interface MetadataStore {
  get: (sessionId: string) => Promise<LeadCarrierRecord>;
  setSessionMetadata: (sessionId: string, patch: { pialo: WireJson }, options?: { directory?: string }) => Promise<{ metadata: LeadCarrierRecord }>;
}

export type { RealStore };
