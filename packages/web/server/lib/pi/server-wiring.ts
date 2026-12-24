import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';

import { getAgentDir, type InlineExtension, type ModelRuntime, type Theme } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage, Model } from '@earendil-works/pi-ai';
import { z } from 'zod';
import {
  PROTOCOL_VERSION,
  TOOL_SEARCH_PLUGIN_ID,
  WS_CHANNELS,
  type ExtUiRequest,
  type HostDefaultModelSetting,
  type HostPiSettings,
  type ServerWelcome,
  type SessionContextRequestScope,
  type WireJson,
  type WsChannel,
  type WsMethodName,
  type WsPushData,
  type SubsessionNewTaskPrompt,
} from '@pialo/contracts';

import type { SecurityRequest } from '../security/request-security.js';
import { createAgentDirWatcher } from './agent-dir-watcher.js';
import { createEcosystemWiring, type EcosystemWiring } from './ecosystem-wiring.js';
import { createSubsessionsRoutes } from './subsessions-routes.js';
import { subsessionPublishDependencies, subsessionRouteDependencies } from './subsession-wiring.js';
import { coldSessionManagerOpener, managedSubsessionsCollector, waitBranchHasDelivery, watchdogActivityCollector } from './session-activity-collectors.js';
import { createTodosHost, TODOS_EXTENSION_NAME } from './todos-host.js';
import { REPLY_COMMAND_EXTENSION_NAME, createReplyCommandExtension } from './extensions/reply-command.js';
import { createWriteDiffExtension, WRITE_DIFF_EXTENSION_NAME } from './extensions/write-diff.js';
import { createVisualizeExtension, VISUALIZE_EXTENSION_NAME } from './extensions/visualize.js';
import { isAgentVisualizeEnabled, getVisualizeNetworkPolicy } from '../security/visualize-policy.js';
import { createDelegationWiring } from './delegation-wiring.js';
import { PiHostError, errorMessageOf } from './errors.js';
import { createPlanModeHostBundle, isBtwMetadataRecord, type PlanModeSettingsPort } from './plan-mode/wiring.js';
import { createExtensionsHost } from './extensions-host.js';
import { createCatalogResources } from './catalog-resources.js';
import type { HostEnvironmentRuntime } from './host-env.js';
import { createHostRoutes, type HostRoutes } from './host-routes.js';
import {
  readDefaultModelSetting,
  readHostPiSettings,
  sameHostDefaultModelSetting,
  sameHostPiSettings,
} from './settings-view.js';
import { createImageStore, type ImageStore } from './image-store.js';
import { createGovernanceRoutes } from './governance-routes.js';
import { createImportRoutes } from './import-routes.js';
import { createMcpConfigRuntime, type McpConfigRuntime } from './mcp-config.js';
import { createMcpHost } from './mcp-host.js';
import { createMcpRoutes, publishMcpStatus } from './mcp-routes.js';
import { isString } from '../shared/object-guards.js';
import { parentBranchHasDeliveryId } from './own-work-probe.js';
import { createSessionInterventions } from './session-interventions.js';
import { attachSessionWaitsHost, transcriptPageInput } from './session-waits-host.js';
import type { OperatorChildMetadataPort } from './subsession-takeover.js';
import type { LeadCarrierRecord, MetadataStore } from './session-lead/metadata-store.js';
import { createSessionWaitsExtension } from './extensions/waits.js';
import { createSessionWakeBudget } from './session-wake-budget.js';
import { createBackgroundCommandLogStoreForHost } from './background-command-log-store.js';
import { createBackgroundCommandsRuntime, type BackgroundCommandsDependencies } from './background-commands.js';
import { extensionResourceScope, isInternalExtensionPath } from './packages-catalog.js';
import { createPackagesCatalogRuntime } from './packages-catalog.js';
import { normalizeDirectory, sameProjectStorageDirectory } from './project-directory.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { createResourcesRoutes, createSessionResourcesPublisher } from './resources-routes.js';
import { createSessionTreeRuntime } from './session-tree.js';
import { createVisualizationStateStore, type VisualizationStateStore } from '../visualize/state-store.js';
import { createVisualizationWsRoutes } from '../visualize/ws-routes.js';
import { createVisualizationStore, type VisualizationLifecyclePort, type VisualizationStore } from '../visualize/store.js';
import { createSubagentImageFallback } from './subagent-image-fallback.js';
import { ALIAS_DIRS, admittedSkills, BUILT_IN_SKILLS_DIRECTORY, createSkillCarryoverExtension, createSkillCatalogExtension, filterAdmittedSkills, resolveBuiltInSkillDirs } from './skills-governance.js';
import { plainTextTheme } from './plain-text-theme.js';
import { createModelsFileRuntime, type ModelsFileRuntime } from './models-file.js';
import {
  createProviderAuth,
  type ProviderAuth,
} from './provider-auth.js';
import {
  createPiRuntimeGenerationRuntime,
  type PiRuntimeGenerationRuntime,
} from './runtime-generation.js';
import { createSessionDisk } from './session-disk.js';
import { readSessionTranscript } from './session-projection.js';
import { createSessionLifecycle } from './session-lifecycle.js';
import type { SessionArchiveReader } from './session-summary-state.js';
import { createPiSessionManager, type PiSessionManager } from './session-manager.js';
import { createSessionTitleController, normalizeTitleInput, parseGeneratedTitle, resolveSessionTitleModel, SESSION_TITLE_SYSTEM_PROMPT } from './session-title.js';
import type { SessionTitleStore } from '../host-sessions/session-title-store.js';
import type { createSessionMetadataStore } from '../host-sessions/session-metadata-store.js';

