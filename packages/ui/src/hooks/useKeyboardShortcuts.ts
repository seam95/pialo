import React from 'react';
import { isVimEditorEventTarget } from '@/lib/editorFocus';
import { isTerminalAltGraphText } from '@/lib/ghostty/keyboardOwnership';
import { getTerminalFocusOwner, isTerminalEventTarget } from '@/lib/terminalFocus';
import { isMobileSurfaceRuntime } from '@/lib/runtimeSurface';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { activateAdjacentSessionTab, activateSessionTabByIndex, closeSessionTabAndActivateNeighbour } from '@/lib/sessionTabs';
import { invokeCloseTabTarget } from '@/lib/closeTabTarget';
import { navigateSessionHistory } from '@/lib/sessionNavigationHistory';
import { useSelectionStore } from '@/sync/selection-store';
import * as sessionActions from '@/sync/session-actions';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { toggleExpandedContextZone } from '@/lib/workspace/toggleExpandedZone';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { useCurrentSessionActivity } from '@/hooks/useSessionActivity';
import { useKeybinds } from '@/hooks/useKeybind';
import { handleSettingsShortcut } from './useSettingsKeyboardShortcuts';
import { createWorktreeSession } from '@/lib/worktreeSessionCreator';
import { selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { cycleThinkingVariant } from '@/lib/cycleThinkingVariant';
import { readSessionComposerModel } from '@/sync/composer-model';
import { isDesktopShell } from '@/lib/desktop';
import {
  eventMatchesShortcut,
  eventMatchesShortcutPrefix,
  getEffectiveShortcutCombo,
  getEffectiveShortcutPrefix,
  resolveShortcutEventDigit,
  resolveShortcutEventKey,
  ShortcutDispatcher,
  shortcutRegistry,
  type ShortcutActionId,
} from '@/lib/shortcuts';
import { ShortcutRegistry } from '@/lib/shortcuts/registry';
import { filterContextPanelTabsForOwner } from '@/stores/ui/contextTabs';
import { contextPanelSessionScope } from '@/stores/ui/contextPanelSession';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getZoneView, resolveZoneActiveTabId, zoneOfMode } from '@/lib/workspace/zones';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { focusChatInput } from '@/components/chat/composer/editor/dom';
import { createComposerInputRedirect, type ComposerInputRedirect } from '@/components/chat/composer/editor/inputRedirect';
import {
  addSelectionToChat,
  dismissActiveSelectionToolbar,
  getActiveSelectionToolbarVersion,
  hasActiveSelectionToolbar,
  invokeActiveSelectionAddToChat,
  readTerminalSelectionAttachment,
} from '@/lib/addSelectionToChat';
import { isIMECompositionEvent } from '@/lib/ime';
import { isRightToLeft } from '@/lib/i18n';
import { useComposerAbortEscape } from './useComposerAbortEscape';
import { hasPreviewDismissLayer } from './usePreviewDismissLayer';
import { getNextFavoriteModel } from '@/lib/modelRefs';
import { dispatchPromptHistorySearch } from '@/components/chat/composer/state/promptHistorySearchRoute';
import { isLinuxPlatform } from '@/lib/platform';
import { canUseDigitShortcut, hasActiveBtwComposer, hasOpenDropdown, isEditableEventTarget, shouldStopDropdownImeEscape } from './keyboard-shortcut-dom';

const dropdownTargetSelector = [
  '[data-slot="dropdown-menu-content"]', '[data-slot="select-content"]', '[role="combobox"]',
  '[role="listbox"]', '[role="menu"]', '[role="menuitem"]', '[role="option"]',
  '[data-radix-popper-content-wrapper]',
].join(',');

function hasOverlayOpen(): boolean {
  const state = useUIStore.getState();
  return state.isCommandPaletteOpen
    || state.isHelpDialogOpen
    || state.isProjectActionsDialogOpen
    || state.isSessionSwitcherOpen
    || state.isAboutDialogOpen
    || state.isSettingsDialogOpen
    || state.isImagePreviewOpen;
}

