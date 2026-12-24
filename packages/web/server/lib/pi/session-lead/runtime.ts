import { PiHostError } from '../errors.js';
import type { LeadBriefContent, LeadDigest, SessionLeadMetadata, SessionSummary } from '@pialo/contracts';
import type { SleepCompactionResult } from './sleep-compaction.js';

import { createLeadBriefStore, type LeadBriefStore } from './brief-store.js';
import type { LeadCarrierRecord, MetadataStore } from './metadata-store.js';
import type { LeadPatch } from './metadata.js';
import {
  approvedModelsPatch,
  disableLeadPatch,
  dismissedSuggestionsPatch,
  digestPatch,
  enableLeadPatch,
  leadMetadataOf,
} from './metadata.js';
import { createLeadHandOver } from './handover.js';
import { createSleepCompaction, type SleepCompactionRuntime } from './sleep-compaction.js';

const DISMISSED_MAX = 50;
const APPROVED_MODELS_MAX = 32;

export interface SessionLeadRuntimeDependencies {
  dataDir: string;
  metadataStore: MetadataStore | null;
  hasLineageHistory: (sessionId: string) => Promise<boolean> | boolean;
  summaryOf: (sessionId: string) => SessionSummary | null;
  isArchived?: ((sessionId: string) => Promise<boolean> | boolean) | undefined;
  activeChildrenOf: (sessionId: string) => Promise<string[]>;
  sameProject: (left: string, right: string) => boolean;
  withTreeLock: <T>(sessionId: string, operation: () => Promise<T> | T) => Promise<T>;
  appendManagedLineage: (childSessionId: string, leadSessionId: string) => Promise<void> | void;
  rollBackLineage: (childSessionId: string) => Promise<void> | void;
  registerDispatch: (childSessionId: string, leadSessionId: string) => void;
  releaseDispatch: (childSessionId: string) => Promise<void>;
  reloadSession: (sessionId: string) => Promise<void>;
  wakeLead: (leadSessionId: string, note: string) => Promise<void>;
  isBusy: (sessionId: string) => boolean;
  hasPendingDialog: (sessionId: string) => boolean;
  hasPendingInput?: ((sessionId: string) => Promise<boolean> | boolean) | undefined;
  lastTurnEndedAtOf: (sessionId: string) => number | null;
  contextTokensOf: (sessionId: string) => Promise<number | null>;
  contextWindowOf: (sessionId: string) => Promise<number | null>;
  modelFamilyOf: (sessionId: string) => string;
  cacheWarmingKeepsWarm: (sessionId: string) => Promise<boolean>;
  quiet: {
    isQuiet: (sessionId: string) => boolean;
    mark: (sessionId: string) => void;
    clear: (sessionId: string) => void;
  };
  compact: (sessionId: string) => Promise<void>;
  onCompactCancelled: (sessionId: string) => void;
  publishMetadataChanged: (sessionId: string, directory: string, metadata: LeadCarrierRecord) => void;
  directoryOf: (sessionId: string) => string;
  now?: (() => number) | undefined;
  schedule?: ((delayMs: number, fn: () => void) => void) | undefined;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface SessionLeadRuntime {
  briefStore: LeadBriefStore;
  setEnabled: (input: { sessionId: string; directory: string; enabled: boolean }) => Promise<{ active: boolean }>;
  handOverSession: (input: { sessionId: string; directory: string; leadSessionId: string }) => Promise<{ handedOver: true }>;
  dismissSuggestion: (input: { sessionId: string; suggestion: string }) => Promise<{ dismissed: true }>;
  readBrief: (input: { sessionId: string }) => Promise<LeadBriefContent>;
  readDismissedSuggestions: (sessionId: string) => Promise<string[]>;
  readApprovedModels: (sessionId: string) => Promise<string[]>;
  approveModel: (sessionId: string, modelRef: string) => Promise<string[]>;
  writeDigest: (input: { sessionId: string; digest: LeadDigest; filteredSuggestions: string[] }) => Promise<void>;
  writeDismissedSuggestions: (input: { sessionId: string; dismissed: string[] }) => Promise<void>;
  isActiveLead: (sessionId: string) => Promise<boolean>;
  handleBeforeCompact: (sessionId: string, preparation: { firstKeptEntryId: string }) => Promise<{ cancel?: true; compaction?: SleepCompactionResult }>;
  armSleepTimer: (sessionId: string) => void;
  cancelSleepTimer: (sessionId: string) => void;
  onTurnStarted: (sessionId: string) => void;
  resumeSleepTimers: (sessionIds: string[]) => void;
  isQuietCompaction: (sessionId: string) => boolean;
  sleep: SleepCompactionRuntime;
  stop: () => void;
}

const nowMs = (): number => Date.now();

export function createSessionLeadRuntime(dependencies: SessionLeadRuntimeDependencies): SessionLeadRuntime {
  const briefStore = createLeadBriefStore({ dataDir: dependencies.dataDir });

  const metadataPort = (() => {
    const store = dependencies.metadataStore;
    if (store === null) return null;
    return {
      mirrorOperatorChild: (childSessionId: string, parentSessionId: string, directory: string) => store.setSessionMetadata(
        childSessionId,
        { pialo: { kind: 'operator-child', parentID: parentSessionId } },
        { directory },
      ).then(() => undefined),
      clearOperatorChild: async (childSessionId: string, directory: string): Promise<void> => {
        await store.setSessionMetadata(childSessionId, { pialo: { kind: null, parentID: null } }, { directory });
      },
    };
  })();

  const handOverSession = createLeadHandOver({
    summaryOf: dependencies.summaryOf,
    isArchived: dependencies.isArchived,
    metadataLeadOf: (sessionId) => leadMetadataOfSync(sessionId),
    hasLineageHistory: dependencies.hasLineageHistory,
    activeChildrenOf: dependencies.activeChildrenOf,
    sameProject: dependencies.sameProject,
    withTreeLock: dependencies.withTreeLock,
    appendManagedLineage: dependencies.appendManagedLineage,
    rollBackLineage: dependencies.rollBackLineage,
    mirrorOperatorChild: (childSessionId, leadSessionId, directory) => metadataPort?.mirrorOperatorChild(childSessionId, leadSessionId, directory) ?? Promise.resolve(),
    clearOperatorChild: async (childSessionId, directory) => { await metadataPort?.clearOperatorChild(childSessionId, directory); },
    registerDispatch: dependencies.registerDispatch,
    releaseDispatch: dependencies.releaseDispatch,
    reloadSession: dependencies.reloadSession,
    wakeLead: dependencies.wakeLead,
    isBusy: dependencies.isBusy,
  });

  const sleep = createSleepCompaction({
    dataDir: dependencies.dataDir,
    briefStore,
    now: dependencies.now ?? nowMs,
    schedule: dependencies.schedule ?? ((delayMs, fn) => { const timer = setTimeout(fn, delayMs); timer.unref?.(); }),
    isQuietCompaction: dependencies.quiet.isQuiet,
    markQuiet: dependencies.quiet.mark,
    clearQuiet: dependencies.quiet.clear,
    compact: dependencies.compact,
    onCompactCancelled: dependencies.onCompactCancelled,
    syncEntrySnapshot: (sessionId) => briefStore.syncEntrySnapshot(sessionId),
    isActiveLead: (sessionId) => isActiveLead(sessionId),
    isBusy: dependencies.isBusy,
    lastTurnEndedAtOf: dependencies.lastTurnEndedAtOf,
    contextTokensOf: dependencies.contextTokensOf,
    contextWindowOf: dependencies.contextWindowOf,
    modelFamilyOf: dependencies.modelFamilyOf,
    cacheWarmingKeepsWarm: dependencies.cacheWarmingKeepsWarm,
    hasPendingDialog: dependencies.hasPendingDialog,
    hasPendingInput: dependencies.hasPendingInput,
  });

  function leadMetadataOfSync(sessionId: string): { active?: boolean } | undefined {
    return leadCache.get(sessionId);
  }

  const leadCache = new Map<string, { active?: boolean } | undefined>();
  const approveChains = new Map<string, Promise<unknown>>();
  const refreshLeadCache = async (sessionId: string): Promise<SessionLeadMetadata | null> => {
    if (dependencies.metadataStore === null) return null;
    const stored = await dependencies.metadataStore.get(sessionId);
    const lead = leadMetadataOf(stored);
    leadCache.set(sessionId, lead === null ? undefined : { active: lead.active });
    return lead;
  };

  const isActiveLead = async (sessionId: string): Promise<boolean> => {
    const lead = await refreshLeadCache(sessionId);
    if (lead?.active !== true) return false;
    if (dependencies.summaryOf(sessionId)?.archivedAt !== undefined) return false;
    if (dependencies.isArchived && await dependencies.isArchived(sessionId)) return false;
    return true;
  };

  const writeLeadPatch = async (sessionId: string, patch: LeadPatch): Promise<LeadCarrierRecord> => {
    if (dependencies.metadataStore === null) throw new PiHostError('SESSION_NOT_FOUND', 'Session metadata is unavailable');
    const stored = await dependencies.metadataStore.setSessionMetadata(sessionId, patch);
    return stored.metadata;
  };

  return {
    briefStore,
    setEnabled: async ({ sessionId, directory, enabled }) => {
      if (enabled && await dependencies.hasLineageHistory(sessionId)) {
        throw new PiHostError('INVALID_PARAMS', 'A subsession cannot be a Lead.');
      }
      const metadata = await writeLeadPatch(sessionId, enabled ? enableLeadPatch(Date.now()) : disableLeadPatch());
      dependencies.publishMetadataChanged(sessionId, directory, metadata);
      if (enabled) sleep.armSleepTimer(sessionId);
      else sleep.cancelSleepTimer(sessionId);
      leadCache.set(sessionId, { active: enabled });
      return { active: enabled };
    },
    handOverSession,
    dismissSuggestion: async ({ sessionId, suggestion }) => {
      const lead = await refreshLeadCache(sessionId);
      const dismissed = new Set(lead?.dismissedSuggestions ?? []);
      dismissed.add(suggestion);
      const list = [...dismissed].slice(-DISMISSED_MAX);
      const metadata = await writeLeadPatch(sessionId, dismissedSuggestionsPatch(list));
      dependencies.publishMetadataChanged(sessionId, dependencies.directoryOf(sessionId), metadata);
      return { dismissed: true };
    },
    readBrief: async ({ sessionId }) => {
      const brief = await briefStore.read(sessionId);
      if (brief === null) return { text: '', chars: 0, strands: [] };
      return { text: brief.text, chars: brief.chars, strands: briefStoreStrands(brief.text) };
    },
    readDismissedSuggestions: async (sessionId) => (await refreshLeadCache(sessionId))?.dismissedSuggestions ?? [],
    readApprovedModels: async (sessionId) => (await refreshLeadCache(sessionId))?.approvedModels ?? [],
    approveModel: async (sessionId, modelRef) => {
      const previous = approveChains.get(sessionId) ?? Promise.resolve();
      const next = previous.catch(() => undefined).then(async () => {
        const lead = await refreshLeadCache(sessionId);
        const approved = new Set(lead?.approvedModels ?? []);
        approved.add(modelRef);
        const list = [...approved].slice(-APPROVED_MODELS_MAX);
        const metadata = await writeLeadPatch(sessionId, approvedModelsPatch(list));
        dependencies.publishMetadataChanged(sessionId, dependencies.directoryOf(sessionId), metadata);
        return list;
      });
      approveChains.set(sessionId, next);
      try {
        return await next;
      } finally {
        if (approveChains.get(sessionId) === next) approveChains.delete(sessionId);
      }
    },
    writeDigest: async ({ sessionId, digest, filteredSuggestions }) => {
      const metadata = await writeLeadPatch(sessionId, digestPatch(digest));
      dependencies.publishMetadataChanged(sessionId, dependencies.directoryOf(sessionId), metadata);
      void filteredSuggestions;
    },
    writeDismissedSuggestions: async ({ sessionId, dismissed }) => {
      const metadata = await writeLeadPatch(sessionId, dismissedSuggestionsPatch(dismissed));
      dependencies.publishMetadataChanged(sessionId, dependencies.directoryOf(sessionId), metadata);
    },
    isActiveLead,
    handleBeforeCompact: (sessionId, preparation) => sleep.handleBeforeCompact(sessionId, preparation),
    armSleepTimer: (sessionId) => sleep.armSleepTimer(sessionId),
    cancelSleepTimer: (sessionId) => sleep.cancelSleepTimer(sessionId),
    onTurnStarted: (sessionId) => sleep.onTurnStarted(sessionId),
    resumeSleepTimers: (sessionIds) => sleep.resumeSleepTimers(sessionIds),
    isQuietCompaction: (sessionId) => dependencies.quiet.isQuiet(sessionId),
    sleep,
    stop: () => sleep.stop(),
  };
}

function briefStoreStrands(text: string): string[] {
  const marker = '<!-- pialo:strands -->';
  const index = text.indexOf(marker);
  if (index < 0) return [];
  const strands: string[] = [];
  for (const line of text.slice(index + marker.length).split('\n')) {
    const match = /^### (\S+)\s*$/.exec(line);
    if (match !== null) strands.push(match[1] ?? '');
  }
  return strands;
}

