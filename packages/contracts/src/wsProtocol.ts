import type {
  McpMutationResult,
  McpScope,
  McpScopeConfigResult,
  McpServerLogResult,
  McpSignInResult,
  McpStatusSnapshot,
  McpImportRunResult,
  McpScanResult,
  McpTestServerResult,
  PackagesCatalogResult,
  PackagesUpdateCheckResult,
  PiResourceTrust,
  ProjectTrustSummary,
  WireSkillEntry,
  WireSlashCommand,
  WireSessionTreeNode,
  SessionResourcesSnapshot,
  BackgroundCommandOutputOptions,
  BackgroundCommandOutputResult,
  WireSubagentSummary,
  CatalogChangedPush,
  CatalogRefreshResult,
  PromptDocument,
  PromptRemoveInput,
  PromptSaveInput,
  PromptSettingsSnapshot,
  GithubSkillScanResult,
  SkillDocument,
  SkillImportRunResult,
  SkillRemoveInput,
  SkillSaveInput,
  SkillSetEnabledInput,
  SkillSettingsSnapshot,
  SkillScanResult,
  SkillUpdateFromSourceInput,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
  AgentDefinition,
  AgentDefinitionsSnapshot,
  RemoveAgentDefinitionInput,
  SaveAgentDefinitionInput,
} from "./piEcosystem.js";
import type {
  CacheWarmingMode,
  CacheWarmingSetting,
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointProbeResult,
  HostDefaultModelSetting,
  HostDefaultModelUpdate,
  HostEnvironmentStatus,
  HostEnvironmentUpdate,
  HostEnvironmentUpdateResult,
  HostPiSettings,
  HostPiSettingsUpdate,
  ModelContextSettings,
  ProviderLoginMethod,
  ProviderLoginState,
  ProviderStatus,
  ProviderStatusReport,
  ServerWelcome,
  SessionStateRecord,
  WireJson,
} from "./domain.js";
import type { WsErrorCode } from "./errors.js";
import type {
  ExtUiRequest,
  ExtUiResponse,
  QueuedMessageContent,
  ModelRef,
  QueueLane,
  RefreshedModels,
  RemovedQueuedMessage,
  SessionEventPayload,
  SessionQueueContent,
  SessionStats,
  SessionSummary,
  ThinkingLevel,
  TranscriptMessage,
  WireModel,
} from "./piProtocol.js";
import type { SessionTodosChangedPush, SessionTodoScope, SessionTodosSnapshot } from "./sessionTodos.js";
import type { VisualizationStateRecord, VisualizationWidgetStatePayload } from "./visualization.js";
import type { SessionContextBreakdown, SessionContextBreakdownScope } from "./sessionContextBreakdown.js";
import type { SessionContextRequestScope, SessionContextRequestSnapshot } from "./sessionContextRequest.js";
import type {
  PlanApproveResult,
  SessionPlanApproveParams,
  SessionPlanReviewParams,
  SessionPlanReviewStopParams,
  SessionPlanState,
} from "./planMode.js";

export const PROTOCOL_VERSION = 1;
export const WS_MAX_FRAME_BYTES = 16 * 1024 * 1024;
export const PI_WS_ROUTE = "/api/pi/ws";
export const PI_IMAGES_ROUTE = "/api/pi/images/";
export const ACCEPTED_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const IMAGE_MAX_BASE64_BYTES = 4.5 * 1024 * 1024;
export const REQUEST_IMAGE_BASE64_BUDGET = 12 * 1024 * 1024;
export const DEFAULT_CACHE_WARMING_MODE = "streaming" as const;

