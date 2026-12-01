import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { SessionManager, type ExtensionAPI, type InlineExtension } from '@earendil-works/pi-coding-agent';
import type {
  AgentSettlement,
  SessionLineage,
  SessionLineageChangedPush,
  SessionSummary,
  SubsessionContextUsage,
  SubsessionNewTaskPrompt,
  SubsessionProposal,
  SubsessionQueuedNote,
  SubsessionQueuedNotesSnapshot,
  TranscriptMessage,
  WireJson,
} from '@pialo/contracts';

import { createSubsessionsExtension, startingSessionsPrompt, subsessionSystemPrompt, type SubsessionTurnContext } from './extensions/subsessions.js';
import { resolveDelegationConfig } from './delegation-config.js';
import type { CreateSubsessionInput, DelegationOperations, SubsessionModelConfig } from './delegation-operations.js';
import type { ToolResponseMailbox, ToolResponseRegistry } from './tool-responses.js';
import type { WebUiSessionContext } from './web-ui-context.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import { appendDetachedSessionLineage, lineageOfManager, readSessionLineage } from './session-lineage.js';
import { displayTranscriptOf } from './session-disk.js';
import { discoverSessions, invalidateSessionDiscoveryCache } from './session-scan.js';
import { isNumber } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { SubagentParent } from './subagents-tools.js';
import { registerSubsessionTools, registerFamilySessionTools } from './subsessions-tools.js';
import { createSubsessionProposalStore } from './subsession-proposals.js';
import { formatProposalStartedNote, formatHandOffTask } from './subsession-messages.js';
import type { OfferShellResult } from './delegation-operations.js';
import { createSubsessionNotesStore, type SubsessionNote, type SubsessionTurnEnding } from './subsession-notes.js';
import {
  createSubsessionRoster,
  formatFamilyRoster,
  injectRosterAndNotesInContext,
  isBtwKind,
  readLiveContextUsage,
  type LinkedRosterSnapshot,
  type StagedContextReplay,
} from './subsession-roster.js';
import {
  formatSessionSendFrame,
  formatSessionSiblingFrame,
  SESSION_READ_DEFAULT_LIMIT,
  SESSION_READ_MAX_LIMIT,
} from './subsession-handback.js';
import type { SubsessionFamilyTarget } from './subsessions-tools.js';
import { createSubsessionWakeController } from './subsession-wake.js';

