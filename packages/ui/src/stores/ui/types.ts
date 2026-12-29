import type { SidebarSection } from '@/constants/sidebar';
import type { ShortcutCombo } from '@/lib/shortcuts';
import type { CustomProviderIcon } from '@/lib/customProviderIcons';
import type { CustomProviderLogo } from '@/lib/customProviderLogos';
import type { MonoFontOption, UiFontOption, UiFontWeight } from '@/lib/fontOptions';
import type { MobileKeyboardMode } from '@/lib/mobileKeyboardMode';
import type { TerminalShell } from '@/lib/api/types';
import type { PermissionMode } from '../utils/permissionAutoAccept';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';
import type { ContextPanelMode } from '@/lib/surfaces/modes';
import type { MobileWorkspaceTab } from '@/lib/mobileWorkspaceTabs';
import type { ContextZone, ContextZonePlacement, MovedZoneViews, RailDock } from '@/lib/workspace/zones';
import type { WorkStatusItemId } from '@/components/chat/work-status/sections';
import type { SelectionQuickReply } from '@/lib/selectionQuickReplies';
import type { StateCreator } from 'zustand';

export type PendingDiffScope = 'working' | 'staged' | 'turn' | 'branch' | 'commit';

export type ActivityRenderMode = 'compact' | 'standard' | 'detailed';




export type MobileKeepScreenAwake = 'off' | 'working' | 'always';

export type FileEditorKeymap = 'default' | 'vim';

export type LargeTextPasteBehavior = 'ask' | 'attach' | 'inline' | 'inline-double-paste';

export type AttachmentSaveMode = 'none' | 'pasted-images' | 'all';

export type ChatWidth = 'default' | 'wider' | 'full';

export type ContextPanelTab = {
  id: string;
  mode: ContextPanelMode;
  targetPath: string | null;
  targetDirectory: string | null;
  dedupeKey: string;
  label: string | null;
  sessionTitleFallback: string | null;
  readOnly: boolean;
  stagedDiff: boolean;
  diffScope: PendingDiffScope | null;
  turnId?: string | null;
  preview: boolean;
  ownerSessionId: string | null;
  ownerKey: string | null;
  touchedAt: number;
};

export type ContextPanelTabDescriptor = {
  mode: ContextPanelMode;
  targetPath?: string | null;
  targetDirectory?: string | null;
  dedupeKey?: string | null;
  label?: string | null;
  sessionTitleFallback?: string | null;
  readOnly?: boolean;
  stagedDiff?: boolean;
  diffScope?: PendingDiffScope | null;
  turnId?: string | null;
  preview?: boolean;
  ownerSessionId?: string | null;
  ownerKey?: string | null;
};

export type ContextPanelModeView = {
  activeTabId: string | null;
  isOpen: boolean;
};

export type BottomTerminalViewState = {
  isOpen: boolean;
  expanded: boolean;
  targetDirectory: string | null;
};

export type ClosedRightTabEntry = {
  descriptor: ContextPanelTabDescriptor;
  index: number;
  closedAt: number;
};

export type ToolsHomeSectionsState = {
  subagents: boolean;
  tasks: boolean;
  recent: boolean;
};

export type ContextPanelOwnerView = {
  chat: ContextPanelModeView;
  subagents: ContextPanelModeView;
  right?: ContextPanelModeView;
  touchedAt: number;
};

export type ContextPanelDirectoryState = {
  isOpen: boolean;
  expanded: boolean;
  tabs: ContextPanelTab[];
  activeTabId: string | null;
  lastActiveRightTabId?: string | null;
  bottomTerminal?: BottomTerminalViewState;
  zones: MovedZoneViews;
  touchedAt: number;
  ownerViews: Record<string, ContextPanelOwnerView>;
};

type PendingFileNavigation = {
  path: string;
  line: number;
  column: number;
};

type EventStreamStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'paused'
  | 'offline'
  | 'error';

export type LegacyZoneSizes = { sizes: Partial<Record<ContextZone, number>>; touchedAt: number };

export interface PluginsDetailSelection {
  directory: string | null;
  runtimeKey: string;
  kind: 'builtin' | 'installed';
  id: string;
}

export interface UIStore {

