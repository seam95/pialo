import { useKeybinds } from '@/hooks/useKeybind';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import {
  addProject,
  copyCurrentSessionId,
  openArchive,
  openNewWorktreeDialog,
  pinCurrentSession,
  reloadUi,
  showContextUsage,
} from '@/lib/paletteCommands';

export function usePaletteShortcuts(): void {
  const { t } = useI18n();
  useKeybinds({
    open_new_worktree_dialog: openNewWorktreeDialog,
    add_project: addProject,
    show_context_usage: showContextUsage,
    reload_ui: reloadUi,
    open_archive: openArchive,
    pin_current_session: pinCurrentSession(t),
    copy_current_session_id: copyCurrentSessionId(t),
    show_diagnostics: () => useUIStore.getState().setAboutDialogOpen(true),
  });
}