export interface SubsessionsSessionEntry {
  session: import('@earendil-works/pi-coding-agent').AgentSession;
  directory: string;
  disposed: boolean;
  lastSettlement: AgentSettlement | null;
  activeTurnOrigin?: 'user' | 'agent' | undefined;
  awaitingSettlement?: boolean | undefined;
  runId?: string | null | undefined;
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
  sendSideSessionsEvent: (sessionId: string, content: string) => Promise<void>;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  readMessages: (input: {
    directory: string;
    sessionId: string;
    beforeEntryId?: string | undefined;
    limit?: number | undefined;
    maxBytes?: number | undefined;
  }) => Promise<{
    messages: TranscriptMessage[];
    hasMore?: boolean | undefined;
    oldestEntryId?: string | null | undefined;
  }>;
  sendToSession: (sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>;
  sendHostNote?: ((sessionId: string, content: string, options?: { customType?: string; persistWhenIdle?: boolean }) => Promise<void>) | undefined;
  reloadSession?: ((sessionId: string) => Promise<void>) | undefined;
  publishProposals?: ((parentSessionId: string, proposals: SubsessionProposal[]) => void) | undefined;
  publishQueuedNotes?: ((snapshot: SubsessionQueuedNotesSnapshot) => void) | undefined;
  publishLineageChanged?: ((payload: SessionLineageChangedPush) => void) | undefined;
  getSubsessionNewTaskPrompt?: () => Promise<SubsessionNewTaskPrompt>;
  readSessionMetadata?: ((sessionId: string) => Promise<Record<string, WireJson>>) | undefined;
}

export interface SubsessionsRuntime {
  registerTools: (pi: ExtensionAPI, sessionId: string, directory: string, turnContext?: SubsessionTurnContext) => void;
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
  notifyParentDeleted: (input: {
    sessionId: string;
    directory: string;
    parentTitle: string;
    parentSessionId: string;
  }) => Promise<void>;
  newTaskPrompt: () => Promise<SubsessionNewTaskPrompt>;
  listProposals: (parentSessionId: string) => Promise<SubsessionProposal[]>;
  listQueuedNotes: (parentSessionId: string) => Promise<SubsessionQueuedNotesSnapshot>;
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

const endingOf = (settlement: AgentSettlement | null): SubsessionTurnEnding => {
  if (settlement?.stopReason === 'aborted') return 'stopped';
  if (settlement?.stopReason === 'error' || settlement?.stopReason === 'length') return 'failed';
  return 'finished';
};

const completedStatusOf = (ending: SubsessionTurnEnding): 'completed' | 'failed' | 'aborted' => (
  ending === 'failed' ? 'failed' : ending === 'stopped' ? 'aborted' : 'completed'
);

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

export type DetachSubsessionReason = 'user_fork' | 'parent_deleted' | 'parent_archived';

export interface DetachSubsessionInput {
  sessionId: string;
  directory: string;
  reason: DetachSubsessionReason;
  parentTitle?: string | undefined;
  skipNotice?: boolean | undefined;
}

export interface SubsessionDetachDependencies {
  getSessionEntry: (sessionId: string) => Pick<SubsessionsSessionEntry, 'session' | 'disposed'> | undefined;
  isArchived: (sessionId: string) => Promise<boolean>;
  sendHostNote?: ((sessionId: string, content: string, options?: { customType?: string; persistWhenIdle?: boolean }) => Promise<void>) | undefined;
  reloadSession?: ((sessionId: string) => Promise<void>) | undefined;
  publishLineageChanged?: ((payload: SessionLineageChangedPush) => void) | undefined;
  onDetached?: ((sessionId: string, parentSessionId: string) => void | Promise<void>) | undefined;
}

export function formatParentDeletedNote(parentTitle: string): string {
  return `The session "${parentTitle}" that started this one was deleted. This session is now a standalone top-level session.`;
}

async function sendParentDeletedNotice(
  dependencies: Pick<SubsessionDetachDependencies, 'getSessionEntry' | 'isArchived' | 'sendHostNote'>,
  input: { sessionId: string; parentSessionId: string; parentTitle?: string | undefined; coldManager?: SessionManager | undefined },
): Promise<void> {
  const archived = await dependencies.isArchived(input.sessionId).catch(() => false);
  if (archived) return;
  const title = input.parentTitle?.trim() || input.parentSessionId || 'its parent';
  const content = `<system-reminder>\n${formatParentDeletedNote(title)}\n</system-reminder>`;
  if (input.coldManager !== undefined) {
    input.coldManager.appendCustomMessageEntry('subsession-parent-deleted', content, false);
    return;
  }
  const entry = dependencies.getSessionEntry(input.sessionId);
  if (entry && !entry.disposed) {
    await dependencies.sendHostNote?.(input.sessionId, content, {
      customType: 'subsession-parent-deleted',
      persistWhenIdle: true,
    }).catch((error: Error) => {
      console.warn(`[pi] parent-deleted note failed for ${input.sessionId}`, error);
    });
    return;
  }
  const scanned = (await discoverSessions()).find((session) => session.id === input.sessionId);
  if (!scanned) return;
  const coldManager = SessionManager.open(scanned.path);
  coldManager.appendCustomMessageEntry('subsession-parent-deleted', content, false);
}

export function createSubsessionDetacher(
  dependencies: SubsessionDetachDependencies,
): (input: DetachSubsessionInput) => Promise<void> {
  return async (input) => {
    let directory = input.directory;
    let parentSessionId: string | undefined;
    let coldManager: SessionManager | undefined;
    const entry = dependencies.getSessionEntry(input.sessionId);
    if (entry && !entry.disposed) {
      const lineage = readSessionLineage(entry.session.sessionManager.getEntries());
      if (!lineage) return;
      parentSessionId = lineage.parentSessionId;
      appendDetachedSessionLineage(entry.session.sessionManager, { reason: input.reason, parentSessionId });
    } else {
      const scanned = (await discoverSessions()).find((session) => session.id === input.sessionId);
      if (!scanned) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      directory = scanned.cwd.length > 0 ? scanned.cwd : input.directory;
      coldManager = SessionManager.open(scanned.path);
      const lineage = readSessionLineage(coldManager.getEntries());
      if (!lineage) return;
      parentSessionId = lineage.parentSessionId;
      appendDetachedSessionLineage(coldManager, { reason: input.reason, parentSessionId });
    }
    invalidateSessionDiscoveryCache();
    await dependencies.onDetached?.(input.sessionId, parentSessionId);
    if (input.reason === 'parent_deleted' && input.skipNotice !== true) {
      await sendParentDeletedNotice(dependencies, {
        sessionId: input.sessionId,
        parentSessionId,
        parentTitle: input.parentTitle,
        coldManager,
      });
    }
    if (coldManager === undefined) {
      await dependencies.reloadSession?.(input.sessionId).catch((error: Error) => {
        console.warn(`[pi] detached session reload failed for ${input.sessionId}`, error);
      });
    }
    dependencies.publishLineageChanged?.({ sessionId: input.sessionId, directory, lineage: null });
  };
}

interface StagedTurnContext {
  notes: Array<{ noteId: string; childSessionId: string }>;
  firstBlock?: StagedContextReplay | undefined;
}

export function createSubsessionsRuntime(dependencies: SubsessionsDependencies): SubsessionsRuntime {
  const { trust, operations } = dependencies;
  const proposals = createSubsessionProposalStore({ dataDir: dependencies.dataDir });
  const notes = createSubsessionNotesStore({ dataDir: dependencies.dataDir });
  const mutedParents = new Set<string>();
  const autoAccepted = new Map<string, { turnId: string; count: number }>();
  const stagedTurnContext = new Map<string, StagedTurnContext>();
  const rosterCache = new Map<string, { at: number; snapshot: LinkedRosterSnapshot | null }>();
  const parentSentTurns = new Map<string, string>();

  const roster = createSubsessionRoster({
    listSessions: dependencies.listSessions,
    getSessionEntry: dependencies.getSessionEntry,
    isSessionRemoved: dependencies.isSessionRemoved,
    readSessionMetadata: dependencies.readSessionMetadata,
    latestContextUsageByChild: async (rootSessionId) => {
      const map = new Map<string, SubsessionContextUsage>();
      for (const note of await notes.list(rootSessionId)) {
        if (note.contextUsage !== undefined) map.set(note.childSessionId, note.contextUsage);
      }
      return map;
    },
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

  const toQueuedNote = (note: SubsessionNote): SubsessionQueuedNote => {
    const queued: SubsessionQueuedNote = {
      noteId: note.noteId,
      parentSessionId: note.parentSessionId,
      childSessionId: note.childSessionId,
      title: note.title,
      ending: note.ending,
      turnOrigin: note.turnOrigin,
      excerpt: note.excerpt,
      totalChars: note.totalChars,
      createdAt: note.createdAt,
    };
    if (note.name !== undefined) queued.name = note.name;
    if (note.worktreeBranch !== undefined) queued.worktreeBranch = note.worktreeBranch;
    if (note.waitsOnUser !== undefined) queued.waitsOnUser = note.waitsOnUser;
    if (note.contextUsage !== undefined) queued.contextUsage = note.contextUsage;
    return queued;
  };

  const wake = createSubsessionWakeController({
    notes,
    buildLinkedFamilyRoster: (sessionId) => roster.buildLinkedFamilyRoster(sessionId),
    getSessionEntry: dependencies.getSessionEntry,
    isEnabled: () => trust.isSubsessionsEnabled(),
    isDeletionFrozen: dependencies.isDeletionFrozen,
    isSessionRemoved: dependencies.isSessionRemoved,
    sendSideSessionsEvent: dependencies.sendSideSessionsEvent,
    onWakeStateChanged: (parentSessionId) => {
      void notifyQueuedNotes(parentSessionId).catch((error: Error) => {
        console.warn(`[pi] queued subsession notes publish failed for ${parentSessionId}`, error);
      });
    },
  });

  const listQueuedNotes = async (parentSessionId: string): Promise<SubsessionQueuedNotesSnapshot> => {
    if (!trust.isSubsessionsEnabled() || dependencies.isDeletionFrozen(parentSessionId) || dependencies.isSessionRemoved(parentSessionId)) {
      return { parentSessionId, notes: [], wakePausedReason: null };
    }
    const stored = await notes.list(parentSessionId);
    const pending = stored
      .filter((note) => note.deliveredToContextAt === undefined && !dependencies.isSessionRemoved(note.childSessionId))
      .map(toQueuedNote);
    return {
      parentSessionId,
      notes: pending,
      wakePausedReason: wake.pauseReasonOf(parentSessionId),
    };
  };

  const notifyQueuedNotes = async (parentSessionId: string): Promise<void> => {
    if (!dependencies.publishQueuedNotes) return;
    dependencies.publishQueuedNotes(await listQueuedNotes(parentSessionId));
  };

  const isArchivedSession = async (sessionId: string): Promise<boolean> => (
    (await dependencies.listSessions()).some((summary) => summary.sessionId === sessionId && summary.archivedAt !== undefined)
  );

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
      wake.onSessionDetached(sessionId);
      await notes.removeChild(parentSessionId, sessionId).catch((error: Error) => {
        console.warn(`[pi] detached session notes cleanup failed for ${sessionId}`, error);
      });
      await notifyQueuedNotes(parentSessionId).catch((error: Error) => {
        console.warn(`[pi] detached session queued notes publish failed for ${parentSessionId}`, error);
      });
    },
  });