export const useKeyboardShortcuts = () => {
  const openNewSessionDraft = useSessionUIStore((s) => s.openNewSessionDraft);
  const currentSessionId = useSessionUIStore((s) => s.currentSessionId);
  const currentDirectory = useDirectoryStore((s) => s.currentDirectory);
  const effectiveDirectory = useEffectiveDirectory();
  const { themeMode, setThemeMode } = useThemeSystem();
  const { phase: sessionPhase } = useCurrentSessionActivity();
  const { handleKeyDown: handleAbortEscapeKeyDown, reset: resetAbortPriming } = useComposerAbortEscape({
    isBlocked: () => hasOverlayOpen() || hasOpenDropdown(),
    resolveTarget: (target) => {
      const pinnedColumn = target.closest<HTMLElement>('[data-chat-column="pinned"]');
      return pinnedColumn
        ? { sessionId: pinnedColumn.dataset.chatSessionId ?? null, working: pinnedColumn.dataset.chatWorking === 'true' }
        : { sessionId: currentSessionId, working: sessionPhase !== 'idle' };
    },
    abort: (sessionId) => { void sessionActions.abortCurrentOperation(sessionId); },
  });
  const themeModeRef = React.useRef(themeMode);
  const dispatcherRef = React.useRef<ShortcutDispatcher | null>(null);
  const selectionToolbarDispatcherRef = React.useRef<ShortcutDispatcher | null>(null);
  const selectionToolbarVersionRef = React.useRef(-1);
  const heldKeysRef = React.useRef<Set<string>>(new Set());
  const terminalSelectionKeysRef = React.useRef(new Map<string, EventTarget>());
  const inputRedirectRef = React.useRef<ComposerInputRedirect | null>(null);
  if (!inputRedirectRef.current) inputRedirectRef.current = createComposerInputRedirect();
  const inputRedirect = inputRedirectRef.current;

  if (!dispatcherRef.current) {
    dispatcherRef.current = new ShortcutDispatcher({
      registry: shortcutRegistry,
      getBinding: (actionId) => getEffectiveShortcutCombo(
        actionId,
        useUIStore.getState().shortcutOverrides,
      ),
    });
  }
  const dispatcher = dispatcherRef.current;
  if (!selectionToolbarDispatcherRef.current) {
    const registry = new ShortcutRegistry();
    registry.register('add_selection_to_chat', invokeActiveSelectionAddToChat);
    selectionToolbarDispatcherRef.current = new ShortcutDispatcher({
      registry,
      getBinding: () => getEffectiveShortcutCombo(
        'add_selection_to_chat',
        useUIStore.getState().shortcutOverrides,
      ),
    });
  }
  const selectionToolbarDispatcher = selectionToolbarDispatcherRef.current;

  React.useEffect(() => { themeModeRef.current = themeMode; }, [themeMode]);

  const toggleTerminalSurface = () => {
    const directory = effectiveDirectory || currentDirectory;
    if (!directory) return false;
    useUIStore.getState().toggleBottomTerminal(normalizeContextPanelDirectoryKey(directory));
  };

  const cycleRightPanelTab = (delta: -1 | 1): boolean | void => {
    const state = useUIStore.getState();
    const directory = effectiveDirectory || currentDirectory;
    if (state.isMobile || !directory) return false;
    const directoryKey = normalizeContextPanelDirectoryKey(directory);
    const panel = state.contextPanelByDirectory[directoryKey];
    if (!panel?.isOpen) return false;
    const activeSessionId = useSessionUIStore.getState().currentSessionId ?? null;
    const ownerScope = contextPanelSessionScope(getRuntimeKey(), activeSessionId);
    const rightTabs = filterContextPanelTabsForOwner(panel.tabs, activeSessionId, ownerScope.ownerKey)
      .filter((tab) => zoneOfMode(tab.mode) === 'right');
    if (rightTabs.length < 2) return false;
    const currentId = resolveZoneActiveTabId(rightTabs, state.contextSurfaceZones, 'right', panel.activeTabId);
    const currentIndex = rightTabs.findIndex((tab) => tab.id === currentId);
    const step = isRightToLeft(document.documentElement) ? -delta : delta;
    const nextIndex = (Math.max(0, currentIndex) + step + rightTabs.length) % rightTabs.length;
    state.setActiveContextPanelTab(directoryKey, rightTabs[nextIndex].id);
  };

  useKeybinds({
    open_command_palette: () => {
      useUIStore.getState().toggleCommandPalette();
    },
    search_prompt_history: (event) => dispatchPromptHistorySearch(event),
    open_timeline_dialog: () => {
      useUIStore.getState().setTimelineDialogOpen(true);
    },
    open_session_list: () => {
      const state = useUIStore.getState();
      if (state.isMobile) {
        state.setSessionSwitcherOpen(true);
        return;
      }
      if (state.isSidebarOpen) {
        window.dispatchEvent(new CustomEvent('pialo:sidebar-session-search'));
        return;
      }
      state.setSessionDropdownOpen(true);
    },
    toggle_prompt_navigator: () => {
      const state = useUIStore.getState();
      const hasOverlay = state.isSettingsDialogOpen
        || state.isCommandPaletteOpen
        || state.isHelpDialogOpen
        || state.isSessionSwitcherOpen
        || state.isAboutDialogOpen
        || state.isTimelineDialogOpen
            || state.isImagePreviewOpen;
      if (
        state.isMobile
        || hasOverlay
      ) {
        return false;
      }
      state.togglePromptNavigatorPanel();
    },
    open_help: () => {
      useUIStore.getState().toggleHelpDialog();
    },
    open_project_actions: () => {
      const state = useUIStore.getState();
      if (state.isMobile) return false;
      state.setProjectActionsDialogOpen(!state.isProjectActionsDialogOpen);
    },
    switch_session_previous: () => {
      if (useUIStore.getState().sessionTabsEnabled && activateAdjacentSessionTab(-1)) return;
      return navigateSessionHistory(-1) ? undefined : false;
    },
    switch_session_next: () => {
      if (useUIStore.getState().sessionTabsEnabled && activateAdjacentSessionTab(1)) return;
      return navigateSessionHistory(1) ? undefined : false;
    },
    session_history_back: (event) => navigateSessionHistoryByShortcut(event, -1),
    session_history_forward: (event) => navigateSessionHistoryByShortcut(event, 1),
    close_session_tab: () => {
      if (invokeCloseTabTarget()) return;
      if (!useUIStore.getState().sessionTabsEnabled) return false;
      if (currentSessionId) {
        closeSessionTabAndActivateNeighbour(currentSessionId);
      }
    },
    new_chat: () => {
      useUIStore.getState().setSessionSwitcherOpen(false);
      openNewSessionDraft(currentSessionId && currentDirectory
        ? { directoryOverride: currentDirectory }
        : undefined);
    },
    new_chat_worktree: () => {
      useUIStore.getState().setSessionSwitcherOpen(false);
      createWorktreeSession();
    },
    cycle_theme: () => {
      const modes: Array<'light' | 'dark' | 'system'> = ['light', 'dark', 'system'];
      const activeElement = document.activeElement as HTMLElement | null;
      setThemeMode(modes[(modes.indexOf(themeModeRef.current) + 1) % modes.length]);
      requestAnimationFrame(() => {
        if (!document.hasFocus()) window.focus();
        if (activeElement && document.contains(activeElement)) activeElement.focus({ preventScroll: true });
      });
    },
    open_settings: handleSettingsShortcut,
    add_selection_to_chat: (event) => {
      if (getTerminalFocusOwner(event.target) !== 'main') return addSelectionToChat({ focusWhenEmpty: false });
      const attach = readTerminalSelectionAttachment(event.target);
      if (!attach) return false;
      attach();
    },
    toggle_sidebar: () => {
      const state = useUIStore.getState();
      if (state.isMobile) state.setSessionSwitcherOpen(!state.isSessionSwitcherOpen);
      else state.toggleSidebar();
    },
    focus_input: () => {
      focusChatInput();
    },
    toggle_terminal: () => {
      if (useUIStore.getState().isMobile) return false;
      return toggleTerminalSurface();
    },
    toggle_tools_panel: () => {
      const directory = effectiveDirectory || currentDirectory;
      if (useUIStore.getState().isMobile || !directory) return false;
      useUIStore.getState().toggleRightToolsPanel(normalizeContextPanelDirectoryKey(directory));
    },
    open_tools_home: () => {
      const directory = effectiveDirectory || currentDirectory;
      if (useUIStore.getState().isMobile || !directory) return false;
      useUIStore.getState().openToolsHome(normalizeContextPanelDirectoryKey(directory));
    },
    focus_tools_search: () => {
      const directory = effectiveDirectory || currentDirectory;
      if (useUIStore.getState().isMobile || !directory) return false;
      useUIStore.getState().openToolsHome(normalizeContextPanelDirectoryKey(directory));
      window.dispatchEvent(new CustomEvent('pialo:tools-home-focus'));
    },
    quick_open_file: () => {
      const directory = effectiveDirectory || currentDirectory;
      if (useUIStore.getState().isMobile || !directory) return false;
      window.dispatchEvent(new CustomEvent('pialo:quick-open-file'));
    },
    switch_panel_tab_previous: () => cycleRightPanelTab(-1),
    switch_panel_tab_next: () => cycleRightPanelTab(1),
    restore_closed_panel_tab: () => {
      const directory = effectiveDirectory || currentDirectory;
      if (useUIStore.getState().isMobile || !directory) return false;
      return useUIStore.getState().restoreClosedRightTab(normalizeContextPanelDirectoryKey(directory)) ? undefined : false;
    },
    toggle_context_panel_expanded: () => {
      const directory = effectiveDirectory || currentDirectory;
      if (useUIStore.getState().isMobile || !directory) return false;
      toggleExpandedContextZone(directory);
    },
    open_model_selector: () => {
      if (hasActiveBtwComposer()) return false;
      const state = useUIStore.getState();
      const hasOverlay = state.isCommandPaletteOpen
        || state.isHelpDialogOpen
        || state.isSessionSwitcherOpen
        || state.isAboutDialogOpen;
      if (state.isSettingsDialogOpen || hasOverlay) return false;
      state.setModelSelectorOpen(!state.isModelSelectorOpen);
    },
    cycle_thinking_variant: () => {
      if (hasActiveBtwComposer()) return false;
      const state = useUIStore.getState();
      const hasOverlay = state.isCommandPaletteOpen
        || state.isHelpDialogOpen
        || state.isSessionSwitcherOpen
        || state.isAboutDialogOpen;
      if (state.isSettingsDialogOpen || hasOverlay) return false;
      if (!cycleThinkingVariant(useSessionUIStore.getState().currentSessionId)) return false;
    },
    cycle_favorite_model_forward: () => cycleFavoriteModel(1),
    cycle_favorite_model_backward: () => cycleFavoriteModel(-1),
    expand_input: () => {
      if (hasActiveBtwComposer()) return false;
      if (useUIStore.getState().isMobile) return false;
      useUIStore.getState().toggleExpandedInput();
    },
    toggle_dictation: () => {
      if (hasActiveBtwComposer()) return false;
      const state = useUIStore.getState();
      if (
        state.isCommandPaletteOpen
        || state.isHelpDialogOpen
        || state.isSessionSwitcherOpen
        || state.isSettingsDialogOpen
      ) {
        return false;
      }
      window.dispatchEvent(new CustomEvent('pialo:dictation-toggle'));
    },
    abort_run: () => {
      if (sessionPhase === 'idle' || !currentSessionId) return false;
      void sessionActions.abortCurrentOperation(currentSessionId);
    },
  });

  function navigateSessionHistoryByShortcut(event: KeyboardEvent, delta: -1 | 1): boolean | void {
    if (event.defaultPrevented) return false;
    return navigateSessionHistory(delta) ? undefined : false;
  }

  function cycleFavoriteModel(delta: number): boolean | void {
    if (hasActiveBtwComposer()) return false;
    const state = useUIStore.getState();
    const hasOverlay = state.isCommandPaletteOpen
      || state.isHelpDialogOpen
      || state.isSessionSwitcherOpen
      || state.isAboutDialogOpen;
    if (state.isSettingsDialogOpen || hasOverlay) return false;
    const config = useConfigStore.getState();
    const navigation = useSessionUIStore.getState();
    const sessionId = navigation.currentSessionId;
    const directory = navigation.currentSessionDirectory ?? undefined;
    const selection = sessionId ? readSessionComposerModel(sessionId, directory) : null;
    const next = getNextFavoriteModel(
      state.favoriteModels,
      selectProvidersForDirectory(config, sessionId ? directory : undefined),
      state.hiddenModels,
      { providerID: sessionId ? selection?.providerId ?? '' : config.currentProviderId, modelID: sessionId ? selection?.modelId ?? '' : config.currentModelId },
      delta,
    );
    if (!next) return false;
    if (sessionId) {
      const selections = useSelectionStore.getState();
      if (selection?.providerId !== next.providerID || selection.modelId !== next.modelID) {
        selections.setSessionModelEffort(sessionId, next.providerID, next.modelID, undefined);
      }
      selections.saveSessionModelSelection(sessionId, next.providerID, next.modelID);
      selections.pickSessionModel(sessionId, next.providerID, next.modelID);
    } else {
      config.setProvider(next.providerID);
      config.setModel(next.modelID);
    }
    state.addRecentModel(next.providerID, next.modelID);
    state.setLastSelectedModel(next.providerID, next.modelID);
  }

  React.useEffect(() => {
    const invokeRegistered = (actionId: ShortcutActionId, event: KeyboardEvent): boolean => {
      const handler = shortcutRegistry.get(actionId);
      return handler ? handler(event) !== false : false;
    };
    const terminalZoomKeyCodes = new Set<string>();
    const terminalSelectionKeys = terminalSelectionKeysRef.current;
    const getBinding = (actionId: ShortcutActionId) => getEffectiveShortcutCombo(
      actionId,
      useUIStore.getState().shortcutOverrides,
    );
    const terminalSelectionDispatcher = new ShortcutDispatcher({
      registry: shortcutRegistry,
      getBinding,
      actionIds: ['add_selection_to_chat'],
      canStartSequence: (event) => readTerminalSelectionAttachment(event.target) !== null,
    });
    const handleTerminalShortcutCapture = (event: KeyboardEvent) => {
      const owner = getTerminalFocusOwner(event.target);
      const target = event.target;
      const terminalSelectionEligible = owner === 'main'
        && target !== null && target === document.activeElement
        && !event.defaultPrevented
        && !isIMECompositionEvent(event)
        && !isTerminalAltGraphText(event)
        && !shortcutRegistry.isSuspended()
        && !hasActiveSelectionToolbar();
      const prefixTarget = terminalSelectionDispatcher.getActivePrefixTarget();
      const completingSequence = terminalSelectionEligible && prefixTarget === event.target;
      if (prefixTarget && !completingSequence) {
        terminalSelectionDispatcher.clear();
      }
      if (!owner) return;
      const terminalCaptureActions: readonly ShortcutActionId[] = [
        'toggle_tools_panel',
        'toggle_work_status',
        'toggle_terminal',
        'toggle_context_panel_expanded',
        'focus_tools_search',
      ];
      const actionId = !isIMECompositionEvent(event) && !event.defaultPrevented && !shortcutRegistry.isSuspended()
        ? (terminalCaptureActions.find((id) => {
          const combo = getBinding(id);
          return Boolean(combo) && /\bmod\b/.test(combo) && eventMatchesShortcut(event, combo);
        }) ?? null)
        : null;
      if (actionId && invokeRegistered(actionId, event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (terminalSelectionEligible) {
        if (completingSequence && event.key === 'Escape' && !readTerminalSelectionAttachment(event.target)) {
          terminalSelectionDispatcher.clear();
          return;
        }
        const handled = completingSequence
          ? terminalSelectionDispatcher.dispatchActivePrefix(event)
          : terminalSelectionDispatcher.dispatch(event);
        if (handled) {
          terminalSelectionKeys.set(event.code, target);
          event.preventDefault();
          return;
        }
      }
      if (owner === 'main' && !isDesktopShell() && !isMobileSurfaceRuntime() && !event.defaultPrevented && !isIMECompositionEvent(event)) {
        const zoom = eventMatchesShortcut(event, getBinding('zoom_in')) ? 'zoom-in'
          : eventMatchesShortcut(event, getBinding('zoom_out')) ? 'zoom-out'
          : eventMatchesShortcut(event, getBinding('zoom_reset')) ? 'zoom-reset' : null;
        if (zoom) {
          event.preventDefault();
          event.stopPropagation();
          terminalZoomKeyCodes.add(event.code);
          window.dispatchEvent(new CustomEvent('pialo:zoom', { detail: zoom }));
          return;
        }
      }
    };
    const handleSelectionToolbarKeyDownCapture = (event: KeyboardEvent) => {
      const version = getActiveSelectionToolbarVersion();
      if (selectionToolbarVersionRef.current !== version) {
        selectionToolbarVersionRef.current = version;
        selectionToolbarDispatcher.clear();
      }
      if (!hasActiveSelectionToolbar()) return;
      if (isIMECompositionEvent(event)) {
        selectionToolbarDispatcher.clear();
        if (event.key === 'Escape') {
          event.stopImmediatePropagation();
        }
        return;
      }
      if (event.key === 'Escape') {
        selectionToolbarDispatcher.clear();
        if (dismissActiveSelectionToolbar()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          resetAbortPriming();
        }
        return;
      }
      if (selectionToolbarDispatcher.dispatch(event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const handleEscapeKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isIMECompositionEvent(event) || (event.defaultPrevented && isTerminalEventTarget(event.target))) return;
      if (hasPreviewDismissLayer()) return;
      if (dispatcher.handleEscape()) {
        event.preventDefault();
        return;
      }
      const target = event.target as Element | null;
      const state = useUIStore.getState();
      const isDropdownTarget = target instanceof Element
        && target.closest(dropdownTargetSelector);
      const dropdownOpen = Boolean(isDropdownTarget || hasOpenDropdown());
      if (shouldStopDropdownImeEscape(event, dropdownOpen)) {
        event.stopImmediatePropagation();
        resetAbortPriming();
        return;
      }
      if (
        target?.closest('[role="dialog"]')
        || Boolean(document.querySelector('[role="dialog"]'))
        || target?.closest('[data-btw-composer="true"]')
        || isTerminalEventTarget(target)
        || isVimEditorEventTarget(target)
        || dropdownOpen
      ) {
        return;
      }
      if (state.workStatusOverlayOpen) {
        event.preventDefault();
        state.setWorkStatusOverlayOpen(false);
        return;
      }
      if (state.expandedContextZone) {
        event.preventDefault();
        state.setExpandedContextZone(null);
        return;
      }
      if (!state.isMobile && effectiveDirectory) {
        const directoryKey = normalizeContextPanelDirectoryKey(effectiveDirectory);
        const panel = state.contextPanelByDirectory[directoryKey];
        if (panel && getZoneView(panel, 'right').isOpen) {
          const activeSessionId = useSessionUIStore.getState().currentSessionId ?? null;
          const ownerScope = contextPanelSessionScope(getRuntimeKey(), activeSessionId);
          const visibleTabs = filterContextPanelTabsForOwner(panel.tabs, activeSessionId, ownerScope.ownerKey);
          const activeRightId = resolveZoneActiveTabId(visibleTabs, state.contextSurfaceZones, 'right', panel.activeTabId);
          const activeRightTab = visibleTabs.find((tab) => tab.id === activeRightId);
          if (activeRightTab?.mode === 'home') {
            event.preventDefault();
            const escapeEvent = new CustomEvent('pialo:tools-home-escape', { cancelable: true });
            window.dispatchEvent(escapeEvent);
            if (!escapeEvent.defaultPrevented) {
              state.dismissToolsHome(directoryKey);
            }
            return;
          }
        }
      }
      if (state.isPromptNavigatorPanelOpen) {
        event.preventDefault();
        state.setPromptNavigatorPanelOpen(false);
        return;
      }
      if (state.isSettingsDialogOpen) {
        event.preventDefault();
        state.setSettingsDialogOpen(false);
      }
    };
    const handleActivePrefixKeyDownCapture = (event: KeyboardEvent) => {
      if (isTerminalEventTarget(event.target)) return;
      if (!dispatcher.hasActivePrefix()) return;
      if (
        !event.ctrlKey && !event.metaKey && !event.altKey
        && isEditableEventTarget(event.target)
        && dispatcher.getActivePrefixTarget() !== event.target
      ) {
        dispatcher.clear();
        return;
      }
      if (dispatcher.dispatchActivePrefix(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (dispatcher.consumeCapturedPrefixEvent(event)) return;
      if (event.key === 'Escape' || isTerminalEventTarget(event.target)) return;
      if (isIMECompositionEvent(event)) return;
      if (shortcutRegistry.isSuspended() || hasActiveSelectionToolbar()) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && isEditableEventTarget(event.target) && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;

      const rawDigit = resolveShortcutEventDigit(event);
      const sessionTabDigit = rawDigit !== null && rawDigit !== '0' ? Number(rawDigit) : null;
      if (
        sessionTabDigit !== null
        && !event.repeat
        && canUseDigitShortcut(event)
        && useUIStore.getState().sessionTabsEnabled
        && eventMatchesShortcutPrefix(
          event,
          getEffectiveShortcutPrefix('switch_session_tab', useUIStore.getState().shortcutOverrides),
          heldKeysRef.current,
        )
        && activateSessionTabByIndex(sessionTabDigit - 1)
      ) {
        event.preventDefault();
        return;
      }

      if (dispatcher.dispatch(event)) {
        event.preventDefault();
        return;
      }
      if (!useUIStore.getState().isMobile && !hasOverlayOpen()) inputRedirect.redirectKey(event);
    };
    const handlePaste = (event: ClipboardEvent) => {
      const allowComposerFallback = !useUIStore.getState().isMobile
        && !hasOverlayOpen()
        && !hasActiveSelectionToolbar();
      inputRedirect.redirectPaste(event, allowComposerFallback);
    };
    let windowFocusFrame: number | null = null;
    const handleWindowFocus = () => {
      if (useUIStore.getState().isMobile) return;
      if (windowFocusFrame !== null) cancelAnimationFrame(windowFocusFrame);
      windowFocusFrame = requestAnimationFrame(() => {
        windowFocusFrame = requestAnimationFrame(() => {
          windowFocusFrame = null;
          if (!hasOverlayOpen()) inputRedirect.refocusAfterWindowFocus();
        });
      });
    };
    const handlePrefixPress = (event: PointerEvent) => {
      if (isEditableEventTarget(event.target)) dispatcher.clear();
      terminalSelectionDispatcher.clear();
    };
    const handleTerminalPrefixFocus = (event: FocusEvent) => {
      const prefixTarget = terminalSelectionDispatcher.getActivePrefixTarget();
      if (prefixTarget && prefixTarget !== event.target) terminalSelectionDispatcher.clear();
    };
    const handleKeyHoldDown = (event: KeyboardEvent) => {
      if (!event.repeat) terminalSelectionKeys.delete(event.code);
      if (terminalSelectionKeys.has(event.code)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      inputRedirect.clearPendingMiddleClick();
      heldKeysRef.current.add(event.key.toLowerCase());
      heldKeysRef.current.add(resolveShortcutEventKey(event).toLowerCase());
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      heldKeysRef.current.delete(event.key.toLowerCase());
      heldKeysRef.current.delete(resolveShortcutEventKey(event).toLowerCase());
      const selectionKeyTarget = terminalSelectionKeys.get(event.code);
      terminalSelectionKeys.delete(event.code);
      if (selectionKeyTarget && selectionKeyTarget !== event.target) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (terminalZoomKeyCodes.delete(event.code)) event.stopPropagation();
    };
    const handleBlur = () => {
      heldKeysRef.current.clear();
      terminalZoomKeyCodes.clear();
      terminalSelectionKeys.clear();
      dispatcher.handleBlur();
      selectionToolbarDispatcher.handleBlur();
      terminalSelectionDispatcher.handleBlur();
    };
    window.addEventListener('keydown', handleKeyHoldDown, true);
    window.addEventListener('keydown', handleSelectionToolbarKeyDownCapture, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.addEventListener('keydown', handleTerminalShortcutCapture, true);
    window.addEventListener('keydown', handleEscapeKeyDownCapture, true);
    window.addEventListener('keydown', handleActivePrefixKeyDownCapture, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keydown', handleAbortEscapeKeyDown);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pointerdown', handlePrefixPress, true);
    window.addEventListener('pointerdown', inputRedirect.rememberColumn, true);
    window.addEventListener('pointerup', inputRedirect.releaseMiddleClick, true);
    window.addEventListener('pointercancel', inputRedirect.releaseMiddleClick, true);
    window.addEventListener('focusin', inputRedirect.rememberColumn, true);
    window.addEventListener('focusin', handleTerminalPrefixFocus, true);
    const captureMiddleClickPaste = isLinuxPlatform();
    const handleMiddleClickPaste = (event: ClipboardEvent) => {
      inputRedirect.captureMiddleClickPaste(event);
    };
    if (captureMiddleClickPaste) {
      window.addEventListener('paste', handleMiddleClickPaste, true);
    }
    window.addEventListener('paste', handlePaste);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.removeEventListener('pointerdown', handlePrefixPress, true);
      window.removeEventListener('pointerdown', inputRedirect.rememberColumn, true);
      window.removeEventListener('pointerup', inputRedirect.releaseMiddleClick, true);
      window.removeEventListener('pointercancel', inputRedirect.releaseMiddleClick, true);
      window.removeEventListener('focusin', inputRedirect.rememberColumn, true);
      window.removeEventListener('focusin', handleTerminalPrefixFocus, true);
      if (captureMiddleClickPaste) {
        window.removeEventListener('paste', handleMiddleClickPaste, true);
      }
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('focus', handleWindowFocus);
      if (windowFocusFrame !== null) cancelAnimationFrame(windowFocusFrame);
      window.removeEventListener('keydown', handleKeyHoldDown, true);
      window.removeEventListener('keydown', handleSelectionToolbarKeyDownCapture, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      window.removeEventListener('keydown', handleTerminalShortcutCapture, true);
      window.removeEventListener('keydown', handleEscapeKeyDownCapture, true);
      window.removeEventListener('keydown', handleActivePrefixKeyDownCapture, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keydown', handleAbortEscapeKeyDown);
      window.removeEventListener('blur', handleBlur);
    };
  }, [currentSessionId, dispatcher, effectiveDirectory, handleAbortEscapeKeyDown, inputRedirect, resetAbortPriming, selectionToolbarDispatcher, sessionPhase]);
};
