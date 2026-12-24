import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { type ExtensionAPI, type InlineExtension } from '@earendil-works/pi-coding-agent';
import type {
  AgentSettlement,
  SessionLineage,
  SessionLineageChangedPush,
  SessionSummary,
  SubsessionNewTaskPrompt,
  SubsessionProposal,
  SubsessionQueuedNotesSnapshot,
  TranscriptMessage,
  WireBackgroundCommand,
  WireJson,
  WireSubagentSummary,
} from '@pialo/contracts';

import { createSubsessionsExtension, startingSessionsPrompt, subsessionSystemPrompt, type SubsessionTurnContext } from './extensions/subsessions.js';
import { resolveDelegationConfig } from './delegation-config.js';
import type { CreateSubsessionInput, DelegationOperations, SubsessionModelConfig } from './delegation-operations.js';
import type { ToolResponseMailbox, ToolResponseRegistry } from './tool-responses.js';
import type { WebUiSessionContext } from './web-ui-context.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import { lineageOfManager } from './session-lineage.js';
import { displayTranscriptOf } from './session-disk.js';
import { isNumber } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { SubagentParent } from './subagents-tools.js';
import { registerSubsessionTools, MAX_WAKE_TURN_STARTS, type WakeTurnStartCheck } from './subsessions-tools.js';
import { registerFamilySessionTools } from './subsessions-family-tools.js';
import { createSubsessionProposalStore } from './subsession-proposals.js';
import { formatProposalStartedNote, formatHandOffTask } from './subsession-messages.js';
import type { OfferShellResult } from './delegation-operations.js';
import { subsessionCompletedStatusOf, subsessionEndingOf } from './subsession-notes-format.js';
import {
  createSubsessionRoster,
  formatFamilyRoster,
  injectRosterAndNotesInContext,
  isBtwKind,
  readLiveContextUsage,
  type LinkedRosterSnapshot,
  type StagedContextReplay,
} from './subsession-roster.js';
import type { SessionSearchOptions, SessionSearchResult } from './subsession-handback.js';
import { createSessionManagementOps } from './session-management-ops.js';
import { createSubsessionCaps } from './subsession-caps.js';
import { assembleSubsessionTakeOver, type OperatorChildMetadataPortOption } from './subsession-takeover.js';
import { createSubsessionDetacher, formatParentDeletedNote, sendParentDeletedNotice, type DetachSubsessionInput, type DetachSubsessionReason } from './subsession-detach.js';
export { createSubsessionDetacher, formatParentDeletedNote, type DetachSubsessionInput, type DetachSubsessionReason };
import type { BoundedSettleResult } from './bounded-settle.js';
import { createManagedStartGate } from './subsession-start-gate.js';
import { withSessionTreeLock } from './session-deletion-batches.js';
import { createSessionWakeBudget, type SessionWakeBudget } from './session-wake-budget.js';
import { createSubsessionWatchdog, type WatchdogChildSnapshot } from './subsession-watchdog.js';
import { createSubsessionDispatchRuntime, type DispatchOwnership } from './subsession-dispatch.js';
import type { ActiveToolSnapshot } from './session-activity.js';

export interface SubsessionsSessionEntry {
  session: import('@earendil-works/pi-coding-agent').AgentSession;
  directory: string;
  disposed: boolean;
  lastSettlement: AgentSettlement | null;
  activeTurnOrigin?: 'user' | 'agent' | undefined;
  userInterjections?: string[] | undefined;
  awaitingSettlement?: boolean | undefined;
  runId?: string | null | undefined;
  turnStartedAt?: number | null | undefined;
  lastActivityAt?: number | undefined;
  activeTools?: ReadonlyMap<string, ActiveToolSnapshot> | undefined;
  toolCallsThisTurn?: number | undefined;
  heldInputs?: unknown;
  manualCompactionInProgress?: boolean | undefined;
  piCompactionInProgress?: boolean | undefined;
  treeNavigationInProgress?: boolean | undefined;
  delegationTransition?: unknown;
  webUi: Pick<WebUiSessionContext, 'pending'>;
  toolResponses: Pick<ToolResponseMailbox, 'hasPending'> & Partial<Pick<ToolResponseMailbox, 'pendingToolCallId'>>;
}

