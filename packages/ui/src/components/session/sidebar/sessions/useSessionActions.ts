import React from 'react';
import type { Session } from '@/lib/pi/model';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { streamPerfMark } from '@/stores/utils/streamDebug';
import { useSessionUIStore } from '@/sync/session-ui-store';
import {
  collectSessionSubtreeIds,
  confirmDeletionFlow,
  openDeletionFlow,
  runSessionSubtreeAction,
  type DeletionFlow,
  type DeletionFlowState,
  type SubsessionPolicy,
} from './sessionSubtreeActions';
import { describeSessionActionError } from './sessionActionError';

type DeleteSessionSource = {
  archivedBucket?: boolean;
  hardDelete?: boolean;
  skipConfirm?: boolean;
};

export type DeleteSessionConfirmState = {
  session: Session;
  descendantIds: string[];
  archivedBucket: boolean;
  subsessionPolicy?: SubsessionPolicy;
  flow: DeletionFlow;
} | null;

type Args = {
  mobileVariant: boolean;
  allowReselect: boolean;
  onSessionSelected?: (sessionId: string) => void;
  descendantIds: readonly string[];
  setDeleteSessionConfirm: (value: DeleteSessionConfirmState) => void;
  deleteSessionConfirm: DeleteSessionConfirmState;
  setEditingId: (id: string | null) => void;
  setEditingRowKey: (key: string | null) => void;
  editingSessionId: string;
  editingOccurrenceKey: string;
  setEditTitle: (value: string) => void;
  editingId: string | null;
  editTitle: string;
};

const IDLE_FLOW: DeletionFlowState = { phase: 'idle' };
const readIdleFlow = (): DeletionFlowState => IDLE_FLOW;
const subscribeIdleFlow = (): (() => void) => () => undefined;

export const useDeletionScope = (flow: DeletionFlow | null) => {
  const state = React.useSyncExternalStore(flow?.subscribe ?? subscribeIdleFlow, flow?.read ?? readIdleFlow, flow?.read ?? readIdleFlow);
  const known = state.phase === 'ready' || state.phase === 'deleting';
  const subsessions = known
    ? state.preview.sessions.filter((session) => !state.roots.some((root) => root.sessionId === session.sessionId))
    : [];
  return { state, subsessions, known, ready: state.phase === 'ready' };
};

export const useOpenDeletionFlow = (sessionIds: readonly string[] | null): DeletionFlow | null => {
  const [flow, setFlow] = React.useState<DeletionFlow | null>(null);
  const key = sessionIds === null ? null : [...sessionIds].sort().join('\n');
  React.useEffect(() => {
    if (key === null) {
      setFlow(null);
      return;
    }
    const opened = openDeletionFlow(key.split('\n'));
    setFlow(opened);
    return () => { opened.close(); };
  }, [key]);
  return flow;
};

