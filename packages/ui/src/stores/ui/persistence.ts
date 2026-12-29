import { z } from 'zod';
import { createDeferredSafeJSONStorage } from '../utils/safeStorage';
import { settleZones } from '@/lib/workspace/zones';
import { sanitizeWorkStatusItemOrder } from '@/components/chat/work-status/sections';
import type { PersistOptions } from 'zustand/middleware';
import {
  normalizeLargeTextPasteBehavior,
  normalizeFileEditorKeymap,
  DEFAULT_CONTEXT_EDITOR_TREE_WIDTH,
} from './preferences';
import { collectLegacyZoneSizes, withoutForeignComparisons, sanitizeContextPanelByDirectory } from './contextPanelState';
import { migrateContextPanelByDirectoryV35, migrateUnifiedChangesStateV37, migrateWorkspaceV43 } from './contextPanelMigration';
import { DEFAULT_UI_FONT_WEIGHT, normalizeUiFontWeight } from '@/lib/fontOptions';
import { parseAttachmentSaveMode } from '@/lib/settings/attachmentSaveMode';
import { selectionQuickRepliesFromApprovalText } from '@/lib/selectionQuickReplies';
import type { UIStore } from './types';

const uiStorePersistOptions = {
  name: 'pialo.ui-store',
  version: 44,
  migrate: (persistedState, version) => {
    if (!persistedState || typeof persistedState !== 'object') {
      return persistedState;
    }
    const state = persistedState as Record<string, unknown>;

    if (version < 44) {
      state.uiFontWeight = normalizeUiFontWeight(state.uiFontWeight) ?? DEFAULT_UI_FONT_WEIGHT;
    }

    if (version < 42) {
      const parsedExpanded = z.record(z.string(), z.boolean()).safeParse(state.workStatusExpandedSections);
      if (parsedExpanded.success) {
        const { telemetry: _legacyTelemetry, ...rest } = parsedExpanded.data;
        void _legacyTelemetry;
        state.workStatusExpandedSections = rest;
      }
    }

    if (version < 41 && state.workStatusHiddenSectionsExplicit !== true) {
      const hidden = Array.isArray(state.workStatusHiddenSections) ? [...state.workStatusHiddenSections] : [];
      if (!hidden.includes('mcp')) hidden.push('mcp');
      state.workStatusHiddenSections = hidden;
    }

    if (version < 40) {
      const replies = selectionQuickRepliesFromApprovalText(state.selectionApprovalText);
      if (replies && state.selectionQuickReplies === undefined) state.selectionQuickReplies = replies;
      delete state.selectionApprovalText;
    }

    if (version < 39) {
      state.attachmentSaveMode = parseAttachmentSaveMode(state.attachmentSaveMode, state) ?? 'none';
      delete state.savePastedImagesAsFiles;
      delete state.saveAllAttachmentsAsFiles;
    }

    if (version < 38) {
      const parsedExpanded = z.record(z.string(), z.boolean()).safeParse(state.workStatusExpandedSections);
      if (parsedExpanded.success) {
        const { subagents: _legacySubagents, ...rest } = parsedExpanded.data;
        void _legacySubagents;
        state.workStatusExpandedSections = rest;
      }
    }

    if (version < 36 && state.workStatusSectionOrderExplicit !== true) {
      state.workStatusSectionOrder = sanitizeWorkStatusItemOrder(
        Array.isArray(state.workStatusSectionOrder) ? state.workStatusSectionOrder : undefined,
        false,
      );
      state.workStatusSectionOrderExplicit = false;
    }

    if (version < 27 && Array.isArray(state.workStatusSectionOrder)) {
      state.workStatusSectionOrder = sanitizeWorkStatusItemOrder(state.workStatusSectionOrder, false);
    }

    if (version < 29 && state.contextEditorTreeWidth === 240) {
      state.contextEditorTreeWidth = DEFAULT_CONTEXT_EDITOR_TREE_WIDTH;
    }

    if (version < 30) {
      state.chatWidth = state.wideChatLayoutEnabled === true ? 'full' : 'default';
      delete state.wideChatLayoutEnabled;
    }

    if (version < 31) {
      if (state.activityRenderMode === 'collapsed') state.activityRenderMode = 'detailed';
      if (state.activityRenderMode === 'summary') state.activityRenderMode = 'verbose';
    }

    if (version < 32) {
      delete state.activityFoldedReplies;
    }

    if (version < 34) {
      if (state.activityRenderMode === 'verbose') state.activityRenderMode = 'detailed';
      delete state.activityCollapseTiming;
    }

    if (version < 21 && state.workStatusHiddenSectionsExplicit !== true) {
      state.workStatusHiddenSections = Array.isArray(state.workStatusHiddenSections)
        ? state.workStatusHiddenSections.filter((id) => id !== 'telemetry')
        : [];
      state.workStatusHiddenSectionsExplicit = false;
    }

    if (version < 16) {
      delete state.activeMainTab;
      delete state.activeSurface;
    }

    if (version < 17) {
      delete state.expandedEditorToolbar;
    }

    if (version < 18) {
      delete state.shortcutOverrides;
    }

    if (version < 13) {
      if (typeof state.autoSaveEnabled !== 'boolean') {
        let legacyEnabled = true;
        try {
          if (typeof localStorage !== 'undefined') {
            const legacy = localStorage.getItem('pialo:files:auto-save-enabled');
            if (legacy !== null) {
              legacyEnabled = legacy !== 'false';
              localStorage.removeItem('pialo:files:auto-save-enabled');
            }
          }
        } catch {
          legacyEnabled = true;
        }
        state.autoSaveEnabled = legacyEnabled;
      }
    }

    if (version < 10) {
      delete state.diffViewMode;
    }

    if (version < 9) {
      if (!state.workStatusExpandedSections || typeof state.workStatusExpandedSections !== 'object') {
        state.workStatusExpandedSections = {};
      }
      if (typeof state.workStatusScrollTop !== 'number' || !Number.isFinite(state.workStatusScrollTop)) {
        state.workStatusScrollTop = 0;
      }
      if (typeof state.workStatusPanelEnabled !== 'boolean') {
        state.workStatusPanelEnabled = true;
      }
      if (!Array.isArray(state.workStatusHiddenSections)) {
        state.workStatusHiddenSections = [];
      }
    }

    if (version < 3) {
      const OLD_DEFAULTS = new Set([90, 120, 180, 220]);
      const hist = state.memoryLimitHistorical as number | undefined;
      const active = state.memoryLimitActiveSession as number | undefined;

      if (typeof hist === 'number' && !OLD_DEFAULTS.has(hist)) {
        state.messageLimit = hist;
      } else if (typeof active === 'number' && !OLD_DEFAULTS.has(active)) {
        state.messageLimit = active;
      }

      delete state.memoryLimitHistorical;
      delete state.memoryLimitViewport;
      delete state.memoryLimitActiveSession;
    }

    delete state.isRightSidebarOpen;
    delete state.rightSidebarWidth;
    delete state.rightSidebarTab;

    if (version < 26) {
      const legacySizes = collectLegacyZoneSizes(state.contextPanelByDirectory);
      const latest = legacySizes
        .filter((entry) => Object.keys(entry.sizes).length > 0)
        .sort((a, b) => b.touchedAt - a.touchedAt)[0];
      state.contextZoneSizes = latest?.sizes ?? {};
    }

    if (version < 37) {
      migrateUnifiedChangesStateV37(state);
    }

    if (version < 43) {
      delete state.workStatusExpandedSections;
      migrateWorkspaceV43(state);
    }

    state.contextPanelByDirectory = sanitizeContextPanelByDirectory(state.contextPanelByDirectory);

    if (version < 5) {
      if (!state.shortcutOverrides || typeof state.shortcutOverrides !== 'object') {
        state.shortcutOverrides = {};
      } else {
        const overrides = state.shortcutOverrides as Record<string, unknown>;
        const cleaned: Record<string, string> = {};
        for (const [key, value] of Object.entries(overrides)) {
          if (typeof key === 'string' && typeof value === 'string') {
            cleaned[key] = value;
          }
        }
        state.shortcutOverrides = cleaned;
      }
    }

    if (version < 6) {
      state.contextPanelByDirectory = sanitizeContextPanelByDirectory(state.contextPanelByDirectory);
    }

    if (version < 7) {
      state.contextPanelByDirectory = sanitizeContextPanelByDirectory(state.contextPanelByDirectory);
    }

    if (version < 8) {
      if (state.gitChangesViewMode !== 'flat' && state.gitChangesViewMode !== 'tree') {
        state.gitChangesViewMode = 'flat';
      }
    }

    delete state.linearIssueListStatus;
    delete state.linearIssueListAssignee;
    delete state.linearIssueListTeamId;
    delete state.linearIssueListTeamIdByRuntime;
    delete state.linearIssueListPriority;

    state.fileEditorKeymap = normalizeFileEditorKeymap(state.fileEditorKeymap);
    state.largeTextPasteBehavior = normalizeLargeTextPasteBehavior(state.largeTextPasteBehavior);

    if (state.toolJsonViewMode !== 'summary'
      && state.toolJsonViewMode !== 'formatted'
      && state.toolJsonViewMode !== 'raw') {
      state.toolJsonViewMode = 'summary';
    }

    if (typeof state.autoSaveEnabled !== 'boolean') {
      state.autoSaveEnabled = true;
    }

    state.contextRailHiddenSurfaces = Array.isArray(state.contextRailHiddenSurfaces)
      ? (state.contextRailHiddenSurfaces as unknown[]).filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      : [];
    state.contextRailOrder = Array.isArray(state.contextRailOrder)
      ? (state.contextRailOrder as unknown[]).filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      : [];
    for (const key of ['mobileWorkspaceTabOrder', 'mobileWorkspaceHiddenTabs']) {
      const value = state[key];
      state[key] = Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
    }

    const parsedPlacement = {};
    state.contextSurfaceZones = parsedPlacement;

    if (version < 35) {
      const panels = sanitizeContextPanelByDirectory(state.contextPanelByDirectory);
      state.contextPanelByDirectory = migrateContextPanelByDirectoryV35(
        panels,
        parsedPlacement,
        () => null,
      );
    }

    if (version < 37) {
      const panels = sanitizeContextPanelByDirectory(state.contextPanelByDirectory);
      state.contextPanelByDirectory = Object.fromEntries(
        Object.entries(panels).map(([directory, panel]) => [directory, settleZones(panel, parsedPlacement)]),
      );
    }

    const toolsHomeSectionsSchema = z.object({
      subagents: z.boolean().catch(true),
      tasks: z.boolean().catch(true),
      recent: z.boolean().catch(true),
    }).catch({ subagents: true, tasks: true, recent: true });
    const toolsHomeCollapsedSchema = z.object({
      subagents: z.boolean().catch(false),
      tasks: z.boolean().catch(false),
      recent: z.boolean().catch(false),
    }).catch({ subagents: false, tasks: false, recent: false });
    state.toolsHomeSections = toolsHomeSectionsSchema.parse(state.toolsHomeSections);
    state.toolsHomeCollapsedGroups = toolsHomeCollapsedSchema.parse(state.toolsHomeCollapsedGroups);

    return state;
  },
  partialize: (state) => ({
    theme: state.theme,
    isSidebarOpen: state.isSidebarOpen || state.sidebarFoldedForExpandedZone,
    sidebarFoldedForExpandedZone: false,
    sidebarWidth: state.sidebarWidth,
    contextPanelByDirectory: withoutForeignComparisons(state.contextPanelByDirectory),
    closedRightTabsByDirectory: state.closedRightTabsByDirectory,
    recentFilesByDirectory: state.recentFilesByDirectory,
    toolsHomeSections: state.toolsHomeSections,
    toolsHomeCollapsedGroups: state.toolsHomeCollapsedGroups,
    contextRailOrder: state.contextRailOrder,
    contextRailHiddenSurfaces: state.contextRailHiddenSurfaces,
    mobileWorkspaceTabOrder: state.mobileWorkspaceTabOrder,
    mobileWorkspaceHiddenTabs: state.mobileWorkspaceHiddenTabs,
    mobileWorkStatusHiddenSections: state.mobileWorkStatusHiddenSections,
    contextEditorTreeVisible: state.contextEditorTreeVisible,
    contextEditorVisible: state.contextEditorVisible,
    contextEditorTreeWidth: state.contextEditorTreeWidth,
    contextZoneSizes: state.contextZoneSizes,
    messageQueueExpanded: state.messageQueueExpanded,
    workStatusScrollTop: state.workStatusScrollTop,
    workStatusPanelEnabled: state.workStatusPanelEnabled,
    workStatusHiddenSections: state.workStatusHiddenSections,
    workStatusSectionOrder: state.workStatusSectionOrder,
    workStatusSectionOrderExplicit: state.workStatusSectionOrderExplicit,
    workStatusHiddenSectionsExplicit: state.workStatusHiddenSectionsExplicit,
    isSessionSwitcherOpen: state.isSessionSwitcherOpen,
    sidebarSection: state.sidebarSection,
    settingsPage: state.settingsPage,
    settingsHasOpenedOnce: state.settingsHasOpenedOnce,
    settingsProjectsSelectedId: state.settingsProjectsSelectedId,
    settingsRemoteInstancesSelectedId: state.settingsRemoteInstancesSelectedId,
    isSessionCreateDialogOpen: state.isSessionCreateDialogOpen,
    showReasoningTraces: state.showReasoningTraces,
    expandReasoningWhileStreaming: state.expandReasoningWhileStreaming,
    activityRenderMode: state.activityRenderMode,
    autoDeleteEnabled: state.autoDeleteEnabled,
    autoSaveEnabled: state.autoSaveEnabled,
    fileEditorWrapLines: state.fileEditorWrapLines,
    autoDeleteAfterDays: state.autoDeleteAfterDays,
    autoDeleteLastRunAt: state.autoDeleteLastRunAt,
    messageLimit: state.messageLimit,
    fontSize: state.fontSize,
    uiFontSize: state.uiFontSize,
    codeFontSize: state.codeFontSize,
    chatLineHeight: state.chatLineHeight,
    terminalShell: state.terminalShell,
    terminalLoginShells: state.terminalLoginShells,
    terminalCloseOnExit: state.terminalCloseOnExit,
    terminalOpenOnProjectAction: state.terminalOpenOnProjectAction,
    uiFont: state.uiFont,
    monoFont: state.monoFont,
    customUiFont: state.customUiFont,
    customMonoFont: state.customMonoFont,
    uiFontWeight: state.uiFontWeight,
    padding: state.padding,
    cornerRadius: state.cornerRadius,
    favoriteModels: state.favoriteModels,
    hiddenModels: state.hiddenModels,
    providerOrder: state.providerOrder,
    collapsedModelProviders: state.collapsedModelProviders,
    customProviderIcons: state.customProviderIcons,
    customProviderLogos: state.customProviderLogos,
    recentModels: state.recentModels,
    lastSelectedModel: state.lastSelectedModel,
    recentEfforts: state.recentEfforts,
    lastUsedEfforts: state.lastUsedEfforts,
    diffLayoutPreference: state.diffLayoutPreference,
    diffWrapLines: state.diffWrapLines,
    diffHideWhitespace: state.diffHideWhitespace,
    diffFileListMode: state.diffFileListMode,
    diffFileTreeWidth: state.diffFileTreeWidth,
    gitChangesViewMode: state.gitChangesViewMode,
    toolJsonViewMode: state.toolJsonViewMode,
    nativeNotificationsEnabled: state.nativeNotificationsEnabled,
    sessionTabsEnabled: state.sessionTabsEnabled,
    mobileKeepScreenAwake: state.mobileKeepScreenAwake,
    questionsInChat: state.questionsInChat,
    notifyOnCompletion: state.notifyOnCompletion,
    notifyOnError: state.notifyOnError,
    notifyOnSubagentErrors: state.notifyOnSubagentErrors,
    notifyOnQuestion: state.notifyOnQuestion,
    summarizeLastMessage: state.summarizeLastMessage,
    summaryThreshold: state.summaryThreshold,
    summaryLength: state.summaryLength,
    maxLastMessageLength: state.maxLastMessageLength,
    agentScheduleToolEnabled: state.agentScheduleToolEnabled,
    agentTodosToolEnabled: state.agentTodosToolEnabled,
    agentWorktreeToolEnabled: state.agentWorktreeToolEnabled,
    agentPlanModeEnabled: state.agentPlanModeEnabled,
    planModeDirectory: state.planModeDirectory,
    agentVisualizeEnabled: state.agentVisualizeEnabled,
    visualizeOfflineOnly: state.visualizeOfflineOnly,
    agentBackgroundCommandsToolEnabled: state.agentBackgroundCommandsToolEnabled,
    subsessionNewTaskPrompt: state.subsessionNewTaskPrompt,
    subsessionWaitsEnabled: state.subsessionWaitsEnabled,
    subsessionLeadEnabled: state.subsessionLeadEnabled,
    subsessionLeadWakeImmediately: state.subsessionLeadWakeImmediately,
    subsessionLeadModelApproval: state.subsessionLeadModelApproval,
    permissionDefaultMode: state.permissionDefaultMode,
    inputSpellcheckEnabled: state.inputSpellcheckEnabled,
    largeTextPasteBehavior: state.largeTextPasteBehavior,
    enterToSend: state.enterToSend,
    enterToSendConfigured: state.enterToSendConfigured,
    mobileReturnKeySends: state.mobileReturnKeySends,
    chatWidth: state.chatWidth,
    copyMessagesAsPlainText: state.copyMessagesAsPlainText,
    inputBarOffset: state.inputBarOffset,
    stickyUserHeader: state.stickyUserHeader,
    selectionQuickReplies: state.selectionQuickReplies,
    attachmentSaveMode: state.attachmentSaveMode,
    shortcutOverrides: state.shortcutOverrides,
    fileEditorKeymap: state.fileEditorKeymap,
    fileEditorVimMappings: state.fileEditorVimMappings,
  })
} satisfies PersistOptions<UIStore, unknown>;

export const createUIStorePersistOptions = (): PersistOptions<UIStore, unknown> => ({
  ...uiStorePersistOptions,
  storage: createDeferredSafeJSONStorage(),
});
