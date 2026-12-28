import React from 'react';
import type { SessionPlanState } from '@pialo/contracts';

import { useEnsureGitRepoStatus } from '@/hooks/useEnsureGitRepoStatus';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useSessionPlanFile } from '@/hooks/useSessionPlanFile';
import { fileDraftKey, useFileDraftsStore } from '@/lib/fileDrafts';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useIsGitRepo } from '@/stores/useGitStore';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import {
  usePendingPiQuestions,
  useScopedBlockingForms,
  useScopedBlockingPermissions,
  useSessionStatus,
} from '@/sync/sync-context';
import {
  derivePlanFileViewState,
  type PlanFileViewState,
} from '@/components/views/files/view/useActiveSessionPlanFile';

export interface SessionPlanCardDocument {
  content: string | null;
  loading: boolean;
  error: string | null;
  loadedFilePath: string | null;
  loadedFileSha256: string | null;
  retry: () => void;
}

export interface SessionPlanCardState {
  visible: boolean;
  isSessionBusy: boolean;
  planPath: string | null;
  absolutePlanPath: string | null;
  targetDirectory: string | null;
  planRevision: number;
  planState: SessionPlanState | null;
  viewState: PlanFileViewState;
  document: SessionPlanCardDocument;
  isDirty: boolean;
}

const joinPlanPath = (directory: string, planPath: string): string => (
  `${directory.replace(/[\\/]+$/, '')}/${planPath.replace(/^[\\/]+/, '')}`
);

export const useSessionPlanCardState = (
  sessionId: string | null,
  directory: string | undefined,
  loadFailedMessage: string,
): SessionPlanCardState => {
  const { git } = useRuntimeAPIs();
  const runtimeKey = getRuntimeKey();
  const agentPlanModeEnabled = useUIStore((state) => state.agentPlanModeEnabled);
  const planState = usePlanModeStore((state) => (
    sessionId ? state.byRuntime[runtimeKey]?.bySessionId[sessionId] ?? null : null
  ));
  const sessionAborted = useSessionUIStore((state) => {
    if (!sessionId) return false;
    const flag = state.sessionAbortFlags?.get(sessionId);
    return Boolean(flag && !flag.acknowledged);
  });

  const runningReview = planState?.review?.status === 'running' ? planState.review : null;
  const planPath = planState?.planPath ?? null;
  const targetDirectory = planState?.directory ?? directory ?? null;
  const pluginDisabledHidden = !agentPlanModeEnabled && runningReview === null;
  const hasBoundPlan = Boolean(
    sessionId
    && planState
    && planPath
    && targetDirectory
    && (planState.status === 'planning' || runningReview !== null)
    && !pluginDisabledHidden,
  );

  const effectiveDir = planState?.directory ?? directory;
  const sessionStatus = useSessionStatus(sessionId ?? '', effectiveDir);
  const pendingPermissions = useScopedBlockingPermissions(sessionId, effectiveDir);
  const pendingForms = useScopedBlockingForms(sessionId, effectiveDir);
  const pendingQuestions = usePendingPiQuestions(sessionId);

  const isSessionBusy = sessionStatus?.type === 'busy' || sessionStatus?.type === 'retry';
  const hasPendingBlocking = pendingPermissions.length > 0 || pendingForms.length > 0 || pendingQuestions.length > 0;

  const absolutePlanPath = hasBoundPlan && targetDirectory && planPath
    ? joinPlanPath(targetDirectory, planPath)
    : null;
  const scopeKey = hasBoundPlan && sessionId && absolutePlanPath
    ? `${runtimeKey}\u0000${sessionId}\u0000${absolutePlanPath}`
    : '';

  const [settledScopeKey, setSettledScopeKey] = React.useState('');
  if (hasBoundPlan && !isSessionBusy && scopeKey && settledScopeKey !== scopeKey) {
    setSettledScopeKey(scopeKey);
  }
  const hasSettledPlan = Boolean(scopeKey && (settledScopeKey === scopeKey || !isSessionBusy));
  const visible = hasBoundPlan && (hasSettledPlan || runningReview !== null);

  const draftStorageKey = absolutePlanPath ? fileDraftKey(absolutePlanPath) : null;
  const isDirty = useFileDraftsStore((state) => (
    draftStorageKey !== null ? Boolean(state.drafts[draftStorageKey]) : false
  ));

  const { snapshot: currentSnapshot, retry } = useSessionPlanFile({
    visible,
    pauseRefresh: isSessionBusy && runningReview === null,
    runtimeKey,
    sessionId,
    targetDirectory,
    absolutePlanPath,
    scopeKey,
    planHash: planState?.planHash ?? null,
    planRevision: planState?.planRevision ?? 0,
    isDirty,
    loadFailedMessage,
  });

  const gitDirectory = visible ? targetDirectory : null;
  const isGitRepoRaw = useIsGitRepo(gitDirectory);
  useEnsureGitRepoStatus(visible, gitDirectory, isGitRepoRaw, git);

  const viewState = React.useMemo(() => derivePlanFileViewState({
    runtimeKey,
    sessionId,
    planState,
    selectedFilePath: absolutePlanPath,
    loadedFilePath: currentSnapshot && !currentSnapshot.loading && currentSnapshot.error === null
      ? currentSnapshot.absolutePath
      : null,
    loadedFileSha256: currentSnapshot?.sha256 ?? null,
    fileLoading: visible ? (currentSnapshot === null || currentSnapshot.loading) : false,
    fileError: currentSnapshot?.error ?? null,
    isDirty,
    isSaving: false,
    isSessionBusy,
    hasPendingBlocking,
    sessionAborted,
    agentPlanModeEnabled,
    isGitRepo: isGitRepoRaw === true,
  }), [
    absolutePlanPath,
    agentPlanModeEnabled,
    currentSnapshot,
    hasPendingBlocking,
    isDirty,
    isGitRepoRaw,
    isSessionBusy,
    planState,
    runtimeKey,
    sessionAborted,
    sessionId,
    visible,
  ]);

  return {
    visible,
    isSessionBusy,
    planPath,
    absolutePlanPath,
    targetDirectory,
    planRevision: planState?.planRevision ?? 0,
    planState,
    viewState,
    document: {
      content: currentSnapshot?.content ?? null,
      loading: visible && (currentSnapshot === null || currentSnapshot.loading),
      error: currentSnapshot?.error ?? null,
      loadedFilePath: currentSnapshot?.absolutePath ?? null,
      loadedFileSha256: currentSnapshot?.sha256 ?? null,
      retry,
    },
    isDirty,
  };
};
