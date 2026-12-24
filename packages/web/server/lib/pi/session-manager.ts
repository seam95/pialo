import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import {
  createAgentSession,
  type AgentSession,
  type CreateAgentSessionOptions, type SessionManager, type SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type { ToolResultMessage } from '@earendil-works/pi-ai';
import { clampThinkingLevel } from '@earendil-works/pi-ai/models';
import {
  normalizeSessionTitle,
  type AgentSettlement,
  type ModelRef,
  type ResolvedDelegationConfig,
  type SessionContextBreakdown,
  type SessionContextBreakdownScope,
  type SessionContextRequestScope,
  type SessionContextRequestSnapshot,
  type SessionDirectoryWorktreeDescriptor,
  type SessionEventPayload,
  type SessionLineage,
  type SessionQueueContent,
  type SessionStateRecord,
  type SessionState,
  type SessionStats,
  type SessionSummary,
  type StopReason,
  type ThinkingLevel,
  type TranscriptMessage,
  type WireJson,
  type WireModel,
} from '@pialo/contracts';
import { activateLoadedCodemode } from './codemode-activation.js';
import { appendDelegationConfig, readDelegationConfig } from './delegation-config.js';
import { PiHostError } from './errors.js';
import { createSessionContextReader } from './session-context.js';
import { projectSessionEvent } from './event-projection.js';
import { assistantCaptureMessagesOf, observeAppendedMessageEntryIds, turnEntryIdOf } from './message-entry-ids.js';
import { createAssistantTimingTracker, observeAssistantTiming } from './assistant-timing.js';
import { applyPromptDisplay, stampDeferredDelivery, turnOriginOf } from './prompt-display.js';
import type { ExtensionsHost } from './extensions-host.js';
import { type ImageSource, type ImageStore } from './image-store.js';
import { createSessionImageSource } from './session-image-source.js';
import { createSessionIdleReaper, type SessionIdleReaperOptions } from './session-idle-reaper.js';
import { trashDeletionTranscript } from './session-deletion-journal.js';
import type { SavedModelRef, SessionDisk } from './session-disk.js';
import { sessionSummaryOf, type ReadTranscriptPageInput } from './session-disk.js';
import { listSessionsUnderRoots as listRoots } from './session-root-listing.js';
import { deliverHostMessage, type HostMessageDelivery } from './session-host-message.js';
import type { DisposeDirectoryOptions, PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import { createSessionReader } from './session-reader.js';
import { createSessionAttacher } from './session-attacher.js';
import { createSessionDirectoryIndex } from './session-directory-index.js';
import { publishSessionModel, resolveSessionModel } from './session-model.js';
import { scheduleDeferredReload } from './session-lifecycle.js';
import { appendSessionLineage, hasAnySessionLineageHistory, lineageOfManager } from './session-lineage.js';
import { cloneForkVisualizations, writeSubsessionForkSnapshot, type SessionForkSnapshot } from './session-fork-snapshot.js';
import type { VisualizationLifecyclePort } from '../visualize/store.js';
import { isDanglingInteractiveToolCall } from './session-repair.js';
import { applyActivityEvent } from './session-activity.js';
import { applyQueueUpdate, createSessionQueue, hasPendingUserSteering, queueStateOf, type SessionQueue, type SessionQueueDependencies } from './session-queue.js';
import type { SessionTitleController } from './session-title.js';
import type { PiRuntimeGeneration, PiRuntimeGenerationRuntime } from './runtime-generation.js';
import { deriveSessionState, type SessionStateStore } from './session-state.js';
import type { ToolResponseRegistry } from './tool-responses.js';
import { toolResponseMessageText } from './tool-responses.js';
import type { WebUiRuntime } from './web-ui-context.js';

const warnVisualizationFailure = (sessionId: string) => (error: Error): void => console.warn(`[pi] a visualization change did not settle for ${sessionId}`, error);

const canonicalDirectoryOf = (directory: string): string => {
  const resolved = path.resolve(directory);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
};

export interface PiSessionManagerDependencies extends Pick<SessionQueueDependencies, 'onUserInputQueued' | 'onUserSteeringDrained'> {
  lifecycle: SessionLifecycle;
  disk: SessionDisk;
  images: ImageStore;
  stateStore: SessionStateStore;
  generation: PiRuntimeGenerationRuntime;
  buildSettings: (
    cwd: string,
    projectTrusted: boolean,
    isPackageEnabled?: (declaration: import('@earendil-works/pi-coding-agent').PackageSource, scope: 'user' | 'project') => boolean,
  ) => SettingsManager;
  isPiResourceTrusted: (directory: string) => boolean;
  isPackageEnabled?: (declaration: import('@earendil-works/pi-coding-agent').PackageSource, scope: 'user' | 'project') => boolean;
  extensions: ExtensionsHost;
  readStaticMcpTools?: (directory: string) => import('./session-context.js').StaticContextToolInfo[];
  visualizations: VisualizationLifecyclePort;
  toolResponses: ToolResponseRegistry;
  webUiRuntime: WebUiRuntime;
  titles: SessionTitleController;
  subagentImageFallback?: { find: (parentSessionId: string, hash: string) => import('./image-store.js').ImageBlock | null };
  publishEvent: (payload: SessionEventPayload) => void;
  publishState: (record: SessionStateRecord) => void;
  publishCreated: (summary: SessionSummary) => void;
  publishDeleted: (payload: { sessionId: string; directory: string }) => void;
  notifyResourcesChanged?: (directory: string) => void;
  trash: (target: string) => Promise<void>;
  onSessionDisposed?: (sessionId: string, entry?: PiSessionEntry) => void | Promise<void>;
  onSessionDeleted?: (sessionId: string, directory: string) => void | Promise<void>;
  sessionDirectoryChanged?: (payload: { sessionId: string; from: string; to: string; worktree?: SessionDirectoryWorktreeDescriptor }) => void;
  onAfterSessionSettled?: (sessionId: string, info: { aborted: boolean }) => void;
  shouldEndTurn?: (sessionId: string) => boolean;
  onSessionSettled?: (sessionId: string) => void;
  onTurnToolResults?: (sessionId: string, session: AgentSession, results: readonly ToolResultMessage[]) => void;
  onUserMessageStarted?: (sessionId: string, hasPendingSteering: boolean) => void;
  hasBackgroundWork?: (sessionId: string) => boolean;
  isSessionProtected?: (sessionId: string) => boolean;
  prepareCreatedSession?: (manager: SessionManager | null, input: CreateSessionInput) => Promise<void>;
  idleReaper?: SessionIdleReaperOptions;
}

export interface CreateSessionInput {
  id?: string;
  directory: string;
  projectId?: string;
  title?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  delegation?: ResolvedDelegationConfig;
  lineage?: SessionLineage;
  forkSnapshot?: SessionForkSnapshot;
  planMode?: boolean;
}

export interface PiSessionManager {
  create: (input: CreateSessionInput) => Promise<SessionSummary>;
  list: (input: {
    directory?: string;
    directories?: string[];
    projectId?: string;
  }) => Promise<{ sessions: SessionSummary[]; errors?: Array<{ directory: string; error: string }> }>;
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
  stateList: (input: { directory?: string }) => SessionStateRecord[];
  directoryOf: (sessionId: string, directory?: string) => Promise<string | null>;
  knownDirectoryOf: (sessionId: string) => string | undefined;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  ensureAttachedById: (sessionId: string) => Promise<PiSessionEntry>;
  prompt: SessionQueue['prompt'];
  steer: SessionQueue['steer'];
  followUp: SessionQueue['followUp'];
  startScheduledPrompt: SessionQueue['startScheduledPrompt'];
  inputQueue: Pick<SessionQueue, 'holdInputs' | 'resumeInputs' | 'startPlanExecutionTurn'>;
  clearQueue: (sessionId: string, requireTextOnly?: boolean) => SessionQueueContent;
  removeQueued: SessionQueue['remove'];
  abort: (sessionId: string, restoreQueue?: boolean) => Promise<SessionQueueContent | undefined>;
  rename: (input: { directory: string; sessionId: string; title: string }) => Promise<{ title: string }>;
  delete: (input: { directory: string; sessionId: string }) => Promise<{ deleted: true }>;
  dispose: (sessionId: string) => Promise<{ disposed: true }>;
  startIdleReaper: () => void;
  stopIdleReaper: () => void;
  sweepIdleSessions: () => Promise<string[]>;
  disposeDirectoryTree: (
    rootDirectory: string,
    options?: DisposeDirectoryOptions,
  ) => Promise<{ disposed: number; directories: string[] }>;
  listSessionsUnderRoots: (roots: string[]) => Promise<Array<{ sessionId: string; directory: string; path: string }>>;
  relocateSessionDirectory: (input: {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
    lockDirectory?: boolean;
    worktree?: SessionDirectoryWorktreeDescriptor;
  }) => Promise<{ sessionId: string; from: string; to: string; sessionFile: string }>;
  readMessageByEntryId: (
    directory: string,
    sessionId: string,
    entryId: string,
  ) => Promise<TranscriptMessage | null>;
  readTranscriptPage: (input: ReadTranscriptPageInput) => Promise<{
    messages: TranscriptMessage[];
    hasMore: boolean;
    oldestEntryId: string | null;
  }>;
  readLastAssistantReply: (directory: string, sessionId: string, maxLength?: number) => Promise<{ text: string; messageId?: string }>;
  readLastAssistantText: (directory: string, sessionId: string, maxLength?: number) => Promise<string>;
  setModel: (sessionId: string, model: ModelRef) => Promise<{ model: WireModel }>;
  setThinkingLevel: (sessionId: string, level: ThinkingLevel) => Promise<{ level: ThinkingLevel }>;
  compact: (sessionId: string, instructions?: string) => Promise<{ compacted: true }>;
  getStats: (sessionId: string, directory?: string) => Promise<{ stats: SessionStats }>;
  getContextBreakdown: (input: SessionContextBreakdownScope) => Promise<SessionContextBreakdown>;
  getContextRequest: (input: SessionContextRequestScope) => Promise<SessionContextRequestSnapshot>;
  acknowledgeCompletion: (sessionId: string, completionId: string) => { record: SessionStateRecord };
  reload: (sessionId: string) => Promise<{ reloaded: true }>;
  reloadDirectory: (directory: string) => Promise<{ reloaded: number; deferred: number }>;
  activeDirectories: () => string[];
  sendHostMessage: (
    sessionId: string,
    message: HostMessageDelivery,
  ) => Promise<void>;
  respondToTool: (
    sessionId: string,
    toolCallId: string,
    response: Record<string, WireJson>,
  ) => Promise<{ handled: boolean }>;
  sessionEntry: (sessionId: string) => PiSessionEntry | undefined;
  refreshState: (sessionId: string) => void;
  shutdown: (timeoutMs?: number) => Promise<void>;
  imageSource: () => ImageSource;
}

interface SettlementMessage {
  role: string;
  stopReason?: StopReason;
  errorMessage?: string;
}

function settlementOf(event: { messages: readonly SettlementMessage[] }): AgentSettlement | null {
  const assistant = [...event.messages].reverse().find((message) => message.role === 'assistant');
  if (!assistant) return null;
  const settlement: AgentSettlement = { stopReason: assistant.stopReason ?? 'pending' };
  if (assistant.errorMessage !== undefined) settlement.errorMessage = assistant.errorMessage;
  return settlement;
}

export function createPiSessionManager(
  dependencies: PiSessionManagerDependencies,
): PiSessionManager {
  const { lifecycle, disk, images, stateStore, generation } = dependencies;
  const subagentImageFallback = dependencies.subagentImageFallback;
  const attaching = new Map<string, Promise<void>>();
  const knownSessionDirectories = createSessionDirectoryIndex();
  const sessionOps = new Map<string, Promise<unknown>>();
  const serializeSessionOp = <Result>(sessionId: string, operation: () => Promise<Result>): Promise<Result> => {
    const previous = sessionOps.get(sessionId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(operation);
    const sentinel = next.then(() => undefined, () => undefined);
    sessionOps.set(sessionId, sentinel);
    void sentinel.finally(() => {
      if (sessionOps.get(sessionId) === sentinel) sessionOps.delete(sessionId);
    });
    return next;
  };
  const attacher = createSessionAttacher({
    lifecycle,
    disk,
    index: knownSessionDirectories,
    stateStore,
    serialize: serializeSessionOp,
    attaching,
    openSession: (sessionId, directory) => attachOnce(sessionId, directory),
  });
  const { ensureAttached, ensureAttachedById } = attacher;

  const buildResourceLoader = async (
    cwd: string,
    settings: SettingsManager,
    sessionId: string,
    delegation?: ResolvedDelegationConfig,
    lineage?: SessionLineage | null,
  ) => dependencies.extensions.buildResourceLoader(cwd, settings, sessionId, delegation, lineage);

  const sessionSettings = (directory: string): SettingsManager => dependencies.buildSettings(
    directory,
    dependencies.isPiResourceTrusted(directory),
    dependencies.isPackageEnabled,
  );

  const preserveUnreadReceipt = (entry: PiSessionEntry, state: SessionState): SessionState => {
    if (entry.lastSettlement !== null || entry.runId !== null || entry.session.isStreaming) return state;
    const persisted = stateStore.get(entry.session.sessionId)?.state;
    if (!persisted?.completionUnread || !persisted.completion) return state;
    return { ...state, completion: persisted.completion, completionUnread: true };
  };

  const publishEntryState = (entry: PiSessionEntry): SessionStateRecord | undefined => {
    if (lifecycle.isDeleted(entry.session.sessionId)) return undefined;
    const handled = stateStore.handledCompletionId(entry.session.sessionId);
    const dialog = entry.webUi.pending();
    const toolCallId = entry.toolResponses.pendingToolCallId();
    const state = preserveUnreadReceipt(entry, deriveSessionState({
      isStreaming: entry.session.isStreaming,
      pendingMessageCount: entry.session.pendingMessageCount + (entry.heldInputs?.steering.length ?? 0) + (entry.heldInputs?.followUp.length ?? 0),
      lastSettlement: entry.lastSettlement,
      runId: entry.runId,
      cancelled: entry.cancelledRunId !== null && entry.cancelledRunId === entry.runId,
      handledCompletionId: handled,
      pendingDialog: dialog,
      pendingToolCallId: toolCallId,
      backgroundWork: dependencies.hasBackgroundWork?.(entry.session.sessionId) === true,
    }));
    try {
      return stateStore.record(
        entry.session.sessionId,
        entry.directory,
        state,
        entry.projectId,
      );
    } catch (error) {
      console.warn(
        `[pi] session state could not be persisted for ${entry.session.sessionId}`,
        error instanceof Error ? error.message : error,
      );
      return undefined;
    }
  };

  const queue = createSessionQueue({ lifecycle, publishState: publishEntryState, publishEvent: dependencies.publishEvent, claimFirstInputTitle: dependencies.titles.claimFirstInput, startFirstTurnTitle: dependencies.titles.startFirstTurn, onUserInputQueued: dependencies.onUserInputQueued, onUserSteeringDrained: dependencies.onUserSteeringDrained, ensureEntry: ensureAttachedById, hasKnownSession: attacher.hasKnownSession, hasSessionOnDisk: attacher.hasSessionOnDisk });

  const reloadDeferred = (entry: PiSessionEntry): void => scheduleDeferredReload(entry, () => {
    activateLoadedCodemode(entry.session); publishEntryState(entry); dependencies.notifyResourcesChanged?.(entry.directory);
  }, (error) => console.warn(`[pi] deferred reload failed for ${entry.session.sessionId}`, error));

  const attach = async (
    session: AgentSession,
    directory: string,
    projectId: string | undefined,
    runtimeGeneration: PiRuntimeGeneration,
    unavailableSavedModel: SavedModelRef | undefined,
    canAttach: () => boolean,
    openedAt?: number,
  ): Promise<PiSessionEntry> => {
    const sessionId = session.sessionId;
    let terminal: AgentSettlement | null = null;
    const toolResponses = dependencies.toolResponses.forSession(sessionId);
    const webUi = dependencies.webUiRuntime.attachSession({
      sessionId,
      session,
      projectToolInput: (value) => images.project(value, sessionId),
    });
    const entry: PiSessionEntry = {
      session,
      directory,
      generation: runtimeGeneration,
      unavailableSavedModel,
      queuedMessages: { steering: [], followUp: [] },
      nextQueuedMessageId: 1,
      queueRevision: 0,
      lastActivityAt: openedAt ?? Date.now(),
      lastTouchedAt: Date.now(),
      turnStartedAt: null, activeTools: new Map(), lastStreamingPulseAt: 0, toolCallsThisTurn: 0, userInterjections: [],
      lastSettlement: null,
      awaitingSettlement: false,
      cancelledRunId: null,
      runId: null,
      manualCompactionInProgress: false,
      piCompactionInProgress: false,
      pendingReload: null,
      disposed: false,
      toolResponses,
      webUi,
      unsubscribe: () => {},
    };
    if (projectId !== undefined) entry.projectId = projectId;
    const delegatedFinishTurn = session.agent.finishTurn;
    session.agent.finishTurn = async (turn, signal): Promise<{ action: 'end' } | { action: 'continue' } | undefined> => {
      if (dependencies.shouldEndTurn?.(sessionId) === true) return { action: 'end' };
      if (!delegatedFinishTurn) return undefined;
      return await delegatedFinishTurn(turn, signal) ?? undefined;
    };
    observeAssistantTiming(session.sessionManager);
    observeAppendedMessageEntryIds(session.sessionManager);
    const assistantTiming = createAssistantTimingTracker();
    entry.unsubscribe = session.subscribe((event) => {
      assistantTiming.onEvent(event); applyActivityEvent(entry, event, Date.now());
      if (
        event.type === 'agent_start'
        || event.type === 'agent_end'
        || event.type === 'agent_settled'
        || event.type === 'message_start'
        || event.type === 'message_end'
        || event.type === 'queue_update'
        || event.type === 'compaction_end'
      ) {
        entry.lastActivityAt = Date.now();
      }
      if (event.type === 'agent_start') {
        entry.awaitingSettlement = true;
        entry.lastSettlement = null;
      }
      if (event.type === 'message_start' && event.message.role === 'user') {
        entry.runId = randomUUID();
        entry.activeTurnOrigin = turnOriginOf(event.message) ?? 'user';
        dependencies.onUserMessageStarted?.(sessionId, hasPendingUserSteering(entry));
        stampDeferredDelivery(event.message);
      }
      if ((event.type === 'message_start' || event.type === 'message_end') && event.message.role === 'user') applyPromptDisplay(event.message);
      if (event.type === 'agent_end') {
        terminal = settlementOf(event);
      }
      if (event.type === 'turn_end') {
        entry.toolResponses.persistTurn(event.toolResults);
        dependencies.onTurnToolResults?.(sessionId, session, event.toolResults);
      }
      if (event.type === 'queue_update') {
        applyQueueUpdate(entry, event.steering, event.followUp);
      }
      if (event.type === 'thinking_level_changed' && session.model && !entry.unavailableSavedModel) {
        publishSessionModel(dependencies.publishEvent, entry, session.model);
      }
      if (event.type === 'compaction_start') entry.piCompactionInProgress = true;
      if (event.type === 'compaction_end') entry.piCompactionInProgress = false;
      if (event.type === 'agent_start' || event.type === 'message_start' && event.message.role === 'user') publishEntryState(entry);
      if (event.type === 'agent_settled') {
        entry.awaitingSettlement = false;
        if (event.aborted) terminal = { stopReason: 'aborted' };
        entry.lastSettlement = terminal;
        dependencies.onSessionSettled?.(sessionId);
        void dependencies.titles.afterSettled(entry.session, () => lifecycle.get(sessionId) === entry).catch((error: Error) => console.warn(`[pi] session title failed for ${sessionId}`, error));
      }
      const projected = projectSessionEvent(event, terminal, session.sessionId, images, turnEntryIdOf(session.sessionManager, event));
      if (projected.type === 'queue_update') {
        Object.assign(projected, queueStateOf(entry));
      }
      dependencies.publishEvent({ sessionId: session.sessionId, event: projected });
      if (event.type === 'agent_settled') {
        terminal = null;
        publishEntryState(entry);
        reloadDeferred(entry);
        const aborted = event.aborted === true;
        queueMicrotask(() => {
          if (lifecycle.get(sessionId) === entry) dependencies.onAfterSessionSettled?.(sessionId, { aborted });
        });
      }
    });
    await session.bindExtensions({
      mode: 'rpc',
      uiContext: webUi.uiContext,
      onError: (error) => {
        console.warn(`[pi] extension ${error.event} failed in ${sessionId}: ${error.error}`);
      },
    }).catch((error) => {
      entry.unsubscribe();
      session.dispose();
      throw error;
    });
    if (!canAttach()) {
      entry.unsubscribe();
      session.dispose();
      throw new PiHostError('SESSION_NOT_FOUND', `Directory is unavailable: ${directory}`);
    }
    lifecycle.register(entry);
    activateLoadedCodemode(session);
    publishEntryState(entry);
    return entry;
  };

  const createUnreserved = async (input: CreateSessionInput): Promise<SessionSummary> => {
    const directory = await disk.normalizeDirectory(input.directory);
    const token = lifecycle.captureDirectory(directory);
    if (!lifecycle.directoryAccepts(token)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Directory is unavailable: ${directory}`);
    }
    const runtimeGeneration = await generation.getGeneration();
    if (input.planMode === true) { if (!dependencies.prepareCreatedSession) throw new PiHostError('INTERNAL_ERROR', 'Plan mode host unavailable.'); await dependencies.prepareCreatedSession(null, input); }
    const sessionManager = await disk.createManager(directory, input.id); if (input.planMode === true) await dependencies.prepareCreatedSession?.(sessionManager, input);
    const settings = sessionSettings(directory);
    const model = input.model ? resolveSessionModel(runtimeGeneration, input.model) : undefined;
    const sessionId = sessionManager.getSessionId();
    const title = input.title !== undefined ? normalizeSessionTitle(input.title) : null;
    if (title) sessionManager.appendSessionInfo(title);
    if (input.delegation) appendDelegationConfig(sessionManager, input.delegation);
    if (input.forkSnapshot) {
      const { parentSessionId } = input.forkSnapshot;
      const entryIdRemap = writeSubsessionForkSnapshot(sessionManager, input.forkSnapshot);
      await cloneForkVisualizations(dependencies.visualizations, parentSessionId, sessionId, entryIdRemap);
    }
    if (input.lineage) appendSessionLineage(sessionManager, input.lineage);
    lifecycle.markPreparing(sessionId);
    try {
      const options: CreateAgentSessionOptions = {
        cwd: directory,
        sessionManager,
        settingsManager: settings,
        modelRuntime: runtimeGeneration.runtime,
        resourceLoader: await buildResourceLoader(directory, settings, sessionId, input.delegation, input.lineage ?? null),
      };
      if (model !== undefined) options.model = model;
      if (input.thinkingLevel !== undefined) options.thinkingLevel = input.thinkingLevel;
      const { session } = await createAgentSession(options);
      if (!lifecycle.directoryAccepts(token)) {
        session.dispose();
        throw new PiHostError('SESSION_NOT_FOUND', `Directory is unavailable: ${directory}`);
      }
      const entry = await attach(session, directory, input.projectId, runtimeGeneration, undefined, () => lifecycle.directoryAccepts(token));
      knownSessionDirectories.remember(sessionId, directory);
      idleReaper.requestSweep();
      const summary = await disk.presentSummary(sessionSummaryOf(entry));
      dependencies.publishCreated(summary);
      return summary;
    } finally {
      lifecycle.unmarkPreparing(sessionId);
    }
  };
  const create = async (input: CreateSessionInput): Promise<SessionSummary> => {
    const { id } = input;
    if (id === undefined) return createUnreserved(input);
    lifecycle.reserveSessionId(id);
    return createUnreserved(input).finally(() => lifecycle.unmarkPreparing(id));
  };

  const list = async (input: {
    directory?: string;
    directories?: string[];
    projectId?: string;
  }): Promise<{ sessions: SessionSummary[]; errors?: Array<{ directory: string; error: string }> }> => {
    const requested = input.directories ?? (input.directory === undefined ? undefined : [input.directory]);
    if (requested === undefined) {
      return { sessions: await disk.listSessions(undefined, input.projectId) };
    }
    const directories: string[] = [];
    const errors: Array<{ directory: string; error: string }> = [];
    for (const candidate of requested) {
      try {
        directories.push(await disk.normalizeDirectory(candidate));
      } catch (cause) {
        errors.push({
          directory: candidate,
          error: cause instanceof Error ? cause.message : String(cause),
        });
      }
    }
    const sessions = directories.length === 0
      ? []
      : await disk.listSessions(directories, input.projectId);
    return errors.length === 0 ? { sessions } : { sessions, errors };
  };

  const attachOnce = async (sessionId: string, directory: string): Promise<void> => {
    const token = lifecycle.captureDirectory(directory);
    if (!lifecycle.directoryAccepts(token) || lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    const runtimeGeneration = await generation.getGeneration();
    const opened = await disk.openManager(sessionId, directory);
    if (!lifecycle.directoryAccepts(token) || lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    const sessionFile = opened.manager.getSessionFile();
    const openedAt = sessionFile === undefined ? undefined : fs.statSync(sessionFile, { throwIfNoEntry: false })?.mtimeMs;
    lifecycle.markPreparing(sessionId);
    try {
      const settings = sessionSettings(directory);
      const lineage = lineageOfManager(opened.manager);
      const delegation = hasAnySessionLineageHistory(opened.manager)
        ? undefined
        : (readDelegationConfig(opened.manager.getBranch()) ?? undefined);
      const options: CreateAgentSessionOptions = {
        cwd: directory,
        sessionManager: opened.manager,
        settingsManager: settings,
        modelRuntime: runtimeGeneration.runtime,
        resourceLoader: await buildResourceLoader(directory, settings, sessionId, delegation, lineage),
      };
      if (opened.model !== undefined) options.model = opened.model;
      if (opened.sessionStartEvent !== undefined) options.sessionStartEvent = opened.sessionStartEvent;
      const { session } = await createAgentSession(options);
      if (!lifecycle.directoryAccepts(token) || lifecycle.isDeleted(sessionId)) {
        session.dispose();
        throw new PiHostError('SESSION_NOT_FOUND', `Directory is unavailable: ${directory}`);
      }
      await attach(session, directory, stateStore.get(sessionId)?.projectId, runtimeGeneration, opened.unavailableSavedModel, () => lifecycle.directoryAccepts(token) && !lifecycle.isDeleted(sessionId), openedAt);
      knownSessionDirectories.remember(sessionId, directory, sessionFile);
      idleReaper.requestSweep();
    } finally {
      lifecycle.unmarkPreparing(sessionId);
    }
  };

  const rename = async (input: {
    directory: string;
    sessionId: string;
    title: string;
  }): Promise<{ title: string }> => {
    const normalized = normalizeSessionTitle(input.title);
    if (!normalized) throw new PiHostError('INVALID_PARAMS', 'Invalid session title');
    const directory = await disk.normalizeDirectory(input.directory);
    await dependencies.titles.runManualRename(input.sessionId, () => disk.renameTranscript(input.sessionId, directory, normalized).then(() => undefined));
    return { title: normalized };
  };

  const deleteSession = async (input: {
    directory: string;
    sessionId: string;
  }): Promise<{ deleted: true }> => {
    const { sessionId } = input;
    const requested = path.resolve(input.directory);
    const directory = lifecycle.pendingDeletion(sessionId)?.directory === requested ? requested : await disk.normalizeDirectory(input.directory);
    return lifecycle.trackDeletion(sessionId, directory, async () => {
      if (!lifecycle.isDeleted(sessionId, directory)) {
        if (lifecycle.tearingDownEntries.has(sessionId)) throw new PiHostError('SESSION_BUSY', 'Session teardown is still in progress');
        const pending = lifecycle.pendingDeletion(sessionId);
        if ((pending?.directory ?? await disk.directoryOf(sessionId, directory)) !== directory) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
        lifecycle.installTombstone(sessionId, directory);
        try {
          let record = pending;
          if (!record) {
            const live = lifecycle.sessions.get(sessionId);
            if (live) { await dependencies.onSessionDisposed?.(sessionId, live); await queue.abort(sessionId, false, live); }
            record = { directory, transcript: await disk.transcriptForDeletion(sessionId, directory) };
            lifecycle.recordDeletion(sessionId, record);
          }
          await trashDeletionTranscript(record.transcript, dependencies.trash, pending ? undefined : () => lifecycle.finishDeletion(sessionId));
        } catch (error) {
          lifecycle.clearTombstone(sessionId);
          throw error;
        }
        dependencies.publishDeleted({ sessionId, directory });
      }
      await lifecycle.dispose(sessionId);
      dependencies.toolResponses.remove(sessionId);
      images.forgetSession(sessionId);
      knownSessionDirectories.forget(sessionId);
      await dependencies.visualizations.removeSession(sessionId).catch(warnVisualizationFailure(sessionId));
      await dependencies.onSessionDeleted?.(sessionId, directory);
      stateStore.remove(sessionId);
      lifecycle.finishDeletion(sessionId);
      return { deleted: true };
    });
  };

  const finalizeDisposal = async (entry: PiSessionEntry) => {
    const { sessionId } = entry.session;
    await dependencies.onSessionDisposed?.(sessionId, entry);
    dependencies.toolResponses.remove(sessionId);
    images.forgetSession(sessionId);
    knownSessionDirectories.forget(sessionId);
    stateStore.remove(sessionId);
  };

  const finalizeDisposalForRelocation = async (entry: PiSessionEntry) => {
    const { sessionId } = entry.session;
    await dependencies.onSessionDisposed?.(sessionId, entry);
    dependencies.toolResponses.remove(sessionId);
    images.forgetSession(sessionId);
  };
  const finalizeIdleEviction = (entry: PiSessionEntry) => {
    const { sessionId } = entry.session;
    dependencies.toolResponses.remove(sessionId);
    images.forgetSession(sessionId);
  };

  const evictIdle = async (sessionId: string): Promise<boolean> => serializeSessionOp(sessionId, async () => {
    const entry = lifecycle.get(sessionId);
    if (!entry || !idleReaper.isReapable(entry)) return false;
    const settled = await lifecycle.dispose(sessionId, undefined, finalizeIdleEviction);
    if (!settled) console.warn(`[pi] idle session ${sessionId} is still shutting down; its next request waits for teardown`);
    return settled;
  });

  const idleReaper = createSessionIdleReaper({
    lifecycle,
    evict: evictIdle,
    hasBackgroundWork: dependencies.hasBackgroundWork,
    isSessionProtected: dependencies.isSessionProtected,
  }, dependencies.idleReaper);

  const dispose = async (sessionId: string): Promise<{ disposed: true }> => {
    await lifecycle.dispose(sessionId, undefined, finalizeDisposal);
    return { disposed: true };
  };

  const disposeDirectoryTree = async (
    rootDirectory: string,
    options: DisposeDirectoryOptions = {},
  ): Promise<{ disposed: number; directories: string[] }> => {
    const directory = fs.existsSync(rootDirectory) ? fs.realpathSync(rootDirectory) : rootDirectory;
    return lifecycle.disposeDirectoryTree(directory, options, finalizeDisposal);
  };

  const setModel = async (
    sessionId: string,
    ref: ModelRef,
  ): Promise<{ model: WireModel }> => {
    const entry = await ensureAttachedById(sessionId);
    if (entry.treeNavigationInProgress) throw new PiHostError('SESSION_BUSY', 'The session is navigating its tree');
    const model = resolveSessionModel(entry.generation, ref);
    await entry.session.setModel(model);
    entry.unavailableSavedModel = undefined;
    return { model: publishSessionModel(dependencies.publishEvent, entry, model) };
  };

  const setThinkingLevel = async (
    sessionId: string,
    level: ThinkingLevel,
  ): Promise<{ level: ThinkingLevel }> => {
    const entry = await ensureAttachedById(sessionId);
    if (entry.treeNavigationInProgress) throw new PiHostError('SESSION_BUSY', 'The session is navigating its tree');
    const model = entry.session.model;
    const clamped = model ? clampThinkingLevel(model, level) : level;
    entry.session.setThinkingLevel(clamped);
    return { level: entry.session.thinkingLevel };
  };

  const compact = async (
    sessionId: string,
    instructions?: string,
  ): Promise<{ compacted: true }> => {
    const entry = await ensureAttachedById(sessionId);
    lifecycle.admitRun(entry);
    if (entry.manualCompactionInProgress || entry.piCompactionInProgress || entry.treeNavigationInProgress || entry.delegationTransition) {
      throw new PiHostError('SESSION_BUSY', 'The session is compacting or applying the delegation setting');
    }
    entry.manualCompactionInProgress = true;
    try {
      await entry.session.compact(instructions);
    } finally {
      entry.manualCompactionInProgress = false;
      reloadDeferred(entry);
    }
    publishEntryState(entry);
    return { compacted: true };
  };

  const reader = createSessionReader({
    lifecycle,
    disk,
    images,
    attaching,
    resolveDirectory: attacher.resolveDirectory,
    remember: knownSessionDirectories.remember,
    touch: (entry) => {
      entry.lastTouchedAt = Date.now();
    },
  });

  const acknowledgeCompletion = (
    sessionId: string,
    completionId: string,
  ) => {
    const record = stateStore.acknowledge(sessionId, completionId);
    if (!record) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    return { record };
  };
  const reload = async (sessionId: string): Promise<{ reloaded: true }> => {
    const entry = await ensureAttachedById(sessionId);
    lifecycle.admitRun(entry);
    if (!entry.session.isIdle || entry.delegationTransition || entry.reloadingInProgress) {
      throw new PiHostError('SESSION_BUSY', 'A running, compacting, or reloading session cannot reload');
    }
    entry.reloadingInProgress = true;
    try {
      await entry.session.reload().then(() => activateLoadedCodemode(entry.session));
    } finally {
      delete entry.reloadingInProgress;
    }
    return { reloaded: true };
  };
  const reloadDirectory = async (directory: string): Promise<{ reloaded: number; deferred: number }> => {
    let reloaded = 0, deferred = 0;
    for (const entry of lifecycle.sessions.values()) {
      if (entry.directory !== directory || entry.disposed) continue;
      if (!entry.session.isIdle || entry.delegationTransition) {
        entry.pendingReload = 'trust';
        deferred += 1;
        continue;
      }
      entry.reloadingInProgress = true;
      try {
        await entry.session.reload().then(() => activateLoadedCodemode(entry.session));
      } finally {
        delete entry.reloadingInProgress;
      }
      publishEntryState(entry);
      reloaded += 1;
    }
    return { reloaded, deferred };
  };

  const sendHostMessage = async (
    sessionId: string,
    message: HostMessageDelivery,
  ): Promise<void> => {
    const entry = await ensureAttachedById(sessionId);
    await deliverHostMessage(entry, sessionId, message);
  };

  const respondToTool = async (
    sessionId: string,
    toolCallId: string,
    response: Record<string, WireJson>,
  ): Promise<{ handled: boolean }> => {
    const entry = await ensureAttachedById(sessionId);
    const accepted = entry.toolResponses.accept(toolCallId, response);
    if (accepted.handled) {
      if (accepted.persisted) {
        await Promise.race([
          accepted.persisted,
          new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 30_000);
            timer.unref?.();
          }),
        ]);
      }
      publishEntryState(entry);
      return { handled: true };
    }
    if (!isDanglingInteractiveToolCall(entry, toolCallId, dependencies.extensions.interactiveToolNames())) {
      throw new PiHostError('INVALID_PARAMS', `The interactive tool call is not waiting for an answer: ${toolCallId}`);
    }
    await entry.session.sendCustomMessage(
      {
        customType: 'tool-response',
        content: toolResponseMessageText(toolCallId, response),
        display: false,
        details: { toolCallId, response },
      },
      { triggerTurn: true },
    );
    publishEntryState(entry);
    return { handled: true };
  };

  const imageSource = (): ImageSource => createSessionImageSource(lifecycle, subagentImageFallback, (sessionId) => {
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId) !== null) return null;
    const known = knownSessionDirectories.get(sessionId);
    if (!known) return null;
    return known.filePath && fs.existsSync(known.filePath) ? known.filePath : disk.locateColdTranscriptFileSync(sessionId, known.directory);
  });

  const listSessionsUnderRoots = (roots: string[]) => listRoots(disk, lifecycle.sessions.values(), roots);

  const relocateSessionDirectory = async (input: {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
    lockDirectory?: boolean;
    worktree?: SessionDirectoryWorktreeDescriptor;
  }) => serializeSessionOp(input.sessionId, async () => {
    const source = path.resolve(input.sourceDirectory);
    const canonicalSource = fs.existsSync(source) ? fs.realpathSync(source) : source;
    const canonicalDestination = canonicalDirectoryOf(input.destinationDirectory);
    if (canonicalSource === canonicalDestination) {
      return { sessionId: input.sessionId, from: canonicalSource, to: canonicalDestination, sessionFile: '' };
    }
    const gatedDirectories = input.lockDirectory === false
      ? []
      : canonicalSource === source ? [source] : [source, canonicalSource];
    for (const directory of gatedDirectories) {
      lifecycle.closeDirectory(directory);
    }
    try {
      const live = lifecycle.sessions.get(input.sessionId);
      const hadLive = Boolean(live);
      if (live) {
        const messages = assistantCaptureMessagesOf(live.session.sessionManager.getBranch());
        await dependencies.visualizations.captureTurnSnapshots({ sessionId: input.sessionId, directory: live.directory, messages }).catch(warnVisualizationFailure(input.sessionId));
      }
      const liveDirectory = live?.directory ?? source;
      if (live) {
        await queue.abort(input.sessionId, false, live).catch(() => undefined);
        const settled = await lifecycle.dispose(input.sessionId, undefined, finalizeDisposalForRelocation);
        if (!settled) {
          throw new PiHostError('SESSION_BUSY', `Session ${input.sessionId} did not finish tearing down before relocation`);
        }
      }
      const moved = await (async () => {
        try {
          return await disk.relocateSessionDirectory({
            sessionId: input.sessionId,
            sourceDirectory: source,
            destinationDirectory: input.destinationDirectory,
          });
        } catch (error) {
          if (error instanceof PiHostError && error.code === 'SESSION_NOT_FOUND') {
            const recorded = stateStore.get(input.sessionId)?.directory;
            const destination = await disk.normalizeDirectory(input.destinationDirectory);
            if (hadLive) {
              return { sessionId: input.sessionId, from: liveDirectory, to: destination, sessionFile: '' };
            }
            const discovered = await disk.directoryOf(input.sessionId).catch(() => null);
            const candidates = [...new Set([recorded, discovered].filter(
              (entry): entry is string => typeof entry === 'string' && entry !== '',
            ))];
            for (const candidate of candidates) {
              if (path.resolve(candidate) === path.resolve(liveDirectory)) continue;
              try {
                return await disk.relocateSessionDirectory({
                  sessionId: input.sessionId,
                  sourceDirectory: candidate,
                  destinationDirectory: input.destinationDirectory,
                });
              } catch (retryError) {
                if (!(retryError instanceof PiHostError && retryError.code === 'SESSION_NOT_FOUND')) throw retryError;
              }
            }
            return { sessionId: input.sessionId, from: recorded ?? discovered ?? liveDirectory, to: destination, sessionFile: '' };
          }
          throw error;
        }
      })();
      stateStore.relocateDirectory?.(moved.sessionId, moved.to);
      knownSessionDirectories.remember(moved.sessionId, moved.to, moved.sessionFile || undefined);
      const changed: Parameters<NonNullable<PiSessionManagerDependencies['sessionDirectoryChanged']>>[0] = {
        sessionId: moved.sessionId,
        from: moved.from,
        to: moved.to,
      };
      if (input.worktree !== undefined) changed.worktree = input.worktree;
      dependencies.sessionDirectoryChanged?.(changed);
      return moved;
    } finally {
      for (const directory of gatedDirectories) {
        lifecycle.reopenDirectory(directory);
      }
    }
  });

  const contextReader = createSessionContextReader({
    ensureAttached,
    entryOf: (sessionId) => lifecycle.mustGet(sessionId),
    liveEntryOf: (sessionId) => lifecycle.get(sessionId),
    isTearingDown: (sessionId) => lifecycle.tearingDownEntries.has(sessionId),
    attaching,
    openColdSession: disk.openColdSession,
    buildStaticResourceLoader: (directory) => dependencies.extensions.buildStaticResourceLoader(directory, sessionSettings(directory)),
    readStaticMcpTools: (directory) => dependencies.readStaticMcpTools?.(directory) ?? [],
    getModelRuntime: async () => (await generation.getGeneration()).runtime,
    normalizeDirectory: (directory) => disk.normalizeDirectory(directory),
    images,
    touch: (entry) => { entry.lastTouchedAt = Date.now(); },
  });

  return {
    listSessionsUnderRoots,
    relocateSessionDirectory,
    create,
    list,
    getMessages: reader.getMessages,
    stateList: (input) => {
      if (input.directory === undefined) return stateStore.list();
      try {
        return stateStore.list(fs.realpathSync(input.directory));
      } catch {
        return stateStore.list(input.directory);
      }
    },
    directoryOf: async (sessionId, directory) => disk.directoryOf(sessionId, directory === undefined ? undefined : await disk.normalizeDirectory(directory)),
    knownDirectoryOf: (sessionId) => (
      lifecycle.get(sessionId)?.directory
      ?? knownSessionDirectories.get(sessionId)?.directory
      ?? stateStore.get(sessionId)?.directory
    ),
    ensureAttached,
    ensureAttachedById,
    prompt: queue.prompt,
    steer: queue.steer,
    followUp: queue.followUp,
    startScheduledPrompt: queue.startScheduledPrompt,
    inputQueue: queue,
    clearQueue: queue.clear,
    removeQueued: queue.remove,
    abort: queue.abort,
    rename,
    delete: deleteSession,
    dispose,
    startIdleReaper: idleReaper.start,
    stopIdleReaper: idleReaper.stop,
    sweepIdleSessions: idleReaper.sweepNow,
    disposeDirectoryTree,
    readMessageByEntryId: dependencies.disk.readMessageByEntryId,
    readTranscriptPage: dependencies.disk.readTranscriptPage,
    readLastAssistantReply: dependencies.disk.readLastAssistantReply,
    readLastAssistantText: dependencies.disk.readLastAssistantText,
    setModel,
    setThinkingLevel,
    compact,
    getStats: reader.getStats,
    getContextBreakdown: contextReader.getContextBreakdown,
    getContextRequest: contextReader.getContextRequest,
    acknowledgeCompletion,
    reload,
    reloadDirectory,
    activeDirectories: () => lifecycle.activeDirectories(),
    sendHostMessage,
    respondToTool,
    sessionEntry: (sessionId) => lifecycle.get(sessionId),
    refreshState: (sessionId) => {
      const entry = lifecycle.get(sessionId);
      if (entry) publishEntryState(entry);
    },
    shutdown: async (timeoutMs) => {
      idleReaper.stop();
      await lifecycle.shutdownAll(timeoutMs);
    },
    imageSource,
  };
}