export interface SubsessionsDependencies {
  dataDir: string;
  trust: ProjectTrustRuntime;
  operations: DelegationOperations;
  getSessionEntry: (sessionId: string) => SubsessionsSessionEntry | undefined;
  getParent: (sessionId: string) => SubagentParent | undefined;
  toolResponses: Pick<ToolResponseRegistry, 'forSession'>;
  isSubsession: (sessionId: string) => boolean;
  isDeletionFrozen: (sessionId: string) => boolean;
  isSessionRemoved: (sessionId: string) => boolean;
  listSessions: () => Promise<SessionSummary[]>;
  listLiveEntries: () => Iterable<SubsessionsSessionEntry>;
  loadDefinitions: (directory: string) => Promise<import('@pialo/contracts').AgentDefinitionsSnapshot>;
  createSubsession: (input: CreateSubsessionInput) => Promise<SessionSummary>;
  promoteSubagent: (input: { ownerSessionId: string; ownerDirectory: string; childSessionId: string; allowCreate?: boolean | undefined }) => Promise<SessionSummary>;
  sendHostReport: (
    sessionId: string,
    content: string,
    options: { details: WireJson; deliverAs?: 'followUp' | 'steer' | undefined; wakeIfIdle?: boolean | undefined },
  ) => Promise<void>;
  parentBranchHasDelivery: (parentSessionId: string, deliveryId: string) => Promise<boolean>;
  ownWorkProbe?: ((childSessionId: string) => Promise<{ running: string[]; waitsOnAnswer: boolean } | null>) | undefined;
  isLeadSession?: ((sessionId: string) => boolean) | undefined;
  parentLineageOf?: ((parentSessionId: string) => SessionLineage | null) | undefined;
  publishMetadataChanged?: ((sessionId: string, directory: string, metadata: Record<string, WireJson>) => void) | undefined;
  metadata?: OperatorChildMetadataPortOption;
  coldManagerOf?: ((sessionId: string) => Promise<import('@earendil-works/pi-coding-agent').SessionManager | null>) | undefined;
  watchdogActivity?: ((sessionId: string) => {
    streaming: boolean;
    waitingOnUser: boolean;
    turnStartedAt: number | null;
    lastActivityAt: number;
    activeTools: Array<{ name: string; preview: string; startedAt: number }>;
  } | undefined) | undefined;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  readMessages: (input: {
    directory: string;
    sessionId: string;
    beforeEntryId?: string | undefined;
    limit?: number | undefined;
    maxBytes?: number | undefined;
    strictCursor?: boolean | undefined;
  }) => Promise<{
    messages: TranscriptMessage[];
    hasMore?: boolean | undefined;
    oldestEntryId?: string | null | undefined;
  }>;
  searchSessions?: ((input: SessionSearchOptions) => Promise<SessionSearchResult>) | undefined;
  isToolSearchEnabled?: (() => boolean) | undefined;
  isSubsessionWaitsEnabled?: (() => Promise<boolean>) | undefined;
  isLeadImmediateWake?: (() => Promise<boolean> | boolean) | undefined;
  beforeManagedStart?: ((input: { parentSessionId: string; toolCallId: string; title: string; modelRef: string; signal?: AbortSignal | undefined }) => Promise<void>) | undefined;
  budget?: SessionWakeBudget | undefined;
  onArchivedSessions?: ((ids: readonly string[]) => Promise<void>) | undefined;
  sendToSession: (sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>;
  steerSession?: ((sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>) | undefined;
  abortSession?: ((sessionId: string) => Promise<void>) | undefined;
  stopSubagents?: ((sessionId: string) => Promise<void>) | undefined;
  backgroundSnapshot?: ((sessionId: string) => readonly WireBackgroundCommand[]) | undefined;
  disposeBackground?: ((sessionId: string) => Promise<BoundedSettleResult>) | undefined;
  archiveSessions?: ((ids: readonly string[]) => Promise<{ failedIds: string[] }>) | undefined;
  cancelSessionWaits?: ((sessionId: string) => Promise<void>) | undefined;
  activeWaitsOf?: ((sessionId: string) => number) | undefined;
  subagentList?: ((sessionId: string) => Promise<readonly WireSubagentSummary[]>) | undefined;
  sendHostNote?: ((sessionId: string, content: string, options?: { customType?: string; persistWhenIdle?: boolean }) => Promise<void>) | undefined;
  reloadSession?: ((sessionId: string) => Promise<void>) | undefined;
  publishProposals?: ((parentSessionId: string, proposals: SubsessionProposal[]) => void) | undefined;
  publishQueuedNotes?: ((snapshot: SubsessionQueuedNotesSnapshot) => void) | undefined;
  publishLineageChanged?: ((payload: SessionLineageChangedPush) => void) | undefined;
  getSubsessionNewTaskPrompt?: () => Promise<SubsessionNewTaskPrompt>;
  readSessionMetadata?: ((sessionId: string) => Promise<Record<string, WireJson>>) | undefined;
  isSessionInPlanMode?: ((sessionId: string) => boolean) | undefined;
}

export interface SubsessionsRuntime {
  registerTools: (pi: ExtensionAPI, sessionId: string, directory: string, turnContext?: SubsessionTurnContext) => void;
  start: () => void;
  stop: () => void;
  onSessionSettled: (sessionId: string) => Promise<void>;
  onSessionDisposed: (sessionId: string, entry?: SubsessionsSessionEntry) => Promise<void>;
  onShutdown: () => Promise<void>;
  onSessionNeedsInputChanged: (sessionId: string) => void;
  onUserMessageStarted: (sessionId: string, origin: 'user' | 'agent') => void;
  injectContext: (sessionId: string, messages: readonly AgentMessage[]) => Promise<{ messages: AgentMessage[]; noteIds: string[] }>;
  isAutoWakeTurn: (sessionId: string) => boolean;
  promoteSubagent: (input: { ownerSessionId: string; ownerDirectory: string; childSessionId: string; allowCreate?: boolean | undefined }) => Promise<SessionSummary>;
  handOffSession: (input: {
    parentSessionId: string;
    toolCallId: string;
    directory: string;
    title: string;
    remainingPlan: string;
    config: SubsessionModelConfig;
  }) => Promise<SessionSummary>;
  detachSubsession: (input: DetachSubsessionInput) => Promise<void>;
  takeOverSubsession: (input: { sessionId: string; directory: string }) => Promise<{ detached: true; parentSessionId: string | null }>;
  registerManagedChild: (input: { parentSessionId: string; childSessionId: string }) => void;
  releaseManagedChild: (childSessionId: string) => Promise<void>;
  notifyParentDeleted: (input: {
    sessionId: string;
    directory: string;
    parentTitle: string;
    parentSessionId: string;
  }) => Promise<void>;
  newTaskPrompt: () => Promise<SubsessionNewTaskPrompt>;
  listProposals: (parentSessionId: string) => Promise<SubsessionProposal[]>;
  listQueuedNotes: (parentSessionId: string) => Promise<SubsessionQueuedNotesSnapshot>;
  hasPendingDeliveryForParent: (parentSessionId: string) => boolean;
  resumeWake: (parentSessionId: string) => Promise<SubsessionQueuedNotesSnapshot>;
  startProposal: (input: { parentSessionId: string; proposalId: string; wakeWhenDone?: boolean | undefined; notifyParent?: boolean | undefined }) => Promise<SessionSummary>;
  dismissProposal: (input: { parentSessionId: string; proposalId: string }) => Promise<SubsessionProposal>;
  createOfferShell: (input: { parentSessionId: string; toolCallId: string; proposalId: string; directory: string; title: string; wakeWhenDone?: boolean | undefined }) => Promise<OfferShellResult>;
  fulfillOfferBrief: (input: { parentSessionId: string; toolCallId: string; proposalId: string; prompt: string; background?: string | undefined; context?: 'fresh' | 'fork' | undefined }) => Promise<SessionSummary>;
  offerDecision: (input: { parentSessionId: string; turnId: string }) => Promise<'new_session' | 'here' | 'muted' | 'ask'>;
  muteOffers: (parentSessionId: string) => void;
  onSessionDeleted: (sessionId: string) => Promise<void>;
  briefOwedOf: (sessionId: string) => boolean;
  pendingTaskOf: (sessionId: string) => string | undefined;
  clearPendingTask: (sessionId: string) => void;
  dispose: () => void;
  extension: (sessionId: string, directory: string, lineage: SessionLineage | null) => InlineExtension;
  buildFamilySnapshot: (callerSessionId: string) => Promise<LinkedRosterSnapshot | null>;
  ownershipOf: (sessionId: string) => 'managed' | 'collaborative' | undefined;
}

const noteExcerptOf = (manager: import('@earendil-works/pi-coding-agent').SessionManager): string => {
  const messages = displayTranscriptOf(manager);
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');
  if (!lastAssistant || lastAssistant.role !== 'assistant') return '';
  return lastAssistant.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
};

const RESERVED_SESSION_NAMES = new Set(['top', 'parent', 'main', 'user']);
const SESSION_NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;

const handOffNameOf = (title: string): string | undefined => {
  const base = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/, '');
  return SESSION_NAME.test(base) && !RESERVED_SESSION_NAMES.has(base) ? base : undefined;
};

interface StagedTurnContext {
  notes: Array<{ noteId: string; childSessionId: string }>;
  firstBlock?: StagedContextReplay | undefined;
}

export function createSubsessionsRuntime(dependencies: SubsessionsDependencies): SubsessionsRuntime {
  const { trust, operations } = dependencies;
  const proposals = createSubsessionProposalStore({ dataDir: dependencies.dataDir });
  const mutedParents = new Set<string>();
  const autoAccepted = new Map<string, { turnId: string; count: number }>();
  const stagedTurnContext = new Map<string, StagedTurnContext>();
  const rosterCache = new Map<string, { at: number; snapshot: LinkedRosterSnapshot | null }>();
  const parentSentTurns = new Map<string, string>();
  const wakeTurnStarts = new Map<string, { starts: number }>();
  const caps = createSubsessionCaps({ isLeadSession: dependencies.isLeadSession ?? (() => false) });

  const familyRootOf = (sessionId: string): string => {
    const ancestors = new Set<string>([sessionId]);
    let current = sessionId;
    for (;;) {
      const entry = dependencies.getSessionEntry(current);
      const lineage = entry ? lineageOfManager(entry.session.sessionManager) : null;
      const parentId = lineage?.parentSessionId;
      if (parentId === undefined || ancestors.has(parentId)) return current;
      ancestors.add(parentId);
      current = parentId;
    }
  };

  const notifyQueuedNotes = async (parentSessionId: string): Promise<void> => {
    if (!dependencies.publishQueuedNotes) return;
    dependencies.publishQueuedNotes(await listQueuedNotes(parentSessionId));
  };

  const budget = dependencies.budget ?? createSessionWakeBudget({
    onStateChanged: (parentSessionId) => {
      void notifyQueuedNotes(parentSessionId).catch((error: Error) => {
        console.warn(`[pi] queued subsession notes publish failed for ${parentSessionId}`, error);
      });
    },
  });

  const isArchivedSession = async (sessionId: string): Promise<boolean> => (
    (await dependencies.listSessions()).some((summary) => summary.sessionId === sessionId && summary.archivedAt !== undefined)
  );

  const dispatch = createSubsessionDispatchRuntime({
    dataDir: dependencies.dataDir,
    budget,
    getSessionEntry: dependencies.getSessionEntry,
    isDeletionFrozen: dependencies.isDeletionFrozen,
    isSessionRemoved: dependencies.isSessionRemoved,
    isSessionArchived: isArchivedSession,
    findSession: async (sessionId) => {
      const sessions = await dependencies.listSessions();
      return sessions.find((session) => session.sessionId === sessionId) ?? null;
    },
    ensureAttached: dependencies.ensureAttached,
    sendHostMessage: (sessionId, content, options) => dependencies.sendHostReport(sessionId, content, options),
    parentBranchHasDelivery: dependencies.parentBranchHasDelivery,
    ownWorkProbe: dependencies.ownWorkProbe ?? (async () => null),
    onQueuedNotesChanged: (parentSessionId) => {
      void notifyQueuedNotes(parentSessionId).catch((error: Error) => {
        console.warn(`[pi] queued subsession notes publish failed for ${parentSessionId}`, error);
      });
    },
    onWakeDelivered: (parentSessionId) => {
      wakeTurnStarts.set(parentSessionId, { starts: 0 });
    },
    isLeadSession: dependencies.isLeadSession,
    isLeadImmediateWake: dependencies.isLeadImmediateWake,
  });

  const roster = createSubsessionRoster({
    listSessions: dependencies.listSessions,
    getSessionEntry: dependencies.getSessionEntry,
    isSessionRemoved: dependencies.isSessionRemoved,
    readSessionMetadata: dependencies.readSessionMetadata,
    backgroundSnapshot: dependencies.backgroundSnapshot,
  });

  const trackCreatedChild = (input: {
    parentSessionId: string;
    childSessionId: string;
    ownership: DispatchOwnership;
    wakeWhenDone: boolean;
  }): void => {
    const parentDirectory = dependencies.getSessionEntry(input.parentSessionId)?.directory ?? '';
    const childDirectory = dependencies.getSessionEntry(input.childSessionId)?.directory ?? '';
    if (parentDirectory === '' || childDirectory === '') return;
    dispatch.registerChild({
      parentSessionId: input.parentSessionId,
      parentDirectory,
      childSessionId: input.childSessionId,
      childDirectory,
      ownership: input.ownership,
      wakeWhenDone: input.wakeWhenDone,
    });
  };

  const watchdog = createSubsessionWatchdog({
    listChildren: async () => {
      const collect = dependencies.watchdogActivity;
      if (!collect) return [];
      const snapshots: WatchdogChildSnapshot[] = [];
      for (const childId of dispatch.trackedChildren()) {
        if (dispatch.ownershipOf(childId) !== 'managed') continue;
        const activity = collect(childId);
        if (!activity) continue;
        const probe = await (dependencies.ownWorkProbe ?? (async () => null))(childId).catch(() => null);
        const childEntry = dependencies.getSessionEntry(childId);
        snapshots.push({
          childId,
          childName: childEntry?.session.sessionName?.trim() || undefined,
          streaming: activity.streaming,
          waitingOnUser: activity.waitingOnUser,
          turnStartedAt: activity.turnStartedAt,
          lastActivityAt: activity.lastActivityAt,
          activeTools: activity.activeTools,
          toolCallCount: childEntry?.toolCallsThisTurn,
          runningWork: probe?.running ?? [],
        });
      }
      return snapshots;
    },
    enqueueNotice: (childId, kind, body) => dispatch.enqueueWatchdogNotice(childId, { kind, body }),
  });

  const isBtw = async (sessionId: string): Promise<boolean> => {
    if (dependencies.readSessionMetadata === undefined) return false;
    try {
      return isBtwKind(await dependencies.readSessionMetadata(sessionId));
    } catch {
      return false;
    }
  };

  const cachedRoster = async (sessionId: string): Promise<LinkedRosterSnapshot | null> => {
    const now = Date.now();
    const cached = rosterCache.get(sessionId);
    if (cached && now - cached.at < 2_000) return cached.snapshot;
    const snapshot = await roster.buildLinkedFamilyRoster(sessionId);
    rosterCache.set(sessionId, { at: now, snapshot });
    return snapshot;
  };

  const listQueuedNotes = async (parentSessionId: string): Promise<SubsessionQueuedNotesSnapshot> => {
    if (!trust.isSubsessionsEnabled() || dependencies.isDeletionFrozen(parentSessionId) || dependencies.isSessionRemoved(parentSessionId)) {
      return { parentSessionId, notes: [], wakePausedReason: null };
    }
    const snapshot = await dispatch.listQueuedNotes(parentSessionId);
    const pending = snapshot.notes.filter((note) => !dependencies.isSessionRemoved(note.childSessionId));
    return {
      parentSessionId,
      notes: pending,
      wakePausedReason: snapshot.wakePausedReason,
    };
  };

  const detachSubsession = createSubsessionDetacher({
    getSessionEntry: dependencies.getSessionEntry,
    isArchived: isArchivedSession,
    sendHostNote: dependencies.sendHostNote,
    reloadSession: dependencies.reloadSession,
    publishLineageChanged: dependencies.publishLineageChanged,
    onDetached: async (sessionId, parentSessionId) => {
      const staged = stagedTurnContext.get(parentSessionId);
      if (staged) {
        const remaining = staged.notes.filter((note) => note.childSessionId !== sessionId);
        if (remaining.length === 0) stagedTurnContext.delete(parentSessionId);
        else staged.notes = remaining;
      }
      rosterCache.clear();
      await dispatch.releaseAndRemoveChild(sessionId).catch((error: Error) => {
        console.warn(`[pi] detached subsession release failed for ${sessionId}`, error);
      });
      await notifyQueuedNotes(parentSessionId).catch((error: Error) => {
        console.warn(`[pi] detached session queued notes publish failed for ${parentSessionId}`, error);
      });
    },
  });

  const notifyParentDeleted = (input: { sessionId: string; directory: string; parentTitle: string; parentSessionId: string }): Promise<void> => (
    sendParentDeletedNotice({
      getSessionEntry: dependencies.getSessionEntry, isArchived: isArchivedSession, sendHostNote: dependencies.sendHostNote,
    }, { sessionId: input.sessionId, parentSessionId: input.parentSessionId, parentTitle: input.parentTitle })
  );

  const confirmInjectedNotes = async (sessionId: string, settlement: AgentSettlement | null): Promise<void> => {
    const staged = stagedTurnContext.get(sessionId);
    stagedTurnContext.delete(sessionId);
    if (!staged || staged.notes.length === 0) return;
    if (settlement === null) return;
    if (settlement.stopReason === 'error' || settlement.stopReason === 'aborted') return;
    await dispatch.consumeQueuedSummaries(sessionId, staged.notes.map((note) => note.noteId));
  };

  const onSessionSettled = async (sessionId: string): Promise<void> => {
    const entry = dependencies.getSessionEntry(sessionId);
    if (!entry || entry.disposed) return;
    const manager = entry.session.sessionManager;
    const lineage = lineageOfManager(manager);
    const settlement = entry.lastSettlement;
    if (!lineage) {
      dispatch.onParentSettled(sessionId, settlement);
      wakeTurnStarts.delete(sessionId);
      await confirmInjectedNotes(sessionId, settlement);
      return;
    }
    if (!trust.isSubsessionsEnabled()) return;
    if (dependencies.isDeletionFrozen(lineage.parentSessionId) || dependencies.isSessionRemoved(lineage.parentSessionId)) return;
    if (await isBtw(sessionId)) return;
    dispatch.onParentSettled(sessionId, settlement);
    const ending = subsessionEndingOf(settlement);
    if (operations.acceptedOperationOf(sessionId) && operations.firstSettledAtOf(sessionId) === undefined) {
      await operations.markFirstSettled(sessionId, subsessionCompletedStatusOf(ending));
    }
    const userInterjections = [...(entry.userInterjections ?? [])];
    entry.userInterjections = [];
    const parentDirectory = dependencies.getSessionEntry(lineage.parentSessionId)?.directory
      ?? (await dependencies.listSessions()).find((summary) => summary.sessionId === lineage.parentSessionId)?.directory
      ?? entry.directory;
    await dispatch.onChildSettled({
      childSessionId: sessionId,
      parentSessionId: lineage.parentSessionId,
      parentDirectory,
      childDirectory: entry.directory,
      ownership: lineage.ownership ?? 'collaborative',
      wakeWhenDone: lineage.wakeParentWhenDone !== false,
      turnOrigin: entry.activeTurnOrigin ?? 'user',
      ending,
      title: entry.session.sessionName?.trim() || operations.acceptedOperationOf(sessionId)?.title || 'Session',
      name: lineage.name,
      worktreeBranch: lineage.worktreeBranch,
      waitsOnUser: entry.webUi.pending() !== null || entry.toolResponses.hasPending(),
      userInterjections,
      contextUsage: readLiveContextUsage(entry),
      body: noteExcerptOf(manager),
      leafId: manager.getLeafId?.() ?? '',
    }).catch((error: Error) => {
      console.warn(`[pi] subsession dispatch settlement failed for ${sessionId}`, error);
    });
    if (lineage.ownership === 'managed' && entry.webUi.pending() === null && !entry.toolResponses.hasPending()) {
      caps.noteManagedEnd(familyRootOf(sessionId), sessionId);
    }
  };

  const onSessionDisposed = async (sessionId: string, disposedEntry?: SubsessionsSessionEntry): Promise<void> => {
    const entry = disposedEntry ?? dependencies.getSessionEntry(sessionId);
    if (!entry || entry.awaitingSettlement !== true) return;
    if (dependencies.isSessionRemoved(sessionId)) return;
    if (!trust.isSubsessionsEnabled()) return;
    const lineage = lineageOfManager(entry.session.sessionManager);
    if (!lineage) return;
    if (lineage.ownership === 'managed') caps.noteManagedEnd(familyRootOf(sessionId), sessionId);
    await dispatch.onChildDisposed(sessionId).catch((error: Error) => {
      console.warn(`[pi] subsession dispatch disposal report failed for ${sessionId}`, error);
    });
  };

  const takeOverSubsession = assembleSubsessionTakeOver({
    dataDir: dependencies.dataDir, dispatch, coldManagerOf: dependencies.coldManagerOf, metadata: dependencies.metadata, reloadSession: dependencies.reloadSession,
    managerOf: (sessionId) => dependencies.getSessionEntry(sessionId)?.session.sessionManager ?? null,
    publishMetadataChanged: (sessionId, directory, metadata) => dependencies.publishMetadataChanged?.(sessionId, directory, metadata), publishLineageChanged: (payload) => dependencies.publishLineageChanged?.(payload),
    noteToParent: (parentSessionId, content) => dependencies.sendHostNote?.(parentSessionId, content, { customType: 'subsession-user-takeover', persistWhenIdle: true }),
    titleOf: (sessionId) => dependencies.getSessionEntry(sessionId)?.session.sessionName?.trim() || sessionId,
    isLiveAndIdle: (sessionId) => { const entry = dependencies.getSessionEntry(sessionId); return entry !== undefined && !entry.disposed && entry.session.isStreaming === false; },
    onTakenOver: async (sessionId) => {
      rosterCache.delete(sessionId); stagedTurnContext.delete(sessionId);
      const entry = dependencies.getSessionEntry(sessionId);
      if (entry ? lineageOfManager(entry.session.sessionManager) === null : true) caps.noteManagedEnd(familyRootOf(sessionId), sessionId);
    },
    withTreeLock: <T>(sessionId: string, operation: () => Promise<T>) => withSessionTreeLock(dependencies.dataDir, sessionId, operation),
  });

    const contextInjection = async (
    sessionId: string,
    messages: readonly AgentMessage[],
  ): Promise<{ messages: AgentMessage[]; noteIds: string[] }> => {
    if (!trust.isSubsessionsEnabled()) return { messages: [...messages], noteIds: [] };
    if (await isBtw(sessionId)) return { messages: [...messages], noteIds: [] };
    const entry = dependencies.getSessionEntry(sessionId);
    const lineage = entry ? lineageOfManager(entry.session.sessionManager) : null;
    const snapshot = await cachedRoster(sessionId);
    if (!snapshot) return { messages: [...messages], noteIds: [] };
    const staged = stagedTurnContext.get(sessionId);
    const tail = messages[messages.length - 1];
    if (tail?.role === 'toolResult') {
      const replay = lineage === null ? staged?.firstBlock : undefined;
      if (replay === undefined) return { messages: [...messages], noteIds: [] };
      const result = injectRosterAndNotesInContext(messages, '', [], { replayBeforeTrigger: replay });
      return { messages: result.messages, noteIds: [] };
    }
    const already = new Set(staged?.notes.map((note) => note.noteId) ?? []);
    const pendingNotes = lineage === null
      ? dispatch.pendingQueuedSummaries(sessionId).filter((note) => !already.has(note.noteId))
      : [];
    const rosterText = formatFamilyRoster(snapshot);
    if (rosterText.length === 0 && pendingNotes.length === 0) return { messages: [...messages], noteIds: [] };
    const result = injectRosterAndNotesInContext(messages, rosterText, pendingNotes);
    if (result.injectedNoteIds.length > 0) {
      const injectedSet = new Set(result.injectedNoteIds);
      const nextNotes = [
        ...(staged?.notes ?? []),
        ...pendingNotes
          .filter((note) => injectedSet.has(note.noteId))
          .map((note) => ({ noteId: note.noteId, childSessionId: note.childSessionId })),
      ];
      let firstBlock = staged?.firstBlock;
      if (
        firstBlock === undefined
        && result.injectedMessage !== undefined
        && tail !== undefined
        && (tail.role === 'user' || tail.role === 'custom')
      ) {
        firstBlock = {
          triggerRole: tail.role,
          triggerTimestamp: 'timestamp' in tail && isNumber(tail.timestamp) ? tail.timestamp : undefined,
          message: result.injectedMessage,
        };
      }
      stagedTurnContext.set(sessionId, firstBlock === undefined ? { notes: nextNotes } : { notes: nextNotes, firstBlock });
    }
    return { messages: result.messages, noteIds: result.injectedNoteIds };
  };

  const resolveConfig = async (
    sessionId: string,
    directory: string,
    input: { model?: string | undefined; thinking?: import('@pialo/contracts').ThinkingLevel | undefined },
  ): Promise<SubsessionModelConfig> => {
    const parent = dependencies.getParent(sessionId);
    const parentModel = parent?.session.model;
    if (!parent || !parentModel) throw new Error('The parent session has no model.');
    const resolved = resolveDelegationConfig({
      definitions: await dependencies.loadDefinitions(directory),
      model: input.model,
      thinking: input.thinking,
      parent: {
        model: { provider: parentModel.provider, id: parentModel.id },
        thinking: parent.session.thinkingLevel,
        activeTools: parent.session.getActiveToolNames(),
      },
      models: parent.runtime.getAvailableSnapshot(),
    });
    return { model: resolved.model, thinking: resolved.thinking };
  };

  const notifyProposals = async (parentSessionId: string): Promise<void> => {
    if (!dependencies.publishProposals) return;
    dependencies.publishProposals(parentSessionId, await proposals.list(parentSessionId));
  };

  const sendProposalNote = async (parentSessionId: string, proposal: SubsessionProposal, summary: SessionSummary): Promise<void> => {
    if (!dependencies.sendHostNote) return;
    const content = `<system-reminder>\n${formatProposalStartedNote({
      title: proposal.title,
      sessionId: summary.sessionId,
      name: summary.lineage?.name,
    })}\n</system-reminder>`;
    await dependencies.sendHostNote(parentSessionId, content).catch((error: Error) => {
      console.warn(`[pi] subsession proposal note failed for ${parentSessionId}`, error);
    });
  };

  const startProposal = async (input: {
    parentSessionId: string;
    proposalId: string;
    wakeWhenDone?: boolean | undefined;
    notifyParent?: boolean | undefined;
  }): Promise<SessionSummary> => {
    if (!trust.isSubsessionsEnabled()) {
      throw new PiHostError('INVALID_PARAMS', 'The subsessions plugin is off.');
    }
    const parent = dependencies.getSessionEntry(input.parentSessionId);
    if (!parent || parent.disposed) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.parentSessionId}`);
    const config = await resolveConfig(input.parentSessionId, parent.directory, {});
    const claim = await proposals.claimForStart(input);
    const proposal = claim.proposal;
    let summary: SessionSummary;
    try {
      summary = await dependencies.createSubsession({
        parentSessionId: input.parentSessionId,
        toolCallId: proposal.proposalId,
        directory: parent.directory,
        task: proposal.prompt,
        title: proposal.title,
        config,
        background: proposal.background,
        context: proposal.context,
        useWorktree: claim.useWorktree,
        wakeWhenDone: input.wakeWhenDone ?? claim.wakeWhenDone,
        startedBy: 'own_initiative',
        forkAt: 'branch-tip',
      });
    } catch (error) {
      await proposals.releaseStart(input).catch(() => undefined);
      throw error;
    }
    trackCreatedChild({
      parentSessionId: input.parentSessionId,
      childSessionId: summary.sessionId,
      ownership: 'collaborative',
      wakeWhenDone: input.wakeWhenDone ?? claim.wakeWhenDone,
    });
    if (claim.claimed || proposal.startedSessionId === undefined) {
      await proposals.markStarted({
        parentSessionId: input.parentSessionId,
        proposalId: input.proposalId,
        sessionId: summary.sessionId,
      });
      await notifyProposals(input.parentSessionId);
      if (input.notifyParent !== false) {
        await sendProposalNote(input.parentSessionId, proposal, summary);
      }
    }
    return summary;
  };

  const dismissProposal = async (input: { parentSessionId: string; proposalId: string }): Promise<SubsessionProposal> => {
    const proposal = await proposals.dismiss(input);
    await notifyProposals(input.parentSessionId);
    return proposal;
  };

  const createOfferShell = async (input: {
    parentSessionId: string;
    toolCallId: string;
    proposalId: string;
    directory: string;
    title: string;
    wakeWhenDone?: boolean | undefined;
  }): Promise<OfferShellResult> => {
    const config = await resolveConfig(input.parentSessionId, input.directory, {});
    return operations.createOfferShell({
      parentSessionId: input.parentSessionId,
      toolCallId: input.toolCallId,
      proposalId: input.proposalId,
      title: input.title,
      directory: input.directory,
      config,
      wakeWhenDone: input.wakeWhenDone,
    });
  };

  const offerDecision = async (input: { parentSessionId: string; turnId: string }): Promise<'new_session' | 'here' | 'muted' | 'ask'> => {
    if (mutedParents.has(input.parentSessionId)) return 'muted';
    const setting = await dependencies.getSubsessionNewTaskPrompt?.() ?? 'ask';
    if (setting === 'here') return 'here';
    if (setting === 'new_session') {
      const current = autoAccepted.get(input.parentSessionId);
      const count = current?.turnId === input.turnId ? current.count : 0;
      if (count < 10) {
        autoAccepted.set(input.parentSessionId, { turnId: input.turnId, count: count + 1 });
        return 'new_session';
      }
    }
    return 'ask';
  };

  const startSessionFrom = async (sessionId: string, input: Parameters<ReturnType<typeof createManagedStartGate>>[1]): Promise<SessionSummary> => {
    const leadDispatch = input.startedBy === 'user_asked' && input.ownWork === undefined && (dependencies.isLeadSession?.(sessionId) ?? false);
    const effective: Parameters<ReturnType<typeof createManagedStartGate>>[1] = leadDispatch ? { ...input, ownWork: true } : input;
    if (effective.ownWork === true && dependencies.beforeManagedStart) {
      await dependencies.beforeManagedStart({ parentSessionId: sessionId, toolCallId: effective.toolCallId, title: effective.title, modelRef: `${effective.config.model.provider}/${effective.config.model.id}`, signal: effective.signal });
    }
    const summary = await createManagedStartGate({
      getSessionEntry: dependencies.getSessionEntry,
      familyRootOf,
      caps,
      createSubsession: dependencies.createSubsession,
    })(sessionId, effective);
    trackCreatedChild({
      parentSessionId: effective.parentSessionId,
      childSessionId: summary.sessionId,
      ownership: effective.ownWork === true ? 'managed' : 'collaborative',
      wakeWhenDone: effective.wakeWhenDone !== false,
    });
    return summary;
  };

  const isAutoWakeTurn = (sessionId: string): boolean => wakeTurnStarts.has(sessionId);

  const canStartInWakeTurn = (sessionId: string): WakeTurnStartCheck => {
    const state = wakeTurnStarts.get(sessionId);
    if (!state) return { ok: false, reason: 'not_auto_wake' };
    if (state.starts >= MAX_WAKE_TURN_STARTS) return { ok: false, reason: 'start_cap' };
    return { ok: true };
  };

  const sessionOps = createSessionManagementOps({
    listSessions: dependencies.listSessions,
    getSessionEntry: dependencies.getSessionEntry,
    isDeletionFrozen: dependencies.isDeletionFrozen,
    isSessionRemoved: dependencies.isSessionRemoved,
    isDisabled: () => !trust.isSubsessionsEnabled(),
    ensureAttached: dependencies.ensureAttached,
    readMessages: dependencies.readMessages,
    sendToSession: dependencies.sendToSession,
    steerSession: dependencies.steerSession,
    parentOf: async (sessionId) => {
      const entry = dependencies.getSessionEntry(sessionId);
      const lineage = entry ? lineageOfManager(entry.session.sessionManager) : null;
      if (lineage) return lineage.parentSessionId;
      const summary = (await dependencies.listSessions()).find((candidate) => candidate.sessionId === sessionId);
      return summary?.lineage?.parentSessionId;
    },
    ownershipOf: (sessionId) => {
      const entry = dependencies.getSessionEntry(sessionId);
      const lineage = entry ? lineageOfManager(entry.session.sessionManager) : null;
      if (lineage) return lineage.ownership ?? 'collaborative';
      return dispatch.ownershipOf(sessionId);
    },
    abortSession: dependencies.abortSession,
    stopSubagents: dependencies.stopSubagents,
    backgroundSnapshot: dependencies.backgroundSnapshot,
    disposeBackground: dependencies.disposeBackground,
    cancelSessionWaits: dependencies.cancelSessionWaits,
    activeWaitsOf: dependencies.activeWaitsOf,
    managedChildrenRunning: (sessionId) => {
      let count = 0;
      for (const childId of dispatch.trackedChildren()) {
        if (dispatch.ownershipOf(childId) !== 'managed') continue;
        const entry = dependencies.getSessionEntry(childId);
        if (!entry || entry.disposed) continue;
        const lineage = lineageOfManager(entry.session.sessionManager);
        if (lineage?.parentSessionId === sessionId && entry.session.isStreaming === true) count += 1;
      }
      return count;
    },
    subagentList: dependencies.subagentList,
    archiveSessions: dependencies.archiveSessions,
    releaseTrackedSessions: async (ids) => {
      await dependencies.onArchivedSessions?.(ids);
      for (const sessionId of ids) await dispatch.releaseAndRemoveChild(sessionId);
    },
    writeSessionNote: dependencies.sendHostNote,
    searchSessions: dependencies.searchSessions,
    readSessionMetadata: dependencies.readSessionMetadata,
    buildFamilySnapshot: (callerSessionId) => roster.buildLinkedFamilyRoster(callerSessionId),
    isAutomatedTurn: (callerSessionId, isUserTurn) => (
      isAutoWakeTurn(callerSessionId)
      || dependencies.getSessionEntry(callerSessionId)?.activeTurnOrigin === 'agent'
      || isUserTurn === false
    ),
    parentSentTurns,
  });

  const handOffSession = async (input: {
    parentSessionId: string;
    toolCallId: string;
    directory: string;
    title: string;
    remainingPlan: string;
    config: SubsessionModelConfig;
  }): Promise<SessionSummary> => {
    if (dependencies.isSubsession(input.parentSessionId)) {
      throw new PiHostError('INVALID_PARAMS', 'A session started from another session cannot hand off its task.');
    }
    const create: CreateSubsessionInput = {
      parentSessionId: input.parentSessionId,
      toolCallId: input.toolCallId,
      directory: input.directory,
      task: formatHandOffTask(input.remainingPlan),
      title: input.title,
      config: input.config,
      context: 'fork',
      forkAt: 'branch-tip',
      wakeWhenDone: true,
      startedBy: 'hand_off',
    };
    const name = handOffNameOf(input.title);
    if (name !== undefined) create.name = name;
    const summary = await dependencies.createSubsession(create);
    trackCreatedChild({
      parentSessionId: input.parentSessionId,
      childSessionId: summary.sessionId,
      ownership: 'collaborative',
      wakeWhenDone: true,
    });
    return summary;
  };

  const registerTools = (pi: ExtensionAPI, sessionId: string, directory: string, turnContext?: SubsessionTurnContext): void => {
    if (!trust.isSubsessionsEnabled()) return;
    registerFamilySessionTools(pi, {
      disabled: () => !trust.isSubsessionsEnabled(),
      deferTools: () => dependencies.isToolSearchEnabled?.() ?? false,
      listSessions: (options) => sessionOps.listSessionsText(sessionId, options),
      inspectSession: (target) => sessionOps.inspectSessionText(sessionId, target),
      resolveTarget: (target) => sessionOps.resolveTarget(sessionId, target),
      readTranscript: sessionOps.readTranscript,
      searchSessions: (options) => sessionOps.searchSessionsText(sessionId, options),
      sendMessage: (target, message, confirmCrossSession, options) => (
        sessionOps.sendMessage(
          sessionId,
          target,
          message,
          turnContext?.proposalTurnId(),
          confirmCrossSession,
          turnContext?.isUserTurn(),
          options,
        )
      ),
      stopSession: (target, options) => sessionOps.stopSession(sessionId, target, options),
      archiveSession: (target) => sessionOps.archiveSession(sessionId, target),
    });
    const callerEntry = dependencies.getSessionEntry(sessionId);
    const callerIsManagedChild = callerEntry ? lineageOfManager(callerEntry.session.sessionManager)?.ownership === 'managed' : false;
    if (dependencies.isSubsession(sessionId) && !callerIsManagedChild) return;
    registerSubsessionTools(pi, sessionId, directory, {
      disabled: () => !trust.isSubsessionsEnabled(),
      resolveConfig: (input) => resolveConfig(sessionId, directory, input),
      startSession: (input) => startSessionFrom(sessionId, input),
      handOffSession,
      createOfferShell: (input) => createOfferShell(input),
      fulfillOfferBrief: (input) => operations.fulfillOfferBrief(input),
      createProposal: async (input) => {
        const proposal = await proposals.add({
          parentSessionId: input.parentSessionId,
          turnId: input.turnId,
          draft: {
            title: input.title,
            prompt: input.prompt,
            background: input.background,
            context: input.context,
            useWorktree: input.useWorktree,
          },
        });
        await notifyProposals(input.parentSessionId);
        return proposal;
      },
      startProposal: (input) => startProposal({ ...input, notifyParent: false }),
      dismissProposal,
      offerDecision: (input) => offerDecision(input),
      muteOffers: (parentSessionId) => { mutedParents.add(parentSessionId); },
      toolResponses: dependencies.toolResponses,
      turnContext,
      isAutoWakeTurn: () => isAutoWakeTurn(sessionId),
      canStartInWakeTurn: () => canStartInWakeTurn(sessionId),
      noteWakeTurnStart: () => {
        const state = wakeTurnStarts.get(sessionId);
        if (state) state.starts += 1;
      },
      isAgentOriginTurn: () => dependencies.getSessionEntry(sessionId)?.activeTurnOrigin === 'agent',
    });
  };

  const promoteSubagent = async (input: { ownerSessionId: string; ownerDirectory: string; childSessionId: string }) => {
    const summary = await dependencies.promoteSubagent({
      ...input,
      allowCreate: trust.isSubagentsEnabled() && trust.isSubsessionsEnabled(),
    });
    const childEntry = dependencies.getSessionEntry(summary.sessionId);
    const lineage = childEntry ? lineageOfManager(childEntry.session.sessionManager) : null;
    trackCreatedChild({
      parentSessionId: input.ownerSessionId,
      childSessionId: summary.sessionId,
      ownership: lineage?.ownership ?? 'collaborative',
      wakeWhenDone: lineage?.wakeParentWhenDone !== false,
    });
    return summary;
  };

  return {
    registerTools,
    start: () => {
      dispatch.start();
      watchdog.start();
    },
    stop: () => {
      watchdog.stop();
      dispatch.stop();
    },
    onSessionSettled,
    onSessionDisposed,
    onShutdown: async () => {
      for (const entry of dependencies.listLiveEntries()) {
        if (entry.disposed || entry.awaitingSettlement !== true) continue;
        const sessionId = entry.session.sessionId;
        if (dependencies.isSessionRemoved(sessionId)) continue;
        const lineage = lineageOfManager(entry.session.sessionManager);
        if (!lineage) continue;
        if (!trust.isSubsessionsEnabled()) continue;
        await dispatch.onChildDisposed(sessionId).catch((error: Error) => {
          console.warn(`[pi] subsession lost report failed for ${sessionId}`, error);
        });
      }
    },
    onSessionNeedsInputChanged: (sessionId) => dispatch.onChildNeedsInputChanged(sessionId),
    injectContext: (sessionId, messages) => contextInjection(sessionId, messages),
    onUserMessageStarted: (sessionId, origin) => {
      wakeTurnStarts.delete(sessionId);
      if (origin === 'user') {
        dispatch.onParentUserMessage(sessionId);
        const entry = dependencies.getSessionEntry(sessionId);
        if (entry && lineageOfManager(entry.session.sessionManager) === null) caps.noteUserMessage(familyRootOf(sessionId));
      }
    },
    isAutoWakeTurn,
    promoteSubagent,
    handOffSession,
    detachSubsession,
    takeOverSubsession,
    registerManagedChild: ({ parentSessionId, childSessionId }) => {
      const parentDirectory = dependencies.getSessionEntry(parentSessionId)?.directory ?? '';
      const childDirectory = dependencies.getSessionEntry(childSessionId)?.directory ?? '';
      dispatch.registerChild({ parentSessionId, parentDirectory, childSessionId, childDirectory, ownership: 'managed', wakeWhenDone: true });
    },
    releaseManagedChild: (childSessionId) => dispatch.releaseAndRemoveChild(childSessionId),
    notifyParentDeleted,
    newTaskPrompt: () => dependencies.getSubsessionNewTaskPrompt?.() ?? Promise.resolve('ask'),
    listProposals: (parentSessionId) => proposals.list(parentSessionId),
    listQueuedNotes,
    hasPendingDeliveryForParent: (parentSessionId) => dispatch.hasPendingDeliveryForParent(parentSessionId),
    resumeWake: async (parentSessionId) => {
      caps.resumeWake(familyRootOf(parentSessionId));
      await dispatch.resumeWake(parentSessionId);
      return listQueuedNotes(parentSessionId);
    },
    startProposal,
    dismissProposal,
    createOfferShell: (input) => createOfferShell(input),
    fulfillOfferBrief: (input) => operations.fulfillOfferBrief(input),
    offerDecision: (input) => offerDecision(input),
    muteOffers: (parentSessionId) => { mutedParents.add(parentSessionId); },
    onSessionDeleted: async (sessionId) => {
      stagedTurnContext.delete(sessionId);
      rosterCache.clear();
      mutedParents.delete(sessionId);
      autoAccepted.delete(sessionId);
      parentSentTurns.delete(sessionId);
      wakeTurnStarts.delete(sessionId);
      await proposals.remove(sessionId);
      await dispatch.onSessionDeleted(sessionId).catch((error: Error) => {
        console.warn(`[pi] subsession dispatch cleanup failed for ${sessionId}`, error);
      });
    },
    buildFamilySnapshot: (callerSessionId) => roster.buildLinkedFamilyRoster(callerSessionId),
    ownershipOf: (sessionId) => {
      const entry = dependencies.getSessionEntry(sessionId);
      const lineage = entry ? lineageOfManager(entry.session.sessionManager) : null;
      if (lineage) return lineage.ownership ?? 'collaborative';
      return dispatch.ownershipOf(sessionId);
    },
    briefOwedOf: operations.briefOwedOf,
    pendingTaskOf: operations.pendingTaskOf,
    clearPendingTask: operations.clearPendingTask,
    dispose: () => {
      watchdog.stop();
      dispatch.stop();
      rosterCache.clear();
      stagedTurnContext.clear();
      mutedParents.clear();
      autoAccepted.clear();
      parentSentTurns.clear();
      wakeTurnStarts.clear();
    },
    extension: (sessionId, directory, initialLineage) => {
      const extDeps: Parameters<typeof createSubsessionsExtension>[0] = {
        isEnabled: () => trust.isSubsessionsEnabled(),
        registerTools: (pi, turnContext) => registerTools(pi, sessionId, directory, turnContext),
        systemPrompt: () => {
          const entry = dependencies.getSessionEntry(sessionId);
          const current = entry ? lineageOfManager(entry.session.sessionManager) : initialLineage;
          return current !== null ? subsessionSystemPrompt(current.sharedCheckout === true, current.ownership) : startingSessionsPrompt(trust.isSubagentsEnabled());
        },
        onContext: (messages) => contextInjection(sessionId, messages),
      };
      if (dependencies.isSessionInPlanMode) extDeps.isInPlanMode = () => dependencies.isSessionInPlanMode?.(sessionId) === true;
      return createSubsessionsExtension(extDeps);
    },
  };
}
