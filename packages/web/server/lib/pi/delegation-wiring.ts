import { SessionManager, type InlineExtension, type PackageSource } from '@earendil-works/pi-coding-agent';
import type { SessionSummary, SubsessionNewTaskPrompt, TranscriptMessage, WireBackgroundCommand, WireJson, WireSubagentSummary } from '@pialo/contracts';

import type { CatalogResources } from './catalog-resources.js';
import {
  createWorktree,
  deleteBranch,
  getWorktreeBootstrapStatus,
  getWorktrees,
  removeWorktree,
  waitForActiveWorktreeBootstrap,
} from '../git/service.js';
import { branchCommit, hasChangesOrCommits, headCommit } from '../git/subagent-probes.js';
import type { SubagentWorktreePort } from './subagent-worktree.js';
import { isLinkedWorktreeDirectory } from './subagent-worktree.js';
import { createDelegationOperations } from './delegation-operations.js';
import { createDelegationSettingController } from './delegation-settings.js';
import { createDelegationExtension } from './extensions/delegation.js';
import type { ImageStore } from './image-store.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import type { VisualizationForkPort } from '../visualize/store.js';
import type { SessionQueue } from './session-queue.js';
import { buildSessionSettings } from './settings-view.js';
import { captureSessionForkSnapshot, cloneForkVisualizations, writeSubsessionForkSnapshot } from './session-fork-snapshot.js';
import { createSubagentsRuntime, type SubagentsRuntime } from './subagents-host.js';
import type { SessionSearchOptions, SessionSearchResult } from './subsession-handback.js';
import { createSubsessionsRuntime, type SubsessionsRuntime } from './subsessions-host.js';
import type { OperatorChildMetadataPortOption } from './subsession-takeover.js';
import type { BoundedSettleResult } from './bounded-settle.js';
import type { CreateSessionInput } from './session-manager.js';
import {
  appendDetachedSessionLineage,
  appendSessionLineage,
  hasAnySessionLineageHistory,
  lineageOfManager,
} from './session-lineage.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import type { ToolResponseRegistry } from './tool-responses.js';
import { withSessionTreeLock } from './session-deletion-batches.js';
import { sameProjectStorageDirectory } from './project-directory.js';
import { invalidateSessionDiscoveryCache } from './session-scan.js';
import { attachSessionLead } from './session-lead/attach.js';
import type { MetadataStore } from './session-lead/metadata-store.js';
import { createSessionLeadRoutes } from './session-lead/routes.js';
import { createLeadModelApprovalGate } from './session-lead/model-approval.js';
import { registerLeadTools } from './session-lead/tools.js';

