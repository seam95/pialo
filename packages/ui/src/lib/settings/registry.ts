import { normalizePlanModeDirectory } from '@pialo/contracts';
import type { ProjectEntry, TerminalShell } from '@/lib/api/types';
import { parseAttachmentSaveMode } from './attachmentSaveMode';
import { selectionQuickRepliesFromApprovalText, selectionQuickRepliesSchema, type SelectionQuickReply } from '@/lib/selectionQuickReplies';
import { getDirectoryShowHidden, setDirectoryShowHidden } from '@/lib/directoryShowHidden';
import { getFilesViewShowGitignored, setFilesViewShowGitignored } from '@/lib/filesViewShowGitignored';
import { UI_FONT_WEIGHT_OPTIONS, isMonoFontOption, isUiFontOption, type MonoFontOption, type UiFontOption } from '@/lib/fontOptions';
import { LOCALES } from '@/lib/i18n/runtime';
import { activeAppearanceLocale, applyAppearanceLocale } from '@/lib/settings/appearanceLocale';
import { isInputHistoryLimit, isInputHistoryScope, type InputHistoryScope } from '@/lib/inputHistoryScope';
import { useInputHistoryStore } from '@/stores/useInputHistoryStore';
import { normalizeMobileKeyboardMode } from '@/lib/mobileKeyboardMode';
import { isTerminalShell } from '@/lib/terminalShell';
import { sanitizeWorkStatusHiddenSections, sanitizeWorkStatusSectionOrder } from '@/components/chat/work-status/sections';
import { useMessageQueueStore } from '@/stores/messageQueueStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { readMcpSwitchRuntimeOnly, writeMcpSwitchRuntimeOnly } from '@/stores/useMcpSwitchModeStore';
import { MIN_UI_FONT_SIZE, useUIStore, type FileEditorKeymap, type LargeTextPasteBehavior } from '@/stores/useUIStore';
import { hiddenSidebarSectionsSchema, SIDEBAR_SESSION_BATCH_MAX, SIDEBAR_SESSION_BATCH_MIN, sidebarPinListsSchema, sidebarSectionsSchema } from '@/lib/sidebarSections';
import { z } from 'zod';
import {
  fromSchema,
  mapParser,
  parseActivityRenderMode,
  parseBoolean,
  parseChatWidth,
  parseCustomProviderIcons,
  parseCustomProviderLogos,
  parseFiniteNumber,
  parseFollowUpBehavior,
  parseGuarded,
  parseIntegerAtLeast,
  parseIntegerInRange,
  parseLastUsedEfforts,
  parseManagedRemoteTunnelPresetTokens,
  parseManagedRemoteTunnelPresets,
  parseModelRefs,
  parseNonEmptyString,
  parseNonEmptyTrimmedString,
  parseNullableFiniteNumber,
  parseNullableTrimmedPath,
  parseNullableTrimmedString,
  parseOneOf,
  parseProjects,
  parsePwaAppName,
  parseRecentEfforts,
  parseShortcutOverrides,
  parseSkillCatalogs,
  parseStringList,
  parseStringSet,
  parseSttProvider,
  parseTerminalShells,
  parseTextUpTo,
  parseTrimmedString,
  parseTrimmedStringUpTo,
  type ManagedRemoteTunnelPreset,
  type ModelRef,
  type SettingsParser,
  type SettingsRawDocument,
  type SkillCatalogConfig } from './parsers';

type SettingsScope = 'instance' | 'profile' | 'device';
export type SettingsSurface = 'web' | 'desktop' | 'vscode' | 'mobile';

type SettingsSiblingView = {
  readonly workStatusHiddenSectionsExplicit?: boolean;
  readonly workStatusSectionOrderExplicit?: boolean;
};

type SettingsUiBinding<T> = {
  read(): T | undefined;
  write(value: T, snapshot: SettingsSiblingView): void;
  autoSave: boolean;
};

type SettingsFieldSpec<T> = {
  scope: SettingsScope;
  parse(value: unknown, raw: SettingsRawDocument): T | undefined;
  ui?: SettingsUiBinding<T>;
  perSurface?: true;
  surfaces?: readonly SettingsSurface[];
  adopt?: 'bootstrap-only';
  derived?: true;
  secret?: true;
  computed?: true;
};

const field = <T>(spec: SettingsFieldSpec<T>): SettingsFieldSpec<T> => spec;

type UIStoreState = ReturnType<typeof useUIStore.getState>;

const uiStore = <K extends keyof UIStoreState>(
  key: K,
  write: (value: UIStoreState[K], snapshot: SettingsSiblingView) => void,
  options: { autoSave?: boolean } = {},
): SettingsUiBinding<UIStoreState[K]> => ({
  read: () => useUIStore.getState()[key],
  write,
  autoSave: options.autoSave ?? true,
});

const setUi = <K extends keyof UIStoreState>(key: K) => (value: UIStoreState[K]): void => {
  // SAFETY: a single-key patch built from the key it is typed by.
  useUIStore.setState({ [key]: value } as Pick<UIStoreState, K>);
};

const configStore = () => globalThis.window?.__zustand_config_store__ ?? null;

type ConfigStoreState = NonNullable<ReturnType<NonNullable<ReturnType<typeof configStore>>['getState']>>;

