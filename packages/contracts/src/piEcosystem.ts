import type { WireJson } from "./domain.js";
import type { ModelRef, ThinkingLevel } from "./piProtocol.js";

export type McpScope = "user" | "project";

export const SUBAGENTS_PLUGIN_ID = "builtin:subagents";
export const SUBSESSIONS_PLUGIN_ID = "builtin:subsessions";
export const TOOL_SEARCH_PLUGIN_ID = "builtin:tool-search";

export type ActivationState = "enabled" | "disabled" | "applying" | "failed";
export type McpTransportKind = "stdio" | "http";
export type McpServerState =
  | "connected"
  | "connecting"
  | "idle"
  | "disabled"
  | "failed"
  | "needs-auth";

export interface McpServerView {
  name: string;
  scope: McpScope;
  source: string;
  transport: McpTransportKind | "override";
  state: McpServerState;
  enabled: boolean;
  globalEnabled?: boolean;
  temporary?: boolean;
  fingerprint: string;
  target: string;
  targetLabel?: string;
  exposure?: string;
  detail?: string;
  tools?: string[];
  effectiveFingerprint?: string;
  grantedTools?: string[];
  hasValueCommands?: boolean;
}

export interface McpConfigError {
  scope: McpScope;
  path: string;
  message: string;
}

export interface McpStatusSnapshot {
  directory: string | null;
  servers: McpServerView[];
  projectTrusted: boolean;
  logPath?: string;
  configErrors?: McpConfigError[];
}

export interface McpScopeConfigResult {
  scope: McpScope;
  path: string;
  directory: string | null;
  exists: boolean;
  raw: WireJson;
}

export interface McpMutationResult {
  status: McpStatusSnapshot;
}

export interface McpSignInResult {
  started: boolean;
  loginId?: string;
}

export interface McpServerLogResult {
  lines: string[];
}

export type McpTestStatus = 'ok' | 'failed' | 'timeout' | 'needs-auth';

export interface McpTestServerResult {
  scope: McpScope;
  directory: string | null;
  name: string;
  fingerprint: string;
  ok: boolean;
  status: McpTestStatus;
  durationMs: number;
  toolCount: number;
  tools: string[];
  error?: string;
}

export interface McpServerInput {
  name: string;
  config: WireJson;
}

export type PiResourceTrust = "granted" | "untrusted";
export type SkillScope = "project" | "builtin" | "user" | "alias";

export interface ProjectTrustSummary {
  directory: string;
  piResourceTrust: PiResourceTrust;
  trusted: boolean;
  acknowledgedSkills: string[];
  pendingPiResources: string[];
  pendingAliasSkills: string[];
  deferred: boolean;
}

export interface WireSkillEntry {
  name: string;
  description: string;
  path: string;
  scope: SkillScope;
  disableModelInvocation: boolean;
}

export interface SkillOriginInfo {
  kind: 'github';
  repository: string;
  ref: string;
  commit: string;
  repoPath: string;
  pluginName?: string;
  importedAt: number;
  updatedAt: number;
}

export interface ManagedSkillView {
  id: string;
  name: string;
  description: string;
  path: string;
  scope: SkillScope;
  enabled: boolean;
  readOnly: boolean;
  shadowed: boolean;
  effective: boolean;
  admitted: boolean;
  globalEnabled: boolean;
  projectOverride: boolean | null;
  disableModelInvocation: boolean;
  packageSource?: string;
  origin?: SkillOriginInfo;
}

export type SkillSourcesStatus = 'ok' | 'unreadable';

export interface SkillSettingsSnapshot {
  directory: string | null;
  skills: ManagedSkillView[];
  sourcesStatus?: SkillSourcesStatus;
  sourcesError?: string;
}

export interface SkillDocument {
  id: string;
  content: string;
  metadata: {
    name: string;
    description: string;
    scope: SkillScope;
    path: string;
    readOnly: boolean;
    mtimeMs: number;
    disableModelInvocation: boolean;
  };
}

export interface SkillCreateInput {
  mode: 'create';
  scope: 'user' | 'project';
  directory?: string | undefined;
  name: string;
  content: string;
}