type SessionMetadataStore = Pick<ReturnType<typeof createSessionMetadataStore>, 'get' | 'setSessionMetadata' | 'setSessionMetadataIfCurrent'>;
import { createSessionStateStore, type SessionStateStore } from './session-state.js';
import { createSessionDeletionJournal } from './session-deletion-journal.js';
import { withSessionTreeLock } from './session-deletion-batches.js';
import { createSessionDeletionRoutesFor } from './session-deletion-routes.js';
import { buildSessionSettings } from './settings-view.js';
import { createToolResponseRegistry, type ToolResponseRegistry } from './tool-responses.js';
import { createTrashRuntime } from './trash.js';
import { createWebUiRuntime, type WebUiRuntime } from './web-ui-context.js';
import { createWorktreeHost, type WorktreeHost } from './worktree-wiring.js';
import type { BootstrapStore } from '../git/service-contracts.js';
import { checkoutHasBusySession } from './session-busy.js';
import {
  createPiWsServer,
  type PiWsAuthController,
  type PiRequestEnvelope,
  type PiWsServer,
  type PiWsServerOptions,
} from './ws-server.js';
import { schemas } from './ws-method-schemas.js';
import { SESSION_METHODS } from './ws-session-methods.js';
import { createSessionSearchAdapter, type SessionSearchIndexLike } from './session-management-ops.js';
export interface PiHostOptions {
  server: HttpServer;
  dataDir: string;
  appVersion: string;
  hostEnvironment: HostEnvironmentRuntime;
  validateDirectoryPath: (
    candidate: string,
  ) => Promise<{ ok: true; directory: string } | { ok: false; error: string }>;
  uiAuthController?: PiWsAuthController | null;
  tunnelAuthController?: PiWsServerOptions['tunnelAuthController'];
  isRequestOriginAllowed: (req: SecurityRequest) => Promise<boolean>;
  rejectWebSocketUpgrade: (socket: Duplex | null | undefined, statusCode: number, reason?: string) => void;
  trashFile?: (target: string) => Promise<void>;
  onSessionState?: (record: import('@pialo/contracts').SessionStateRecord) => void;
  onSessionDeleted?: (sessionId: string, directory: string) => void | Promise<void>;
  sessionTitleStore?: SessionTitleStore | null;
  sessionMetadataStore?: SessionMetadataStore | null;
  sessionSearchIndex?: SessionSearchIndexLike | null;
  archiveSessions?: (ids: readonly string[]) => Promise<{ failedIds: string[] }>;
  readArchivedSessions: SessionArchiveReader;
  extraExtensionFactories?: (sessionId: string, directory: string) => InlineExtension[];
  isTodosToolEnabled?: () => Promise<boolean>;
  planMode?: PlanModeSettingsPort;
  isBackgroundCommandsToolEnabled?: () => Promise<boolean>;
  worktree?: { isToolEnabled?: () => Promise<boolean>; bootstrapStore?: BootstrapStore; readProjectSetup?: (projectID: string | undefined) => Promise<import('../projects/contracts.js').WorktreeSetupInput>; isCheckoutBusy?: (directory: string, excludeSessionIds: readonly string[]) => boolean | Promise<boolean>; readTeardownCommand?: (projectID: string, projectPath: string) => Promise<string | undefined>; projectRoots?: () => readonly string[] | Promise<readonly string[]>; createWorktree?: (directory: string, input: import('../git/service-contracts.js').WorktreeCreateInput) => Promise<import('../git/service-contracts.js').WorktreeCreateResult> };
  getSubsessionNewTaskPrompt?: () => Promise<SubsessionNewTaskPrompt>;
  isSubsessionWaitsEnabled?: () => Promise<boolean>;
  isSubsessionLeadEnabled?: () => Promise<boolean>;
  isSubsessionLeadWakeImmediately?: () => Promise<boolean>;
  isSubsessionLeadModelApproval?: () => Promise<boolean>;
  getSessionTitleModel?: () => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  log?: { warn: (message: string, error?: Error) => void };
}
export interface PiHost {
  images: ImageStore;
  visualizations: VisualizationStore;
  visualizationStates: VisualizationStateStore;
  attachWebSocket: (server: HttpServer) => void;
  shutdown: () => Promise<void>;
  sessionManager: PiSessionManager;
  readSessionTranscript: (directory: string, sessionId: string) => Promise<{ messages: import('@pialo/contracts').TranscriptMessage[]; version: string } | null>;
  stateStore: SessionStateStore;
  isCheckoutBusy: (directory: string, excludeSessionIds: readonly string[]) => boolean;
  modelsFile: ModelsFileRuntime;
  generation: PiRuntimeGenerationRuntime;
  getProviderApiKey: (provider: string) => Promise<string | null>;
  theme: Theme;
}
const textOfAssistantMessage = (message: AssistantMessage): string => message.content
  .flatMap((part) => (part.type === 'text' ? [part.text] : []))
  .join('\n');

function parseParams<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}
function wireResult<Value>(value: Value): WireJson {
  // SAFETY: results are assembled from contract values and JSON primitives, which is what the wire carries.
  return value as WireJson;
}
function hostPlatform(): ServerWelcome['hostPlatform'] {
  if (process.platform === 'darwin' || process.platform === 'win32') return process.platform;
  return 'linux';
}

function providerAuthCapabilitiesOf(
  runtime: Pick<ModelRuntime, 'getProvider'>,
  providerId: string,
) {
  const auth = runtime.getProvider(providerId)?.auth;
  if (auth === undefined) return { oauth: false, apiKeyLogin: false };
  return {
    oauth: auth.oauth !== undefined && auth.oauth !== null,
    apiKeyLogin: auth.apiKey?.login !== undefined && auth.apiKey?.login !== null,
  };
}

const SHUTDOWN_CASCADE_TIMEOUT_MS = 5_000;
const DEFAULT_HEARTBEAT_ENV = 'PIALO_PI_WS_HEARTBEAT_MS';

function heartbeatIntervalOverride(): number | undefined {
  const raw = process.env[DEFAULT_HEARTBEAT_ENV];
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 50 ? Math.trunc(parsed) : undefined;
}

function hostLogger(log: PiHostOptions['log']): NonNullable<PiHostOptions['log']> {
  if (log !== undefined) return log;
  return {
    warn: (message, error) => {
      console.warn(`[pi-host] ${message}${error ? ` (${error.name}: ${error.message})` : ''}`);
    },
  };
}