const configField = <K extends keyof ConfigStoreState>(
  key: K,
): SettingsUiBinding<ConfigStoreState[K]> => ({
  read: () => configStore()?.getState()[key],
  write: (value) => {
    // SAFETY: a single-key patch built from the key it is typed by.
    configStore()?.setState({ [key]: value } as Pick<ConfigStoreState, K>);
  },
  autoSave: false,
});

type SessionDisplayState = ReturnType<typeof useSessionDisplayStore.getState>;

const sessionDisplayField = <K extends keyof SessionDisplayState>(
  key: K,
): SettingsUiBinding<SessionDisplayState[K]> => ({
  read: () => useSessionDisplayStore.getState()[key],
  write: (value) => {
    // SAFETY: a single-key patch built from the key it is typed by.
    useSessionDisplayStore.setState({ [key]: value } as Pick<SessionDisplayState, K>);
  },
  autoSave: false,
});

const parseTerminalShell: SettingsParser<TerminalShell> = parseGuarded(isTerminalShell);
const parseUiFont: SettingsParser<UiFontOption> = parseGuarded(isUiFontOption);
const parseMonoFont: SettingsParser<MonoFontOption> = parseGuarded(isMonoFontOption);
const parseInputHistoryScope: SettingsParser<InputHistoryScope> = fromSchema(z.string().refine(isInputHistoryScope));
const parseInputHistoryLimit: SettingsParser<number> = fromSchema(z.number().refine(isInputHistoryLimit));
const parseMobileKeyboardModeValue = mapParser(parseTrimmedString, (value) => normalizeMobileKeyboardMode(value, undefined));
const parseWorkStatusHiddenSections: SettingsParser<string[]> = mapParser(fromSchema(z.array(z.unknown())), (value) => sanitizeWorkStatusHiddenSections(value));
const parseSelectionQuickReplies: SettingsParser<SelectionQuickReply[]> = (value, raw) => {
  const parsed = selectionQuickRepliesSchema.safeParse(value);
  if (parsed.success && (parsed.data.length > 0 || (Array.isArray(value) && value.length === 0))) return parsed.data;
  return selectionQuickRepliesFromApprovalText(raw.selectionApprovalText);
};
const parseVisualizeLockReason: SettingsParser<'env'> = (value) => (value === 'env' ? 'env' : undefined);

const parseLargeTextPasteBehavior: SettingsParser<LargeTextPasteBehavior> = parseOneOf(['ask', 'attach', 'inline', 'inline-double-paste']);
const parseFileEditorKeymap: SettingsParser<FileEditorKeymap> = parseOneOf(['default', 'vim']);
const parseCodeFontSize: SettingsParser<number> = (value, raw) => (
  parseFiniteNumber(value, raw) ?? parseFiniteNumber(raw.terminalFontSize, raw) ?? parseFiniteNumber(raw.editorFontSize, raw)
);