  theme: 'light' | 'dark' | 'system';
  isSidebarOpen: boolean;
  sidebarFoldedForExpandedZone: boolean;
  sidebarWidth: number;
  contextPanelByDirectory: Record<string, ContextPanelDirectoryState>;
  contextPanelOwnerKey: string | null;
  closedRightTabsByDirectory: Record<string, ClosedRightTabEntry[]>;
  recentFilesByDirectory: Record<string, string[]>;
  toolsHomeSections: ToolsHomeSectionsState;
  toolsHomeCollapsedGroups: ToolsHomeSectionsState;
  contextRailOrder: string[];
  contextRailHiddenSurfaces: string[];
  mobileWorkspaceTabOrder: string[];
  mobileWorkspaceHiddenTabs: string[];
  mobileWorkStatusHiddenSections: string[];
  contextSurfaceZones: ContextZonePlacement;
  contextEditorTreeVisible: boolean;
  contextEditorVisible: boolean;
  contextEditorTreeWidth: number;
  contextZoneSizes: Partial<Record<ContextZone, number>>;
  expandedContextZone: ContextZone | null;
  contextZoneExpandedChatSizes: Partial<Record<ContextZone, number>>;
  messageQueueExpanded: boolean;
  workStatusScrollTop: number;
  workStatusPanelEnabled: boolean;
  workStatusPanelVisible: boolean;
  workStatusPanelFits: boolean;
  workStatusOverlayOpen: boolean;
  workStatusHiddenSections: string[];
  workStatusSectionOrder: WorkStatusItemId[];
  workStatusSectionOrderExplicit: boolean;
  workStatusHiddenSectionsExplicit: boolean;
  isSessionSwitcherOpen: boolean;
  isSessionDropdownOpen: boolean;
  pendingDiffFile: string | null;
  pendingDiffStaged: boolean;
  pendingDiffScope: PendingDiffScope | null;
  pendingTurnDiffFile: { file: string; sessionId: string | null } | null;
  pendingFileNavigation: PendingFileNavigation | null;
  pendingFileFocusPath: string | null;
  isMobile: boolean;
  isCommandPaletteOpen: boolean;
  isHelpDialogOpen: boolean;
  isProjectActionsDialogOpen: boolean;
  isAboutDialogOpen: boolean;
  isSessionCreateDialogOpen: boolean;
  isScheduledTasksDialogOpen: boolean;
  isArchivePageOpen: boolean;
  isUsageStatsPageOpen: boolean;
  archivePageOpenCount: number;
  worktreesPageProjectId: string | null;
  isSettingsDialogOpen: boolean;
  isNewWorktreeDialogOpen: boolean;
  isModelSelectorOpen: boolean;
  sidebarSection: SidebarSection;

  settingsPage: string;
  settingsHasOpenedOnce: boolean;
  settingsProjectsSelectedId: string | null;
  settingsProjectPath: string | null;
  settingsProvidersConnectRequested: boolean;
  settingsProvidersOpenRequested: string | null;
  settingsJumpRequest: { page: string; itemId: string | null } | null;
  pluginsDetailSelection: PluginsDetailSelection | null;
  settingsRemoteInstancesSelectedId: string | null;
  eventStreamStatus: EventStreamStatus;
  eventStreamHint: string | null;
  showReasoningTraces: boolean;
  expandReasoningWhileStreaming: boolean;
  activityRenderMode: ActivityRenderMode;
  autoDeleteEnabled: boolean;
  autoSaveEnabled: boolean;
  fileEditorWrapLines: boolean;
  autoDeleteAfterDays: number;
  autoDeleteLastRunAt: number | null;
  messageLimit: number;
  fontSize: number;
  uiFontSize: number;
  codeFontSize: number;
  chatLineHeight: number;
  terminalShell: TerminalShell;
  terminalLoginShells: TerminalShell[];
  terminalCloseOnExit: boolean;
  terminalOpenOnProjectAction: boolean;
  uiFont: UiFontOption;
  monoFont: MonoFontOption;
  customUiFont: string;
  customMonoFont: string;
  uiFontWeight: UiFontWeight;
  padding: number;
  cornerRadius: number;
  inputBarOffset: number;
  mobileKeyboardMode: MobileKeyboardMode;