export function createPiHost(options: PiHostOptions): PiHost {
  const hostInstanceId = randomUUID();
  const log = hostLogger(options.log);
  const metadataStore = options.sessionMetadataStore ?? null;
  const operatorChildMetadata: OperatorChildMetadataPort | null = metadataStore === null ? null : (() => {
    const store = metadataStore;
    const setMetadata = (sessionId: string, patch: Parameters<typeof store.setSessionMetadata>[1], directory: string) => store.setSessionMetadata(sessionId, patch, { directory });
    const port: OperatorChildMetadataPort = {
      mirrorOperatorChild: (childSessionId, parentSessionId, directory) => setMetadata(childSessionId, { pialo: { kind: 'operator-child', parentID: parentSessionId } }, directory).then(() => undefined),
      clearOperatorChild: async (sessionId, directory) => {
        // SAFETY: the metadata store returns the JSON-backed metadata record it persisted.
        return await setMetadata(sessionId, { pialo: { kind: null, parentID: null } }, directory) as Record<string, WireJson>;
      },
      clearLeadMetadata: (sessionId, directory) => setMetadata(sessionId, { pialo: { lead: null } }, directory).then(() => undefined),
    };
    return port;
  })();
  const leadMetadataAdapter: MetadataStore | null = metadataStore === null ? null : {
    get: async (sessionId) => {
      // SAFETY: the store returns the JSON record the Lead zod schema parses.
      return await metadataStore.get(sessionId) as LeadCarrierRecord;
    },
    setSessionMetadata: async (sessionId, patch, options) => {
      const stored = await metadataStore.setSessionMetadata(sessionId, patch, options?.directory === undefined ? {} : { directory: options.directory });
      // SAFETY: the store returns the JSON metadata record it just persisted.
      return { metadata: stored as LeadCarrierRecord };
    },
  };
  const readSessionMetadata = metadataStore === null
    ? undefined
    : async (sessionId: string): Promise<Record<string, WireJson>> => {
      // SAFETY: the store parses these values from its JSON file, so each one is a JSON value.
      return (await metadataStore.get(sessionId)) as Record<string, WireJson>;
    };
  const lifecycle = createSessionLifecycle(createSessionDeletionJournal(options.dataDir));
  const diskDependencies: Parameters<typeof createSessionDisk>[0] = {
    validateDirectoryPath: options.validateDirectoryPath,
    buildSettings: buildSessionSettings,
    getGeneration: () => generation.getGeneration(),
    lifecycle,
    readState: (sessionId) => stateStore.get(sessionId)?.state,
    readPendingTask: (sessionId) => subsessions.pendingTaskOf(sessionId),
    readBriefOwed: (sessionId) => subsessions.briefOwedOf(sessionId),
    readArchivedSessions: options.readArchivedSessions,
    interactiveToolNames: () => extensions.interactiveToolNames(),
  };
  if (readSessionMetadata !== undefined) diskDependencies.readMetadata = readSessionMetadata;
  const disk = createSessionDisk(diskDependencies);
  const visualizations = createVisualizationStore({
    dataDir: options.dataDir,
    sessions: disk,
    isEnabled: isAgentVisualizeEnabled,
  });
  const images = createImageStore();
  const generation = createPiRuntimeGenerationRuntime();
  const titleDeps: Parameters<typeof createSessionTitleController<Model<string>>>[0] = {
    store: options.sessionTitleStore ?? null,
    generate: async (input, model, signal) => {
      const runtime = (await generation.getGeneration()).runtime;
      const message = await runtime.completeSimple(
        model,
        {
          systemPrompt: SESSION_TITLE_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: normalizeTitleInput(input), timestamp: Date.now() }],
        },
        { signal, maxTokens: Math.min(5_000, model.maxTokens), reasoning: 'off' },
      );
      return parseGeneratedTitle(textOfAssistantMessage(message));
    },
  };
  if (options.getSessionTitleModel) titleDeps.resolveModel = async (fallback) => resolveSessionTitleModel(await options.getSessionTitleModel?.(), (await generation.getGeneration()).runtime, fallback);
  const titles = createSessionTitleController<Model<string>>(titleDeps);
  const modelsFile = createModelsFileRuntime();
  const trash = createTrashRuntime(options.trashFile);
  const toolResponses: ToolResponseRegistry = createToolResponseRegistry({
    onChange: (sessionId) => {
      sessionManager?.refreshState(sessionId);
      subsessions.onSessionNeedsInputChanged(sessionId);
    },
  });
  let ws: PiWsServer | null = null;
  let providerAuth: ProviderAuth | null = null;
  let shutdownTask: Promise<void> | undefined;

  const visualizationStates = createVisualizationStateStore({ dataDir: options.dataDir, publish: (record) => ws?.pushChannel(WS_CHANNELS.visualizeStateChanged, record), canWriteSession: async (sessionId) => (await disk.directoryOf(sessionId)) !== null });
  const visualizeRoutes = createVisualizationWsRoutes({ stateStore: () => visualizationStates });
  const visualizationForks: VisualizationLifecyclePort = {
    captureTurnSnapshots: visualizations.captureTurnSnapshots, cloneSnapshotsForFork: visualizations.cloneSnapshotsForFork, cloneStatesForFork: visualizationStates.cloneStatesForFork,
    removeSession: (sessionId) => Promise.all([visualizations.removeSession(sessionId), visualizationStates.removeSession(sessionId)]).then(() => undefined),
  };

  const stateStore = createSessionStateStore({
    dataDir: options.dataDir,
    publish: (record) => {
      ws?.pushState(record);
      options.onSessionState?.(record);
    },
  });
  stateStore.initialize();

  const webUiRuntime: WebUiRuntime = createWebUiRuntime({
    publish: (request: ExtUiRequest) => ws?.pushChannel(WS_CHANNELS.extensionUi, request),
    notifyState: (sessionId) => {
      sessionManager?.refreshState(sessionId);
      subsessions.onSessionNeedsInputChanged(sessionId);
    },
    hasConnectedClient: () => (ws?.interactiveClientCount() ?? 0) > 0,
  });

  const trust = createProjectTrustRuntime({
    dataDir: options.dataDir,
  });
  const mcpConfig: McpConfigRuntime = createMcpConfigRuntime({
    dataDir: options.dataDir,
    agentDir: getAgentDir(),
    isProjectTrusted: (directory) => trust.isPiResourceTrusted(directory),
  });
  const publishMcpStatusFor = (
    directory: string | null,
    status: ReturnType<McpConfigRuntime['status']>,
  ): void => publishMcpStatus(
    (data) => ws?.pushChannel(WS_CHANNELS.mcpStatus, data),
    (active) => mcpConfig.status(active),
    () => sessionManager?.activeDirectories() ?? [],
    directory,
    status,
  );
  const mcpHost = createMcpHost({
    toolCallDialog: (sessionId) => sessionManager?.sessionEntry(sessionId)?.webUi.toolCallDialog,
    config: mcpConfig,
    agentDir: getAgentDir(),
    dataDir: options.dataDir,
    isProjectTrusted: (directory) => trust.isPiResourceTrusted(directory),
    isResourceEnabled: (id, directory) => trust.isResourceEnabled(id, directory),
    publishStatus: publishMcpStatusFor,
    publishLogin: (state, ownerClientKey) => ws?.pushProviderLogin(state, ownerClientKey),
    getGeneration: () => generation.getGeneration(),
    log,
  });
  const packages = createPackagesCatalogRuntime({
    agentDir: getAgentDir(),
    trust,
    delegationActivationState: () => delegationSetting.activationState('subagents'),
    applyDelegationSetting: (enabled) => delegationSetting.apply(enabled, 'subagents'),
    subsessionsActivationState: () => delegationSetting.activationState('subsessions'),
    applySubsessionsSetting: (enabled) => delegationSetting.apply(enabled, 'subsessions'),
  });
  const catalog = createCatalogResources({ agentDir: getAgentDir(), dataDir: options.dataDir, trust, packages });
  const isPackageEnabled = (declaration: import('@earendil-works/pi-coding-agent').PackageSource): boolean => (
    trust.isPackageEnabled(isString(declaration) ? declaration : declaration.source)
  );
  const backgroundDependencies: BackgroundCommandsDependencies = {
    publishResources: (sessionId) => publishSessionResources(sessionId),
    sendCompletion: (sessionId, text, details, options) => {
      void sessionManager?.sendHostMessage(sessionId, {
        customType: 'background-command-completion',
        content: text,
        display: false,
        details,
        wakeIfIdle: options?.wakeIfIdle === true,
      }).catch(() => undefined);
    },
    logStore: createBackgroundCommandLogStoreForHost(options.dataDir, log),
    log,
  };
  if (options.isBackgroundCommandsToolEnabled) backgroundDependencies.isEnabled = options.isBackgroundCommandsToolEnabled;
  const background = createBackgroundCommandsRuntime(backgroundDependencies);
  const sessionWakeBudget = createSessionWakeBudget();
  const isSessionRemoved = (sessionId: string) => lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId) !== null;
  const {
    subagents,
    subsessions,
    lead,
    leadRoutes,
    leadExtension,
    setting: delegationSetting,
    subagentsExtension,
    subsessionsExtension,
  } = createDelegationWiring({
    dataDir: options.dataDir,
    agentDir: getAgentDir(),
    trust,
    images,
    catalog,
    isPackageEnabled,
    visualizations: visualizationForks,
    sessionEntry: (sessionId) => sessionManager?.sessionEntry(sessionId),
    isSessionInPlanMode: (sessionId) => planModeBundle.runtime.isSessionInPlanMode(sessionId),
    knownDirectoryOf: (sessionId) => sessionManager?.knownDirectoryOf(sessionId),
    directoryOf: (sessionId, directory) => sessionManager.directoryOf(sessionId, directory),
    createSession: (input) => sessionManager.create(input),
    attachSession: (sessionId, directory) => sessionManager.ensureAttached(sessionId, directory),
    isSessionRemoved, isDeletionFrozen: lifecycle.isFrozen, publishCreated: (summary) => ws?.pushCreated(summary),
    promptSession: (sessionId, text, promptOptions) => sessionManager.prompt(sessionId, text, undefined, undefined, promptOptions),
    listSessions: async () => (await sessionManager.list({})).sessions, listLiveEntries: () => lifecycle.sessions.values(),
    sendHostReport: async (sessionId, content, reportOptions) => {
      const message: Parameters<PiSessionManager['sendHostMessage']>[1] = { customType: 'subsession-report', content, display: false, details: reportOptions.details };
      if (reportOptions.deliverAs !== undefined) message.deliverAs = reportOptions.deliverAs;
      if (reportOptions.wakeIfIdle === true) message.wakeIfIdle = true;
      await sessionManager.sendHostMessage(sessionId, message);
    },
    parentBranchHasDelivery: (parentSessionId, deliveryId) => {
      const entry = sessionManager?.sessionEntry(parentSessionId);
      if (!entry) return Promise.resolve(false);
      return Promise.resolve(parentBranchHasDeliveryId(entry.session.sessionManager.getBranch(), deliveryId));
    },
    watchdogActivity: watchdogActivityCollector((sessionId) => sessionManager?.sessionEntry(sessionId)),
    ...createSessionInterventions({
      sessionManager: () => sessionManager, subagents: () => subagents, background: () => background, archiveSessions: options.archiveSessions,
      activeWaits: (sessionId) => sessionWaits.activeWaitCount(sessionId), managedSubsessions: managedSubsessionsCollector(lifecycle.sessions.values()),
    }),
    sessionWakeBudget,
    cancelSessionWaits: (sessionId) => sessionWaits.cancelForSession(sessionId), activeWaitsOf: (sessionId) => sessionWaits.activeWaitCount(sessionId),
    onArchivedSessions: (ids) => sessionWaits.onArchivedSessions(ids),
    readMessages: (input) => sessionManager.readTranscriptPage(transcriptPageInput(input)),
    searchSessions: createSessionSearchAdapter(options.sessionSearchIndex), isToolSearchEnabled: () => trust.isResourceEnabled(TOOL_SEARCH_PLUGIN_ID),
    sendToSession: async (sessionId, text, turnOrigin) => { await sessionManager.followUp(sessionId, text, undefined, undefined, turnOrigin); },
    readSessionMetadata,
    findSession: async (sessionId, directory) => ((await sessionManager.list({ directory })).sessions.find((session) => session.sessionId === sessionId) ?? null),
    sessions: () => lifecycle.sessions.values(), inputQueue: () => sessionManager.inputQueue,
    publishResources: (sessionId) => publishSessionResources(sessionId), publishSettingChanged: () => publishCatalogChanged('global', null),
    isSubsessionWaitsEnabled: options.isSubsessionWaitsEnabled ?? (async () => true), isSubsessionLeadEnabled: options.isSubsessionLeadEnabled ?? (async () => true), isSubsessionLeadWakeImmediately: options.isSubsessionLeadWakeImmediately ?? (async () => false), isSubsessionLeadModelApproval: options.isSubsessionLeadModelApproval ?? (async () => false), getSubsessionNewTaskPrompt: options.getSubsessionNewTaskPrompt ?? (async () => 'ask'),
    toolResponses,
    sendHostNote: (sessionId, content, noteOptions) => {
      const hostMessage: Parameters<PiSessionManager['sendHostMessage']>[1] = { customType: noteOptions?.customType ?? 'subsession-proposal-started', content, display: false };
      if (noteOptions?.persistWhenIdle === true) hostMessage.persistWhenIdle = true;
      return sessionManager.sendHostMessage(sessionId, hostMessage);
    },

    reloadSession: async (sessionId) => {
      const entry = lifecycle.get(sessionId);
      if (!entry || entry.disposed) return;
      if (entry.session.isIdle === false || entry.manualCompactionInProgress || entry.piCompactionInProgress || entry.treeNavigationInProgress || entry.delegationTransition) { entry.pendingReload = 'subsession-detached'; return; }
      await sessionManager.reload(sessionId); sessionManager.refreshState(sessionId);
    },
    ...subsessionPublishDependencies((channel, data) => ws?.pushChannel(channel, data)),
    publishLineageChanged: (payload) => ws?.pushChannel(WS_CHANNELS.sessionLineageChanged, payload),
    publishMetadataChanged: (sessionId, directory, metadata) => ws?.pushChannel(WS_CHANNELS.sessionMetadataChanged, { sessionId, directory, metadata }),
    leadDataDir: options.dataDir,
    leadMetadataStore: leadMetadataAdapter,
    isArchivedSession: async (sessionId) => { const archive = await options.readArchivedSessions(); return !archive.ok || archive.archivedAtById.has(sessionId); },
    metadata: operatorChildMetadata,
    coldManagerOf: coldSessionManagerOpener,

    sendCompletion: (sessionId, content, details) => sessionManager.sendHostMessage(sessionId, { customType: 'subagent-completion', content, display: false, details, wakeIfIdle: true }),
  });
  subsessions.start();
  const sessionWaits = attachSessionWaitsHost({
    dataDir: options.dataDir, budget: sessionWakeBudget, sessionManager: () => sessionManager, isSessionRemoved,
    isEnabled: async () => trust.isSubsessionsEnabled() && await (options.isSubsessionWaitsEnabled?.() ?? true),
    branchHasDelivery: (sessionId, waitMessageId) => Promise.resolve(waitBranchHasDelivery((id) => sessionManager?.sessionEntry(id))(sessionId, waitMessageId)),
    buildFamilySnapshot: (callerSessionId) => subsessions.buildFamilySnapshot(callerSessionId), backgroundSnapshot: (sessionId) => background.snapshot(sessionId), subagentList: async (sessionId) => subagents.list(sessionId),
    ownershipOf: (sessionId) => subsessions.ownershipOf(sessionId), readSessionMetadata: readSessionMetadata ?? (async () => ({})), publish: (snapshot) => ws?.pushChannel(WS_CHANNELS.sessionWaitsChanged, snapshot),
  });
  const todos = createTodosHost({ lifecycle, sessionDisk: disk, publish: (channel: WsChannel, data: WsPushData) => ws?.pushChannel(channel, data), isToolEnabled: options.isTodosToolEnabled, isInPlanMode: (sessionId) => planModeBundle.runtime.isSessionInPlanMode(sessionId) });
  let worktreeHost: WorktreeHost | null = null;
  const planModeBundle = createPlanModeHostBundle({ dataDir: options.dataDir, settingsPort: options.planMode, getSessionEntry: (id) => sessionManager?.sessionEntry(id), isDeleted: isSessionRemoved, isFrozen: lifecycle.isFrozen, readColdBranch: (id, dir) => disk.readSessionBranch(id, dir).catch(() => null), resolveDirectory: (id, dir) => sessionManager.directoryOf(id, dir), normalizeDirectory: (dir) => disk.normalizeDirectory(dir), hasBackgroundWork: (id) => hasBackgroundWork(id), isBtwSession: async (id) => isBtwMetadataRecord(await readSessionMetadata?.(id)), publish: (channel, data) => ws?.pushChannel(channel, data), startHostReviewSubagent: (input) => subagents.startHostReviewSubagent(input), stopHostReviewSubagent: (s, c, e) => subagents.stopHostReviewSubagent(s, c, e), startExecutionTurn: (id, text, leaf, hooks) => sessionManager.inputQueue.startPlanExecutionTurn(id, text, leaf, hooks), createCleanSession: async (input) => { const req: Parameters<typeof sessionManager.create>[0] = { directory: input.directory }; if (input.model) req.model = input.model; if (input.thinkingLevel) req.thinkingLevel = input.thinkingLevel; const s = await sessionManager.create(req); return { sessionId: s.sessionId, directory: s.directory }; }, discardSession: (id, dir) => sessionManager.delete({ sessionId: id, directory: dir }).then(() => undefined), inspectPlanWorktree: (dir, p) => worktreeHost ? worktreeHost.inspectPlanWorktree(dir, p) : Promise.resolve({ ok: false, reason: 'Worktree host unavailable.' }), createPlanWorktree: (input) => worktreeHost ? worktreeHost.createPlanWorktree(input) : Promise.reject(new PiHostError('INTERNAL_ERROR', 'Worktree host unavailable.')), cleanupPlanWorktree: (c) => worktreeHost ? worktreeHost.cleanupPlanWorktree(c) : Promise.resolve(), isCheckoutBusy: (dir, ex) => options.worktree?.isCheckoutBusy ? options.worktree.isCheckoutBusy(dir, ex) : checkoutHasBusySession(lifecycle.sessions.values(), dir, ex, hasBackgroundWork) });

  const throwWorktreeHostNotReady = (): never => { throw new PiHostError('INTERNAL_ERROR', 'The worktree host is not ready'); };
  const extensions = createExtensionsHost({
    toolResponses,
    sessionEntry: (sessionId) => sessionManager?.sessionEntry(sessionId),
    additionalFactories: (sessionId, directory) => [
      ...mcpHost.factories(sessionId, directory),
      { name: 'pialo-skill-catalog', hidden: true, factory: createSkillCatalogExtension({ cwd: directory, skills: () => admittedSkills({ cwd: directory, agentDir: getAgentDir(), trust }), admit: (skills) => filterAdmittedSkills(directory, skills, trust, getAgentDir()) }) },
      { name: 'pialo-skill-carryover', hidden: true, factory: createSkillCarryoverExtension({ cwd: directory, skills: () => admittedSkills({ cwd: directory, agentDir: getAgentDir(), trust }), admit: (skills) => filterAdmittedSkills(directory, skills, trust, getAgentDir()) }) },
      { name: TODOS_EXTENSION_NAME, hidden: true, factory: todos.extension(sessionId, directory) },
      { name: REPLY_COMMAND_EXTENSION_NAME, hidden: true, factory: createReplyCommandExtension() },
      { name: WRITE_DIFF_EXTENSION_NAME, hidden: true, factory: createWriteDiffExtension() },
      {
        name: VISUALIZE_EXTENSION_NAME,
        hidden: true,
        factory: createVisualizeExtension({
          sessionId,
          directory,
          skillDir: path.join(resolveBuiltInSkillDirs()[0] ?? BUILT_IN_SKILLS_DIRECTORY, 'visualize'),
          store: visualizations,
          stateStore: visualizationStates,
          isEnabled: isAgentVisualizeEnabled,
          networkPolicy: () => getVisualizeNetworkPolicy(),
        }),
      },
      ...background.factories(sessionId, directory),
      createSessionWaitsExtension({ sessionId, directory, isEnabled: sessionWaits.isEnabled, runtime: sessionWaits.toolPort }),
      // SAFETY: Pi accepts this object as an inline extension factory.
      { name: 'pialo-lead', hidden: true, factory: leadExtension(sessionId, directory) as never },
      ...(options.extraExtensionFactories?.(sessionId, directory) ?? []),
    ],
    planMode: (sessionId, directory) => planModeBundle.runtime.extensionFor(sessionId, directory),
    admitSkills: (directory, skills) => filterAdmittedSkills(directory, skills, trust, getAgentDir()),
    resourceEnabled: (directory, extensionPath) => (
      isInternalExtensionPath(extensionPath)
      || trust.isResourceEnabled(
        `extension:${extensionPath}`,
        extensionResourceScope(extensionPath, directory, getAgentDir()) === 'project' ? directory : undefined,
      )
    ),
    delegation: subagentsExtension,
    subsessions: subsessionsExtension,
    worktree: (sessionId, directory, lineage) => worktreeHost?.extensionFor(sessionId, directory, lineage) ?? null,
    isDelegationEnabled: () => trust.isSubagentsEnabled(),
    aliasSkillPaths: (directory) => ALIAS_DIRS
      .map((relative) => path.join(directory, relative))
      .filter((candidate) => fs.existsSync(candidate)),
    recordExtensions: (directory, result) => packages.record(directory, result),
  });

  const settleSubsessions = (sessionId: string) => {
    void subsessions.onSessionSettled(sessionId).catch((error: Error) => console.warn(`[pi] subsession settlement failed for ${sessionId}`, error));
  };
  const hasBackgroundWork = (sessionId: string) => subagents.list(sessionId).some((subagent) => subagent.status === 'running' || subagent.status === 'queued')
    || background.snapshot(sessionId).some((command) => command.status === 'running');


  const sessionManager: PiSessionManager = createPiSessionManager({
    lifecycle,
    disk,
    images,
    stateStore,
    generation,
    extensions,
    readStaticMcpTools: (directory) => mcpHost.cachedToolsFor(directory),
    visualizations: visualizationForks,
    toolResponses,
    webUiRuntime,
    titles,
    subagentImageFallback: createSubagentImageFallback(options.dataDir),
    buildSettings: buildSessionSettings,
    isPiResourceTrusted: (directory) => trust.isPiResourceTrusted(directory),
    isPackageEnabled,
    hasBackgroundWork,
    isSessionProtected: (sessionId) => worktreeHost?.hasPending(sessionId) === true,
    prepareCreatedSession: async (manager, input) => { if (manager === null) await planModeBundle.runtime.assertCanInitializePlanSession({ lineage: input.lineage }); else planModeBundle.runtime.writeInitialPlanEntry(manager); },
    onSessionDisposed: async (sessionId, entry) => {
      await subsessions.onSessionDisposed(sessionId, entry).catch((error: Error) => console.warn(`[pi] subsession disposal note failed for ${sessionId}`, error));
      const [backgroundOutcome] = await Promise.all([background.dispose(sessionId), subagents.stopAll(sessionId), todos.forgetSession(sessionId)]);
      if (!backgroundOutcome.settled) { throw new PiHostError('SESSION_BUSY', `Background commands did not stop for session ${sessionId}. Retry the teardown.`); }
    },
    onSessionSettled: (sessionId) => {
      delegationSetting.onSessionSettled(lifecycle.get(sessionId));
      if (worktreeHost?.hasPending(sessionId)) return;
      lead.armSleepTimer(sessionId);
      settleSubsessions(sessionId);
    },
    onTurnToolResults: (sessionId, session, results) => subagents.confirmResultReads(sessionId, session, results),
    onAfterSessionSettled: (sessionId, info) => { void worktreeHost?.onAfterSessionSettled(sessionId, info); },
    shouldEndTurn: (sessionId) => worktreeHost?.hasPendingEnter(sessionId) ?? false,
    onUserMessageStarted: (sessionId) => {
      const origin = lifecycle.get(sessionId)?.activeTurnOrigin ?? 'user';
      lead.onTurnStarted(sessionId); subsessions.clearPendingTask(sessionId);
      background.onUserMessageStarted(sessionId, origin);
      subsessions.onUserMessageStarted(sessionId, origin);
      const entry = lifecycle.get(sessionId);
      const pending = (entry?.session.pendingMessageCount ?? 0) + (entry?.heldInputs?.steering.length ?? 0) + (entry?.heldInputs?.followUp.length ?? 0);
      subagents.userMessageStarted(sessionId, pending > 0);
    },
    onUserInputQueued: (sessionId) => subagents.backgroundForeground(sessionId),
    onSessionDeleted: async (sessionId, directory) => {
      subsessions.clearPendingTask(sessionId); planModeBundle.runtime.onSessionDeleted(sessionId);
      await Promise.all([subsessions.onSessionDeleted(sessionId), sessionWaits.onSessionDeleted(sessionId)]);
      const [backgroundOutcome] = await Promise.all([background.dispose(sessionId), subagents.remove(sessionId), todos.forgetSession(sessionId)]);
      if (!backgroundOutcome.settled) { throw new PiHostError('SESSION_BUSY', `Background commands did not stop for session ${sessionId}. Retry the deletion.`); }
      await options.onSessionDeleted?.(sessionId, directory);
    },
    publishEvent: (payload) => ws?.pushEvent(payload), publishState: (record) => ws?.pushState(record), publishCreated: (summary) => ws?.pushCreated(summary),
    publishDeleted: (payload) => ws?.pushDeleted(payload),
    notifyResourcesChanged: (directory) => ws?.pushChannel(WS_CHANNELS.catalogChanged, { scope: 'project', directory }), sessionDirectoryChanged: (payload) => ws?.pushChannel(WS_CHANNELS.sessionDirectoryChanged, payload),
    trash: (target) => trash.trash(target),
  });
  void sessionWaits.start();
  sessionManager.startIdleReaper();
  void sessionManager.list({}).then(({ sessions }) => lead.resumeSleepTimers(sessions.map((session) => session.sessionId)), (error: Error) => log.warn(`lead sleep timer resume failed: ${error.message}`));
  images.setSource(sessionManager.imageSource());
  worktreeHost = createWorktreeHost({
    dataDir: options.dataDir, lifecycle, sessionManager, hasBackgroundWork, validateDirectoryPath: options.validateDirectoryPath,
    hasActiveClient: () => (ws?.interactiveClientCount() ?? 0) > 0, isWorktreeToolEnabled: options.worktree?.isToolEnabled,
    bootstrapStore: options.worktree?.bootstrapStore, readProjectSetup: options.worktree?.readProjectSetup, log,
    isCheckoutBusy: options.worktree?.isCheckoutBusy, readTeardownCommand: options.worktree?.readTeardownCommand, isInPlanMode: (id) => planModeBundle.runtime.isSessionInPlanMode(id),
    projectRoots: options.worktree?.projectRoots, createWorktree: options.worktree?.createWorktree, onSessionSettled: settleSubsessions,
  });

  const ensureProviderAuth = (runtime: ModelRuntime): ProviderAuth => {
    if (providerAuth) return providerAuth;
    providerAuth = createProviderAuth(
      {
        getProviders: () => runtime.getProviders(),
        getModels: (providerId) => runtime.getModels(providerId),
        getAvailableSnapshot: () => runtime.getAvailableSnapshot(),
        getProviderAuthStatus: (providerId) => runtime.getProviderAuthStatus(providerId),
        isUsingOAuth: (providerId) => runtime.isUsingOAuth(providerId),
        login: (providerId, type, interaction, loginOptions) => runtime.login(providerId, type, interaction, loginOptions),
        logout: (providerId, logoutOptions) => runtime.logout(providerId, logoutOptions),
        getAuth: (providerId) => runtime.getAuth(providerId),
        providerAuthCapabilities: (providerId) => providerAuthCapabilitiesOf(runtime, providerId),
      },
      {
        agentName: 'Pialo',
        publishLogin: (state, ownerClientKey) => ws?.pushProviderLogin(state, ownerClientKey),
        publishChanged: () => { if (providerAuth) ws?.pushProviderStatus({ providers: providerAuth.status() }); },
      },
    );
    return providerAuth;
  };

  const publishProviderStatus = (runtime: ModelRuntime): void => {
    const provider = ensureProviderAuth(runtime);
    ws?.pushProviderStatus({ providers: provider.status() });
  };
  let publishedDefaults: HostDefaultModelSetting | null | undefined;
  const publishHostDefaults = (setting: HostDefaultModelSetting | null): void => {
    if (sameHostDefaultModelSetting(publishedDefaults, setting)) return;
    publishedDefaults = setting;
    ws?.pushChannel(WS_CHANNELS.hostDefaultsChanged, setting);
  };
  let publishedPiSettings: HostPiSettings | null | undefined;
  const publishHostPiSettings = (setting: HostPiSettings | null): void => {
    if (sameHostPiSettings(publishedPiSettings, setting)) return;
    publishedPiSettings = setting;
    ws?.pushChannel(WS_CHANNELS.hostPiSettingsChanged, setting);
  };
  const agentDirWatcher = createAgentDirWatcher({
    agentDir: getAgentDir(),
    log,
    onModelsChanged: async () => {
      const { runtime } = await generation.getGeneration();
      await runtime.refresh({ allowNetwork: false });
      if (!shutdownTask) publishProviderStatus(runtime);
    },
    onSettingsChanged: () => {
      publishHostDefaults(readDefaultModelSetting());
      publishHostPiSettings(readHostPiSettings());
    },
    onSettingsUnreadable: () => { publishHostDefaults(null); publishHostPiSettings(null); },
  });

  const hostRouteOptions: Parameters<typeof createHostRoutes>[0] = {
    generation,
    modelsFile,
    hostEnvironment: options.hostEnvironment,
    getProviderAuth: ensureProviderAuth,
    publishProviderStatus,
    publishHostDefaults,
    publishHostPiSettings,
    replyMcpPastedRedirectUrl: (loginId, value) => mcpHost.replyPastedRedirectUrl(loginId, value),
  };
  if (options.fetchImpl !== undefined) hostRouteOptions.fetchImpl = options.fetchImpl;
  const hostRoutes: HostRoutes = createHostRoutes(hostRouteOptions);

  const sessionTree = createSessionTreeRuntime({
    clearInheritedLeadMetadata: async (sessionId, directory) => {
      await operatorChildMetadata?.clearLeadMetadata?.(sessionId, directory).catch((error: Error) => { console.warn(`[pi] could not clear inherited Lead metadata for ${sessionId}`, error); });
    },
    sessionManager,
    trust,
    agentDir: getAgentDir(),
    validateDirectory: async (candidate) => {
      const result = await options.validateDirectoryPath(candidate);
      if (!result.ok) throw new PiHostError('DIRECTORY_INVALID', result.error);
      return result.directory;
    },
    publishCreated: (summary) => ws?.pushCreated(summary),
    visualizations: visualizationForks,
  });
  const relatedDirectories = (directory: string): string[] => {
    const normalized = normalizeDirectory(directory);
    const seen = new Set<string>([normalized]);
    for (const active of sessionManager.activeDirectories()) {
      const candidate = normalizeDirectory(active);
      if (seen.has(candidate) === false && sameProjectStorageDirectory(candidate, normalized)) seen.add(candidate);
    }
    return [...seen];
  };

  const refreshCatalog = async (scope: 'global' | 'project', directory: string | null): Promise<{ completed: string[]; deferred: string[]; failed: Array<{ directory: string; error: string }> }> => {
    const directories = scope === 'global'
      ? sessionManager.activeDirectories()
      : directory === null
        ? []
        : relatedDirectories(directory);
    const completed: string[] = [];
    const deferred: string[] = [];
    const failed: Array<{ directory: string; error: string }> = [];
    for (const target of directories) {
      try {
        const result = await sessionManager.reloadDirectory(target);
        if (result.reloaded > 0) completed.push(target);
        if (result.deferred > 0) deferred.push(target);
      } catch (error) {
        failed.push({ directory: target, error: errorMessageOf(error) });
      }
    }
    return { completed, deferred, failed };
  };

  const publishCatalogChanged = (scope: 'global' | 'project', directory: string | null): void => {
    const targets = scope === 'project' && directory !== null ? relatedDirectories(directory) : [directory];
    for (const target of targets) {
      if (target === null) continue;
      ws?.pushChannel(WS_CHANNELS.catalogChanged, { scope, directory: target });
    }
  };

  const reloadRelatedDirectories = async (directory: string): Promise<void> => {
    for (const target of relatedDirectories(directory)) {
      await sessionManager.reloadDirectory(target);
    }
  };

  const importRoutes = createImportRoutes({
    agentDir: getAgentDir(),
    trust,
    skills: catalog.skills, sources: catalog.sources, mcp: mcpConfig,
    refreshCatalog, publishCatalogChanged,
  });

  const ecosystem: EcosystemWiring = createEcosystemWiring({
    sessionManager,
    webUiRuntime,
    visualizeRoutes,
    mcpRoutes: createMcpRoutes({
      config: mcpConfig, host: mcpHost, refreshCatalog, publishCatalogChanged,
      reloadDirectory: reloadRelatedDirectories, publishStatus: publishMcpStatusFor,
    }),
    resourcesRoutes: createResourcesRoutes({ subagents, subsessions, background }),
    sessionWaitsRoutes: sessionWaits.routes,
    leadRoutes,
    subsessionsRoutes: createSubsessionsRoutes({
      ...subsessionRouteDependencies(subsessions, (id) => sessionWaits.runtime.onWakeResumed(id)),
      startProposal: (input) => subsessions.startProposal(input), dismissProposal: (input) => subsessions.dismissProposal(input).then(() => undefined),
    }),
    deletionRoutes: createSessionDeletionRoutesFor({
      dataDir: options.dataDir, lifecycle, sessionManager,
      detachSubsession: (input) => subsessions.detachSubsession(input), notifyParentDeleted: (input) => subsessions.notifyParentDeleted(input),
    }),
    todosRoutes: todos.routes, planModeRoutes: planModeBundle.routes,
    governanceRoutes: createGovernanceRoutes({
      trust, packages, catalog, tree: sessionTree, agentDir: getAgentDir(),
      reloadDirectory: reloadRelatedDirectories, refreshCatalog, publishCatalogChanged,
      publishMcpStatus: (d) => publishMcpStatusFor(d, mcpConfig.status(d)),
    }),
    importRoutes,
  });

  const publishSessionResources = createSessionResourcesPublisher({
    subagents,
    background,
    refreshState: (sessionId) => sessionManager?.refreshState(sessionId),
    pushResources: (sessionId, resources) => ws?.pushChannel(WS_CHANNELS.sessionResourcesChanged, { sessionId, resources }),
  });

  const handleSessionRequest = async (
    request: { method: WsMethodName; params: WireJson },
  ): Promise<WireJson> => {
    switch (request.method) {
      case 'session.list': {
        const input = parseParams(schemas.sessionList, request.params);
        const listInput: Parameters<typeof sessionManager.list>[0] = {};
        if (input.directory !== undefined) listInput.directory = input.directory;
        if (input.directories !== undefined) listInput.directories = input.directories;
        if (input.projectId !== undefined) listInput.projectId = input.projectId;
        return wireResult(await sessionManager.list(listInput));
      }
      case 'session.create': {
        const input = parseParams(schemas.sessionCreate, request.params);
        const createInput: Parameters<typeof sessionManager.create>[0] = { directory: input.directory };
        if (input.id !== undefined) createInput.id = input.id;
        if (input.projectId !== undefined) createInput.projectId = input.projectId;
        if (input.model !== undefined) createInput.model = input.model;
        if (input.thinkingLevel !== undefined) createInput.thinkingLevel = input.thinkingLevel;
        if (input.planMode !== undefined) createInput.planMode = input.planMode;
        return wireResult({ session: await sessionManager.create(createInput) });
      }
      case 'session.getMessages': {
        const input = parseParams(schemas.sessionGetMessages, request.params);
        const pageInput: Parameters<typeof sessionManager.getMessages>[0] = { directory: input.directory, sessionId: input.sessionId };
        if (input.beforeEntryId !== undefined) pageInput.beforeEntryId = input.beforeEntryId;
        if (input.limit !== undefined) pageInput.limit = input.limit;
        if (input.maxBytes !== undefined) pageInput.maxBytes = input.maxBytes;
        return wireResult(await sessionManager.getMessages(pageInput));
      }
      case 'session.stateList': {
        const input = parseParams(schemas.sessionStateList, request.params);
        const listInput: Parameters<typeof sessionManager.stateList>[0] = input.directory === undefined ? {} : { directory: input.directory };
        return wireResult({ records: sessionManager.stateList(listInput), serverTime: Date.now() });
      }
      case 'session.prompt': {
        const input = parseParams(schemas.sessionPrompt, request.params);
        return wireResult(await sessionManager.prompt(input.sessionId, input.text, input.images, input.inputDisplay,
          input.expectedLeafId === undefined ? undefined : { expectedLeafId: input.expectedLeafId }));
      }
      case 'session.steer': {
        const input = parseParams(schemas.sessionSteer, request.params);
        return wireResult(await sessionManager.steer(input.sessionId, input.text, input.images, input.inputDisplay, input.submitted));
      }
      case 'session.followUp': {
        const input = parseParams(schemas.sessionFollowUp, request.params);
        return wireResult(await sessionManager.followUp(input.sessionId, input.text, input.images, input.inputDisplay));
      }
      case 'session.clearQueue': {
        const input = parseParams(schemas.sessionClearQueue, request.params);
        return wireResult({ cleared: sessionManager.clearQueue(input.sessionId, input.requireTextOnly) });
      }
      case 'session.removeQueued': {
        const input = parseParams(schemas.sessionRemoveQueued, request.params);
        const expected: Parameters<typeof sessionManager.removeQueued>[3] = {};
        if (input.queueRevision !== undefined) expected.queueRevision = input.queueRevision;
        if (input.expectedText !== undefined) expected.expectedText = input.expectedText;
        if (input.submitted !== undefined) expected.submitted = input.submitted;
        return wireResult({ removed: await sessionManager.removeQueued(input.sessionId, input.kind, input.index, expected) });
      }
      case 'session.abort': {
        const input = parseParams(schemas.sessionAbort, request.params);
        const restoredQueue = await sessionManager.abort(input.sessionId, input.restoreQueue);
        return wireResult(restoredQueue === undefined ? {} : { restoredQueue });
      }
      case 'session.rename': {
        const input = parseParams(schemas.sessionRename, request.params);
        return wireResult(await sessionManager.rename(input));
      }
      case 'session.move': {
        const input = parseParams(schemas.sessionMove, request.params);
        return wireResult(await (worktreeHost ?? throwWorktreeHostNotReady()).moveSession(input));
      }
      case 'session.updateMetadata': {
        const input = parseParams(schemas.sessionUpdateMetadata, request.params);
        if (metadataStore === null) {
          throw new PiHostError('INTERNAL_ERROR', 'Session metadata storage is not available');
        }
        return withSessionTreeLock(options.dataDir, input.sessionId, async () => {
          if (lifecycle.isFrozen(input.sessionId)) throw new PiHostError('SESSION_BUSY', 'Session deletion is in progress');
          const directory = input.directory === undefined
            ? undefined
            : await disk.normalizeDirectory(input.directory);
          const actualDirectory = await disk.directoryOf(input.sessionId, directory);
          if (actualDirectory === null) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
          if (input.expectedMetadata !== undefined) {
            const result = await metadataStore.setSessionMetadataIfCurrent(input.sessionId, input.patch, input.expectedMetadata, { directory: actualDirectory });
            // SAFETY: metadata comes from the JSON-backed store and validated JSON input.
            const metadata = result.metadata as Record<string, WireJson>;
            if (result.changed) ws?.pushChannel(WS_CHANNELS.sessionMetadataChanged, { sessionId: input.sessionId, directory: actualDirectory, metadata });
            return wireResult({ metadata: result.metadata, conflict: !result.changed });
          }
          const metadata = await metadataStore.setSessionMetadata(input.sessionId, input.patch, { directory: actualDirectory });
          // SAFETY: metadata comes from the JSON-backed store and validated JSON input.
          ws?.pushChannel(WS_CHANNELS.sessionMetadataChanged, { sessionId: input.sessionId, directory: actualDirectory, metadata: metadata as Record<string, WireJson> });
          return wireResult({ metadata });
        });
      }
      case 'session.dispose': {
        const input = parseParams(schemas.sessionDispose, request.params);
        return wireResult(await sessionManager.dispose(input.sessionId));
      }
      case 'session.setModel': {
        const input = parseParams(schemas.sessionSetModel, request.params);
        return wireResult(await sessionManager.setModel(input.sessionId, input));
      }
      case 'session.setThinkingLevel': {
        const input = parseParams(schemas.sessionSetThinkingLevel, request.params);
        return wireResult(await sessionManager.setThinkingLevel(input.sessionId, input.level));
      }
      case 'session.compact': {
        const input = parseParams(schemas.sessionCompact, request.params);
        return wireResult(await sessionManager.compact(input.sessionId, input.instructions));
      }
      case 'session.getStats': {
        const input = parseParams(schemas.sessionGetStats, request.params);
        return wireResult(await sessionManager.getStats(input.sessionId, input.directory));
      }
      case 'session.contextBreakdown': {
        const input = parseParams(schemas.sessionContextBreakdown, request.params);
        return wireResult(await sessionManager.getContextBreakdown(input));
      }
      case 'session.contextRequest': {
        const input = parseParams(schemas.sessionContextRequest, request.params);
        const scope: SessionContextRequestScope = { directory: input.directory, sessionId: input.sessionId };
        if (input.stepId !== undefined) scope.stepId = input.stepId;
        return wireResult(await sessionManager.getContextRequest(scope));
      }
      case 'session.acknowledgeCompletion': {
        const input = parseParams(schemas.sessionAcknowledgeCompletion, request.params);
        return wireResult(
          sessionManager.acknowledgeCompletion(input.sessionId, input.completionId),
        );
      }
      case 'session.reload': {
        const input = parseParams(schemas.sessionReload, request.params);
        return wireResult(await sessionManager.reload(input.sessionId));
      }
      default:
        throw new PiHostError('UNKNOWN_METHOD', `Unknown session method: ${String(request.method)}`);
    }
  };

  const handleRequest = async (request: PiRequestEnvelope): Promise<WireJson> => {
    if (shutdownTask) throw new PiHostError('INTERNAL_ERROR', 'The Pi host is shutting down');
    if (hostRoutes.handles(request.method)) {
      return hostRoutes.handleRequest(request.method, request.params, request.clientKey);
    }
    if (ecosystem.handles(request.method)) {
      return ecosystem.handleRequest(request.method, request.params, request);
    }
    if (SESSION_METHODS.has(request.method)) {
      return handleSessionRequest(request);
    }
    throw new PiHostError('UNKNOWN_METHOD', `Unknown method: ${String(request.method)}`);
  };

  const attachWebSocket = (server: HttpServer) => {
    if (ws || shutdownTask) return;
    const wsOptions: PiWsServerOptions = {
      server,
      uiAuthController: options.uiAuthController ?? null,
      tunnelAuthController: options.tunnelAuthController ?? null,
      isRequestOriginAllowed: options.isRequestOriginAllowed,
      rejectWebSocketUpgrade: options.rejectWebSocketUpgrade,
      welcome: (): ServerWelcome => ({
        protocolVersion: PROTOCOL_VERSION,
        hostInstanceId,
        hostPlatform: hostPlatform(),
        appVersion: options.appVersion,
      }),
      handleRequest,
      log,
    };
    const heartbeatIntervalMs = heartbeatIntervalOverride();
    if (heartbeatIntervalMs !== undefined) wsOptions.heartbeatIntervalMs = heartbeatIntervalMs;
    ws = createPiWsServer(wsOptions);
  };

  const getProviderApiKey = async (provider: string): Promise<string | null> => {
    const runtimeGeneration = await generation.getGeneration();
    return ensureProviderAuth(runtimeGeneration.runtime).getApiKey(provider);
  };

  const stopHost = async (timeoutMs: number): Promise<void> => {
    importRoutes.dispose();
    subsessions.stop();
    sessionWaits.stop();
    await subsessions.onShutdown().catch((error: Error) => {
      log.warn(`subsession lost notes failed: ${error.message}`);
    });
    subsessions.dispose();
    lead.stop(); planModeBundle.runtime.dispose();
    agentDirWatcher.close();
    providerAuth?.cancelAll();
    const [mcpLogins, subagentsOutcome, backgroundOutcome] = await Promise.all([
      mcpHost.cancelLoginFlows(timeoutMs),
      subagents.shutdownAll(timeoutMs),
      background.shutdownAll(timeoutMs),
      ws?.close(),
    ]);
    if (!mcpLogins.settled || mcpLogins.failed > 0) {
      log.warn(`MCP sign-in ${mcpLogins.timedOut ? 'timed out' : `failed (${mcpLogins.failed})`} after ${timeoutMs}ms`);
    }
    if (!subagentsOutcome.settled || subagentsOutcome.failed > 0) { log.warn(`subagent shutdown ${subagentsOutcome.timedOut ? 'timed out' : 'failed'} after ${timeoutMs}ms`); }
    if (!backgroundOutcome.settled || backgroundOutcome.failed > 0) { log.warn(`background command shutdown left ${backgroundOutcome.failed} process(es) running`); }
    await sessionManager.shutdown();
    toolResponses.reset();
    const credentials = await generation.settleCredentialWrites(undefined, timeoutMs);
    if (!credentials.settled || credentials.failed > 0) {
      log.warn(
        `credential writes ${credentials.timedOut ? 'timed out' : `failed (${credentials.failed})`} after ${timeoutMs}ms`,
      );
    }
    images.reset();
    ws = null;
  };

  return {
    images,
    visualizations,
    isCheckoutBusy: (directory, excludeSessionIds) => checkoutHasBusySession(lifecycle.sessions.values(), directory, excludeSessionIds, hasBackgroundWork),
    visualizationStates,
    attachWebSocket,
    shutdown: (timeoutMs = SHUTDOWN_CASCADE_TIMEOUT_MS) => shutdownTask ??= stopHost(timeoutMs),
    sessionManager,
    readSessionTranscript: (directory, sessionId) => readSessionTranscript({ lifecycle, disk }, directory, sessionId),
    stateStore,
    modelsFile,
    generation,
    getProviderApiKey,
    theme: plainTextTheme,
  };
}
