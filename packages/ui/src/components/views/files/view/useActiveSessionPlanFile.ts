import React from 'react';
import type { PlanReviewSnapshot, PlanVersion, SessionPlanState } from '@pialo/contracts';

import { useEnsureGitRepoStatus } from '@/hooks/useEnsureGitRepoStatus';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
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
import { normalizePath, toComparablePath } from './fileViewPaths';
import type { useFileDocument } from './useFileDocument';
import type { useFileDraft, useFileSaving } from './useFileSaving';

export type PlanFileDisabledReasonKey =
  | 'files.plan.bar.reasonReviewRunning'
  | 'files.plan.bar.reasonBusy'
  | 'files.plan.bar.reasonUnsaved'
  | 'files.plan.bar.reasonInvalidFile'
  | 'files.plan.bar.reasonStalePreview';

export interface DerivePlanFileViewInput {
  runtimeKey: string;
  sessionId: string | null;
  planState: SessionPlanState | null;
  selectedFilePath: string | null;
  loadedFilePath: string | null;
  loadedFileSha256: string | null;
  fileLoading: boolean;
  fileError: string | null;
  isDirty: boolean;
  isSaving: boolean;
  isSessionBusy: boolean;
  hasPendingBlocking: boolean;
  sessionAborted: boolean;
  agentPlanModeEnabled: boolean;
  isGitRepo: boolean;
}

export interface PlanFileViewState {
  runtimeKey: string;
  sessionId: string | null;
  directory: string | null;
  planState: SessionPlanState | null;
  runningReview: PlanReviewSnapshot | null;
  isMatchedPlanFile: boolean;
  showPlanBar: boolean;
  showReviewDrawer: boolean;
  pluginDisabledOnlyStop: boolean;
  canStartReview: boolean;
  canExecute: boolean;
  disabledReasonKey: PlanFileDisabledReasonKey | null;
  showAbortedHint: boolean;
  isGitRepo: boolean;
  expectedVersion: PlanVersion | null;
  expectedLeafId: string | null;
}

const joinPlanPath = (directory: string, planPath: string): string => (
  `${directory.replace(/[\\/]+$/, '')}/${planPath.replace(/^[\\/]+/, '')}`
);

export const derivePlanFileViewState = (input: DerivePlanFileViewInput): PlanFileViewState => {
  const {
    runtimeKey,
    sessionId,
    planState,
    selectedFilePath,
    loadedFilePath,
    loadedFileSha256,
    fileLoading,
    fileError,
    isDirty,
    isSaving,
    isSessionBusy,
    hasPendingBlocking,
    sessionAborted,
    agentPlanModeEnabled,
    isGitRepo,
  } = input;

  const runningReview = planState?.review?.status === 'running' ? planState.review : null;
  const isOwnerActive = Boolean(
    sessionId
    && planState
    && (planState.status === 'planning' || runningReview !== null)
    && planState.planPath !== null,
  );
  const isMatchedPlanFile = Boolean(
    isOwnerActive
    && planState?.planPath
    && selectedFilePath
    && toComparablePath(normalizePath(selectedFilePath))
      === toComparablePath(normalizePath(joinPlanPath(planState.directory, planState.planPath))),
  );

  if (!isMatchedPlanFile || !planState || !sessionId || !planState.planPath) {
    return {
      runtimeKey,
      sessionId,
      directory: planState?.directory ?? null,
      planState,
      runningReview,
      isMatchedPlanFile: false,
      showPlanBar: false,
      showReviewDrawer: false,
      pluginDisabledOnlyStop: false,
      canStartReview: false,
      canExecute: false,
      disabledReasonKey: null,
      showAbortedHint: false,
      isGitRepo,
      expectedVersion: null,
      expectedLeafId: null,
    };
  }

  const pluginDisabledOnlyStop = !agentPlanModeEnabled;
  if (pluginDisabledOnlyStop && runningReview === null) {
    return {
      runtimeKey,
      sessionId,
      directory: planState.directory,
      planState,
      runningReview: null,
      isMatchedPlanFile: true,
      showPlanBar: false,
      showReviewDrawer: false,
      pluginDisabledOnlyStop: true,
      canStartReview: false,
      canExecute: false,
      disabledReasonKey: null,
      showAbortedHint: false,
      isGitRepo,
      expectedVersion: null,
      expectedLeafId: null,
    };
  }

  const isLoadingSelected = fileLoading || loadedFilePath !== selectedFilePath;
  const hasValidHash = Boolean(
    loadedFileSha256
    && planState.planHash
    && loadedFileSha256 === planState.planHash
    && planState.branchEntryId
    && planState.leafId,
  );

  let disabledReasonKey: PlanFileDisabledReasonKey | null = null;
  let canStartReview = false;
  let canExecute = false;

  if (!pluginDisabledOnlyStop) {
    if (runningReview !== null) {
      disabledReasonKey = 'files.plan.bar.reasonReviewRunning';
    } else if (isSessionBusy || hasPendingBlocking) {
      disabledReasonKey = 'files.plan.bar.reasonBusy';
    } else if (isDirty || isSaving) {
      disabledReasonKey = 'files.plan.bar.reasonUnsaved';
    } else if (fileError !== null || planState.planError !== null) {
      disabledReasonKey = 'files.plan.bar.reasonInvalidFile';
    } else if (isLoadingSelected) {
      disabledReasonKey = null;
    } else if (!hasValidHash) {
      disabledReasonKey = 'files.plan.bar.reasonStalePreview';
    } else {
      canStartReview = true;
      canExecute = true;
    }
  }

  const expectedVersion: PlanVersion | null = (
    !isLoadingSelected
    && hasValidHash
    && planState.branchEntryId
    && loadedFileSha256
  )
    ? {
        branchEntryId: planState.branchEntryId,
        planPath: planState.planPath,
        planHash: loadedFileSha256,
      }
    : null;

  return {
    runtimeKey,
    sessionId,
    directory: planState.directory,
    planState,
    runningReview,
    isMatchedPlanFile: true,
    showPlanBar: true,
    showReviewDrawer: planState.review !== null && (!pluginDisabledOnlyStop || runningReview !== null),
    pluginDisabledOnlyStop,
    canStartReview,
    canExecute,
    disabledReasonKey,
    showAbortedHint: Boolean(sessionAborted && !isSessionBusy && runningReview === null),
    isGitRepo,
    expectedVersion,
    expectedLeafId: planState.leafId,
  };
};

