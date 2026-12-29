import React from 'react';
import { toast } from '@/components/ui';
import { SessionActionsMenuItems } from '@/components/session/sidebar/sessions/SessionActionsMenuItems';
import type { SessionMenuSlots } from '@/components/session/sidebar/sessions/sessionMenuSlots';
import { resolveSessionMenuPlacement } from '@/components/session/sidebar/sessions/sessionMenuPlacement';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import { normalizePath } from '@/lib/pathNormalization';
import { isSessionPinnedInMetadata } from '@/lib/sessionPins';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useGlobalSyncStore } from '@/sync/global-sync-store';
import { isRestorableOnItsOwn } from '@/sync/session-restore-rule';
import { useSessionUIStore } from '@/sync/session-ui-store';

type HeaderSessionActionsMenuItemsProps = {
  sessionId: string;
  open: boolean;
  slots: SessionMenuSlots;
  variant?: 'full' | 'tab-more';
  onRename: () => void;
  onExport: (session: Session, directory: string | null) => void;
  onArchive: () => void;
  onDelete: () => void;
};

export function HeaderSessionActionsMenuItems({
  sessionId,
  open,
  slots,
  variant = 'full',
  onRename,
  onExport,
  onArchive,
  onDelete,
}: HeaderSessionActionsMenuItemsProps): React.ReactNode {
  const { t } = useI18n();
  const session = useGlobalSessionsStore((state) => state.entityById.get(sessionId));
  const restorable = useGlobalSessionsStore((state) => {
    const entry = state.entityById.get(sessionId);
    return !entry || isRestorableOnItsOwn(entry, state.entityById);
  });
  const activeSessions = useGlobalSessionsStore((state) => state.activeSessions);
  const unarchiveSession = useSessionUIStore((state) => state.unarchiveSession);
  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const worktreeMetadata = useSessionUIStore((state) => state.worktreeMetadata);
  const projects = useProjectsStore((state) => state.projects);
  const authoritativeProjects = useGlobalSyncStore((state) => state.projects);

  const placement = React.useMemo(() => (session ? resolveSessionMenuPlacement(session, {
    projects,
    availableWorktreesByProject,
    authoritativeProjects,
    activeSessions,
    resolveLegacyScope: (entry) => normalizePath(worktreeMetadata.get(entry.id)?.projectDirectory ?? entry.directory ?? null),
    lookup: (id) => useGlobalSessionsStore.getState().entityById.get(id),
  }) : null), [activeSessions, authoritativeProjects, availableWorktreesByProject, projects, session, worktreeMetadata]);

  if (!session || !placement) return null;

  const archived = Boolean(session.time?.archived);
  const directory = normalizePath(session.directory ?? null);

  const restore = async () => {
    const success = await unarchiveSession(session.id);
    if (success) toast.success(t('sessions.sidebar.session.restore.success'));
    else toast.error(t('sessions.sidebar.session.restore.error'));
  };

  return (
    <SessionActionsMenuItems
      session={session}
      directory={directory}
      open={open}
      slots={slots}
      variant={variant}
      archived={archived}
      pinned={isSessionPinnedInMetadata(session)}
      work={null}
      folders={placement.folderOwnerKey ? { ownerKey: placement.folderOwnerKey, projectId: placement.projectId } : null}
      onRename={onRename}
      onExport={() => onExport(session, directory)}
      onArchive={onArchive}
      onRestore={archived && restorable ? () => { void restore(); } : null}
      onDelete={onDelete}
    />
  );
}