export interface SkillEditInput {
  mode: 'edit';
  id: string;
  directory?: string | undefined;
  content: string;
  expectedMtimeMs: number;
}

export type SkillSaveInput = SkillCreateInput | SkillEditInput;

export interface SkillRemoveInput {
  id: string;
  directory?: string | undefined;
  expectedMtimeMs: number;
}

export interface SkillSetEnabledInput {
  id: string;
  scope: 'global' | 'project';
  directory?: string | undefined;
  enabled: boolean | null;
}

export interface ManagedPromptView {
  id: string;
  name: string;
  description: string;
  path: string;
  scope: 'user' | 'project';
  readOnly: boolean;
  argumentHint?: string;
  packageSource?: string;
}

export interface PromptSettingsSnapshot {
  directory: string | null;
  prompts: ManagedPromptView[];
}

export interface PromptDocument {
  id: string;
  content: string;
  metadata: {
    name: string;
    description: string;
    scope: 'user' | 'project';
    path: string;
    readOnly: boolean;
    mtimeMs: number;
    argumentHint?: string;
  };
}

export interface PromptCreateInput {
  mode: 'create';
  scope: 'user' | 'project';
  directory?: string | undefined;
  name: string;
  content: string;
}

export interface PromptEditInput {
  mode: 'edit';
  id: string;
  directory?: string | undefined;
  content: string;
  expectedMtimeMs: number;
}

export type PromptSaveInput = PromptCreateInput | PromptEditInput;

export interface PromptRemoveInput {
  id: string;
  directory?: string | undefined;
  expectedMtimeMs: number;
}

export type AgentDefinitionScope = "builtin" | "user" | "project";

export interface AgentDefinition {
  source: string;
  scope: AgentDefinitionScope;
  file: string | null;
  path?: string | null;
  name: string;
  description: string;
  prompt: string;
  model?: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  maxTurns?: number;
  readOnly?: boolean;
  version: string | null;
  effective: boolean;
}

export interface AgentDefinitionDiagnostic {
  source: string;
  file: string;
  name: string;
  reason: string;
}

export interface AgentDefinitionsSnapshot {
  directory: string | null;
  projectTrusted: boolean;
  definitions: AgentDefinition[];
  diagnostics: AgentDefinitionDiagnostic[];
}

export interface AgentDefinitionFields {
  name: string;
  description: string;
  prompt: string;
  model?: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  maxTurns?: number;
}

export interface SaveAgentDefinitionInput {
  scope: "user" | "project";
  directory?: string | undefined;
  sourceName?: string | undefined;
  expectedVersion?: string | undefined;
  definition: AgentDefinitionFields;
}

export interface RemoveAgentDefinitionInput {
  scope: "user" | "project";
  directory?: string | undefined;
  sourceName: string;
  expectedVersion: string;
}

export interface CatalogRefreshResult {
  completed: string[];
  deferred: string[];
  failed: Array<{ directory: string; error: string }>;
}

export interface CatalogChangedPush {
  scope: 'global' | 'project';
  directory: string | null;
}

export type SkillImportTool =
  | 'claude-code'
  | 'claude-plugin'
  | 'codex'
  | 'copilot'
  | 'gemini'
  | 'agents'
  | 'project-claude'
  | 'project-copilot'
  | 'project-gemini'
  | 'github';

export interface SkillImportSource {
  tool: SkillImportTool;
  label: string;
  path: string;
  count: number;
  error?: string;
}

export interface SkillImportCandidate {
  id: string;
  name: string;
  description: string;
  tool: SkillImportTool;
  source: string;
  path: string;
  slug?: string;
  alreadyExists?: boolean;
  pluginName?: string;
  repository?: string;
  ref?: string;
  commit?: string;
}

export interface SkillScanResult {
  scanId: string;
  sources: SkillImportSource[];
  candidates: SkillImportCandidate[];
}

export type GithubSkillDiscoveryMode = 'marketplace' | 'scan';

export interface GithubSkillScanResult {
  scanId: string;
  repository: string;
  ref: string;
  commit: string;
  subpath: string | null;
  discoveryMode: GithubSkillDiscoveryMode;
  totalCount: number;
  truncated: boolean;
  warnings: string[];
  candidates: SkillImportCandidate[];
}