export const SETTINGS_REGISTRY = {
  themeId: field({ scope: 'profile', perSurface: true, parse: parseNonEmptyString }),
  useSystemTheme: field({ scope: 'profile', perSurface: true, parse: parseBoolean }),
  themeVariant: field({ scope: 'profile', derived: true, parse: parseOneOf(['light', 'dark']) }),
  lightThemeId: field({ scope: 'profile', perSurface: true, parse: parseNonEmptyString }),
  darkThemeId: field({ scope: 'profile', perSurface: true, parse: parseNonEmptyString }),

  locale: field({
    scope: 'profile',
    parse: parseOneOf(LOCALES),
    ui: {
      read: () => activeAppearanceLocale(),
      write: (value) => { void applyAppearanceLocale(value); },
      autoSave: false,
    },
  }),

  lastDirectory: field({ scope: 'instance', adopt: 'bootstrap-only', parse: parseNonEmptyString }),
  homeDirectory: field({ scope: 'instance', parse: parseNonEmptyString }),
  serverUpdateChannel: field({ scope: 'instance', surfaces: ['web'], parse: parseOneOf(['stable', 'canary']) }),
  projects: field<ProjectEntry[]>({ scope: 'instance', parse: parseProjects }),
  activeProjectId: field({ scope: 'instance', adopt: 'bootstrap-only', parse: parseNonEmptyString }),
  securityScopedBookmarks: field({ scope: 'instance', surfaces: ['desktop'], parse: parseStringList }),
  pinnedDirectories: field({ scope: 'instance', parse: parseStringSet }),
  desktopLanAccessEnabled: field({ scope: 'instance', surfaces: ['desktop'], parse: parseBoolean }),
  desktopKeepAwakeEnabled: field({ scope: 'instance', surfaces: ['desktop'], parse: parseBoolean }),
  desktopKeepAwakeMode: field({ scope: 'instance', surfaces: ['desktop'], parse: parseOneOf(['off', 'working', 'plugged', 'working-or-plugged', 'always']) }),
  desktopMinimizeToTrayEnabled: field({ scope: 'instance', surfaces: ['desktop'], parse: parseBoolean }),
  desktopUpdateChannel: field({ scope: 'instance', surfaces: ['desktop'], parse: parseOneOf(['stable', 'canary']) }),
  desktopLinuxNativeFrame: field({ scope: 'instance', surfaces: ['desktop'], parse: parseBoolean }),
  desktopUiPassword: field({ scope: 'instance', secret: true, surfaces: ['desktop'], parse: parseTrimmedString }),
  hasDesktopUiPassword: field({ scope: 'instance', computed: true, surfaces: ['desktop'], parse: parseBoolean }),
  desktopLanAccessActive: field({ scope: 'instance', computed: true, surfaces: ['desktop'], parse: parseBoolean }),
  desktopLanAccessBlockedReason: field({ scope: 'instance', computed: true, surfaces: ['desktop'], parse: parseTrimmedString }),
  skillCatalogs: field<SkillCatalogConfig[]>({ scope: 'instance', parse: parseSkillCatalogs }),
  defaultGitIdentityId: field({ scope: 'instance', parse: parseTrimmedString }),
  permissionAutoAccept: field({
    scope: 'instance',
    parse: fromSchema(z.object({
      sessions: z.record(z.string().min(1), z.union([z.boolean(), z.enum(['ask', 'safety', 'auto'])])).catch({}),
      revision: z.number().int().nonnegative().catch(0),
    })),
  }),
  permissionDefaultMode: field({
    scope: 'instance',
    surfaces: ['web', 'desktop', 'mobile'],
    parse: fromSchema(z.enum(['ask', 'safety', 'auto'])),
    ui: uiStore('permissionDefaultMode', (v) => useUIStore.getState().setPermissionDefaultMode(v)),
  }),
  agentScheduleToolEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('agentScheduleToolEnabled', (v) => useUIStore.getState().setAgentScheduleToolEnabled(v)) }),
  agentVisualizeEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('agentVisualizeEnabled', (v) => useUIStore.getState().setAgentVisualizeEnabled(v)) }),
  visualizeOfflineOnly: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('visualizeOfflineOnly', (v) => useUIStore.getState().setVisualizeOfflineOnly(v)) }),
  visualizeOfflineOnlyLocked: field({ scope: 'instance', computed: true, parse: parseBoolean, ui: uiStore('visualizeOfflineOnlyLocked', setUi('visualizeOfflineOnlyLocked'), { autoSave: false }) }),
  visualizeOfflineOnlyLockReason: field({ scope: 'instance', computed: true, parse: parseVisualizeLockReason, ui: uiStore('visualizeOfflineOnlyLockReason', setUi('visualizeOfflineOnlyLockReason'), { autoSave: false }) }),
  agentBackgroundCommandsToolEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('agentBackgroundCommandsToolEnabled', (v) => useUIStore.getState().setAgentBackgroundCommandsToolEnabled(v)) }),
  subsessionNewTaskPrompt: field({ scope: 'instance', parse: parseOneOf(['ask', 'here', 'new_session']), ui: uiStore('subsessionNewTaskPrompt', (v) => useUIStore.getState().setSubsessionNewTaskPrompt(v)) }),
  agentTodosToolEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('agentTodosToolEnabled', (v) => useUIStore.getState().setAgentTodosToolEnabled(v)) }),
  agentWorktreeToolEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('agentWorktreeToolEnabled', (v) => useUIStore.getState().setAgentWorktreeToolEnabled(v)) }),
  agentPlanModeEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('agentPlanModeEnabled', (v) => useUIStore.getState().setAgentPlanModeEnabled(v)) }),
  planModeDirectory: field({
    scope: 'instance',
    parse: (value) => {
      if (typeof value !== 'string') return undefined;
      const normalized = normalizePlanModeDirectory(value);
      return normalized.ok ? normalized.value : undefined;
    },
    ui: uiStore('planModeDirectory', (v) => useUIStore.getState().setPlanModeDirectory(v)),
  }),
  subsessionWaitsEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('subsessionWaitsEnabled', (v) => useUIStore.getState().setSubsessionWaitsEnabled(v)) }),
  subsessionLeadEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('subsessionLeadEnabled', (v) => useUIStore.getState().setSubsessionLeadEnabled(v)) }),
  subsessionLeadWakeImmediately: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('subsessionLeadWakeImmediately', (v) => useUIStore.getState().setSubsessionLeadWakeImmediately(v)) }),
  subsessionLeadModelApproval: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('subsessionLeadModelApproval', (v) => useUIStore.getState().setSubsessionLeadModelApproval(v)) }),
  autoDeleteEnabled: field({ scope: 'instance', parse: parseBoolean, ui: uiStore('autoDeleteEnabled', (v) => useUIStore.getState().setAutoDeleteEnabled(v)) }),
  autoDeleteAfterDays: field({ scope: 'instance', parse: parseIntegerInRange(1, 365), ui: uiStore('autoDeleteAfterDays', (v) => useUIStore.getState().setAutoDeleteAfterDays(v)) }),
  terminalShell: field({ scope: 'instance', parse: parseTerminalShell, ui: uiStore('terminalShell', (v) => useUIStore.getState().setTerminalShell(v)) }),
  terminalLoginShells: field({ scope: 'instance', parse: parseTerminalShells(isTerminalShell), ui: uiStore('terminalLoginShells', (v) => useUIStore.getState().setTerminalLoginShells(v)) }),
  openInAppId: field({ scope: 'instance', parse: parseNonEmptyTrimmedString }),
  dictationEnabled: field({ scope: 'profile', parse: parseBoolean, ui: configField('dictationEnabled') }),
  dictationAutoSend: field({ scope: 'profile', parse: parseBoolean, ui: configField('dictationAutoSend') }),
  sttProvider: field({ scope: 'instance', parse: parseSttProvider, ui: configField('sttProvider') }),
  sttServerUrl: field({ scope: 'instance', parse: parseTrimmedStringUpTo(2048), ui: configField('sttServerUrl') }),
  sttEndpointPath: field({ scope: 'instance', parse: fromSchema(z.string().trim().max(1024)), ui: configField('sttEndpointPath') }),
  sttModel: field({ scope: 'instance', parse: parseTrimmedStringUpTo(256), ui: configField('sttModel') }),
  sttLocalModel: field({ scope: 'instance', parse: parseTrimmedStringUpTo(256), ui: configField('sttLocalModel') }),
  sttLanguage: field({ scope: 'profile', parse: parseTrimmedStringUpTo(64), ui: configField('sttLanguage') }),

  tunnelProvider: field({ scope: 'instance', parse: mapParser(parseNonEmptyTrimmedString, (value) => value.toLowerCase()) }),
  tunnelMode: field({ scope: 'instance', parse: fromSchema(z.string().transform((value) => value.trim().toLowerCase()).pipe(z.enum(['quick', 'managed-remote', 'managed-local', 'serve', 'funnel']))) }),
  tunnelHttpsPort: field({ scope: 'instance', parse: parseIntegerInRange(1, 65535) }),
  tunnelBootstrapTtlMs: field({ scope: 'instance', parse: parseNullableFiniteNumber }),
  tunnelSessionTtlMs: field({ scope: 'instance', parse: parseFiniteNumber }),
  managedLocalTunnelConfigPath: field({ scope: 'instance', parse: parseNullableTrimmedPath }),
  managedRemoteTunnelHostname: field({ scope: 'instance', parse: parseTrimmedString }),
  managedRemoteTunnelToken: field({ scope: 'instance', secret: true, parse: parseNullableTrimmedString }),
  hasManagedRemoteTunnelToken: field({ scope: 'instance', computed: true, parse: parseBoolean }),
  managedRemoteTunnelPresets: field<ManagedRemoteTunnelPreset[]>({ scope: 'instance', parse: parseManagedRemoteTunnelPresets }),
  managedRemoteTunnelSelectedPresetId: field({ scope: 'instance', parse: parseNonEmptyTrimmedString }),
  managedRemoteTunnelPresetTokens: field({ scope: 'instance', secret: true, parse: parseManagedRemoteTunnelPresetTokens }),

  sidebarProjectDisplayMode: field({ scope: 'profile', parse: parseOneOf(['all', 'single']), ui: sessionDisplayField('projectDisplayMode') }),
  sidebarViewMode: field({ scope: 'profile', perSurface: true, parse: parseOneOf(['projects', 'timeline']), ui: sessionDisplayField('sidebarViewMode') }),
  sidebarListSessionGrouping: field({ scope: 'profile', perSurface: true, parse: parseOneOf(['project', 'time']), ui: sessionDisplayField('listSessionGrouping') }),
  sidebarGrouping: field({ scope: 'profile', perSurface: true, parse: parseOneOf(['project', 'time']), ui: sessionDisplayField('sidebarGrouping') }),
  sidebarKeepWorkInPlace: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('keepWorkInPlace') }),
  sidebarSessionBatchSize: field({ scope: 'profile', parse: parseIntegerInRange(SIDEBAR_SESSION_BATCH_MIN, SIDEBAR_SESSION_BATCH_MAX), ui: sessionDisplayField('sessionBatchSize') }),
  sidebarProjectSortOrder: field({ scope: 'profile', parse: parseOneOf(['manual', 'a-z', 'z-a', 'date-added', 'recent']), ui: sessionDisplayField('projectSortOrder') }),
  sidebarShowChatsSection: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('showChatsSection') }),
  sidebarShowWorkSection: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('showWorkSection') }),
  sidebarShowPinnedSection: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('showPinnedSection') }),
  sidebarDetailedZoneRows: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('detailedZoneRows') }),
  sidebarShowSessionTime: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('showSessionTime') }),
  sidebarGroupWorktreeSessions: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: sessionDisplayField('groupWorktreeSessions') }),
  sidebarWorktreeNameByBranch: field({ scope: 'profile', parse: parseBoolean, ui: sessionDisplayField('worktreeNameByBranch') }),
  sidebarSections: field({ scope: 'profile', parse: fromSchema(sidebarSectionsSchema), ui: { read: () => useSessionDisplayStore.getState().sections, write: (value) => useSessionDisplayStore.getState().setSections(value), autoSave: false } }),
  sidebarPinLists: field({ scope: 'profile', parse: fromSchema(sidebarPinListsSchema), ui: { read: () => useSessionDisplayStore.getState().pinLists, write: (value) => useSessionDisplayStore.getState().setPinLists(value), autoSave: false } }),
  sidebarHiddenSections: field({ scope: 'profile', perSurface: true, parse: fromSchema(hiddenSidebarSectionsSchema), ui: { read: () => useSessionDisplayStore.getState().hiddenSections, write: (value) => useSessionDisplayStore.getState().setHiddenSections(value), autoSave: false } }),

  workStatusSectionOrder: field({
    scope: 'profile',
    parse: mapParser(parseStringList, sanitizeWorkStatusSectionOrder),
    ui: uiStore('workStatusSectionOrder', (value, snapshot) => {
      const explicit = snapshot.workStatusSectionOrderExplicit === true;
      useUIStore.setState({
        workStatusSectionOrder: sanitizeWorkStatusSectionOrder(value, explicit),
        workStatusSectionOrderExplicit: explicit,
      });
    }),
  }),
  workStatusSectionOrderExplicit: field({
    scope: 'profile',
    parse: parseBoolean,
    ui: uiStore('workStatusSectionOrderExplicit', (value) => useUIStore.setState({ workStatusSectionOrderExplicit: value })),
  }),
  workStatusPanelEnabled: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('workStatusPanelEnabled', (v) => useUIStore.getState().setWorkStatusPanelEnabled(v)) }),
  workStatusHiddenSections: field({
    scope: 'profile',
    parse: parseWorkStatusHiddenSections,
    ui: {
      read: () => useUIStore.getState().workStatusHiddenSections,
      write: (value, snapshot) => {
        const explicit = snapshot.workStatusHiddenSectionsExplicit === true;
        useUIStore.setState({
          workStatusHiddenSections: sanitizeWorkStatusHiddenSections(value, explicit),
          workStatusHiddenSectionsExplicit: explicit,
        });
      },
      autoSave: true,
    },
  }),
  workStatusHiddenSectionsExplicit: field({
    scope: 'profile',
    parse: parseBoolean,
    ui: uiStore('workStatusHiddenSectionsExplicit', (value) => useUIStore.setState({ workStatusHiddenSectionsExplicit: value })),
  }),

  showReasoningTraces: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('showReasoningTraces', (v) => useUIStore.getState().setShowReasoningTraces(v)) }),
  expandReasoningWhileStreaming: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('expandReasoningWhileStreaming', (v) => useUIStore.getState().setExpandReasoningWhileStreaming(v)) }),
  showTextJustificationActivity: field({ scope: 'profile', parse: parseBoolean }),
  chatRenderMode: field({ scope: 'profile', parse: parseOneOf(['sorted', 'live']) }),
  activityRenderMode: field({ scope: 'profile', parse: parseActivityRenderMode, ui: uiStore('activityRenderMode', (v) => useUIStore.getState().setActivityRenderMode(v)) }),
  stickyUserHeader: field({ scope: 'profile', perSurface: true, parse: parseBoolean, ui: uiStore('stickyUserHeader', (v) => useUIStore.getState().setStickyUserHeader(v)) }),
  chatWidth: field({ scope: 'profile', perSurface: true, parse: parseChatWidth, ui: uiStore('chatWidth', (v) => useUIStore.getState().setChatWidth(v)) }),
  wideChatLayoutEnabled: field({ scope: 'profile', perSurface: true, parse: parseBoolean }),
  copyMessagesAsPlainText: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('copyMessagesAsPlainText', (v) => useUIStore.getState().setCopyMessagesAsPlainText(v)) }),
  selectionApprovalText: field({ scope: 'profile', parse: parseTextUpTo(1000) }),
  selectionQuickReplies: field<SelectionQuickReply[]>({ scope: 'profile', parse: parseSelectionQuickReplies, ui: uiStore('selectionQuickReplies', (v) => useUIStore.getState().setSelectionQuickReplies(v)) }),
  mcpSwitchRuntimeOnly: field({ scope: 'profile', parse: parseBoolean, ui: { read: () => readMcpSwitchRuntimeOnly(), write: (v) => writeMcpSwitchRuntimeOnly(v), autoSave: false } }),
  toolJsonViewMode: field({ scope: 'profile', parse: parseOneOf(['summary', 'formatted', 'raw']), ui: uiStore('toolJsonViewMode', (v) => useUIStore.getState().setToolJsonViewMode(v)) }),
  diffLayoutPreference: field({ scope: 'profile', parse: parseOneOf(['dynamic', 'inline', 'side-by-side']), ui: uiStore('diffLayoutPreference', (v) => useUIStore.getState().setDiffLayoutPreference(v)) }),
  diffWrapLines: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('diffWrapLines', (v) => useUIStore.getState().setDiffWrapLines(v)) }),
  diffHideWhitespace: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('diffHideWhitespace', (v) => useUIStore.getState().setDiffHideWhitespace(v)) }),
  directoryShowHidden: field({
    scope: 'profile',
    parse: parseBoolean,
    ui: { read: getDirectoryShowHidden, write: (v) => setDirectoryShowHidden(v, { persist: false }), autoSave: false },
  }),
  filesViewShowGitignored: field({
    scope: 'profile',
    parse: parseBoolean,
    ui: { read: getFilesViewShowGitignored, write: (v) => setFilesViewShowGitignored(v, { persist: false }), autoSave: false },
  }),
  fileEditorKeymap: field({ scope: 'profile', parse: parseFileEditorKeymap, ui: uiStore('fileEditorKeymap', (v) => useUIStore.getState().setFileEditorKeymap(v)) }),
  fileEditorVimMappings: field({ scope: 'profile', parse: parseTextUpTo(10_000), ui: uiStore('fileEditorVimMappings', (v) => useUIStore.getState().setFileEditorVimMappings(v)) }),
  autoSaveEnabled: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('autoSaveEnabled', (v) => useUIStore.getState().setAutoSaveEnabled(v)) }),
  fileEditorWrapLines: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('fileEditorWrapLines', (v) => useUIStore.getState().setFileEditorWrapLines(v)) }),
  terminalCloseOnExit: field({ scope: 'profile', surfaces: ['web', 'desktop', 'mobile'], parse: parseBoolean, ui: uiStore('terminalCloseOnExit', (v) => useUIStore.getState().setTerminalCloseOnExit(v)) }),
  terminalOpenOnProjectAction: field({ scope: 'profile', surfaces: ['web', 'desktop'], parse: parseBoolean, ui: uiStore('terminalOpenOnProjectAction', (v) => useUIStore.getState().setTerminalOpenOnProjectAction(v)) }),
  autoCreateWorktree: field({ scope: 'profile', parse: parseBoolean }),
  sessionTabsEnabled: field({ scope: 'profile', surfaces: ['web', 'desktop', 'vscode'], parse: parseBoolean, ui: uiStore('sessionTabsEnabled', (v) => useUIStore.getState().setSessionTabsEnabled(v)) }),

  inputSpellcheckEnabled: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('inputSpellcheckEnabled', (v) => useUIStore.getState().setInputSpellcheckEnabled(v)) }),
  enterToSend: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('enterToSend', (v) => useUIStore.getState().setEnterToSend(v)) }),
  enterToSendConfigured: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('enterToSendConfigured', (v) => useUIStore.getState().setEnterToSendConfigured(v)) }),
  mobileReturnKeySends: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('mobileReturnKeySends', (v) => useUIStore.getState().setMobileReturnKeySends(v)) }),
  largeTextPasteBehavior: field({ scope: 'profile', parse: parseLargeTextPasteBehavior, ui: uiStore('largeTextPasteBehavior', (v) => useUIStore.getState().setLargeTextPasteBehavior(v)) }),
  attachmentSaveMode: field({ scope: 'profile', parse: parseAttachmentSaveMode, ui: uiStore('attachmentSaveMode', (v) => useUIStore.getState().setAttachmentSaveMode(v)) }),
  followUpBehavior: field({
    scope: 'profile',
    parse: parseFollowUpBehavior,
    ui: {
      read: () => useMessageQueueStore.getState().followUpBehavior,
      write: (v) => useMessageQueueStore.getState().setFollowUpBehavior(v),
      autoSave: false,
    },
  }),
  queueModeEnabled: field({ scope: 'profile', parse: parseBoolean }),
  inputHistoryScope: field({ scope: 'profile', parse: parseInputHistoryScope, ui: { read: () => useInputHistoryStore.getState().scope, write: (v) => useInputHistoryStore.getState().applyScope(v), autoSave: false } }),
  inputHistoryLimit: field({ scope: 'profile', parse: parseInputHistoryLimit, ui: { read: () => useInputHistoryStore.getState().entryLimit, write: (v) => useInputHistoryStore.getState().applyEntryLimit(v), autoSave: false } }),

  fontSize: field({ scope: 'profile', perSurface: true, parse: parseFiniteNumber, ui: uiStore('fontSize', (v) => useUIStore.getState().setFontSize(v)) }),
  uiFontSize: field({ scope: 'profile', perSurface: true, parse: parseIntegerAtLeast(MIN_UI_FONT_SIZE), ui: uiStore('uiFontSize', (v) => useUIStore.getState().setUiFontSize(v)) }),
  chatLineHeight: field({ scope: 'profile', perSurface: true, parse: parseFiniteNumber, ui: uiStore('chatLineHeight', (v) => useUIStore.getState().setChatLineHeight(v)) }),
  uiFont: field({ scope: 'profile', parse: parseUiFont, ui: uiStore('uiFont', (v) => useUIStore.getState().setUiFont(v)) }),
  monoFont: field({ scope: 'profile', parse: parseMonoFont, ui: uiStore('monoFont', (v) => useUIStore.getState().setMonoFont(v)) }),
  customUiFont: field({ scope: 'profile', parse: parseTextUpTo(100), ui: uiStore('customUiFont', (v) => useUIStore.getState().setCustomUiFont(v)) }),
  customMonoFont: field({ scope: 'profile', parse: parseTextUpTo(100), ui: uiStore('customMonoFont', (v) => useUIStore.getState().setCustomMonoFont(v)) }),
  uiFontWeight: field({ scope: 'profile', parse: parseOneOf(UI_FONT_WEIGHT_OPTIONS), ui: uiStore('uiFontWeight', (v) => useUIStore.getState().setUiFontWeight(v)) }),
  padding: field({ scope: 'profile', perSurface: true, parse: parseFiniteNumber, ui: uiStore('padding', (v) => useUIStore.getState().setPadding(v)) }),
  cornerRadius: field({ scope: 'profile', perSurface: true, parse: parseFiniteNumber, ui: uiStore('cornerRadius', (v) => useUIStore.getState().setCornerRadius(v)) }),
  shortcutOverrides: field({
    scope: 'profile',
    parse: parseShortcutOverrides,
    ui: uiStore('shortcutOverrides', setUi('shortcutOverrides')),
  }),

  defaultModel: field({ scope: 'profile', parse: parseNonEmptyString }),
  defaultVariant: field({ scope: 'profile', parse: parseNonEmptyString }),
  sessionTitleModel: field({ scope: 'profile', parse: parseNonEmptyString }),
  accountSwitchProviders: field({ scope: 'profile', parse: parseStringSet }),
  zenModel: field({ scope: 'profile', parse: parseNonEmptyTrimmedString }),
  favoriteModels: field<ModelRef[]>({ scope: 'profile', parse: parseModelRefs(64), ui: uiStore('favoriteModels', setUi('favoriteModels'), { autoSave: false }) }),
  hiddenModels: field<ModelRef[]>({ scope: 'profile', parse: parseModelRefs(1024), ui: uiStore('hiddenModels', setUi('hiddenModels'), { autoSave: false }) }),
  collapsedModelProviders: field({ scope: 'profile', parse: parseStringSet, ui: uiStore('collapsedModelProviders', setUi('collapsedModelProviders'), { autoSave: false }) }),
  customProviderIcons: field({ scope: 'profile', parse: parseCustomProviderIcons, ui: uiStore('customProviderIcons', setUi('customProviderIcons'), { autoSave: false }) }),
  customProviderLogos: field({ scope: 'profile', parse: parseCustomProviderLogos, ui: uiStore('customProviderLogos', setUi('customProviderLogos'), { autoSave: false }) }),
  recentModels: field<ModelRef[]>({ scope: 'profile', parse: parseModelRefs(16), ui: uiStore('recentModels', setUi('recentModels'), { autoSave: false }) }),
  lastSelectedModel: field({ scope: 'profile', parse: parseNonEmptyString, ui: uiStore('lastSelectedModel', setUi('lastSelectedModel')) }),
  recentEfforts: field({ scope: 'profile', parse: parseRecentEfforts, ui: uiStore('recentEfforts', setUi('recentEfforts'), { autoSave: false }) }),
  lastUsedEfforts: field({ scope: 'profile', parse: parseLastUsedEfforts, ui: uiStore('lastUsedEfforts', setUi('lastUsedEfforts'), { autoSave: false }) }),
  providerOrder: field({ scope: 'profile', parse: parseStringSet, ui: uiStore('providerOrder', (v) => useUIStore.getState().setProviderOrder(v)) }),

  summarizeLastMessage: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('summarizeLastMessage', (v) => useUIStore.getState().setSummarizeLastMessage(v)) }),
  summaryThreshold: field({ scope: 'profile', parse: parseIntegerAtLeast(0), ui: uiStore('summaryThreshold', (v) => useUIStore.getState().setSummaryThreshold(v)) }),
  summaryLength: field({ scope: 'profile', parse: parseIntegerAtLeast(10), ui: uiStore('summaryLength', (v) => useUIStore.getState().setSummaryLength(v)) }),
  maxLastMessageLength: field({ scope: 'profile', parse: parseIntegerAtLeast(10), ui: uiStore('maxLastMessageLength', (v) => useUIStore.getState().setMaxLastMessageLength(v)) }),
  codeFontSize: field({ scope: 'profile', perSurface: true, parse: parseCodeFontSize, ui: uiStore('codeFontSize', (v) => useUIStore.getState().setCodeFontSize(v)) }),
  gitChangesViewMode: field({ scope: 'profile', parse: parseOneOf(['flat', 'tree']), ui: uiStore('gitChangesViewMode', (v) => useUIStore.getState().setGitChangesViewMode(v)) }),

  nativeNotificationsEnabled: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('nativeNotificationsEnabled', (v) => useUIStore.getState().setNativeNotificationsEnabled(v)) }),
  notifyOnCompletion: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('notifyOnCompletion', (v) => useUIStore.getState().setNotifyOnCompletion(v)) }),
  notifyOnError: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('notifyOnError', (v) => useUIStore.getState().setNotifyOnError(v)) }),
  notifyOnSubagentErrors: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('notifyOnSubagentErrors', (v) => useUIStore.getState().setNotifyOnSubagentErrors(v)) }),
  notifyOnQuestion: field({ scope: 'profile', parse: parseBoolean, ui: uiStore('notifyOnQuestion', (v) => useUIStore.getState().setNotifyOnQuestion(v)) }),
  globalBehaviorPrompt: field({ scope: 'profile', parse: parseTextUpTo(1024 * 1024) }),

  pwaAppName: field({ scope: 'instance', surfaces: ['web'], parse: parsePwaAppName }),
  pwaOrientation: field({ scope: 'instance', surfaces: ['web'], parse: parseOneOf(['system', 'portrait', 'landscape']) }),

  mobileKeyboardMode: field({
    scope: 'device',
    surfaces: ['mobile'],
    parse: parseMobileKeyboardModeValue,
    ui: uiStore('mobileKeyboardMode', (v) => useUIStore.getState().setMobileKeyboardMode(v)),
  }),

  inputBarOffset: field({ scope: 'device', surfaces: ['mobile', 'web'], parse: parseFiniteNumber, ui: uiStore('inputBarOffset', (v) => useUIStore.getState().setInputBarOffset(v)) }),
} as const;