  favoriteModels: Array<{ providerID: string; modelID: string }>;
  hiddenModels: Array<{ providerID: string; modelID: string }>;
  providerOrder: string[];
  collapsedModelProviders: string[];
  customProviderIcons: Record<string, CustomProviderIcon>;
  customProviderLogos: Record<string, CustomProviderLogo>;
  recentModels: Array<{ providerID: string; modelID: string }>;
  lastSelectedModel: string | undefined;
  recentEfforts: Record<string, string[]>;
  lastUsedEfforts: Record<string, string | null>;

  diffLayoutPreference: 'dynamic' | 'inline' | 'side-by-side';
  diffFileLayout: Record<string, 'inline' | 'side-by-side'>;
  diffWrapLines: boolean;
  diffHideWhitespace: boolean;
  diffFileListMode: 'flat' | 'tree';
  diffFileTreeWidth: number;
  gitChangesViewMode: 'flat' | 'tree';
  toolJsonViewMode: 'summary' | 'formatted' | 'raw';
  isTimelineDialogOpen: boolean;
  isPromptNavigatorPanelOpen: boolean;
  isImagePreviewOpen: boolean;
  nativeNotificationsEnabled: boolean;
  mobileKeepScreenAwake: MobileKeepScreenAwake;
  questionsInChat: boolean;

  notifyOnCompletion: boolean;
  notifyOnError: boolean;
  notifyOnSubagentErrors: boolean;
  notifyOnQuestion: boolean;

  summarizeLastMessage: boolean;
  summaryThreshold: number;
  summaryLength: number;
  maxLastMessageLength: number;