export type SkillUpdateItemStatus = 'up-to-date' | 'update-available' | 'error';

export interface SkillUpdateCheckItem {
  id: string;
  name: string;
  scope: 'user' | 'project';
  repository: string;
  ref: string;
  currentCommit: string;
  latestCommit?: string;
  status: SkillUpdateItemStatus;
  error?: string;
}

export interface SkillUpdatesCheckResult {
  checkedAt: number;
  sourcesStatus: SkillSourcesStatus;
  sourcesError?: string;
  items: SkillUpdateCheckItem[];
}

export interface SkillUpdateFromSourceInput {
  id: string;
  scope: 'user' | 'project';
  directory?: string;
  overwriteLocalChanges?: boolean;
}

export type SkillUpdateFromSourceResult =
  | {
      status: 'updated';
      id: string;
      name: string;
      previousCommit: string;
      commit: string;
      skills: ManagedSkillView[];
      refresh: CatalogRefreshResult;
    }
  | {
      status: 'up-to-date';
      id: string;
      name: string;
      commit: string;
      skills: ManagedSkillView[];
    }
  | {
      status: 'local-changes-conflict';
      id: string;
      name: string;
      currentCommit: string;
      latestCommit: string;
    };

export interface SkillImportOutcome {
  id: string;
  name: string;
  scope: 'user' | 'project';
  path: string;
}

export interface SkillImportProblem {
  id: string;
  name: string;
  reason: string;
}

export type McpScanTool = 'claude-desktop' | 'claude-code' | 'cursor' | 'codex' | 'opencode';
export type McpScanRisk = 'credentials' | 'value-commands' | 'plain-http';

export interface McpScanSource {
  tool: McpScanTool;
  label: string;
  path: string;
  count: number;
  error?: string;
}

export interface McpScanCandidate {
  id: string;
  name: string;
  tool: McpScanTool;
  source: string;
  path: string;
  transport: 'stdio' | 'http';
  target: string;
  risk: McpScanRisk[];
  disabled: boolean;
}

export interface McpScanResult {
  scanId: string;
  sources: McpScanSource[];
  candidates: McpScanCandidate[];
}

export interface McpImportOutcome {
  id: string;
  name: string;
  scope: McpScope;
  target: string;
}

export interface McpImportProblem {
  id: string;
  name: string;
  reason: string;
}

export interface McpImportRunResult {
  imported: McpImportOutcome[];
  skipped: McpImportProblem[];
  failed: McpImportProblem[];
  status: McpStatusSnapshot;
}

export interface SkillImportRunResult {
  imported: SkillImportOutcome[];
  skipped: SkillImportProblem[];
  failed: SkillImportProblem[];
  skills: ManagedSkillView[];
  refresh: CatalogRefreshResult;
}

export interface WirePackageEntry {
  source: string;
  scope: "user" | "project";
  enabled: boolean;
  installedPath?: string;
}

export interface WireToolDetail {
  name: string;
  description: string;
}

export interface WireExtensionEntry {
  path: string;
  tools: string[];
  commands: string[];
  toolDetails?: WireToolDetail[];
  error?: string;
  mtimeMs?: number;
  id?: string;
  enabled?: boolean;
  activationState?: ActivationState;
  readOnly?: boolean;
  scope?: "user" | "project";
  packageSource?: string;
}

export interface WirePromptEntry {
  name: string;
  description: string;
  path: string;
  argumentHint?: string;
}

export interface WireThemeEntry {
  name: string;
  path: string;
}

export interface PackageUpdateEntry {
  source: string;
  displayName: string;
  type: 'npm' | 'git';
  scope: 'user' | 'project';
}

export interface PackagesUpdateCheckResult {
  updates: PackageUpdateEntry[];
  checkedAt: number;
  fromCache: boolean;
  offline: boolean;
  error?: string;
}

export interface PackagesCatalogResult {
  packages: WirePackageEntry[];
  extensions: WireExtensionEntry[];
  skills: WireSkillEntry[];
  prompts: WirePromptEntry[];
  themes: WireThemeEntry[];
  installFailures: Array<{ source: string; scope: "user" | "project"; message: string }>;
}

