import type { SessionSummary } from '@pialo/contracts';

import { createSessionLeadRuntime, type SessionLeadRuntime } from './runtime.js';
import type { LeadCarrierRecord, MetadataStore } from './metadata-store.js';

export interface AttachSessionLeadDependencies {
  dataDir: string;
  metadataStore: MetadataStore | null;
  lineageOf: (sessionId: string) => { kind: string; parentSessionId: string; ownership?: string } | null;
  hasLineageHistory: (sessionId: string) => boolean;
  summaryOf: (sessionId: string) => SessionSummary | null;
  activeChildrenOf: (sessionId: string) => Promise<string[]>;
  sameProject: (left: string, right: string) => boolean;
  withTreeLock: <T>(sessionId: string, operation: () => Promise<T> | T) => Promise<T>;
  appendManagedLineage: (childSessionId: string, leadSessionId: string) => void;
  rollBackLineage: (childSessionId: string) => void;
  registerDispatch: (childSessionId: string, leadSessionId: string) => void;
  releaseDispatch: (childSessionId: string) => Promise<void>;
  reloadSession: (sessionId: string) => Promise<void>;
  wakeLead: (leadSessionId: string, note: string) => Promise<void>;
  isBusy: (sessionId: string) => boolean;
  hasPendingDialog: (sessionId: string) => boolean;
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
}

export function attachSessionLead(dependencies: AttachSessionLeadDependencies): SessionLeadRuntime {
  return createSessionLeadRuntime({
    dataDir: dependencies.dataDir,
    metadataStore: dependencies.metadataStore,
    lineageOf: dependencies.lineageOf,
    hasLineageHistory: dependencies.hasLineageHistory,
    summaryOf: dependencies.summaryOf,
    activeChildrenOf: dependencies.activeChildrenOf,
    sameProject: dependencies.sameProject,
    withTreeLock: dependencies.withTreeLock,
    appendManagedLineage: dependencies.appendManagedLineage,
    rollBackLineage: dependencies.rollBackLineage,
    registerDispatch: dependencies.registerDispatch,
    releaseDispatch: dependencies.releaseDispatch,
    reloadSession: dependencies.reloadSession,
    wakeLead: dependencies.wakeLead,
    isBusy: dependencies.isBusy,
    hasPendingDialog: dependencies.hasPendingDialog,
    lastTurnEndedAtOf: dependencies.lastTurnEndedAtOf,
    contextTokensOf: dependencies.contextTokensOf,
    contextWindowOf: dependencies.contextWindowOf,
    modelFamilyOf: dependencies.modelFamilyOf,
    cacheWarmingKeepsWarm: dependencies.cacheWarmingKeepsWarm,
    quiet: dependencies.quiet,
    compact: dependencies.compact,
    onCompactCancelled: dependencies.onCompactCancelled,
    publishMetadataChanged: dependencies.publishMetadataChanged,
    directoryOf: dependencies.directoryOf,
    now: dependencies.now,
    schedule: dependencies.schedule,
  });
}