  const notifyParentDeleted = async (input: {
    sessionId: string;
    directory: string;
    parentTitle: string;
    parentSessionId: string;
  }): Promise<void> => {
    await sendParentDeletedNotice({
      getSessionEntry: dependencies.getSessionEntry,
      isArchived: isArchivedSession,
      sendHostNote: dependencies.sendHostNote,
    }, {
      sessionId: input.sessionId,
      parentSessionId: input.parentSessionId,
      parentTitle: input.parentTitle,
    });
  };

  const recordNote = async (
    sessionId: string,
    entry: SubsessionsSessionEntry,
    lineage: SessionLineage,
    ending: SubsessionTurnEnding,
  ): Promise<void> => {
    if (!trust.isSubsessionsEnabled()) return;
    if (dependencies.isDeletionFrozen(lineage.parentSessionId) || dependencies.isSessionRemoved(lineage.parentSessionId)) return;
    if (await isBtw(sessionId)) return;
    const operation = operations.acceptedOperationOf(sessionId);
    const title = entry.session.sessionName?.trim() || operation?.title || 'Session';
    const note: Parameters<typeof notes.append>[0] = {
      parentSessionId: lineage.parentSessionId,
      childSessionId: sessionId,
      title,
      ending,
      turnOrigin: entry.activeTurnOrigin ?? 'user',
      text: noteExcerptOf(entry.session.sessionManager),
      waitsOnUser: entry.webUi.pending() !== null || entry.toolResponses.hasPending(),
      wakeWhenDone: lineage.wakeParentWhenDone !== false,
    };
    if (lineage.name !== undefined) note.name = lineage.name;
    if (lineage.worktreeBranch !== undefined) note.worktreeBranch = lineage.worktreeBranch;
    const contextUsage = readLiveContextUsage(entry);
    if (contextUsage !== undefined) note.contextUsage = contextUsage;
    await notes.append(note);
    await notifyQueuedNotes(lineage.parentSessionId);
  };

