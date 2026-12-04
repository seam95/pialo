import { toast } from '@/components/ui';
import type { I18nKey, I18nParams } from '@/lib/i18n';

import { copyTextToClipboard } from '@/lib/clipboard';
import { sessionEvents } from '@/lib/sessionEvents';
import { isSessionPinned } from '@/lib/sessionPins';



import { toggleSessionPin } from '@/sync/session-pins';
import { useSessionUIStore } from '@/sync/session-ui-store';

import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';
import { useUIStore } from '@/stores/useUIStore';

type Translate = (key: I18nKey, params?: I18nParams) => string;

type PaletteCommand = () => boolean | void;

export const addProject: PaletteCommand = () => {
  sessionEvents.requestDirectoryDialog();
};

export const openNewWorktreeDialog: PaletteCommand = () => {
  useUIStore.getState().setNewWorktreeDialogOpen(true);
};

export const showContextUsage: PaletteCommand = () => {
  const directory = useDirectoryStore.getState().currentDirectory;
  if (!directory) return false;
  useUIStore.getState().openContextOverview(directory);
};

export const reloadUi: PaletteCommand = () => {
  window.location.reload();
};

export const openArchive: PaletteCommand = () => {
  const ui = useUIStore.getState();
  ui.setSessionSwitcherOpen(false);
  ui.setArchivePageOpen(true);
};

export const openUsageStats: PaletteCommand = () => {
  const ui = useUIStore.getState();
  ui.setSessionSwitcherOpen(false);
  ui.setUsageStatsPageOpen(true);
};

export const pinCurrentSession = (t: Translate): PaletteCommand => () => {
  const sessionId = useSessionUIStore.getState().currentSessionId;
  const directory = useDirectoryStore.getState().currentDirectory;
  if (!sessionId || !directory) return false;
  const failedKey = isSessionPinned(useSessionPinnedStore.getState().ids, directory, sessionId)
    ? 'sessions.sidebar.session.pin.unpinFailed'
    : 'sessions.sidebar.session.pin.pinFailed';
  void toggleSessionPin({ directory, sessionId }).catch(() => toast.error(t(failedKey)));
};

export const copyCurrentSessionId = (t: Translate): PaletteCommand => () => {
  const sessionId = useSessionUIStore.getState().currentSessionId;
  if (!sessionId) return false;
  void copyTextToClipboard(sessionId)
    .then((result) => {
      if (result.ok) {
        toast.success(t('sessions.sidebar.session.copyId.success'));
        return;
      }
      toast.error(t('sessions.sidebar.session.copyId.error'));
    })
    .catch(() => toast.error(t('sessions.sidebar.session.copyId.error')));
};