export const WS_METHODS = {
  sessionList: "session.list",
  sessionCreate: "session.create",
  sessionGetMessages: "session.getMessages",
  sessionStateList: "session.stateList",
  sessionPrompt: "session.prompt",
  sessionSteer: "session.steer",
  sessionFollowUp: "session.followUp",
  sessionClearQueue: "session.clearQueue",
  sessionRemoveQueued: "session.removeQueued",
  sessionAbort: "session.abort",
  sessionRename: "session.rename",
  sessionMove: "session.move",
  sessionUpdateMetadata: "session.updateMetadata",
  sessionDelete: "session.delete",
  sessionPreviewDelete: "session.previewDelete",
  sessionConfirmDelete: "session.confirmDelete",
  sessionDetachSubsessions: "session.detachSubsessions",
  sessionRetryDeleteBatch: "session.retryDeleteBatch",
  sessionCancelDeleteBatch: "session.cancelDeleteBatch",
  sessionDispose: "session.dispose",
  sessionSetModel: "session.setModel",
  sessionSetThinkingLevel: "session.setThinkingLevel",
  sessionCompact: "session.compact",
  sessionGetStats: "session.getStats",
  sessionAcknowledgeCompletion: "session.acknowledgeCompletion",
  sessionReload: "session.reload",
  sessionExtUiReply: "session.extUiReply",
  sessionRespondToTool: "session.respondToTool",
  sessionTodosGet: "session.todosGet",
  sessionPlanGet: "session.planGet",
  sessionPlanSetMode: "session.planSetMode",
  sessionPlanReview: "session.planReview",
  sessionPlanReviewStop: "session.planReviewStop",
  sessionPlanApprove: "session.planApprove",
  sessionContextBreakdown: "session.contextBreakdown",
  sessionContextRequest: "session.contextRequest",
  mcpStatus: "mcp.status",
  mcpGetConfig: "mcp.getConfig",
  mcpAddServer: "mcp.addServer",
  mcpUpdateServer: "mcp.updateServer",
  mcpRemoveServer: "mcp.removeServer",
  mcpSetServerEnabled: "mcp.setServerEnabled",
  mcpRevokeToolGrants: "mcp.revokeToolGrants",
  mcpReload: "mcp.reload",
  mcpSignIn: "mcp.signIn",
  mcpSignOut: "mcp.signOut",
  mcpGetServerLog: "mcp.getServerLog",
  mcpTestServer: "mcp.testServer",
  projectTrustSummary: "project.trustSummary",
  projectSetPiResourceTrust: "project.setPiResourceTrust",
  projectSetAliasSkillTrust: "project.setAliasSkillTrust",
  projectAcknowledgeAliasSkills: "project.acknowledgeAliasSkills",
  projectDeferTrustReview: "project.deferTrustReview",
  skillsList: "skills.list",
  skillsListManaged: "skills.listManaged",
  skillsSetEnabled: "skills.setEnabled",
  skillsRead: "skills.read",
  skillsSave: "skills.save",
  skillsRemove: "skills.remove",
  promptsList: "prompts.list",
  promptsRead: "prompts.read",
  promptsSave: "prompts.save",
  promptsRemove: "prompts.remove",
  agentsList: "agents.list",
  agentsSave: "agents.save",
  agentsRemove: "agents.remove",
  importScanSkills: "import.scanSkills",
  importScanGithubSkills: "import.scanGithubSkills",
  importRunSkills: "import.runSkills",
  importCheckSkillUpdates: "import.checkSkillUpdates",
  importUpdateSkillFromSource: "import.updateSkillFromSource",
  importScanMcp: "import.scanMcp",
  importRunMcp: "import.runMcp",
  packagesList: "packages.list",
  packagesSetEnabled: "packages.setEnabled",
  packagesInstall: "packages.install",
  packagesRemove: "packages.remove",
  packagesUpdate: "packages.update",
  packagesSetResourceEnabled: "packages.setResourceEnabled",
  packagesCheckUpdates: "packages.checkUpdates",
  sessionGetTree: "session.getTree",
  sessionNavigateTree: "session.navigateTree",
  sessionFork: "session.fork",
  sessionGetCommands: "session.getCommands",
  sessionResources: "session.resources",
  subsessionListProposals: "subsession.listProposals",
  subsessionStartProposal: "subsession.startProposal",
  subsessionDismissProposal: "subsession.dismissProposal",
  subsessionListQueuedNotes: "subsession.listQueuedNotes",
  subsessionResumeWake: "subsession.resumeWake",
  subsessionTakeOver: "subsession.takeOver",
  leadSetEnabled: "lead.setEnabled",
  leadReadBrief: "lead.readBrief",
  leadDismissSuggestion: "lead.dismissSuggestion",
  leadHandOverSession: "lead.handOverSession",
  sessionListWaits: "session.listWaits",
  sessionStopWait: "session.stopWait",
  subagentList: "subagent.list",
  subagentTranscript: "subagent.transcript",
  subagentReadTarget: "subagent.readTarget",
  subagentStop: "subagent.stop",
  subagentResult: "subagent.result",
  subagentResume: "subagent.resume",
  subagentPromote: "subagent.promote",
  backgroundCommandOutput: "backgroundCommand.output",
  backgroundCommandStop: "backgroundCommand.stop",
  modelList: "model.list",
  modelRefresh: "model.refresh",
  modelClampThinking: "model.clampThinking",
  modelContextSettings: "model.contextSettings",
  modelSetContextWindow: "model.setContextWindow",
  modelSetServerFallback: "model.setServerFallback",
  providerStatus: "provider.status",
  providerLoginStart: "provider.loginStart",
  providerLoginReply: "provider.loginReply",
  providerLoginCancel: "provider.loginCancel",
  providerLogout: "provider.logout",
  customEndpointsList: "customEndpoints.list",
  customEndpointsProbe: "customEndpoints.probe",
  customEndpointsSave: "customEndpoints.save",
  customEndpointsRemove: "customEndpoints.remove",
  hostEnvironmentStatus: "host.environmentStatus",
  hostUpdateEnvironment: "host.updateEnvironment",
  hostCacheWarmingGet: "host.cacheWarmingGet",
  hostCacheWarmingSet: "host.cacheWarmingSet",
  hostDefaultModelGet: "host.defaultModelGet",
  hostDefaultModelSet: "host.defaultModelSet",
  hostPiSettingsGet: "host.piSettingsGet",
  hostPiSettingsSet: "host.piSettingsSet",
  visualizeListStates: "visualize.listStates",
  visualizeSetState: "visualize.setState",
} as const;