type SettingsKey = keyof typeof SETTINGS_REGISTRY;

type FieldValue<S> = S extends SettingsFieldSpec<infer T> ? T : never;

export type DesktopSettings = { -readonly [K in SettingsKey]?: FieldValue<(typeof SETTINGS_REGISTRY)[K]> };

export const LOCAL_DEVICE_KEYS = [
  'theme',
  'isSidebarOpen',
  'sidebarFoldedForExpandedZone',
  'sidebarWidth',
  'contextPanelByDirectory',
  'closedRightTabsByDirectory',
  'recentFilesByDirectory',
  'toolsHomeSections',
  'toolsHomeCollapsedGroups',
  'contextZoneSizes',
  'contextRailOrder',
  'contextRailHiddenSurfaces',
  'mobileWorkspaceTabOrder',
  'mobileWorkspaceHiddenTabs',
  'mobileWorkStatusHiddenSections',
  'contextEditorTreeVisible',
  'contextEditorVisible',
  'contextEditorTreeWidth',
  'workStatusExpandedSections',
  'messageQueueExpanded',
  'workStatusScrollTop',
  'isSessionSwitcherOpen',
  'sidebarSection',
  'settingsPage',
  'settingsHasOpenedOnce',
  'settingsProjectsSelectedId',
  'settingsRemoteInstancesSelectedId',
  'isSessionCreateDialogOpen',
  'autoDeleteLastRunAt',
  'messageLimit',
  'diffFileListMode',
  'diffFileTreeWidth',
  'mobileKeepScreenAwake',
  'questionsInChat',
] as const;