export interface DelegationWiringDependencies {
  dataDir: string;
  agentDir: string;
  trust: ProjectTrustRuntime;
  images: ImageStore;
  catalog: CatalogResources;
  isPackageEnabled: (declaration: PackageSource) => boolean;
  sessionEntry: (sessionId: string) => PiSessionEntry | undefined;
  knownDirectoryOf?: ((sessionId: string) => string | undefined) | undefined;
  directoryOf: (sessionId: string, directory: string) => Promise<string | null>;
  sessions: () => Iterable<PiSessionEntry>;
  inputQueue: () => Pick<SessionQueue, 'holdInputs' | 'resumeInputs'>;
  publishResources: (sessionId: string) => void;
  publishSettingChanged: () => void;
  sendCompletion: (sessionId: string, content: string, details: WireJson) => Promise<void>;
  createSession: (input: CreateSessionInput) => Promise<SessionSummary>;
  promptSession: (sessionId: string, text: string, options?: { expandPromptTemplates?: boolean; turnOrigin?: 'user' | 'agent' }) => Promise<{ accepted: true }>;
  listSessions: () => Promise<SessionSummary[]>;
  listLiveEntries: () => Iterable<PiSessionEntry>;
  sendHostReport: (
    sessionId: string,
    content: string,
    options: { details: WireJson; deliverAs?: 'followUp' | 'steer' | undefined; wakeIfIdle?: boolean | undefined },
  ) => Promise<void>;
  parentBranchHasDelivery: (parentSessionId: string, deliveryId: string) => Promise<boolean>;
  ownWorkProbe?: ((childSessionId: string) => Promise<{ running: string[]; waitsOnAnswer: boolean } | null>) | undefined;
  watchdogActivity?: ((sessionId: string) => {
    streaming: boolean;
    waitingOnUser: boolean;
    turnStartedAt: number | null;
    lastActivityAt: number;
    activeTools: Array<{ name: string; preview: string; startedAt: number }>;
  } | undefined) | undefined;
  publishMetadataChanged?: ((sessionId: string, directory: string, metadata: Record<string, WireJson>) => void) | undefined;
  metadata?: OperatorChildMetadataPortOption;
  coldManagerOf?: ((sessionId: string) => Promise<SessionManager | null>) | undefined;
  isLeadSession?: ((sessionId: string) => boolean) | undefined;
  steerSession?: ((sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>) | undefined;
  abortSession?: ((sessionId: string) => Promise<void>) | undefined;
  stopSubagents?: ((sessionId: string) => Promise<void>) | undefined;
  backgroundSnapshot?: ((sessionId: string) => readonly WireBackgroundCommand[]) | undefined;
  disposeBackground?: ((sessionId: string) => Promise<BoundedSettleResult>) | undefined;
  subagentList?: ((sessionId: string) => Promise<readonly WireSubagentSummary[]>) | undefined;
  archiveSessions?: ((ids: readonly string[]) => Promise<{ failedIds: string[] }>) | undefined;
  cancelSessionWaits?: ((sessionId: string) => Promise<void>) | undefined;
  activeWaitsOf?: ((sessionId: string) => number) | undefined;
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
  sendToSession: (sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>;
  readSessionMetadata?: ((sessionId: string) => Promise<Record<string, WireJson>>) | undefined;
  findSession: (sessionId: string, directory: string) => Promise<SessionSummary | null>;
  attachSession: (sessionId: string, directory: string) => Promise<void>;
  isSessionRemoved: (sessionId: string) => boolean;
  isDeletionFrozen: (sessionId: string) => boolean;
  publishCreated: (summary: SessionSummary) => void;
  getSubsessionNewTaskPrompt: () => Promise<SubsessionNewTaskPrompt>;
  isSubsessionWaitsEnabled?: (() => Promise<boolean>) | undefined;
  isSubsessionLeadEnabled?: (() => Promise<boolean>) | undefined;
  isSessionInPlanMode?: ((sessionId: string) => boolean) | undefined;
  isSubsessionLeadWakeImmediately?: (() => Promise<boolean>) | undefined;
  isSubsessionLeadModelApproval?: (() => Promise<boolean>) | undefined;
  sessionWakeBudget?: import('./session-wake-budget.js').SessionWakeBudget | undefined;
  onArchivedSessions?: ((ids: readonly string[]) => Promise<void>) | undefined;
  toolResponses: Pick<ToolResponseRegistry, 'forSession'>;
  visualizations: VisualizationForkPort;
  sendHostNote?: ((sessionId: string, content: string, options?: { customType?: string; persistWhenIdle?: boolean }) => Promise<void>) | undefined;
  reloadSession?: ((sessionId: string) => Promise<void>) | undefined;
  leadDataDir?: (string | undefined) | undefined;
  leadMetadataStore?: MetadataStore | null | undefined;
  isArchivedSession?: ((sessionId: string) => Promise<boolean> | boolean) | undefined;
  compactSession?: ((sessionId: string) => Promise<void>) | undefined;
  contextTokensOf?: ((sessionId: string) => Promise<number | null>) | undefined;
  contextWindowOf?: ((sessionId: string) => Promise<number | null>) | undefined;
  modelFamilyOf?: ((sessionId: string) => string) | undefined;
  lastTurnEndedAtOf?: ((sessionId: string) => number | null) | undefined;
  cacheWarmingKeepsWarm?: ((sessionId: string) => Promise<boolean>) | undefined;
  publishProposals?: ((parentSessionId: string, proposals: import('@pialo/contracts').SubsessionProposal[]) => void) | undefined;
  publishQueuedNotes?: ((snapshot: import('@pialo/contracts').SubsessionQueuedNotesSnapshot) => void) | undefined;
  publishLineageChanged?: ((payload: import('@pialo/contracts').SessionLineageChangedPush) => void) | undefined;
}

interface CompletionAcknowledgement {
  current: ((sessionId: string, executionId: string) => void) | undefined;
}

export interface DelegationWiring {
  subagents: SubagentsRuntime;
  subsessions: SubsessionsRuntime;
  lead: ReturnType<typeof attachSessionLead>;
  leadRoutes: ReturnType<typeof createSessionLeadRoutes>;
  leadExtension: (sessionId: string, directory: string) => (pi: Parameters<typeof registerLeadTools>[0]) => void;
  setting: ReturnType<typeof createDelegationSettingController>;
  subagentsExtension: (sessionId: string, directory: string) => InlineExtension;
  subsessionsExtension: (sessionId: string, directory: string, lineage: import('@pialo/contracts').SessionLineage | null) => InlineExtension;
}

const subagentWorktreePort: SubagentWorktreePort = {
  headCommit,
  hasChangesOrCommits,
  branchCommit,
  waitForReady: async (directory) => {
    await waitForActiveWorktreeBootstrap(directory);
    const status = await getWorktreeBootstrapStatus(directory);
    if (status.status === 'failed') throw new Error('The worktree checkout failed to initialize.');
    if (status.phase !== 'setup-ready') throw new Error('The worktree checkout is not ready.');
  },
  create: async ({ projectDirectory, branch, startRef }) => {
    const created = await createWorktree(projectDirectory, { mode: 'new', branchName: branch, startRef });
    return { directory: created.path, branch: created.branch || branch };
  },
  list: async (projectDirectory) => (await getWorktrees(projectDirectory))
    .map((entry) => ({ path: entry.path, branch: entry.branch || null })),
  remove: async ({ projectDirectory, directory, branch, baseCommit }) => {
    await removeWorktree(projectDirectory, { directory, deleteLocalBranch: false, force: false });
    if (branch && await branchCommit(projectDirectory, branch) === baseCommit) {
      await deleteBranch(projectDirectory, branch, { force: true, ifExists: true });
    }
  },
};

export interface LineageWriter {
  appendManagedLineage: (childSessionId: string, leadSessionId: string) => Promise<void>;
  rollBackLineage: (childSessionId: string) => Promise<void>;
}

export function createLineageWriter(dependencies: {
  sessionEntry: (sessionId: string) => PiSessionEntry | undefined;
  coldManagerOf?: ((sessionId: string) => Promise<SessionManager | null>) | undefined;
}): LineageWriter {
  const write = async (sessionId: string, writeLineage: (manager: SessionManager) => void): Promise<void> => {
    const entry = dependencies.sessionEntry(sessionId);
    if (entry) {
      writeLineage(entry.session.sessionManager);
      return;
    }
    const manager = dependencies.coldManagerOf ? await dependencies.coldManagerOf(sessionId) : null;
    if (!manager) throw new Error(`Unknown subsession: ${sessionId}`);
    writeLineage(manager);
    invalidateSessionDiscoveryCache();
  };
  return {
    appendManagedLineage: (childSessionId, leadSessionId) => write(childSessionId, (manager) => (
      appendSessionLineage(manager, { kind: 'subsession', parentSessionId: leadSessionId, ownership: 'managed', depth: 1 })
    )),
    rollBackLineage: (childSessionId) => write(childSessionId, (manager) => (
      appendDetachedSessionLineage(manager, { reason: 'handover_rollback' })
    )),
  };
}

export function createDelegationWiring(dependencies: DelegationWiringDependencies): DelegationWiring {
  const { trust, catalog } = dependencies;
  const leadModelApprovalGate = createLeadModelApprovalGate();
  const appendLineage = (sessionId: string, lineage: Parameters<typeof appendSessionLineage>[1]): void => {
    const entry = dependencies.sessionEntry(sessionId);
    if (!entry) throw new Error(`Unknown subsession: ${sessionId}`);
    appendSessionLineage(entry.session.sessionManager, lineage);
  };
  const operations = createDelegationOperations({
    dataDir: dependencies.dataDir,
    createSession: dependencies.createSession,
    findSession: dependencies.findSession,
    appendLineage,
    parentLineageOf: (parentSessionId) => {
      const entry = dependencies.sessionEntry(parentSessionId);
      return entry ? lineageOfManager(entry.session.sessionManager) : null;
    },
    isSubsession: (parentSessionId) => {
      const entry = dependencies.sessionEntry(parentSessionId);
      return entry ? lineageOfManager(entry.session.sessionManager) !== null : false;
    },
    prompt: (sessionId, text) => dependencies.promptSession(sessionId, text, { expandPromptTemplates: false, turnOrigin: 'agent' }),
    worktree: subagentWorktreePort,
    isLinkedWorktree: isLinkedWorktreeDirectory,
    captureFork: (parentSessionId, toolCallId) => {
      const entry = dependencies.sessionEntry(parentSessionId);
      return entry ? captureSessionForkSnapshot(entry.session.sessionManager, toolCallId) : null;
    },
    applyForkSnapshot: async (input) => {
      let entry = dependencies.sessionEntry(input.sessionId);
      if (!entry) {
        await dependencies.attachSession(input.sessionId, input.directory);
        entry = dependencies.sessionEntry(input.sessionId);
      }
      if (!entry) throw new Error(`Unknown subsession: ${input.sessionId}`);
      const entryIdRemap = writeSubsessionForkSnapshot(entry.session.sessionManager, input.snapshot);
      await cloneForkVisualizations(dependencies.visualizations, input.snapshot.parentSessionId, input.sessionId, entryIdRemap);
      entry.session.refreshContext();
    },
  });
  const rootSessionIdOf = (sessionId: string): string => {
    let current = sessionId;
    const visited = new Set<string>();
    while (!visited.has(current)) {
      visited.add(current);
      const entry = dependencies.sessionEntry(current);
      const parent = entry ? lineageOfManager(entry.session.sessionManager)?.parentSessionId : undefined;
      if (!parent) break;
      current = parent;
    }
    return current;
  };
  const completionAcknowledgement: CompletionAcknowledgement = { current: undefined };
  const subagentsDeps: Parameters<typeof createSubagentsRuntime>[0] = {
    dataDir: dependencies.dataDir,
    agentDir: dependencies.agentDir,
    trust,
    images: dependencies.images,
    getParent: (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      return entry ? { session: entry.session, runtime: entry.generation.runtime } : undefined;
    },
    rootSessionId: rootSessionIdOf,
    buildSettings: buildSessionSettings,
    isPackageEnabled: dependencies.isPackageEnabled,
    resolveOwnerDirectory: dependencies.directoryOf,
    attachSession: dependencies.attachSession,
    findSession: dependencies.findSession,
    isSessionRemoved: dependencies.isSessionRemoved,
    isDeletionFrozen: dependencies.isDeletionFrozen,
    publishCreated: dependencies.publishCreated,
    publishResources: dependencies.publishResources,
    sendCompletion: (sessionId, execution) => setting.enqueueSubagentCompletion(dependencies.sessionEntry(sessionId), execution),
    acknowledgeCompletion: (sessionId, executionId) => completionAcknowledgement.current?.(sessionId, executionId),
    isDelegationEnabled: () => trust.isSubagentsEnabled(),
    loadDefinitions: (directory) => catalog.agents.load(directory),
    worktree: subagentWorktreePort,
    visualizations: dependencies.visualizations,
  };
  if (dependencies.isSessionInPlanMode) subagentsDeps.isParentInPlanMode = dependencies.isSessionInPlanMode;
  const runtime = createSubagentsRuntime(subagentsDeps);
  const subagents = withOwnerTreeLock(dependencies.dataDir, runtime);
  const setting = createDelegationSettingController({
    isEnabled: {
      subagents: () => trust.isSubagentsEnabled(),
      subsessions: () => trust.isSubsessionsEnabled(),
    },
    stopActive: (key) => (key === 'subagents' ? subagents.stopActive() : Promise.resolve()),
    sessions: dependencies.sessions,
    inputQueue: dependencies.inputQueue,
    onChanged: dependencies.publishSettingChanged,
    sendCompletion: ({ session }, content, details) => dependencies.sendCompletion(session.sessionId, content, details),
  });
  completionAcknowledgement.current = (sessionId, executionId) => setting.acknowledgeSubagentResult(
    dependencies.sessionEntry(sessionId),
    executionId,
  );
  const isSubsessionOf = (sessionId: string): boolean => {
    const entry = dependencies.sessionEntry(sessionId);
    return entry ? lineageOfManager(entry.session.sessionManager) !== null : false;
  };
  let leadRuntimeRef: ReturnType<typeof attachSessionLead> | null = null;
  const subsessionsDeps: Parameters<typeof createSubsessionsRuntime>[0] = {
    dataDir: dependencies.dataDir,
    trust,
    operations,
    getSessionEntry: dependencies.sessionEntry,
    getParent: (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      return entry ? { session: entry.session, runtime: entry.generation.runtime } : undefined;
    },
    isSubsession: isSubsessionOf,
    parentLineageOf: (parentSessionId) => {
      const entry = dependencies.sessionEntry(parentSessionId);
      return entry ? lineageOfManager(entry.session.sessionManager) : null;
    },
    isDeletionFrozen: dependencies.isDeletionFrozen,
    isSessionRemoved: dependencies.isSessionRemoved,
    listSessions: dependencies.listSessions,
    listLiveEntries: dependencies.listLiveEntries,
    loadDefinitions: (directory) => catalog.agents.load(directory),
    createSubsession: async (input) => {
      const summary = await withSessionTreeLock(dependencies.dataDir, input.parentSessionId, () => operations.createSubsession(input));
      if (input.ownership === 'managed') {
        await dependencies.metadata?.mirrorOperatorChild(summary.sessionId, input.parentSessionId, summary.directory).catch((error: Error) => {
          console.warn(`[pi] operator-child metadata mirror failed for ${summary.sessionId}`, error);
        });
      }
      return summary;
    },
    getSubsessionNewTaskPrompt: dependencies.getSubsessionNewTaskPrompt,
    toolResponses: dependencies.toolResponses,
    promoteSubagent: (input) => subagents.promoteSubagent(input),
    sendHostReport: dependencies.sendHostReport,
    parentBranchHasDelivery: dependencies.parentBranchHasDelivery,
    ownWorkProbe: dependencies.ownWorkProbe,
    watchdogActivity: dependencies.watchdogActivity,
    isLeadSession: dependencies.isLeadSession,
    steerSession: dependencies.steerSession,
    abortSession: dependencies.abortSession,
    stopSubagents: dependencies.stopSubagents,
    backgroundSnapshot: dependencies.backgroundSnapshot,
    disposeBackground: dependencies.disposeBackground,
    subagentList: dependencies.subagentList,
    archiveSessions: dependencies.archiveSessions,
    cancelSessionWaits: dependencies.cancelSessionWaits,
    activeWaitsOf: dependencies.activeWaitsOf,
    ensureAttached: dependencies.attachSession,
    readMessages: dependencies.readMessages,
    searchSessions: dependencies.searchSessions,
    isToolSearchEnabled: dependencies.isToolSearchEnabled,
    sendToSession: dependencies.sendToSession,
    sendHostNote: dependencies.sendHostNote,
    reloadSession: dependencies.reloadSession,
    publishProposals: dependencies.publishProposals,
    publishQueuedNotes: dependencies.publishQueuedNotes,
    publishLineageChanged: dependencies.publishLineageChanged,
    publishMetadataChanged: dependencies.publishMetadataChanged,
    metadata: dependencies.metadata,
    coldManagerOf: dependencies.coldManagerOf,
    readSessionMetadata: dependencies.readSessionMetadata,
    isSubsessionWaitsEnabled: dependencies.isSubsessionWaitsEnabled,
    isLeadImmediateWake: dependencies.isSubsessionLeadWakeImmediately,
    beforeManagedStart: async ({ parentSessionId, toolCallId, title, modelRef, signal }) => {
      const currentLead = leadRuntimeRef;
      if (!currentLead) return;
      await leadModelApprovalGate.ensureApproved({
        parentSessionId,
        toolCallId,
        title,
        modelRef,
        isEnabled: async () => trust.isSubsessionsEnabled() && await (dependencies.isSubsessionLeadEnabled?.() ?? true) && await (dependencies.isSubsessionLeadModelApproval?.() ?? false),
        isActiveLead: (sessionId) => currentLead.isActiveLead(sessionId),
        readApprovedModels: (sessionId) => currentLead.readApprovedModels(sessionId),
        approveModel: (sessionId, approved) => currentLead.approveModel(sessionId, approved),
        requestApproval: (anchor, promptTitle, options, abortSignal) => {
          const entry = dependencies.sessionEntry(parentSessionId);
          if (!entry) return Promise.resolve({ choice: undefined });
          return entry.webUi.toolCallDialog.selectForToolCallWithReason(anchor, promptTitle, options, abortSignal ? { signal: abortSignal } : undefined);
        },
        signal,
      });
    },
    budget: dependencies.sessionWakeBudget,
    onArchivedSessions: dependencies.onArchivedSessions,
  };
  if (dependencies.isSessionInPlanMode) subsessionsDeps.isSessionInPlanMode = dependencies.isSessionInPlanMode;
  const subsessions = createSubsessionsRuntime(subsessionsDeps);

  const quietLeads = new Set<string>();
  const leadDataDir = dependencies.leadDataDir ?? dependencies.dataDir;
  const lead = attachSessionLead({
    dataDir: leadDataDir,
    metadataStore: dependencies.leadMetadataStore ?? null,
    hasLineageHistory: async (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      const manager = entry ? entry.session.sessionManager : (dependencies.coldManagerOf ? await dependencies.coldManagerOf(sessionId) : null);
      return manager ? hasAnySessionLineageHistory(manager) : false;
    },
    summaryOf: (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      if (!entry) return null;
      return {
        sessionId,
        directory: entry.directory,
        title: entry.session.sessionName ?? sessionId,
        model: null,
        thinkingLevel: 'medium',
        isStreaming: entry.session.isStreaming === true,
        messageCount: 0,
        updatedAt: 0,
        live: true,
      } satisfies SessionSummary;
    },
    isArchived: dependencies.isArchivedSession,
    activeChildrenOf: async (sessionId) => (await dependencies.listSessions()).filter((session) => session.lineage?.parentSessionId === sessionId && session.archivedAt === undefined).map((session) => session.sessionId),
    sameProject: (left, right) => sameProjectStorageDirectory(left, right),
    withTreeLock: async (sessionId, operation) => withSessionTreeLock(dependencies.dataDir, sessionId, async () => operation()),
    ...createLineageWriter({ sessionEntry: dependencies.sessionEntry, coldManagerOf: dependencies.coldManagerOf }),
    registerDispatch: (childSessionId, leadSessionId) => {
      subsessions.registerManagedChild({ parentSessionId: leadSessionId, childSessionId });
    },
    releaseDispatch: (childSessionId) => subsessions.releaseManagedChild(childSessionId),
    reloadSession: dependencies.reloadSession ?? (async () => {}),
    wakeLead: (leadSessionId, note) => dependencies.sendHostReport(leadSessionId, note, { details: { kind: 'lead-handover' }, wakeIfIdle: true }),
    isBusy: (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      return entry !== undefined && !entry.disposed && (
        entry.session.isStreaming === true
        || entry.awaitingSettlement === true
        || entry.manualCompactionInProgress === true
        || entry.piCompactionInProgress === true
        || entry.treeNavigationInProgress === true
        || entry.delegationTransition !== undefined
      );
    },
    hasPendingDialog: (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      return entry !== undefined && !entry.disposed && (
        entry.toolResponses.hasPending() || entry.webUi.pending() !== null
      );
    },
    hasPendingInput: (sessionId) => {
      const entry = dependencies.sessionEntry(sessionId);
      if (entry !== undefined && !entry.disposed && (
        entry.session.pendingMessageCount > 0
        || entry.heldInputs !== undefined
        || (entry.inputAdmissions ?? 0) > 0
      )) return true;
      return subsessions.hasPendingDeliveryForParent(sessionId);
    },
    lastTurnEndedAtOf: dependencies.lastTurnEndedAtOf ?? (() => null),
    contextTokensOf: dependencies.contextTokensOf ?? (async () => null),
    contextWindowOf: dependencies.contextWindowOf ?? (async () => null),
    modelFamilyOf: dependencies.modelFamilyOf ?? (() => ''),
    cacheWarmingKeepsWarm: dependencies.cacheWarmingKeepsWarm ?? (async () => false),
    quiet: {
      isQuiet: (sessionId) => quietLeads.has(sessionId),
      mark: (sessionId) => { quietLeads.add(sessionId); },
      clear: (sessionId) => { quietLeads.delete(sessionId); },
    },
    compact: dependencies.compactSession ?? (async () => {}),
    onCompactCancelled: (sessionId) => { quietLeads.delete(sessionId); },
    publishMetadataChanged: (sessionId, directory, metadata) => {
      // SAFETY: the Lead carrier record is the JSON object the metadata channel carries.
      dependencies.publishMetadataChanged?.(sessionId, directory, metadata as Record<string, WireJson>);
    },
    directoryOf: (sessionId) => dependencies.sessionEntry(sessionId)?.directory ?? dependencies.knownDirectoryOf?.(sessionId) ?? '',
  });
  leadRuntimeRef = lead;
  const leadRoutes = createSessionLeadRoutes(lead);

  return {
    subagents,
    subsessions,
    lead,
    leadRoutes,
    leadExtension: (sessionId: string, directory: string) => (pi: Parameters<typeof registerLeadTools>[0]): void => {
      registerLeadTools(pi, {
        sessionId,
        directory,
        briefStore: lead.briefStore,
        isActiveLead: () => lead.isActiveLead(sessionId),
        isEnabled: async () => trust.isSubsessionsEnabled() && await (dependencies.isSubsessionLeadEnabled?.() ?? true),
        isModelApprovalEnabled: () => dependencies.isSubsessionLeadModelApproval?.() ?? false,
        readDismissedSuggestions: () => lead.readDismissedSuggestions(sessionId),
        writeDigest: (digest, filteredSuggestions) => lead.writeDigest({ sessionId, digest, filteredSuggestions }),
        writeDismissedSuggestions: (dismissed) => lead.writeDismissedSuggestions({ sessionId, dismissed }),
        handleBeforeCompact: (target, preparation) => lead.handleBeforeCompact(target, preparation),
      });
    },
    setting,
    subagentsExtension: (sessionId, directory) => {
      const extDeps: Parameters<typeof createDelegationExtension>[0] = {
        isEnabled: () => trust.isSubagentsEnabled(),
        registerTools: (pi) => subagents.registerTools(pi, sessionId, directory),
        announceRoles: (initialUserMessage) => subagents.beginTurn(sessionId, directory, initialUserMessage),
      };
      if (dependencies.isSessionInPlanMode) {
        extDeps.isInPlanMode = () => dependencies.isSessionInPlanMode?.(sessionId) === true;
      }
      return createDelegationExtension(extDeps);
    },
    subsessionsExtension: (sessionId, directory, lineage) => subsessions.extension(sessionId, directory, lineage),
  };
}

export function withOwnerTreeLock(dataDir: string, runtime: SubagentsRuntime): SubagentsRuntime {
  return {
    ...runtime,
    promoteSubagent: (input) => withSessionTreeLock(dataDir, input.ownerSessionId, () => runtime.promoteSubagent(input)),
  };
}