export const WS_CHANNELS = {
  serverWelcome: "server.welcome",
  piEvent: "pi.event",
  sessionState: "session.state",
  sessionCreated: "session.created",
  sessionDeleted: "session.deleted",
  sessionMetadataChanged: "session.metadataChanged",
  providerChanged: "provider.changed",
  providerLogin: "provider.login",
  extensionUi: "pi.extensionUi",
  mcpStatus: "mcp.status",
  sessionResourcesChanged: "session.resourcesChanged",
  sessionTodosChanged: "session.todosChanged",
  sessionPlanChanged: "session.planChanged",
  hostDefaultsChanged: "host.defaultsChanged",
  hostPiSettingsChanged: "host.piSettingsChanged",
  catalogChanged: "catalog.changed",
  subsessionProposalsChanged: "subsession.proposalsChanged",
  subsessionQueuedNotesChanged: "subsession.queuedNotesChanged",
  sessionWaitsChanged: "session.waitsChanged",
  sessionLineageChanged: "session.lineageChanged",
  sessionDirectoryChanged: "session.directoryChanged",
  visualizeStateChanged: "visualize.stateChanged",
} as const;

type SameUnion<A extends B, B extends C, C = A> = A;
export type WsChannel = (typeof WS_CHANNELS)[keyof typeof WS_CHANNELS];