export const DESKTOP_SHELL_KEYS = [
  'desktopSplashColors',
  'desktopHosts',
  'desktopDefaultHostId',
  'desktopInstallId',
  'desktopLocalPort',
  'desktopSshInstances',
  'desktopWindowState',
  'desktopKeepServerRunning',
  'desktopAutoUpdateEnabled',
] as const;

const isSettingsKey = (key: string): key is SettingsKey => Object.prototype.hasOwnProperty.call(SETTINGS_REGISTRY, key);

export const SETTINGS_KEYS: SettingsKey[] = Object.keys(SETTINGS_REGISTRY).filter(isSettingsKey);

export const isDeviceSettingsKey = (key: SettingsKey): boolean => SETTINGS_REGISTRY[key].scope === 'device';

type SettingsValue = DesktopSettings[SettingsKey];

const specOf = (key: SettingsKey): SettingsFieldSpec<SettingsValue> => SETTINGS_REGISTRY[key];

export const isWritableSettingsKey = (key: SettingsKey): boolean => !SETTINGS_REGISTRY[key].computed && !isDeviceSettingsKey(key);

const rawDocumentSchema = z.record(z.string(), z.unknown());

export const parseSettingsDocument = (payload: unknown): DesktopSettings | null => {
  const document = rawDocumentSchema.safeParse(payload);
  if (!document.success) {
    return null;
  }
  const raw = document.data;
  const result: DesktopSettings = {};
  for (const key of SETTINGS_KEYS) {
    const spec = specOf(key);
    const parsed = spec.parse(raw[key], raw);
    if (parsed !== undefined) {
      Object.assign(result, { [key]: parsed });
    }
  }
  return result;
};