export interface WireSessionTreeNode {
  id: string;
  parentId: string | null;
  entryType: string;
  role?: string;
  preview?: string;
  timestamp?: number;
  label?: string;
  isLeaf: boolean;
}

export interface WireSlashCommand {
  name: string;
  description?: string;
  source: "extension" | "prompt" | "skill" | "builtin";
  argumentHint?: string;
}

export type SubagentStatus = "queued" | "running" | "completed" | "failed" | "stopped" | "interrupted";

export type SubagentStoppedBy = "agent" | "user" | "system";

export type SubagentContextMode = "fresh" | "fork";

export type SubagentWorktreeStatus = "active" | "kept" | "cleaned";

export interface SubagentWorktreeInfo {
  path: string;
  branch: string | null;
  baseCommit: string;
  status: SubagentWorktreeStatus;
}

export interface SubagentActiveTool {
  name: string;
  preview: string;
  elapsedMs: number;
}

export type SubagentActivityPhase =
  | "queued"
  | "waiting_for_model"
  | "thinking"
  | "writing"
  | "calling_tool"
  | "executing_tool"
  | "retrying"
  | "compacting";

export interface SubagentProgressStep {
  at: number;
  text: string;
}

export interface SubagentLiveActivity {
  phase: SubagentActivityPhase;
  turnCount: number;
  lastActivityAt: number;
  idleMs: number;
  thinkingChars: number;
  textChars: number;
  textPreview?: string;
  lastSteerDeliveredAt?: number;
}

export interface SubagentProgress {
  summary: WireSubagentSummary;
  elapsedMs: number;
  toolUses: number;
  activeTools: SubagentActiveTool[];
  recentSteps: string[];
  activity?: SubagentLiveActivity;
  steps?: SubagentProgressStep[];
}

export interface WireSubagentSummary {
  childSessionId: string;
  role: string;
  model?: ModelRef;
  thinking?: ThinkingLevel;
  description: string;
  status: SubagentStatus;
  startedAt: number;
  endedAt?: number;
  cost?: number;
  tokens?: number;
  error?: string;
  executionId?: string;
  promotedSessionId?: string;
  name?: string;
  stoppedBy?: SubagentStoppedBy;
  toolUses?: number;
  durationMs?: number;
  contextMode?: SubagentContextMode;
  worktree?: SubagentWorktreeInfo;
}

export interface SubsessionRef {
  kind: "subsession";
  childSessionId: string;
}

export type SubsessionProposalStatus = "pending" | "started" | "dismissed" | "expired";

export interface SubsessionProposal {
  proposalId: string;
  parentSessionId: string;
  title: string;
  prompt: string;
  background?: string;
  context?: "fresh" | "fork";
  status: SubsessionProposalStatus;
  createdAt: number;
  expiresAt: number;
  startedSessionId?: string;
  startedAt?: number;
  dismissedAt?: number;
}

export interface SubsessionProposalsChangedPush {
  parentSessionId: string;
  proposals: SubsessionProposal[];
}

export type SubsessionQueuedNoteEnding = "finished" | "failed" | "stopped" | "lost";

export type SubsessionWakePauseReason = "wake_cap" | "stopped" | "error";

export interface SubsessionContextUsage {
  tokens: number;
  contextWindow: number;
  percent: number;
  compactAtTokens?: number;
  stale?: boolean;
}

export interface SubsessionQueuedNote {
  noteId: string;
  parentSessionId: string;
  childSessionId: string;
  title: string;
  ending: SubsessionQueuedNoteEnding;
  turnOrigin: "user" | "agent";
  excerpt: string;
  totalChars: number;
  createdAt: number;
  name?: string;
  worktreeBranch?: string;
  waitsOnUser?: boolean;
  userInterjected?: boolean;
  contextUsage?: SubsessionContextUsage;
}

export interface LeadBriefContent {
  text: string;
  chars: number;
  strands: string[];
}

export interface LeadQuestion {
  question: string;
  options: string[];
  recommended?: string;
}