  sessionTabsEnabled: boolean;
  agentScheduleToolEnabled: boolean;
  agentTodosToolEnabled: boolean;
  agentWorktreeToolEnabled: boolean;
  agentPlanModeEnabled: boolean;
  planModeDirectory: string;
  pendingMarkdownPreviewPath: string | null;
  agentVisualizeEnabled: boolean;
  visualizeOfflineOnly: boolean;
  visualizeOfflineOnlyLocked: boolean;
  visualizeOfflineOnlyLockReason: 'env' | null;
  agentBackgroundCommandsToolEnabled: boolean;
  subsessionNewTaskPrompt: SubsessionNewTaskPrompt;
  subsessionWaitsEnabled: boolean;
  subsessionLeadEnabled: boolean;
  subsessionLeadWakeImmediately: boolean;
  subsessionLeadModelApproval: boolean;
  permissionDefaultMode: PermissionMode;
  inputSpellcheckEnabled: boolean;
  largeTextPasteBehavior: LargeTextPasteBehavior;
  enterToSend: boolean;
  enterToSendConfigured: boolean;
  mobileReturnKeySends: boolean;
  chatWidth: ChatWidth;
  copyMessagesAsPlainText: boolean;
  stickyUserHeader: boolean;
  selectionQuickReplies: SelectionQuickReply[];
  attachmentSaveMode: AttachmentSaveMode;
  isExpandedInput: boolean;
  shortcutOverrides: Record<string, ShortcutCombo>;
  fileEditorKeymap: FileEditorKeymap;
  fileEditorVimMappings: string;

  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setSidebarFoldedForExpandedZone: (folded: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setContextRailOrder: (order: string[]) => void;
  toggleContextEditorTree: () => void;
  toggleContextEditor: () => void;
  setContextEditorTreeWidth: (width: number) => void;
  openContextSurface: (directory: string, mode: ContextPanelMode) => void;
  openToolsHome: (directory: string) => void;
  dismissToolsHome: (directory: string) => void;
  toggleRightToolsPanel: (directory: string) => void;
  toggleBottomTerminal: (directory: string, options?: { targetDirectory?: string | null; open?: boolean }) => void;
  restoreClosedRightTab: (directory: string) => ContextPanelTab | null;
  setToolsHomeSectionEnabled: (section: keyof ToolsHomeSectionsState, enabled: boolean) => void;
  toggleToolsHomeGroupCollapsed: (group: keyof ToolsHomeSectionsState) => void;
  switchContextPanelOwner: (input: {
    from: { directory: string; ownerKey: string } | null;
    to: { directory: string; ownerKey: string; ownerSessionId: string | null };
  }) => void;
  openContextPanelTab: (directory: string, tab: ContextPanelTabDescriptor, options?: { reveal?: boolean }) => void;
  openContextDiff: (directory: string, filePath: string, staged?: boolean, scope?: PendingDiffScope | null) => void;
  openContextFile: (directory: string, filePath: string, options?: { preview?: boolean; expanded?: boolean; markdownPreview?: boolean }) => void;
  pinContextPanelTab: (directory: string, tabID: string) => void;
  openContextFileAtLine: (directory: string, filePath: string, line: number, column?: number, options?: { preview?: boolean }) => void;
  openContextOverview: (directory: string) => void;
  setContextPanelTabTargetPath: (directory: string, tabID: string, targetPath: string) => void;
  moveContextFilePaths: (directory: string, fromPath: string, toPath: string, filesRoot?: string) => void;
  setActiveContextPanelTab: (directory: string, tabID: string) => void;
  reorderContextPanelTabs: (directory: string, activeTabID: string, overTabID: string) => void;
  closeContextPanelTab: (directory: string, tabID: string) => void;
  closeContextFile: (directory: string, filePath: string) => void;
  closeContextPanelTabs: (directory: string, tabIds: readonly string[]) => void;
  closeContextPanel: (directory: string) => void;
  closeContextZone: (directory: string, zone: ContextZone) => void;
  toggleContextPanelExpanded: (directory: string, zone?: ContextZone) => void;
  setExpandedContextZone: (zone: ContextZone | null) => void;
  setContextZoneSize: (zone: ContextZone, size: number) => void;
  resetContextZoneSize: (zone: ContextZone) => void;
  setContextZoneExpandedChatSize: (zone: ContextZone, size: number) => void;
  moveContextSurfaceToZone: (mode: ContextPanelMode, zone: ContextZone) => void;
  setContextRailDock: (dock: RailDock) => void;
  setMessageQueueExpanded: (expanded: boolean) => void;
  setWorkStatusScrollTop: (scrollTop: number) => void;
  setWorkStatusPanelEnabled: (enabled: boolean) => void;
  setWorkStatusPanelVisible: (visible: boolean) => void;
  setWorkStatusPanelFits: (fits: boolean) => void;
  setWorkStatusOverlayOpen: (open: boolean) => void;
  setWorkStatusSectionVisible: (sectionId: string, visible: boolean) => void;
  setWorkStatusHiddenSections: (sectionIds: string[]) => void;
  setWorkStatusSectionOrder: (sectionIds: readonly string[]) => void;
  setContextRailSurfaceVisible: (surfaceId: string, visible: boolean) => void;
  setContextRailHiddenSurfaces: (surfaceIds: string[]) => void;
  setMobileWorkspaceTabOrder: (order: readonly string[]) => void;
  setMobileWorkspaceTabVisible: (tab: MobileWorkspaceTab, visible: boolean) => void;
  setMobileWorkStatusSectionVisible: (sectionId: string, visible: boolean) => void;
  setMobileWorkStatusHiddenSections: (sectionIds: string[]) => void;
  setSessionSwitcherOpen: (open: boolean) => void;
  setSessionDropdownOpen: (open: boolean) => void;
  setPendingDiffFile: (filePath: string | null, staged?: boolean, scope?: PendingDiffScope | null) => void;
  setPendingTurnDiffFile: (request: { file: string; sessionId: string | null } | null) => void;
  setPendingFileNavigation: (navigation: PendingFileNavigation | null) => void;
  setPendingFileFocusPath: (path: string | null) => void;
  navigateToDiff: (filePath: string, staged?: boolean, scope?: PendingDiffScope | null) => void;
  consumePendingDiffFile: () => string | null;
  setIsMobile: (isMobile: boolean) => void;
  toggleCommandPalette: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleHelpDialog: () => void;
  setHelpDialogOpen: (open: boolean) => void;
  setProjectActionsDialogOpen: (open: boolean) => void;
  setAboutDialogOpen: (open: boolean) => void;
  setSessionCreateDialogOpen: (open: boolean) => void;
  setScheduledTasksDialogOpen: (open: boolean) => void;
  setArchivePageOpen: (open: boolean) => void;
  setUsageStatsPageOpen: (open: boolean) => void;
  setWorktreesPageProjectId: (projectId: string | null) => void;
  closeMainSurfaces: () => void;
  setSettingsDialogOpen: (open: boolean) => void;
  setNewWorktreeDialogOpen: (open: boolean) => void;
  setModelSelectorOpen: (open: boolean) => void;
  applyTheme: () => void;
  setSidebarSection: (section: SidebarSection) => void;
  setSettingsPage: (slug: string) => void;
  setSettingsProjectsSelectedId: (projectId: string | null) => void;
  setSettingsProjectPath: (path: string | null) => void;
  setSettingsProvidersConnectRequested: (requested: boolean) => void;
  setSettingsProvidersOpenRequested: (providerId: string | null) => void;
  requestSettingsJump: (page: string, itemId?: string | null) => void;
  openSettingsAt: (page: string, itemId?: string | null) => void;
  clearSettingsJumpRequest: () => void;
  setPluginsDetailSelection: (selection: PluginsDetailSelection | null) => void;
  setSettingsRemoteInstancesSelectedId: (instanceId: string | null) => void;
  setEventStreamStatus: (status: EventStreamStatus, hint?: string | null) => void;
  setShowReasoningTraces: (value: boolean) => void;
  setExpandReasoningWhileStreaming: (value: boolean) => void;
  setActivityRenderMode: (value: ActivityRenderMode) => void;
  setAutoDeleteEnabled: (value: boolean) => void;
  setAutoSaveEnabled: (value: boolean) => void;
  setFileEditorWrapLines: (value: boolean) => void;
  setAutoDeleteAfterDays: (days: number) => void;
  setAutoDeleteLastRunAt: (timestamp: number | null) => void;
  setMessageLimit: (value: number) => void;
  setFontSize: (size: number) => void;
  setUiFontSize: (size: number) => void;
  setCodeFontSize: (size: number) => void;
  setChatLineHeight: (percent: number) => void;
  setTerminalShell: (shell: TerminalShell) => void;
  setTerminalLoginShells: (shells: TerminalShell[]) => void;
  setTerminalCloseOnExit: (value: boolean) => void;
  setTerminalOpenOnProjectAction: (value: boolean) => void;
  setUiFont: (font: UiFontOption) => void;
  setMonoFont: (font: MonoFontOption) => void;
  setCustomUiFont: (family: string) => void;
  setCustomMonoFont: (family: string) => void;
  setUiFontWeight: (weight: UiFontWeight) => void;
  setPadding: (size: number) => void;
  setCornerRadius: (radius: number) => void;
  setInputBarOffset: (offset: number) => void;
  setMobileKeyboardMode: (mode: MobileKeyboardMode) => void;
  applyTypography: () => void;
  applyFontScale: () => void;
  applyPadding: () => void;
  toggleFavoriteModel: (providerID: string, modelID: string) => void;
  reorderFavoriteModel: (
    activeProviderID: string,
    activeModelID: string,
    overProviderID: string,
    overModelID: string,
  ) => void;
  setProviderOrder: (orderedProviderIDs: string[]) => void;
  setCustomProviderIcon: (providerID: string, icon: CustomProviderIcon | null) => void;
  setCustomProviderLogo: (providerID: string, logo: CustomProviderLogo | null) => void;
  toggleHiddenModel: (providerID: string, modelID: string) => void;
  isHiddenModel: (providerID: string, modelID: string) => boolean;
  hideAllModels: (providerID: string, modelIDs: string[]) => void;
  showAllModels: (providerID: string) => void;
  toggleModelProviderCollapsed: (providerID: string) => void;
  setModelProvidersCollapsed: (providerIDs: string[], collapsed: boolean) => void;
  isFavoriteModel: (providerID: string, modelID: string) => boolean;
  addRecentModel: (providerID: string, modelID: string) => void;
  setLastSelectedModel: (providerID: string, modelID: string) => void;
  addRecentEffort: (providerID: string, modelID: string, variant: string | undefined) => void;
  rememberLastUsedEffort: (providerID: string, modelID: string, variant: string | null) => void;
  setDiffLayoutPreference: (mode: 'dynamic' | 'inline' | 'side-by-side') => void;
  setDiffLayoutForAllFiles: (mode: 'inline' | 'side-by-side') => void;
  setDiffFileLayout: (filePath: string, mode: 'inline' | 'side-by-side') => void;
  setDiffWrapLines: (wrap: boolean) => void;
  setDiffHideWhitespace: (hide: boolean) => void;
  setDiffFileListMode: (mode: 'flat' | 'tree') => void;
  setDiffFileTreeWidth: (width: number) => void;
  setGitChangesViewMode: (mode: 'flat' | 'tree') => void;
  setToolJsonViewMode: (mode: 'summary' | 'formatted' | 'raw') => void;
  setTimelineDialogOpen: (open: boolean) => void;
  setPromptNavigatorPanelOpen: (open: boolean) => void;
  togglePromptNavigatorPanel: () => void;
  setImagePreviewOpen: (open: boolean) => void;
  setNativeNotificationsEnabled: (value: boolean) => void;
  setSessionTabsEnabled: (value: boolean) => void;
  setMobileKeepScreenAwake: (value: MobileKeepScreenAwake) => void;
  setQuestionsInChat: (value: boolean) => void;
  setNotifyOnCompletion: (value: boolean) => void;
  setNotifyOnError: (value: boolean) => void;
  setNotifyOnSubagentErrors: (value: boolean) => void;
  setNotifyOnQuestion: (value: boolean) => void;
  setSummarizeLastMessage: (value: boolean) => void;
  setSummaryThreshold: (value: number) => void;
  setSummaryLength: (value: number) => void;
  setMaxLastMessageLength: (value: number) => void;
  setAgentScheduleToolEnabled: (value: boolean) => void;
  setAgentTodosToolEnabled: (value: boolean) => void;
  setAgentWorktreeToolEnabled: (value: boolean) => void;
  setAgentPlanModeEnabled: (value: boolean) => void;
  setPlanModeDirectory: (value: string) => void;
  setPendingMarkdownPreviewPath: (path: string | null) => void;
  setAgentVisualizeEnabled: (value: boolean) => void;
  setVisualizeOfflineOnly: (value: boolean) => void;
  setAgentBackgroundCommandsToolEnabled: (value: boolean) => void;
  setSubsessionNewTaskPrompt: (value: SubsessionNewTaskPrompt) => void;
  setSubsessionWaitsEnabled: (value: boolean) => void;
  setSubsessionLeadEnabled: (value: boolean) => void;
  setSubsessionLeadWakeImmediately: (value: boolean) => void;
  setSubsessionLeadModelApproval: (value: boolean) => void;
  setPermissionDefaultMode: (value: PermissionMode) => void;
  setInputSpellcheckEnabled: (value: boolean) => void;
  setLargeTextPasteBehavior: (value: LargeTextPasteBehavior) => void;
  setEnterToSend: (value: boolean) => void;
  setMobileReturnKeySends: (value: boolean) => void;
  setEnterToSendConfigured: (value: boolean) => void;
  setChatWidth: (value: ChatWidth) => void;
  setCopyMessagesAsPlainText: (value: boolean) => void;
  setStickyUserHeader: (value: boolean) => void;
  setSelectionQuickReplies: (value: SelectionQuickReply[]) => void;
  setAttachmentSaveMode: (value: AttachmentSaveMode) => void;
  viewPagerPage: 'left' | 'center' | 'right';
  setViewPagerPage: (page: 'left' | 'center' | 'right') => void;
  toggleExpandedInput: () => void;
  setExpandedInput: (value: boolean) => void;
  setShortcutOverride: (actionId: string, combo: ShortcutCombo) => void;
  clearShortcutOverride: (actionId: string) => void;
  resetAllShortcutOverrides: () => void;
  setFileEditorKeymap: (value: FileEditorKeymap) => void;
  setFileEditorVimMappings: (value: string) => void;
}

export type UIStoreSlice<Keys extends keyof UIStore> = StateCreator<UIStore, [], [], Pick<UIStore, Keys>>;