const isSameValue = (left: SettingsValue, right: SettingsValue): boolean => {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return JSON.stringify(left) === JSON.stringify(right);
};

export const applySettingsToStores = (snapshot: DesktopSettings): void => {
  for (const key of SETTINGS_KEYS) {
    const spec = specOf(key);
    if (!spec.ui) continue;
    const value = snapshot[key];
    if (value === undefined) continue;
    if (isSameValue(spec.ui.read(), value)) continue;
    spec.ui.write(value, snapshot);
  }
};

export const AUTO_SAVE_KEYS = SETTINGS_KEYS.filter((key) => {
  const spec = specOf(key);
  return spec.ui?.autoSave === true;
});

export const readAutoSaveSnapshot = (): DesktopSettings => {
  const snapshot: DesktopSettings = {};
  for (const key of AUTO_SAVE_KEYS) {
    const spec = specOf(key);
    const value = spec.ui?.read();
    if (value !== undefined) Object.assign(snapshot, { [key]: value });
  }
  return snapshot;
};

export const MIRRORED_KEYS = SETTINGS_KEYS.filter((key) => {
  const spec = specOf(key);
  return spec.scope !== 'device' && !spec.secret && !spec.computed;
});

type SettingsRegistrySnapshotField = {
  scope: SettingsScope;
  perSurface?: true;
  surfaces?: readonly SettingsSurface[];
  adopt?: 'bootstrap-only';
  derived?: true;
  secret?: true;
  computed?: true;
  local?: true;
  owner?: 'desktop-shell';
};

type SettingsRegistrySnapshot = {
  version: 1;
  fields: Record<string, SettingsRegistrySnapshotField>;
};

export const buildSettingsRegistrySnapshot = (): SettingsRegistrySnapshot => {
  const fields: Record<string, SettingsRegistrySnapshotField> = {};
  for (const key of SETTINGS_KEYS) {
    const spec = specOf(key);
    const entry: SettingsRegistrySnapshotField = { scope: spec.scope };
    if (spec.perSurface) entry.perSurface = true;
    if (spec.surfaces) entry.surfaces = spec.surfaces;
    if (spec.adopt) entry.adopt = spec.adopt;
    if (spec.derived) entry.derived = true;
    if (spec.secret) entry.secret = true;
    if (spec.computed) entry.computed = true;
    fields[key] = entry;
  }
  for (const key of LOCAL_DEVICE_KEYS) {
    fields[key] = { scope: 'device', local: true };
  }
  for (const key of DESKTOP_SHELL_KEYS) {
    fields[key] = { scope: 'instance', owner: 'desktop-shell', surfaces: ['desktop'] };
  }
  return { version: 1, fields };
};