export interface WsMethodMap {
  "session.list": {
    params: { directory?: string; directories?: string[]; projectId?: string };
    result: { sessions: SessionSummary[]; errors?: Array<{ directory: string; error: string }> };
  };
  "session.create": {
    params: {
      id?: string;
      directory: string;
      projectId?: string;
      model?: ModelRef;
      thinkingLevel?: ThinkingLevel;
      planMode?: boolean;
    };
    result: { session: SessionSummary };
  };
  "session.getMessages": {
    params: {
      directory: string;
      sessionId: string;
      beforeEntryId?: string;
      limit?: number;
      maxBytes?: number;
    };
    result: {
      summary: SessionSummary;
      messages: TranscriptMessage[];
      hasMore: boolean;
      oldestEntryId: string | null;
    };
  };
  "session.stateList": { params: { directory?: string }; result: { records: SessionStateRecord[]; serverTime?: number } };
  "session.prompt": {
    params: { sessionId: string; expectedLeafId?: string | null } & QueuedMessageContent;
    result: { accepted: true };
  };
  "session.steer": {
    params: { sessionId: string; submitted?: true } & QueuedMessageContent;
    result: { accepted: true; disposition: "queued" | "dropped" };
  };
  "session.followUp": {
    params: { sessionId: string } & QueuedMessageContent;
    result: { accepted: true };
  };
  "session.clearQueue": {
    params: { sessionId: string; requireTextOnly?: boolean };
    result: { cleared: SessionQueueContent };
  };
  "session.removeQueued": {
    params: {
      sessionId: string;
      kind: QueueLane;
      index: number;
      queueRevision?: number;
      expectedText?: string;
      submitted?: boolean;
    };
    result: { removed: RemovedQueuedMessage };
  };
  "session.abort": {
    params: { sessionId: string; restoreQueue?: boolean };
    result: { restoredQueue?: SessionQueueContent };
  };
  "session.rename": {
    params: { directory: string; sessionId: string; title: string };
    result: { title: string };
  };
  "session.move": {
    params: { sessionId: string; directory: string; sourceDirectory?: string };
    result: { sessionId: string; from: string; to: string };
  };
  "session.updateMetadata": {
    params: { sessionId: string; directory?: string; patch: Record<string, WireJson>; expectedMetadata?: Record<string, WireJson> };
    result: { metadata: Record<string, WireJson>; conflict?: boolean };
  };
  "session.delete": {
    params: { directory: string; sessionId: string };
    result: { deleted: true };
  };
  "session.previewDelete": {
    params: { roots: import("./piProtocol.js").SessionTarget[] };
    result: import("./piProtocol.js").DeletePreview;
  };
  "session.confirmDelete": {
    params: { roots: import("./piProtocol.js").SessionTarget[]; version: string; subsessionPolicy?: "delete" | "detach" };
    result: import("./piProtocol.js").DeleteBatchResult;
  };
  "session.detachSubsessions": {
    params: { roots: import("./piProtocol.js").SessionTarget[] };
    result: { detachedIds: string[] };
  };
  "session.retryDeleteBatch": {
    params: { batchId: string };
    result: import("./piProtocol.js").DeleteBatchResult;
  };
  "session.cancelDeleteBatch": {
    params: { batchId: string };
    result: import("./piProtocol.js").DeleteBatchResult;
  };
  "session.dispose": { params: { sessionId: string }; result: { disposed: true } };
  "session.setModel": {
    params: { sessionId: string; provider: string; id: string };
    result: { model: WireModel };
  };
  "session.setThinkingLevel": {
    params: { sessionId: string; level: ThinkingLevel };
    result: { level: ThinkingLevel };
  };
  "session.compact": {
    params: { sessionId: string; instructions?: string };
    result: { compacted: true };
  };
  "session.getStats": { params: { sessionId: string; directory?: string }; result: { stats: SessionStats } };
  "session.acknowledgeCompletion": {
    params: { sessionId: string; completionId: string };
    result: { record: SessionStateRecord };
  };
  "session.reload": { params: { sessionId: string }; result: { reloaded: true } };
  "session.extUiReply": { params: ExtUiResponse; result: { ok: true } };
  "session.respondToTool": {
    params: { sessionId: string; toolCallId: string; response: Record<string, WireJson> };
    result: { handled: boolean };
  };
  "session.todosGet": { params: SessionTodoScope; result: SessionTodosSnapshot };
  "session.contextBreakdown": { params: SessionContextBreakdownScope; result: SessionContextBreakdown };
  "session.contextRequest": { params: SessionContextRequestScope; result: SessionContextRequestSnapshot };
  "mcp.status": { params: { directory?: string }; result: McpStatusSnapshot };
  "mcp.getConfig": {
    params: { scope: McpScope; directory?: string };
    result: McpScopeConfigResult;
  };
  "mcp.addServer": {
    params: { scope: McpScope; directory?: string; name: string; config: WireJson; expectedFingerprint?: string };
    result: McpMutationResult;
  };
  "mcp.updateServer": {
    params: { scope: McpScope; directory?: string; name: string; config: WireJson; expectedFingerprint?: string };
    result: McpMutationResult;
  };
  "mcp.removeServer": {
    params: { scope: McpScope; directory?: string; name: string; expectedFingerprint?: string };
    result: McpMutationResult;
  };
  "mcp.setServerEnabled": {
    params: { scope?: "global" | "project"; directory?: string; name: string; enabled: boolean; temporary?: boolean };
    result: McpStatusSnapshot;
  };
  "mcp.revokeToolGrants": {
    params: { directory: string; name: string };
    result: McpStatusSnapshot;
  };
  "mcp.reload": { params: { directory?: string }; result: McpStatusSnapshot };
  "mcp.signIn": {
    params: { directory?: string; name: string };
    result: McpSignInResult;
  };
  "mcp.signOut": { params: { directory?: string; name: string }; result: { ok: true } };
  "mcp.getServerLog": { params: { name: string }; result: McpServerLogResult };
  "mcp.testServer": {
    params: {
      scope: McpScope;
      directory?: string;
      name: string;
      expectedFingerprint: string;
    };
    result: McpTestServerResult;
  };
  "project.trustSummary": { params: { directory: string }; result: ProjectTrustSummary };
  "project.setPiResourceTrust": {
    params: { directory: string; trust: PiResourceTrust };
    result: ProjectTrustSummary;
  };
  "project.setAliasSkillTrust": {
    params: { directory: string; trusted: boolean };
    result: ProjectTrustSummary;
  };
  "project.acknowledgeAliasSkills": {
    params: { directory: string; names: string[] };
    result: ProjectTrustSummary;
  };
  "project.deferTrustReview": {
    params: { directory: string };
    result: ProjectTrustSummary;
  };
  "skills.list": { params: { directory?: string }; result: { skills: WireSkillEntry[] } };
  "skills.listManaged": { params: { directory?: string }; result: SkillSettingsSnapshot };
  "skills.setEnabled": {
    params: SkillSetEnabledInput;
    result: SkillSettingsSnapshot & { refresh: CatalogRefreshResult };
  };
  "skills.read": { params: { id: string; directory?: string }; result: SkillDocument };
  "skills.save": {
    params: SkillSaveInput;
    result: { document: SkillDocument; snapshot: SkillSettingsSnapshot; refresh: CatalogRefreshResult };
  };
  "skills.remove": {
    params: SkillRemoveInput;
    result: { removed: true; snapshot: SkillSettingsSnapshot; refresh: CatalogRefreshResult };
  };
  "prompts.list": { params: { directory?: string }; result: PromptSettingsSnapshot };
  "prompts.read": { params: { id: string; directory?: string }; result: PromptDocument };
  "prompts.save": {
    params: PromptSaveInput;
    result: { document: PromptDocument; snapshot: PromptSettingsSnapshot; refresh: CatalogRefreshResult };
  };
  "prompts.remove": {
    params: PromptRemoveInput;
    result: { removed: true; snapshot: PromptSettingsSnapshot; refresh: CatalogRefreshResult };
  };
  "agents.list": { params: { directory?: string }; result: AgentDefinitionsSnapshot };
  "agents.save": {
    params: SaveAgentDefinitionInput;
    result: { definition: AgentDefinition; snapshot: AgentDefinitionsSnapshot };
  };
  "agents.remove": {
    params: RemoveAgentDefinitionInput;
    result: { removed: true; snapshot: AgentDefinitionsSnapshot };
  };
  "import.scanSkills": { params: { directory?: string }; result: SkillScanResult };
  "import.scanGithubSkills": {
    params: { source: string; directory?: string };
    result: GithubSkillScanResult;
  };
  "import.runSkills": {
    params: {
      scanId: string;
      candidateIds: string[];
      scope: "user" | "project";
      directory?: string;
    };
    result: SkillImportRunResult;
  };
  "import.checkSkillUpdates": { params: { directory?: string }; result: SkillUpdatesCheckResult };
  "import.updateSkillFromSource": {
    params: SkillUpdateFromSourceInput;
    result: SkillUpdateFromSourceResult;
  };
  "import.scanMcp": { params: { directory?: string }; result: McpScanResult };
  "import.runMcp": {
    params: {
      scanId: string;
      candidateIds: string[];
      scope: "user" | "project";
      directory?: string;
    };
    result: McpImportRunResult;
  };
  "packages.list": { params: { directory?: string }; result: PackagesCatalogResult };
  "packages.setEnabled": {
    params: { source: string; scope?: "user" | "project"; directory?: string; enabled: boolean };
    result: PackagesCatalogResult;
  };
  "packages.setResourceEnabled": {
    params: { id: string; scope: "user" | "project"; directory?: string; enabled: boolean };
    result: PackagesCatalogResult;
  };
  "packages.checkUpdates": {
    params: { directory?: string; force?: boolean };
    result: PackagesUpdateCheckResult;
  };
  "packages.install": {
    params: { scope: "user" | "project"; directory?: string; source: string };
    result: PackagesCatalogResult;
  };
  "packages.remove": {
    params: { scope: "user" | "project"; directory?: string; source: string };
    result: PackagesCatalogResult;
  };
  "packages.update": {
    params: { scope: "user" | "project"; directory?: string; source: string };
    result: PackagesCatalogResult;
  };
  "session.getTree": {
    params: { sessionId: string; directory?: string };
    result: { tree: WireSessionTreeNode[]; leafId: string | null; safeForkEntryId?: string | null };
  };
  "session.navigateTree": {
    params: { sessionId: string; targetId: string; summarize?: boolean; customInstructions?: string; expectedLeafId?: string | null };
    result: { cancelled: boolean; editorText?: string };
  };
  "session.fork": {
    params: { sessionId: string; entryId: string; directory?: string; title?: string };
    result:
      | { session: import("./piProtocol.js").SessionSummary; cancelled?: false }
      | { session: null; cancelled: true };
  };
  "session.getCommands": {
    params: { directory: string; sessionId?: string };
    result: { commands: WireSlashCommand[] };
  };
  "session.resources": { params: { sessionId: string }; result: SessionResourcesSnapshot };
  "subsession.listProposals": {
    params: { parentSessionId: string };
    result: { proposals: import("./piEcosystem.js").SubsessionProposal[] };
  };
  "subsession.startProposal": {
    params: { parentSessionId: string; proposalId: string };
    result: { session: import("./piProtocol.js").SessionSummary };
  };
  "subsession.dismissProposal": {
    params: { parentSessionId: string; proposalId: string };
    result: { dismissed: true };
  };
  "subsession.resumeWake": {
    params: { parentSessionId: string };
    result: { resumed: true; snapshot: import("./piEcosystem.js").SubsessionQueuedNotesSnapshot };
  };
  "subsession.takeOver": {
    params: { sessionId: string; directory: string };
    result: { detached: true; parentSessionId: string | null };
  };
  "lead.setEnabled": {
    params: { sessionId: string; directory: string; enabled: boolean };
    result: { active: boolean };
  };
  "lead.readBrief": {
    params: { sessionId: string };
    result: import("./piEcosystem.js").LeadBriefContent;
  };
  "lead.dismissSuggestion": {
    params: { sessionId: string; suggestion: string };
    result: { dismissed: true };
  };
  "lead.handOverSession": {
    params: { sessionId: string; directory: string; leadSessionId: string };
    result: { handedOver: true };
  };
  "subsession.listQueuedNotes": {
    params: { parentSessionId: string };
    result: import("./piEcosystem.js").SubsessionQueuedNotesSnapshot;
  };
  "session.listWaits": {
    params: { sessionId: string };
    result: import("./piEcosystem.js").SessionWaitsSnapshot;
  };
  "session.stopWait": {
    params: { sessionId: string; waitId?: string };
    result: import("./piEcosystem.js").SessionWaitsSnapshot;
  };
  "subagent.list": { params: { sessionId: string }; result: { subagents: WireSubagentSummary[] } };
  "subagent.transcript": {
    params: { sessionId: string; childSessionId: string };
    result: { summary: WireSubagentSummary; messages: import("./piProtocol.js").TranscriptMessage[] };
  };
  "subagent.readTarget": {
    params: { ownerSessionId: string; ownerDirectory: string; childSessionId: string; entryId: string };
    result: import("./piEcosystem.js").SubagentTargetWindow;
  };
  "subagent.stop": {
    params: { sessionId: string; childSessionId: string; executionId?: string };
    result: { stopped: boolean };
  };
  "subagent.result": {
    params: { sessionId: string; childSessionId: string; executionId?: string };
    result: import("./piEcosystem.js").SubagentExecutionResult;
  };
  "subagent.resume": {
    params: {
      sessionId: string;
      childSessionId: string;
      task: string;
      description?: string;
      model?: string;
      thinking?: import("./piProtocol.js").ThinkingLevel;
      background?: boolean;
    };
    result: { execution: import("./piEcosystem.js").SubagentExecutionRef };
  };
  "subagent.promote": {
    params: {
      sessionId: string;
      directory: string;
      childSessionId: string;
    };
    result: { session: import("./piProtocol.js").SessionSummary };
  };
  "backgroundCommand.output": {
    params: { sessionId: string; commandId: string } & BackgroundCommandOutputOptions;
    result: BackgroundCommandOutputResult;
  };
  "backgroundCommand.stop": {
    params: { sessionId: string; commandId: string };
    result: { stopped: boolean };
  };
  "model.list": { params: Record<string, never>; result: { models: WireModel[] } };
  "model.refresh": { params: { force?: boolean }; result: RefreshedModels };
  "model.clampThinking": {
    params: { provider: string; id: string; level: ThinkingLevel };
    result: { level: ThinkingLevel };
  };
  "model.contextSettings": { params: Record<string, never>; result: ModelContextSettings };
  "model.setContextWindow": {
    params: { provider: string; id: string; contextWindow: number | null };
    result: ModelContextSettings;
  };
  "model.setServerFallback": {
    params: { provider: string; id: string; allowedFallbackModels: string[] | null };
    result: { updated: true };
  };
  "provider.status": { params: Record<string, never>; result: { providers: ProviderStatus[] } };
  "provider.loginStart": {
    params: { provider: string; method: ProviderLoginMethod };
    result: { login: ProviderLoginState };
  };
  "provider.loginReply": {
    params: { loginId: string; value: string };
    result: { accepted: true };
  };
  "provider.loginCancel": { params: { loginId: string }; result: { cancelled: boolean } };
  "provider.logout": { params: { provider: string }; result: { loggedOut: true } };
  "customEndpoints.list": {
    params: Record<string, never>;
    result: { endpoints: CustomEndpoint[] };
  };
  "customEndpoints.probe": {
    params: { baseUrl: string; api: CustomEndpoint["api"]; apiKey?: string; endpointId?: string };
    result: { result: CustomEndpointProbeResult };
  };
  "customEndpoints.save": {
    params: CustomEndpointInput;
    result: { endpoint: CustomEndpoint };
  };
  "customEndpoints.remove": { params: { id: string }; result: { removed: boolean } };
  "host.environmentStatus": { params: Record<string, never>; result: { status: HostEnvironmentStatus } };
  "host.updateEnvironment": {
    params: { updates: HostEnvironmentUpdate };
    result: { result: HostEnvironmentUpdateResult };
  };
  "host.cacheWarmingGet": {
    params: Record<string, never>;
    result: CacheWarmingSetting;
  };
  "host.cacheWarmingSet": {
    params: { mode: CacheWarmingMode };
    result: CacheWarmingSetting;
  };
  "host.defaultModelGet": {
    params: Record<string, never>;
    result: HostDefaultModelSetting;
  };
  "host.defaultModelSet": {
    params: HostDefaultModelUpdate;
    result: HostDefaultModelSetting;
  };
  "host.piSettingsGet": {
    params: Record<string, never>;
    result: HostPiSettings;
  };
  "host.piSettingsSet": {
    params: HostPiSettingsUpdate;
    result: HostPiSettings;
  };
  "visualize.listStates": {
    params: { sessionId: string };
    result: { states: VisualizationStateRecord[] };
  };
  "visualize.setState": {
    params: {
      sessionId: string;
      entryId: string;
      refIndex: number;
      state: VisualizationWidgetStatePayload;
    };
    result: { state: VisualizationStateRecord };
  };
  "session.planGet": {
    params: { sessionId: string; directory?: string };
    result: SessionPlanState;
  };
  "session.planSetMode": {
    params: { sessionId: string; directory?: string; enabled: boolean };
    result: SessionPlanState;
  };
  "session.planReview": {
    params: SessionPlanReviewParams;
    result: SessionPlanState;
  };
  "session.planReviewStop": {
    params: SessionPlanReviewStopParams;
    result: SessionPlanState;
  };
  "session.planApprove": {
    params: SessionPlanApproveParams;
    result: PlanApproveResult;
  };
}

