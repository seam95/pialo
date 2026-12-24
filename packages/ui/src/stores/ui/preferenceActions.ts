import { normalizeLargeTextPasteBehavior, normalizeFileEditorKeymap } from './preferences';
import type { UIStoreSlice } from './types';

export const createPreferenceActions: UIStoreSlice<
  | 'setTerminalShell'
  | 'setTerminalLoginShells'
  | 'setTerminalCloseOnExit'
  | 'setTerminalOpenOnProjectAction'
  | 'setShowReasoningTraces'
  | 'setExpandReasoningWhileStreaming'
  | 'setActivityRenderMode'
  | 'setAutoDeleteEnabled'
  | 'setAutoSaveEnabled'
  | 'setFileEditorWrapLines'
  | 'setAutoDeleteAfterDays'
  | 'setAutoDeleteLastRunAt'
  | 'setMessageLimit'
  | 'setDiffLayoutPreference'
  | 'setDiffLayoutForAllFiles'
  | 'setDiffFileLayout'
  | 'setDiffFileListMode'
  | 'setDiffFileTreeWidth'
  | 'setDiffWrapLines'
  | 'setDiffHideWhitespace'
  | 'setGitChangesViewMode'
  | 'setToolJsonViewMode'
  | 'setInputBarOffset'
  | 'setMobileKeyboardMode'
  | 'setSessionTabsEnabled'
  | 'setMobileKeepScreenAwake'
  | 'setQuestionsInChat'
  | 'setInputSpellcheckEnabled'
  | 'setLargeTextPasteBehavior'
  | 'setEnterToSend'
  | 'setEnterToSendConfigured'
  | 'setMobileReturnKeySends'
  | 'setChatWidth'
  | 'setCopyMessagesAsPlainText'
  | 'setStickyUserHeader'
  | 'setSelectionQuickReplies'
  | 'setAttachmentSaveMode'
  | 'setShortcutOverride'
  | 'clearShortcutOverride'
  | 'resetAllShortcutOverrides'
  | 'setFileEditorKeymap'
  | 'setFileEditorVimMappings'
> = (set) => ({
  setTerminalShell: (shell) => {
    set({ terminalShell: shell });
  },

  setTerminalLoginShells: (shells) => {
    set({ terminalLoginShells: [...new Set(shells)] });
  },

  setTerminalCloseOnExit: (value) => {
    set({ terminalCloseOnExit: value });
  },

  setTerminalOpenOnProjectAction: (value) => {
    set({ terminalOpenOnProjectAction: value });
  },
  setShowReasoningTraces: (value) => {
    set({ showReasoningTraces: value });
  },
  setExpandReasoningWhileStreaming: (value) => {
    set({ expandReasoningWhileStreaming: value });
  },

  setActivityRenderMode: (value) => {
    set({ activityRenderMode: value });
  },

  setAutoDeleteEnabled: (value) => {
    set({ autoDeleteEnabled: value });
  },

  setAutoSaveEnabled: (value) => {
    set({ autoSaveEnabled: value });
  },

  setFileEditorWrapLines: (value) => {
    set({ fileEditorWrapLines: value });
  },

  setAutoDeleteAfterDays: (days) => {
    const clampedDays = Math.max(1, Math.min(365, days));
    set({ autoDeleteAfterDays: clampedDays });
  },

  setAutoDeleteLastRunAt: (timestamp) => {
    set({ autoDeleteLastRunAt: timestamp });
  },

  setMessageLimit: (value) => {
    const clamped = Math.max(10, Math.min(500, Math.round(value)));
    set({ messageLimit: clamped });
  },

  setDiffLayoutPreference: (mode) => {
    set({ diffLayoutPreference: mode });
  },

  setDiffLayoutForAllFiles: (mode) => {
    set({ diffLayoutPreference: mode, diffFileLayout: {} });
  },

  setDiffFileLayout: (filePath, mode) => {
    set((state) => ({
      diffFileLayout: {
        ...state.diffFileLayout,
        [filePath]: mode,
      },
    }));
  },

  setDiffFileListMode: (mode) => {
    set({ diffFileListMode: mode });
  },

  setDiffFileTreeWidth: (width) => {
    set({ diffFileTreeWidth: Math.round(width) });
  },

  setDiffWrapLines: (wrap) => {
    set({ diffWrapLines: wrap });
  },

  setDiffHideWhitespace: (hide) => {
    set({ diffHideWhitespace: hide });
  },

  setGitChangesViewMode: (mode) => {
    set({ gitChangesViewMode: mode });
  },

  setToolJsonViewMode: (mode) => {
    set({ toolJsonViewMode: mode });
  },

  setInputBarOffset: (offset) => {
    set({ inputBarOffset: offset });
  },

  setMobileKeyboardMode: (mode) => {
    set((state) => state.mobileKeyboardMode === mode ? state : { mobileKeyboardMode: mode });
  },

  setSessionTabsEnabled: (value) => {
    set({ sessionTabsEnabled: value });
  },

  setMobileKeepScreenAwake: (value) => {
    set({ mobileKeepScreenAwake: value });
  },

  setQuestionsInChat: (value) => {
    set({ questionsInChat: value });
  },

  setInputSpellcheckEnabled: (value) => {
    set({ inputSpellcheckEnabled: value });
  },

  setLargeTextPasteBehavior: (value) => {
    set({ largeTextPasteBehavior: normalizeLargeTextPasteBehavior(value) });
  },

  setEnterToSend: (value) => {
    set({ enterToSend: value });
  },

  setEnterToSendConfigured: (value) => {
    set({ enterToSendConfigured: value });
  },

  setMobileReturnKeySends: (value) => {
    set({ mobileReturnKeySends: value });
  },

  setChatWidth: (value) => {
    set({ chatWidth: value });
  },

  setCopyMessagesAsPlainText: (value) => {
    set({ copyMessagesAsPlainText: value });
  },

  setStickyUserHeader: (value) => {
    set({ stickyUserHeader: value });
  },

  setSelectionQuickReplies: (value) => {
    set({ selectionQuickReplies: value });
  },

  setAttachmentSaveMode: (value) => {
    set({ attachmentSaveMode: value });
  },

  setShortcutOverride: (actionId, combo) => {
    set((state) => ({
      shortcutOverrides: {
        ...state.shortcutOverrides,
        [actionId]: combo,
      },
    }));
  },

  clearShortcutOverride: (actionId) => {
    set((state) => {
      const rest = { ...state.shortcutOverrides };
      delete rest[actionId];
      return { shortcutOverrides: rest };
    });
  },

  resetAllShortcutOverrides: () => {
    set({ shortcutOverrides: {} });
  },

  setFileEditorKeymap: (value) => {
    set({ fileEditorKeymap: normalizeFileEditorKeymap(value) });
  },

  setFileEditorVimMappings: (value) => {
    set({ fileEditorVimMappings: value.slice(0, 10_000) });
  },

});