  const confirmInjectedNotes = async (sessionId: string, settlement: AgentSettlement | null): Promise<void> => {
    const staged = stagedTurnContext.get(sessionId);
    stagedTurnContext.delete(sessionId);
    if (!staged || staged.notes.length === 0) return;
    if (settlement === null) return;
    if (settlement.stopReason === 'error' || settlement.stopReason === 'aborted') return;
    await notes.markDelivered(sessionId, staged.notes.map((note) => note.noteId), Date.now());
    await notifyQueuedNotes(sessionId);
  };

  const onSessionSettled = async (sessionId: string): Promise<void> => {
    const entry = dependencies.getSessionEntry(sessionId);
    if (!entry || entry.disposed) return;
    const manager = entry.session.sessionManager;
    const lineage = lineageOfManager(manager);
    const settlement = entry.lastSettlement;
    if (!lineage) {
      wake.noteParentTurnEnded(sessionId, settlement);
      await confirmInjectedNotes(sessionId, settlement);
      void wake.maybeWakeParent(sessionId);
      return;
    }
    const ending = endingOf(settlement);
    if (operations.acceptedOperationOf(sessionId) && operations.firstSettledAtOf(sessionId) === undefined) {
      await operations.markFirstSettled(sessionId, completedStatusOf(ending));
    }
    await recordNote(sessionId, entry, lineage, ending);
    void wake.maybeWakeParent(lineage.parentSessionId);
  };