export type WsMethodName = SameUnion<
  keyof WsMethodMap,
  (typeof WS_METHODS)[keyof typeof WS_METHODS]
>;
export type WsParams<Method extends WsMethodName> = WsMethodMap[Method]["params"];
export type WsResult<Method extends WsMethodName> = WsMethodMap[Method]["result"];

export interface WsRequest<Method extends WsMethodName = WsMethodName> {
  id: string;
  method: Method;
  params: WsParams<Method>;
  sessionId?: string;
}

export interface WsAck {
  ack: string[];
}

export interface WsResume {
  resume: string[];
}

export type WsClientMessage = WsRequest | WsAck | WsResume;

export interface WsResponse {
  id: string;
  ok: boolean;
  result?: WireJson;
  error?: string;
  errorCode?: WsErrorCode;
}

export interface SessionDirectoryWorktreeDescriptor {
  path: string;
  branch: string;
  name: string;
  head: string;
  projectDirectory: string;
}

export interface SessionDirectoryChangedPush {
  sessionId: string;
  from: string;
  to: string;
  worktree?: SessionDirectoryWorktreeDescriptor;
}

export type WsPushData =
  | ServerWelcome
  | SessionEventPayload
  | SessionStateRecord
  | SessionSummary
  | { sessionId: string; directory: string }
  | { sessionId: string; directory: string; metadata: Record<string, WireJson> }
  | SessionDirectoryChangedPush
  | ProviderLoginState
  | ProviderStatusReport
  | ExtUiRequest
  | { directory: string | null; status: McpStatusSnapshot }
  | { sessionId: string; resources: SessionResourcesSnapshot }
  | SessionTodosChangedPush
  | SessionPlanState
  | import("./piEcosystem.js").SubsessionProposalsChangedPush
  | import("./piEcosystem.js").SubsessionQueuedNotesChangedPush
  | import("./piEcosystem.js").SessionWaitsSnapshot
  | import("./piProtocol.js").SessionLineageChangedPush
  | HostDefaultModelSetting
  | HostPiSettings
  | CatalogChangedPush
  | VisualizationStateRecord
  | null;

export interface WsPush {
  channel: WsChannel;
  data: WsPushData;
}

export type WsServerMessage = WsResponse | WsPush;

export const WS_METHOD_NAMES: ReadonlySet<string> = new Set(Object.values(WS_METHODS));

export function isWsMethodName(value: string): value is WsMethodName {
  return WS_METHOD_NAMES.has(value);
}