export type LeadDigestTaskStatus = 'active' | 'waiting' | 'blocked' | 'done' | 'failed';

export interface LeadDigestTask {
  title: string;
  status?: LeadDigestTaskStatus;
  dependsOn?: string[];
  elapsedMs?: number;
  evidence?: string[];
  sessionId?: string;
}

export interface LeadDigest {
  updatedAt: number;
  needsYou: LeadQuestion[];
  now: string[];
  news: string[];
  suggestions: string[];
  tasks?: LeadDigestTask[];
}

export interface SessionLeadMetadata {
  active: boolean;
  at: number;
  digest?: LeadDigest;
  dismissedSuggestions?: string[];
  approvedModels?: string[];
}

export interface SubsessionQueuedNotesSnapshot {
  parentSessionId: string;
  notes: SubsessionQueuedNote[];
  wakePausedReason: SubsessionWakePauseReason | null;
}

export type SubsessionQueuedNotesChangedPush = SubsessionQueuedNotesSnapshot;

export type SessionWaitSource = "timer" | "script";

export type SessionWaitStatus = "waiting" | "waking" | "paused";

export interface SessionWaitItem {
  waitId: string;
  sessionId: string;
  source: SessionWaitSource;
  label: string;
  status: SessionWaitStatus;
  startedAt: number;
  nextCheckAt: number;
  expiresAt?: number;
}

export interface SessionWaitsSnapshot {
  revision: number;
  sessionId: string;
  waits: SessionWaitItem[];
  wakePausedReason: SubsessionWakePauseReason | null;
}


export type DelegationRef = SubagentExecutionRef | SubsessionRef;

export interface SubagentExecutionRef {
  kind: "subagent";
  childSessionId: string;
  executionId: string;
  status: SubagentStatus;
}

export interface SubagentExecutionSummary {
  executionId?: string;
  status: SubagentStatus;
  startedAt: number;
  endedAt?: number;
  cost?: number;
  tokens?: number;
  error?: string;
  stoppedBy?: SubagentStoppedBy;
  toolUses?: number;
  durationMs?: number;
}

export interface SubagentExecutionResult {
  childSessionId: string;
  role: string;
  description: string;
  execution: SubagentExecutionSummary;
  report: string;
  name?: string;
  worktree?: SubagentWorktreeInfo;
}

export type BackgroundCommandStatus = "running" | "exited" | "stopped" | "failed";

export type BackgroundCommandLogIssue =
  | "memory_limit"
  | "command_limit"
  | "session_limit"
  | "write_failed"
  | "expired"
  | "pipe_timeout";

export interface BackgroundCommandOutputOptions {
  beforeLine?: number;
  fromLine?: number;
  limit?: number;
  maxBytes?: number;
  ifTotalBytesChanged?: number;
}

export interface BackgroundCommandOutputPage {
  startLine: number;
  endLine: number;
  totalLines: number;
  totalBytes: number;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  truncated: boolean;
  unchanged: boolean;
  issue?: BackgroundCommandLogIssue;
  retainedEndLine?: number;
}

export interface BackgroundCommandOutputResult {
  command: WireBackgroundCommand;
  output: string;
  page?: BackgroundCommandOutputPage;
}

export interface WireBackgroundCommand {
  id: string;
  command: string;
  status: BackgroundCommandStatus;
  startedAt: number;
  endedAt?: number;
  exitCode?: number;
  truncated: boolean;
  directory?: string;
}

export interface SessionResourcesSnapshot {
  sessionId: string;
  subagents: WireSubagentSummary[];
  backgroundCommands: WireBackgroundCommand[];
}

export interface SubagentTargetWindow {
  messages: import("./piProtocol.js").TranscriptMessage[];
  targetEntryId: string;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  title?: string;
  agentRole?: string;
}

export type DelegationToolCeiling =
  | { kind: "names"; names: string[] }
  | { kind: "readOnly"; allowed: string[]; parentAllowed?: string[] };

export interface ResolvedDelegationConfig {
  role: AgentDefinition;
  model: ModelRef;
  thinking: ThinkingLevel;
  toolCeiling: DelegationToolCeiling;
  maxTurns: number | undefined;
}