  const onSessionDisposed = async (sessionId: string, disposedEntry?: SubsessionsSessionEntry): Promise<void> => {
    const entry = disposedEntry ?? dependencies.getSessionEntry(sessionId);
    if (!entry || entry.awaitingSettlement !== true) return;
    if (dependencies.isSessionRemoved(sessionId)) return;
    const lineage = lineageOfManager(entry.session.sessionManager);
    if (!lineage) return;
    await recordNote(sessionId, entry, lineage, 'lost');
    void wake.maybeWakeParent(lineage.parentSessionId);
  };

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
      ? (await notes.list(sessionId)).filter((note) => note.deliveredToContextAt === undefined && !already.has(note.noteId))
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

  const familySnapshotOf = async (callerSessionId: string): Promise<LinkedRosterSnapshot> => {
    const snapshot = await roster.buildLinkedFamilyRoster(callerSessionId);
    if (!snapshot) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${callerSessionId}`);
    return snapshot;
  };

  const familyTargetOf = (
    member: LinkedRosterSnapshot['sessions'][number],
  ): SubsessionFamilyTarget => {
    const target: SubsessionFamilyTarget = {
      sessionId: member.sessionId,
      directory: member.directory,
      title: member.title,
      name: member.name,
      status: member.status,
    };
    if (member.archived === true) target.archived = true;
    return target;
  };

  const resolveFamilyTarget = async (callerSessionId: string, rawTarget: string): Promise<SubsessionFamilyTarget> => {
    const targetText = rawTarget.trim();
    const snapshot = await familySnapshotOf(callerSessionId);
    let member: LinkedRosterSnapshot['sessions'][number] | undefined;
    if (targetText === 'parent') {
      const caller = dependencies.getSessionEntry(callerSessionId);
      const lineage = caller ? lineageOfManager(caller.session.sessionManager) : null;
      if (!lineage) throw new PiHostError('INVALID_PARAMS', 'This session has no parent session.');
      member = snapshot.sessions.find((candidate) => candidate.sessionId === lineage.parentSessionId);
      if (!member) throw new PiHostError('INVALID_PARAMS', 'The parent session is not in this family.');
    } else {
      member = snapshot.sessions.find((candidate) => candidate.sessionId === targetText)
        ?? snapshot.sessions.find((candidate) => candidate.name === targetText)
        ?? snapshot.sessions.find((candidate) => candidate.name === targetText.toLowerCase())
        ?? snapshot.sessions.find((candidate) => candidate.title === targetText);
      if (!member) throw new PiHostError('INVALID_PARAMS', `Not a session in this family: ${targetText}`);
    }
    if (member.sessionId === callerSessionId) throw new PiHostError('INVALID_PARAMS', 'A session cannot target itself.');
    return familyTargetOf(member);
  };

  const readFamilyTranscript = async (
    target: SubsessionFamilyTarget,
    options?: { limit?: number | undefined; beforeEntryId?: string | undefined },
  ): Promise<{
    messages: TranscriptMessage[];
    hasMore?: boolean | undefined;
    oldestEntryId?: string | null | undefined;
  }> => {
    const rawLimit = options?.limit;
    const limit = isNumber(rawLimit) && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.max(1, Math.min(Math.floor(rawLimit), SESSION_READ_MAX_LIMIT))
      : SESSION_READ_DEFAULT_LIMIT;
    const input: Parameters<SubsessionsDependencies['readMessages']>[0] = {
      directory: target.directory,
      sessionId: target.sessionId,
      limit,
    };
    if (options?.beforeEntryId !== undefined) input.beforeEntryId = options.beforeEntryId;
    const result = await dependencies.readMessages(input);
    return {
      messages: result.messages,
      hasMore: result.hasMore,
      oldestEntryId: result.oldestEntryId,
    };
  };

  const sendFamilyMessage = async (
    callerSessionId: string,
    target: SubsessionFamilyTarget,
    message: string,
    turnKey?: string | null,
  ): Promise<void> => {
    if (target.status === 'needs the user') {
      throw new PiHostError('SESSION_BUSY', `${target.name} is waiting on the user; only the user can answer it.`);
    }
    if (target.archived === true) {
      throw new PiHostError('SESSION_BUSY', `${target.name} is archived; restore it before messaging it.`);
    }
    if (dependencies.isDeletionFrozen(target.sessionId) || dependencies.isSessionRemoved(target.sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${target.sessionId}`);
    }
    const caller = dependencies.getSessionEntry(callerSessionId);
    const lineage = caller ? lineageOfManager(caller.session.sessionManager) : null;
    const toParent = lineage !== null && lineage.parentSessionId === target.sessionId;
    const runId = turnKey ?? caller?.runId ?? 'session-start';
    if (toParent && parentSentTurns.get(callerSessionId) === runId) {
      throw new PiHostError('INVALID_PARAMS', 'This turn already sent one message to the parent session.');
    }
    await dependencies.ensureAttached(target.sessionId, target.directory);
    const callerRef = {
      title: caller?.session.sessionName?.trim() || 'Session',
      sessionId: callerSessionId,
      name: lineage?.name ?? 'session',
    };
    if (toParent) {
      await dependencies.sendToSession(target.sessionId, formatSessionSendFrame(callerRef, message), 'agent');
      parentSentTurns.set(callerSessionId, runId);
      return;
    }
    if (lineage !== null) {
      await dependencies.sendToSession(target.sessionId, formatSessionSiblingFrame(callerRef, message), 'agent');
      return;
    }
    await dependencies.sendToSession(target.sessionId, message, 'agent');
  };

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
    return dependencies.createSubsession(create);
  };

  const registerTools = (pi: ExtensionAPI, sessionId: string, directory: string, turnContext?: SubsessionTurnContext): void => {
    if (!trust.isSubsessionsEnabled()) return;
    registerFamilySessionTools(pi, {
      disabled: () => !trust.isSubsessionsEnabled(),
      familyText: async () => {
        const text = formatFamilyRoster(await familySnapshotOf(sessionId));
        return text.length > 0 ? text : 'No other linked sessions in this family.';
      },
      resolveTarget: (target) => resolveFamilyTarget(sessionId, target),
      readTranscript: readFamilyTranscript,
      sendMessage: (target, message) => sendFamilyMessage(sessionId, target, message, turnContext?.proposalTurnId()),
    });
    if (dependencies.isSubsession(sessionId)) return;
    registerSubsessionTools(pi, sessionId, directory, {
      disabled: () => dependencies.isSubsession(sessionId) || !trust.isSubsessionsEnabled(),
      resolveConfig: (input) => resolveConfig(sessionId, directory, input),
      startSession: (input) => dependencies.createSubsession({
        parentSessionId: input.parentSessionId,
        toolCallId: input.toolCallId,
        directory: input.directory,
        task: input.prompt,
        title: input.title,
        config: input.config,
        background: input.background,
        context: input.context,
        name: input.name,
        wakeWhenDone: input.wakeWhenDone,
        useWorktree: input.useWorktree,
        startedBy: input.startedBy,
      }),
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
      isAutoWakeTurn: () => wake.isAutoWakeTurn(sessionId),
      canStartInWakeTurn: () => wake.canStartInWakeTurn(sessionId),
      noteWakeTurnStart: () => wake.noteWakeTurnStart(sessionId),
      isAgentOriginTurn: () => dependencies.getSessionEntry(sessionId)?.activeTurnOrigin === 'agent',
    });
  };

  const promoteSubagent = async (input: { ownerSessionId: string; ownerDirectory: string; childSessionId: string }) => {
    return dependencies.promoteSubagent({
      ...input,
      allowCreate: trust.isSubagentsEnabled() && trust.isSubsessionsEnabled(),
    });
  };

  return {
    registerTools,
    onSessionSettled,
    onSessionDisposed,
    onShutdown: async () => {
      for (const entry of dependencies.listLiveEntries()) {
        if (entry.disposed || entry.awaitingSettlement !== true) continue;
        const sessionId = entry.session.sessionId;
        if (dependencies.isSessionRemoved(sessionId)) continue;
        const lineage = lineageOfManager(entry.session.sessionManager);
        if (!lineage) continue;
        await recordNote(sessionId, entry, lineage, 'lost').catch((error: Error) => {
          console.warn(`[pi] subsession lost note failed for ${sessionId}`, error);
        });
      }
    },
    onSessionNeedsInputChanged: (sessionId) => wake.onSessionNeedsInputChanged(sessionId),
    injectContext: (sessionId, messages) => contextInjection(sessionId, messages),
    onUserMessageStarted: (sessionId, origin) => {
      if (origin === 'user') wake.noteParentUserMessage(sessionId);
      else wake.noteParentAgentMessage(sessionId);
    },
    isAutoWakeTurn: (sessionId) => wake.isAutoWakeTurn(sessionId),
    promoteSubagent,
    handOffSession,
    detachSubsession,
    notifyParentDeleted,
    newTaskPrompt: () => dependencies.getSubsessionNewTaskPrompt?.() ?? Promise.resolve('ask'),
    listProposals: (parentSessionId) => proposals.list(parentSessionId),
    listQueuedNotes,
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
      wake.onSessionDeleted(sessionId);
      await proposals.remove(sessionId);
      await notes.remove(sessionId);
      const affectedParents = await notes.removeChildAcrossParents(sessionId);
      for (const parentId of affectedParents) {
        const staged = stagedTurnContext.get(parentId);
        if (staged) {
          const remaining = staged.notes.filter((note) => note.childSessionId !== sessionId);
          if (remaining.length === 0) stagedTurnContext.delete(parentId);
          else staged.notes = remaining;
        }
        await notifyQueuedNotes(parentId).catch(() => undefined);
      }
      await notifyQueuedNotes(sessionId).catch(() => undefined);
    },
    briefOwedOf: operations.briefOwedOf,
    pendingTaskOf: operations.pendingTaskOf,
    clearPendingTask: operations.clearPendingTask,
    dispose: () => {
      wake.dispose();
      rosterCache.clear();
      stagedTurnContext.clear();
      mutedParents.clear();
      autoAccepted.clear();
      parentSentTurns.clear();
    },
    extension: (sessionId, directory, initialLineage) => createSubsessionsExtension({
      isEnabled: () => trust.isSubsessionsEnabled(),
      registerTools: (pi, turnContext) => registerTools(pi, sessionId, directory, turnContext),
      systemPrompt: () => {
        const entry = dependencies.getSessionEntry(sessionId);
        const current = entry ? lineageOfManager(entry.session.sessionManager) : initialLineage;
        return current !== null
          ? subsessionSystemPrompt(current.sharedCheckout === true)
          : startingSessionsPrompt(trust.isSubagentsEnabled());
      },
      onContext: (messages) => contextInjection(sessionId, messages),
    }),
  };
}