export const useSessionActions = (args: Args) => {
  const { t } = useI18n();
  const editingIdRef = React.useRef(args.editingId);
  const editTitleRef = React.useRef(args.editTitle);
  const editingTitleRef = React.useRef('');
  const deleteSessionConfirmRef = React.useRef(args.deleteSessionConfirm);
  editingIdRef.current = args.editingId;
  editTitleRef.current = args.editTitle;
  deleteSessionConfirmRef.current = args.deleteSessionConfirm;

  const setSessionSwitcherOpen = useUIStore((state) => state.setSessionSwitcherOpen);
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const updateSessionTitle = useSessionUIStore((state) => state.updateSessionTitle);
  const deleteSession = useSessionUIStore((state) => state.deleteSession);
  const deleteSessions = useSessionUIStore((state) => state.deleteSessions);
  const archiveSession = useSessionUIStore((state) => state.archiveSession);
  const archiveSessions = useSessionUIStore((state) => state.archiveSessions);
  const unarchiveSession = useSessionUIStore((state) => state.unarchiveSession);

  const {
    mobileVariant,
    allowReselect,
    onSessionSelected,
    descendantIds,
    setDeleteSessionConfirm,
    setEditingId,
    setEditingRowKey,
    editingSessionId,
    editingOccurrenceKey,
    setEditTitle,
  } = args;

  const handleSessionSelect = React.useCallback(
    (sessionId: string, sessionDirectory?: string | null) => {
      streamPerfMark('navigation.session_select');
      useUIStore.getState().closeMainSurfaces();
      if (mobileVariant) {
        setSessionSwitcherOpen(false);
      }

      if (sessionId === useSessionUIStore.getState().currentSessionId) {
        if (allowReselect) {
          onSessionSelected?.(sessionId);
        }
        return;
      }
      streamPerfMark('navigation.session_state_set');
      setCurrentSession(sessionId, sessionDirectory ?? null);
      onSessionSelected?.(sessionId);
    },
    [allowReselect, mobileVariant, onSessionSelected, setCurrentSession, setSessionSwitcherOpen],
  );

  const handleSessionDoubleClick = React.useCallback((sessionId: string, sessionTitle: string) => {
    editingTitleRef.current = sessionTitle;
    setEditingId(sessionId);
    setEditingRowKey(editingOccurrenceKey);
    setEditTitle(sessionTitle);
  }, [editingOccurrenceKey, setEditTitle, setEditingId, setEditingRowKey]);

  const handleSaveEdit = React.useCallback(async (titleOverride?: string) => {
    const editingId = editingIdRef.current;
    if (!editingId) return;
    const trimmed = (titleOverride ?? editTitleRef.current).trim();
    if (trimmed && trimmed !== editingTitleRef.current.trim()) {
      try {
        await updateSessionTitle(editingSessionId, trimmed);
      } catch (error) {
        console.error('[session-actions] rename failed', error);
        toast.error(t('sessions.sidebar.session.rename.error', {
          detail: describeSessionActionError(error instanceof Error ? error : new Error(String(error)), t),
        }));
      }
    }
    editingTitleRef.current = '';
    setEditingId(null);
    setEditingRowKey(null);
    setEditTitle('');
  }, [editingSessionId, setEditTitle, setEditingId, setEditingRowKey, t, updateSessionTitle]);

  const handleCancelEdit = React.useCallback(() => {
    editingTitleRef.current = '';
    setEditingId(null);
    setEditingRowKey(null);
    setEditTitle('');
  }, [setEditTitle, setEditingId, setEditingRowKey]);

  const openDeleteConfirm = React.useCallback(
    (session: Session, effectiveDescendantIds: readonly string[], archivedBucket: boolean) => {
      setDeleteSessionConfirm({
        session,
        descendantIds: [...effectiveDescendantIds],
        archivedBucket,
        subsessionPolicy: archivedBucket ? 'detach' : 'cascade',
        flow: openDeletionFlow([session.id]),
      });
    },
    [setDeleteSessionConfirm],
  );

  const executeDeleteSession = React.useCallback(
    async (
      session: Session,
      source?: DeleteSessionSource,
      precomputed?: { descendantIds: string[] },
      subsessionPolicy?: SubsessionPolicy,
    ) => {
      const shouldHardDelete = source?.archivedBucket === true || source?.hardDelete === true;
      const effectiveDescendantIds = precomputed?.descendantIds
        ?? descendantIds;
      await runSessionSubtreeAction(
        shouldHardDelete ? 'delete' : 'archive',
        session,
        effectiveDescendantIds,
        { archiveSession, archiveSessions, deleteSession, deleteSessions },
        t,
        shouldHardDelete
          ? { onConfirmationRequired: () => openDeleteConfirm(session, effectiveDescendantIds, true) }
          : subsessionPolicy === undefined ? undefined : { subsessionPolicy },
      );
    },
    [archiveSession, archiveSessions, deleteSession, deleteSessions, descendantIds, openDeleteConfirm, t],
  );

  const handleDeleteSession = React.useCallback(
    (session: Session, source?: DeleteSessionSource) => {
      const shouldHardDelete = source?.archivedBucket === true || source?.hardDelete === true;
      const effectiveDescendantIds = collectSessionSubtreeIds(session.id, descendantIds, shouldHardDelete);
      if (shouldHardDelete) {
        const requiresConfirmation = effectiveDescendantIds.length > 0 || source?.skipConfirm !== true;
        if (requiresConfirmation) {
          openDeleteConfirm(session, effectiveDescendantIds, true);
          return;
        }
        void executeDeleteSession(session, source, { descendantIds: effectiveDescendantIds });
        return;
      }
      if (effectiveDescendantIds.length > 0) {
        openDeleteConfirm(session, effectiveDescendantIds, false);
        return;
      }
      void executeDeleteSession(session, source, { descendantIds: effectiveDescendantIds });
    },
    [descendantIds, executeDeleteSession, openDeleteConfirm],
  );

  const confirmDeleteSession = React.useCallback(async () => {
    const deleteSessionConfirm = deleteSessionConfirmRef.current;
    if (!deleteSessionConfirm) return;
    const { session, archivedBucket, descendantIds, flow } = deleteSessionConfirm;
    const subsessionPolicy = deleteSessionConfirm.subsessionPolicy ?? (archivedBucket ? 'detach' : 'cascade');
    if (!archivedBucket) {
      setDeleteSessionConfirm(null);
      await executeDeleteSession(session, { archivedBucket: false }, { descendantIds }, subsessionPolicy);
      return;
    }
    const outcome = await confirmDeletionFlow(flow, t, subsessionPolicy === 'cascade' ? 'delete' : 'detach');
    if (outcome.kind === 'changed') return;
    setDeleteSessionConfirm(null);
  }, [executeDeleteSession, setDeleteSessionConfirm, t]);

  const handleRestoreSession = React.useCallback(
    async (session: Session) => {
      const success = await unarchiveSession(session.id);
      if (success) {
        toast.success(t('sessions.sidebar.session.restore.success'));
      } else {
        toast.error(t('sessions.sidebar.session.restore.error'));
      }
    },
    [t, unarchiveSession],
  );

  return React.useMemo(() => ({
    handleSessionSelect,
    handleSessionDoubleClick,
    handleSaveEdit,
    handleCancelEdit,
    handleDeleteSession,
    handleRestoreSession,
    confirmDeleteSession,
  }), [handleCancelEdit, handleDeleteSession,
    handleRestoreSession, handleSaveEdit, handleSessionDoubleClick, handleSessionSelect,
    confirmDeleteSession]);
};
