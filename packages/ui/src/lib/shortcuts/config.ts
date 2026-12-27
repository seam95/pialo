import { UNASSIGNED_SHORTCUT, type ShortcutCombo } from './bindings';

type ShortcutCategory = 'session' | 'models' | 'panels' | 'navigation' | 'application' | 'desktop';

type ShortcutConfig = {
  id: string;
  defaultBinding: ShortcutCombo;
  prefixStyle?: true;
  singleChord?: true;
  nativeMenu?: 'all' | 'non-mac';
} & (
  | { customizable: false }
  | {
      customizable: true;
      settingsLabelKey: `settings.pialo.keyboardShortcuts.action.${string}.label`;
    }
);

const SHORTCUT_GROUPS = {
  session: [
    {
      id: 'add_selection_to_chat',
      defaultBinding: 'mod+l',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.add_selection_to_chat.label',
    },
    {
      id: 'focus_input',
      defaultBinding: 'mod+i',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.focus_input.label',
    },
    {
      id: 'search_prompt_history',
      defaultBinding: 'mod+arrowup',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.search_prompt_history.label',
    },
    {
      id: 'open_timeline_dialog',
      defaultBinding: 'mod+k t',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.open_timeline_dialog.label',
    },
    {
      id: 'new_chat',
      defaultBinding: 'mod+n',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.new_chat.label',
    },
    {
      id: 'switch_session_previous',
      defaultBinding: 'mod+alt+arrowleft',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.switch_session_previous.label',
    },
    {
      id: 'switch_session_next',
      defaultBinding: 'mod+alt+arrowright',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.switch_session_next.label',
    },
    {
      id: 'session_history_back',
      defaultBinding: 'mod+[',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.session_history_back.label',
    },
    {
      id: 'session_history_forward',
      defaultBinding: 'mod+]',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.session_history_forward.label',
    },
    {
      id: 'rename_current_session',
      defaultBinding: 'mod+k r',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.rename_current_session.label',
    },
    {
      id: 'archive_current_session',
      defaultBinding: 'mod+k backspace',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.archive_current_session.label',
    },
    {
      id: 'toggle_permission_auto_accept',
      defaultBinding: 'mod+k a',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_permission_auto_accept.label',
    },
    {
      id: 'toggle_plan_mode',
      defaultBinding: 'mod+alt+p',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_plan_mode.label',
    },
    {
      id: 'close_session_tab',
      defaultBinding: 'alt+w',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.close_session_tab.label',
    },
    {
      id: 'open_draft_project_picker',
      defaultBinding: 'mod+k p',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.open_draft_project_picker.label',
    },
    {
      id: 'open_draft_worktree_picker',
      defaultBinding: 'mod+k g',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.open_draft_worktree_picker.label',
    },
    {
      id: 'open_session_list',
      defaultBinding: 'mod+k l',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.open_session_list.label',
    },
    {
      id: 'new_chat_worktree',
      defaultBinding: 'mod+shift+n',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.new_chat_worktree.label',
    },
    {
      id: 'expand_input',
      defaultBinding: 'mod+shift+e',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.expand_input.label',
    },
    {
      id: 'toggle_dictation',
      defaultBinding: 'mod+alt+v',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_dictation.label',
    },
    {
      id: 'sessions_bulk_delete',
      defaultBinding: 'mod+backspace',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.sessions_bulk_delete.label',
    },
    {
      id: 'sessions_select_all',
      defaultBinding: 'mod+a',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.sessions_select_all.label',
    },
    {
      id: 'permission_allow_once',
      defaultBinding: 'alt+enter',
      singleChord: true,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.permission_allow_once.label',
    },
    {
      id: 'permission_allow_always',
      defaultBinding: 'alt+shift+enter',
      singleChord: true,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.permission_allow_always.label',
    },
    {
      id: 'permission_deny',
      defaultBinding: 'alt+backspace',
      singleChord: true,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.permission_deny.label',
    },
    { id: 'abort_run', defaultBinding: 'escape', customizable: false },
  ],
  models: [
    {
      id: 'open_model_selector',
      defaultBinding: 'mod+shift+m',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.open_model_selector.label',
    },
    {
      id: 'cycle_thinking_variant',
      defaultBinding: 'mod+shift+t',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.cycle_thinking_variant.label',
    },
    {
      id: 'cycle_favorite_model_forward',
      defaultBinding: 'ctrl+alt+]',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.cycle_favorite_model_forward.label',
    },
    {
      id: 'cycle_favorite_model_backward',
      defaultBinding: 'ctrl+alt+[',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.cycle_favorite_model_backward.label',
    },
  ],
  panels: [
    {
      id: 'toggle_terminal',
      defaultBinding: 'mod+j',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_terminal.label',
    },
    {
      id: 'toggle_context_panel_expanded',
      defaultBinding: 'mod+shift+f',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_context_panel_expanded.label',
    },
    {
      id: 'toggle_sidebar',
      defaultBinding: 'mod+b',
      singleChord: true,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_sidebar.label',
    },
    {
      id: 'toggle_work_status',
      defaultBinding: 'mod+alt+b',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_work_status.label',
    },
    {
      id: 'toggle_tools_panel',
      defaultBinding: 'mod+shift+b',
      singleChord: true,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_tools_panel.label',
    },
    {
      id: 'open_tools_home',
      defaultBinding: 'alt+t',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_tools_home.label',
    },
    {
      id: 'focus_tools_search',
      defaultBinding: 'mod+/',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.focus_tools_search.label',
    },
    {
      id: 'quick_open_file',
      defaultBinding: 'alt+p',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.quick_open_file.label',
    },
    {
      id: 'switch_panel_tab_previous',
      defaultBinding: 'alt+arrowleft',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.switch_panel_tab_previous.label',
    },
    {
      id: 'switch_panel_tab_next',
      defaultBinding: 'alt+arrowright',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.switch_panel_tab_next.label',
    },
    {
      id: 'restore_closed_panel_tab',
      defaultBinding: 'alt+shift+t',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.restore_closed_panel_tab.label',
    },
    {
      id: 'toggle_prompt_navigator',
      defaultBinding: 'mod+k n',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_prompt_navigator.label',
    },
    {
      id: 'switch_session_tab',
      defaultBinding: 'mod',
      prefixStyle: true,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.switch_session_tab.label',
    },
    {
      id: 'open_git_panel',
      defaultBinding: 'mod+shift+g',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_git_panel.label',
    },
    {
      id: 'toggle_services_menu',
      defaultBinding: 'mod+k i',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_services_menu.label',
    },
    {
      id: 'collapse_sessions_all',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.collapse_sessions_all.label',
    },
    {
      id: 'expand_sessions_all',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.expand_sessions_all.label',
    },
    {
      id: 'toggle_chats_section',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_chats_section.label',
    },
    {
      id: 'toggle_pinned_section',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_pinned_section.label',
    },
    {
      id: 'toggle_detailed_rows',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_detailed_rows.label',
    },
    {
      id: 'toggle_list_grouping',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_list_grouping.label',
    },
    {
      id: 'toggle_project_display',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_project_display.label',
    },
    {
      id: 'cycle_project_sort',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.cycle_project_sort.label',
    },
    {
      id: 'toggle_selection_mode',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.toggle_selection_mode.label',
    },
  ],
  navigation: [
    {
      id: 'save_file',
      defaultBinding: 'mod+s',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.save_file.label',
    },
    {
      id: 'find_in_file',
      defaultBinding: 'mod+f',
      singleChord: true,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.find_in_file.label',
    },
    {
      id: 'diff_next_file',
      defaultBinding: 'alt+arrowdown',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.diff_next_file.label',
    },
    {
      id: 'diff_previous_file',
      defaultBinding: 'alt+arrowup',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.diff_previous_file.label',
    },
    {
      id: 'previous_project',
      defaultBinding: 'ctrl+alt+arrowup',
      nativeMenu: 'non-mac',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.previous_project.label',
    },
    {
      id: 'next_project',
      defaultBinding: 'ctrl+alt+arrowdown',
      nativeMenu: 'non-mac',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.next_project.label',
    },
    {
      id: 'open_go_to_line',
      defaultBinding: 'alt+g',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_go_to_line.label',
    },
    {
      id: 'open_document_symbols',
      defaultBinding: 'mod+shift+o',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_document_symbols.label',
    },
  ],
  application: [
    {
      id: 'open_command_palette',
      defaultBinding: 'mod+p',
      customizable: true,
      settingsLabelKey:
        'settings.pialo.keyboardShortcuts.action.open_command_palette.label',
    },
    {
      id: 'open_settings',
      defaultBinding: 'mod+comma',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_settings.label',
    },
    {
      id: 'open_help',
      defaultBinding: 'mod+k h',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_help.label',
    },
    {
      id: 'open_project_actions',
      defaultBinding: 'mod+alt+r',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_project_actions.label',
    },
    {
      id: 'cycle_theme',
      defaultBinding: 'mod+k c',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.cycle_theme.label',
    },
    {
      id: 'open_archive',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_archive.label',
    },
    {
      id: 'show_context_usage',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.show_context_usage.label',
    },
    {
      id: 'show_host_status',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.show_host_status.label',
    },
    {
      id: 'open_new_worktree_dialog',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.open_new_worktree_dialog.label',
    },
    {
      id: 'add_project',
      defaultBinding: 'mod+k o',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.add_project.label',
    },
    {
      id: 'reload_ui',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.reload_ui.label',
    },
    {
      id: 'restart_host',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.restart_host.label',
    },
    {
      id: 'pin_current_session',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.pin_current_session.label',
    },
    {
      id: 'copy_current_session_id',
      defaultBinding: UNASSIGNED_SHORTCUT,
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.copy_current_session_id.label',
    },
    {
      id: 'new_window',
      defaultBinding: 'mod+shift+alt+n',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.new_window.label',
    },
    {
      id: 'show_diagnostics',
      defaultBinding: 'mod+shift+l',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.show_diagnostics.label',
    },
    {
      id: 'toggle_developer_tools',
      defaultBinding: 'mod+alt+i',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_developer_tools.label',
    },
    {
      id: 'toggle_memory_debug',
      defaultBinding: 'mod+shift+d',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.toggle_memory_debug.label',
    },
    {
      id: 'zoom_in',
      defaultBinding: 'mod+=',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.zoom_in.label',
    },
    {
      id: 'zoom_out',
      defaultBinding: 'mod+minus',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.zoom_out.label',
    },
    {
      id: 'zoom_reset',
      defaultBinding: 'mod+0',
      nativeMenu: 'all',
      customizable: true,
      settingsLabelKey: 'settings.pialo.keyboardShortcuts.action.zoom_reset.label',
    },
  ],
  desktop: [],
} as const satisfies Record<ShortcutCategory, readonly ShortcutConfig[]>;

export const SHORTCUT_SCHEMA = [
  ...SHORTCUT_GROUPS.session.map((shortcut) => ({
    ...shortcut,
    category: 'session' as const,
  })),
  ...SHORTCUT_GROUPS.models.map((shortcut) => ({
    ...shortcut,
    category: 'models' as const,
  })),
  ...SHORTCUT_GROUPS.panels.map((shortcut) => ({
    ...shortcut,
    category: 'panels' as const,
  })),
  ...SHORTCUT_GROUPS.navigation.map((shortcut) => ({
    ...shortcut,
    category: 'navigation' as const,
  })),
  ...SHORTCUT_GROUPS.application.map((shortcut) => ({
    ...shortcut,
    category: 'application' as const,
  })),
] as const;