export function useActiveSessionPlanFile({
  fileDocument,
  fileSaving,
  draft,
  root,
  selectedFilePath,
}: {
  fileDocument: Pick<ReturnType<typeof useFileDocument>, 'fileError' | 'fileLoading' | 'loadedFilePath' | 'loadedFileSha256'>;
  fileSaving: Pick<ReturnType<typeof useFileSaving>, 'isDirty'>;
  draft: Pick<ReturnType<typeof useFileDraft>, 'isSaving'>;
  root: string | null;
  selectedFilePath: string | null;
}): PlanFileViewState {
  const { git } = useRuntimeAPIs();
  const runtimeKey = getRuntimeKey();
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const sessionAborted = useSessionUIStore((state) => {
    if (!currentSessionId) return false;
    const flag = state.sessionAbortFlags?.get(currentSessionId);
    return Boolean(flag && !flag.acknowledged);
  });
  const agentPlanModeEnabled = useUIStore((state) => state.agentPlanModeEnabled);
  const planState = usePlanModeStore((state) => (
    currentSessionId ? state.byRuntime[runtimeKey]?.bySessionId[currentSessionId] ?? null : null
  ));

  const effectiveDir = planState?.directory ?? root ?? undefined;
  const sessionStatus = useSessionStatus(currentSessionId ?? '', effectiveDir);
  const pendingPermissions = useScopedBlockingPermissions(currentSessionId, effectiveDir);
  const pendingForms = useScopedBlockingForms(currentSessionId, effectiveDir);
  const pendingQuestions = usePendingPiQuestions(currentSessionId);

  const isSessionBusy = sessionStatus?.type === 'busy' || sessionStatus?.type === 'retry';
  const hasPendingBlocking = pendingPermissions.length > 0 || pendingForms.length > 0 || pendingQuestions.length > 0;

  const gitDirectory = planState?.directory ?? null;
  const isGitRepoRaw = useIsGitRepo(gitDirectory);

  const viewState = React.useMemo(() => derivePlanFileViewState({
    runtimeKey,
    sessionId: currentSessionId,
    planState,
    selectedFilePath,
    loadedFilePath: fileDocument.loadedFilePath,
    loadedFileSha256: fileDocument.loadedFileSha256,
    fileLoading: fileDocument.fileLoading,
    fileError: fileDocument.fileError,
    isDirty: fileSaving.isDirty,
    isSaving: draft.isSaving,
    isSessionBusy,
    hasPendingBlocking,
    sessionAborted,
    agentPlanModeEnabled,
    isGitRepo: isGitRepoRaw === true,
  }), [
    agentPlanModeEnabled,
    currentSessionId,
    draft.isSaving,
    fileDocument.fileError,
    fileDocument.fileLoading,
    fileDocument.loadedFilePath,
    fileDocument.loadedFileSha256,
    fileSaving.isDirty,
    hasPendingBlocking,
    isGitRepoRaw,
    isSessionBusy,
    planState,
    runtimeKey,
    selectedFilePath,
    sessionAborted,
  ]);

  useEnsureGitRepoStatus(viewState.isMatchedPlanFile, gitDirectory, isGitRepoRaw, git);

  return viewState;
}
