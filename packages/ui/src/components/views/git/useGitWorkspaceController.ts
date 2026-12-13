import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { GitIdentityProfile, CommitFileEntry, GitStatus, GitStatusFile } from '@/lib/api/types';
import { useGitIdentitiesStore } from '@/stores/useGitIdentitiesStore';
import { copyTextToClipboard } from '@/lib/clipboard';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { normalizePath } from '@/lib/pathNormalization';
import {
  useGitStore,
  useGitBranches,
  useGitLog,
  useGitIdentity,
  useGitLoadingStatus,
  useGitLoadingLog,
} from '@/stores/useGitStore';
import { useBranchComparisonBase } from '@/hooks/useBranchComparisonBase';
import { useWorktreeBootstrapPending } from '@/hooks/useWorktreeBootstrapPending';
import { toast } from '@/components/ui';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useDetectedWorktreeMetadata } from '@/hooks/useDetectedWorktreeRoot';
import { useSessionWorktreeStore } from '@/sync/session-worktree-store';
import { getSessionWorktreeRepairActions, getMutationBlockingReasons } from '@/sync/session-worktree-contract';
import { useGitTransferActions } from './useGitTransferActions';
import { useGenerateCommitMessage } from './useGenerateCommitMessage';
import { runGitNetworkOperation } from '@/lib/boundGitNetworkOperation';
import { gitRequestErrorMessage } from './gitRequestErrorMessage';
import type { ChangesGroupConfig } from './ChangesPanel';
import type { OperationLogEntry } from './BranchIntegrationSection';
import {
  createRemoteBranchIntegrationTargets,
  resolveBranchIntegrationRef,
  type BranchIntegrationTarget,
} from './branchIntegration';
import { deriveBaseBranch } from './baseBranch';
import { isConflictedStatusFile } from './changeStatus';
import { createRetryStash, type RetryStash } from './retryStash';
import {
  createGitIndexMutationQueue,
  type GitIndexMutationDirection,
  type GitIndexMutationQueue,
} from './gitIndexMutationQueue';
import type { GitRemote } from '@/lib/gitApi';
import { getRootBranch } from '@/lib/worktrees/worktreeStatus';
import { findWorktreeHoldingDirectory } from '@/lib/worktrees/worktreePaths';
import { getGitWorktreeBootstrapStatus } from '@/lib/gitApi';
import { useI18n } from '@/lib/i18n';
import { useCommitCelebration } from './useCommitCelebration';
import {
  applyIdentityToRepository,
  identityApplicability,
  identityDisplayName,
  remoteTraits,
  type IdentityApplicability,
} from '@/lib/gitIdentity';
import { activeAuthor, offeredAuthors } from './gitAuthors';
import { mapWithConcurrency } from '@/lib/concurrency';

export type CommitAction = 'commit' | null;
export type BranchOperation = 'merge' | 'rebase' | null;
export type HistoryBranchDivider = {
  insertBeforeIndex: number;
  branchName: string;
  direction: 'up' | 'down';
} | null;

const GIT_RECONCILE_DELAY_MS = 15000;
const GIT_DIFF_PRIORITY_PREFETCH_LIMIT = 40;
const GIT_DIFF_PRIORITY_BASELINE_LIMIT = 20;
const REVERT_PATHS_CONCURRENCY = 2;
const GIT_VIEW_SNAPSHOTS_CAP = 20;

type GitViewSnapshot = {
  directory?: string;
  commitMessage: string;
  generatedHighlights: string[];
};

const gitViewSnapshots = new Map<string, GitViewSnapshot>();

const rememberSnapshot = (key: string, snapshot: GitViewSnapshot) => {
  gitViewSnapshots.delete(key);
  gitViewSnapshots.set(key, snapshot);
  if (gitViewSnapshots.size > GIT_VIEW_SNAPSHOTS_CAP) {
    const oldest = gitViewSnapshots.keys().next().value;
    if (oldest !== undefined) {
      gitViewSnapshots.delete(oldest);
    }
  }
};

export const isStagedGitStatusFile = (file: GitStatus['files'][number]): boolean => {
  const indexStatus = file.index?.trim();
  return Boolean(indexStatus && indexStatus !== '?');
};

export const isUnstagedGitStatusFile = (file: GitStatus['files'][number]): boolean => {
  const workingStatus = file.working_dir?.trim();
  const indexStatus = file.index?.trim();
  return Boolean(workingStatus || indexStatus === '?');
};

export interface UseGitWorkspaceControllerOptions {
  rootDirectory: string | undefined;
  gitDirectory: string | null;
  isGitRepo: boolean | null;
  status: GitStatus | null;
  active: boolean;
  onSelectChangeDiff: (path: string, staged: boolean) => void;
  onCommitted?: () => void;
}

export function useGitWorkspaceController({
  rootDirectory,
  gitDirectory,
  isGitRepo,
  status,
  active,
  onSelectChangeDiff,
  onCommitted,
}: UseGitWorkspaceControllerOptions) {
  const [opening, setOpening] = React.useState({ active, count: 0 });
  if (opening.active !== active) setOpening({ active, count: opening.count + (active ? 1 : 0) });

  const { t } = useI18n();
  const { git } = useRuntimeAPIs();
  const [worktreeBootstrapSnapshot, setWorktreeBootstrapSnapshot] = React.useState<{
    directory: string;
    status: 'pending' | 'ready' | 'failed' | null;
  } | null>(null);
  const [postBootstrapRefresh, setPostBootstrapRefresh] = React.useState<{
    directory: string;
    status: 'refreshing' | 'failed';
  } | null>(null);

  const currentSessionId = useSessionUIStore((s) => s.currentSessionId);
  const newSessionDraft = useSessionUIStore((s) => s.newSessionDraft);
  const setDraftBootstrapPendingDirectory = useSessionUIStore((s) => s.setDraftBootstrapPendingDirectory);
  const worktreeMap = useSessionUIStore((s) => s.worktreeMetadata);
  const availableWorktrees = useSessionUIStore((s) => s.availableWorktrees);
  const normalizedRootDirectory = normalizePath(rootDirectory);

  const inferredWorktreeMetadata = React.useMemo(() => {
    if (!normalizedRootDirectory) {
      return undefined;
    }

    return findWorktreeHoldingDirectory(availableWorktrees, normalizedRootDirectory)
      ?? findWorktreeHoldingDirectory(worktreeMap.values(), normalizedRootDirectory);
  }, [availableWorktrees, normalizedRootDirectory, worktreeMap]);

  const storeWorktreeMetadata = React.useMemo(() => {
    if (currentSessionId) {
      return worktreeMap.get(currentSessionId) ?? inferredWorktreeMetadata;
    }

    if (newSessionDraft?.open) {
      return inferredWorktreeMetadata;
    }

    return undefined;
  }, [currentSessionId, inferredWorktreeMetadata, newSessionDraft?.open, worktreeMap]);

  const { profiles, globalIdentity, defaultGitIdentityId, loadProfiles, loadGlobalIdentity, loadDefaultGitIdentityId } =
    useGitIdentitiesStore(useShallow((s) => ({
      profiles: s.profiles,
      globalIdentity: s.globalIdentity,
      defaultGitIdentityId: s.defaultGitIdentityId,
      loadProfiles: s.loadProfiles,
      loadGlobalIdentity: s.loadGlobalIdentity,
      loadDefaultGitIdentityId: s.loadDefaultGitIdentityId,
    })));

  const worktreeAttachment = useSessionWorktreeStore((s) =>
    currentSessionId ? s.getAttachment(currentSessionId) : undefined
  );
  const repairActions = worktreeAttachment ? getSessionWorktreeRepairActions(worktreeAttachment) : [];
  const authoritativeProjectRoot = worktreeAttachment && !worktreeAttachment.degraded && !worktreeAttachment.legacy
    ? worktreeAttachment.worktreeRoot ?? undefined
    : undefined;

  const worktreeMetadata = useDetectedWorktreeMetadata(rootDirectory, storeWorktreeMetadata, status?.current ?? undefined);
  const branches = useGitBranches(gitDirectory);
  const log = useGitLog(gitDirectory);
  const currentIdentity = useGitIdentity(gitDirectory);
  const isLoading = useGitLoadingStatus(gitDirectory);
  const isLogLoading = useGitLoadingLog(gitDirectory);

  const {
    ensureAll,
    fetchStatus,
    fetchBranches,
    fetchLog,
    setLogMaxCount,
    fetchIdentity,
    prefetchDiffs,
    moveStatusPathsOptimistically,
    restoreStatus,
    bumpIndexRevision,
    ensureNestedRepos,
  } = useGitStore(useShallow((state) => ({
    ensureAll: state.ensureAll,
    fetchStatus: state.fetchStatus,
    fetchBranches: state.fetchBranches,
    fetchLog: state.fetchLog,
    setLogMaxCount: state.setLogMaxCount,
    fetchIdentity: state.fetchIdentity,
    prefetchDiffs: state.prefetchDiffs,
    moveStatusPathsOptimistically: state.moveStatusPathsOptimistically,
    restoreStatus: state.restoreStatus,
    bumpIndexRevision: state.bumpIndexRevision,
    ensureNestedRepos: state.ensureNestedRepos,
  })));

  const [remoteList, setRemoteList] = React.useState<{ directory: string; remotes: GitRemote[] } | null>(null);
  const remotes = React.useMemo(
    () => (remoteList && remoteList.directory === gitDirectory ? remoteList.remotes : []),
    [gitDirectory, remoteList],
  );
  const trackedRemote = React.useMemo(() => {
    const tracking = status?.tracking ?? '';
    return remotes
      .filter((remote) => tracking.startsWith(`${remote.name}/`))
      .sort((a, b) => b.name.length - a.name.length)[0] ?? null;
  }, [remotes, status?.tracking]);
  const identityApplicabilityOf = React.useCallback((identity: GitIdentityProfile): IdentityApplicability => (
    trackedRemote ? identityApplicability(identity, remoteTraits(trackedRemote.fetchUrl)) : { applicable: true }
  ), [trackedRemote]);

  const gitReconcileTimeoutRef = React.useRef<number | null>(null);
  const gitMutationFlushTimeoutRef = React.useRef<number | null>(null);
  const flushQueuedGitMutationsRef = React.useRef<(() => void) | null>(null);
  const mountedRef = React.useRef(true);
  React.useEffect(() => () => { mountedRef.current = false; }, []);

  const clearScheduledGitReconcile = React.useCallback(() => {
    if (gitReconcileTimeoutRef.current === null) {
      return;
    }
    window.clearTimeout(gitReconcileTimeoutRef.current);
    gitReconcileTimeoutRef.current = null;
  }, []);

  const scheduleGitReconcile = React.useCallback((directory: string) => {
    clearScheduledGitReconcile();
    gitReconcileTimeoutRef.current = window.setTimeout(() => {
      gitReconcileTimeoutRef.current = null;
      if (normalizePath(directory) !== normalizePath(gitDirectory)) {
        return;
      }
      void fetchStatus(directory, git, { silent: true });
    }, GIT_RECONCILE_DELAY_MS);
  }, [clearScheduledGitReconcile, gitDirectory, fetchStatus, git]);

  React.useEffect(() => clearScheduledGitReconcile, [clearScheduledGitReconcile]);

  const clearScheduledGitMutationFlush = React.useCallback(() => {
    if (gitMutationFlushTimeoutRef.current === null) {
      return;
    }
    window.clearTimeout(gitMutationFlushTimeoutRef.current);
    gitMutationFlushTimeoutRef.current = null;
  }, []);

  const scheduleGitMutationFlush = React.useCallback(() => {
    if (gitMutationFlushTimeoutRef.current !== null) {
      return;
    }
    gitMutationFlushTimeoutRef.current = window.setTimeout(() => {
      gitMutationFlushTimeoutRef.current = null;
      flushQueuedGitMutationsRef.current?.();
    }, 0);
  }, []);

  const [movingChangePaths, setMovingChangePaths] = React.useState<Set<string>>(new Set());

  const runGitIndexMutation = React.useCallback(async (
    directory: string,
    direction: GitIndexMutationDirection,
    paths: string[],
  ) => {
    if (direction === 'stage') {
      if (git.stageGitFiles) {
        await git.stageGitFiles(directory, paths);
        return;
      }
      await Promise.all(paths.map((filePath) => git.stageGitFile(directory, filePath)));
      return;
    }

    if (git.unstageGitFiles) {
      await git.unstageGitFiles(directory, paths);
      return;
    }
    await Promise.all(paths.map((filePath) => git.unstageGitFile(directory, filePath)));
  }, [git]);

  const gitIndexMutationQueue = React.useMemo<GitIndexMutationQueue>(() => createGitIndexMutationQueue({
    runMutation: ({ directory, direction, paths }) => runGitIndexMutation(directory, direction, paths),
    onMutationComplete: ({ directory }) => {
      bumpIndexRevision(directory);
      scheduleGitReconcile(directory);
    },
    onMutationError: ({ directory, direction, rollback }, error) => {
      rollback?.();
      bumpIndexRevision(directory);
      scheduleGitReconcile(directory);
      const fallback = direction === 'stage'
        ? t('gitView.toast.stageFileFailed')
        : t('gitView.toast.unstageFileFailed');
      toast.error(error instanceof Error ? error.message : fallback);
    },
    onPathsComplete: (paths) => {
      setMovingChangePaths((previous) => {
        const updated = new Set(previous);
        paths.forEach((path) => updated.delete(path));
        return updated;
      });
    },
    scheduleFlush: scheduleGitMutationFlush,
  }), [bumpIndexRevision, runGitIndexMutation, scheduleGitMutationFlush, scheduleGitReconcile, t]);

  React.useEffect(() => {
    flushQueuedGitMutationsRef.current = gitIndexMutationQueue.flush;
    return () => {
      flushQueuedGitMutationsRef.current = null;
    };
  }, [gitIndexMutationQueue]);

  React.useEffect(() => () => gitIndexMutationQueue.clear(), [gitIndexMutationQueue]);
  React.useEffect(() => clearScheduledGitMutationFlush, [clearScheduledGitMutationFlush]);

  React.useEffect(() => {
    if (!active) return;
    if (!rootDirectory) {
      setWorktreeBootstrapSnapshot(null);
      return;
    }

    const bootstrapDirectory = normalizePath(rootDirectory) ?? rootDirectory;
    setWorktreeBootstrapSnapshot({ directory: bootstrapDirectory, status: null });

    let cancelled = false;
    let timeoutId: number | null = null;

    const poll = async () => {
      try {
        const next = await getGitWorktreeBootstrapStatus(rootDirectory);
        if (cancelled) return;
        setWorktreeBootstrapSnapshot({ directory: bootstrapDirectory, status: next.status });
        if (next.status === 'pending') {
          timeoutId = window.setTimeout(() => {
            void poll();
          }, 500);
        }
      } catch {
        if (!cancelled) {
          setWorktreeBootstrapSnapshot({ directory: bootstrapDirectory, status: null });
        }
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [active, rootDirectory]);

  const normalizedDraftBootstrapPendingDirectory = normalizePath(newSessionDraft?.bootstrapPendingDirectory ?? null);
  const isDraftBootstrapPendingForCurrentDirectory = Boolean(
    rootDirectory && normalizedDraftBootstrapPendingDirectory && normalizedDraftBootstrapPendingDirectory === normalizedRootDirectory
  );
  const sharedWorktreeBootstrapPending = useWorktreeBootstrapPending(rootDirectory ?? null);
  const observedWorktreeBootstrapStatus = worktreeBootstrapSnapshot?.directory === normalizedRootDirectory
    ? worktreeBootstrapSnapshot.status
    : null;
  const isPendingWorktreeSetup = Boolean(
    rootDirectory
      && (
        sharedWorktreeBootstrapPending
        || observedWorktreeBootstrapStatus === 'pending'
        || (isDraftBootstrapPendingForCurrentDirectory && newSessionDraft?.pendingWorktreeRequestId)
      )
  );
  const isPostBootstrapRefreshForCurrentDirectory = Boolean(
    normalizedRootDirectory
      && postBootstrapRefresh?.directory === normalizedRootDirectory
  );

  React.useEffect(() => {
    if (!normalizedRootDirectory) return;

    if (observedWorktreeBootstrapStatus === 'failed') {
      setDraftBootstrapPendingDirectory(null);
      setPostBootstrapRefresh((current) => (
        current?.directory === normalizedRootDirectory ? null : current
      ));
      return;
    }

    if (isPendingWorktreeSetup) {
      setPostBootstrapRefresh((current) => (
        current?.directory === normalizedRootDirectory && current.status === 'refreshing'
          ? current
          : { directory: normalizedRootDirectory, status: 'refreshing' }
      ));
      return;
    }

    if (
      postBootstrapRefresh?.directory !== normalizedRootDirectory
      || postBootstrapRefresh.status !== 'refreshing'
      || !gitDirectory
      || !git
    ) {
      return;
    }

    let cancelled = false;
    void fetchStatus(gitDirectory, git, {
      force: true,
      silent: true,
      throwOnError: true,
    }).then(() => {
      if (cancelled) return;
      setPostBootstrapRefresh((current) => (
        current?.directory === normalizedRootDirectory ? null : current
      ));
    }).catch(() => {
      if (cancelled) return;
      setPostBootstrapRefresh((current) => (
        current?.directory === normalizedRootDirectory
          ? { ...current, status: 'failed' }
          : current
      ));
    });

    return () => {
      cancelled = true;
    };
  }, [fetchStatus, git, gitDirectory, isPendingWorktreeSetup, normalizedRootDirectory, observedWorktreeBootstrapStatus, postBootstrapRefresh, setDraftBootstrapPendingDirectory]);

  const shouldHideGitState = isPendingWorktreeSetup || isPostBootstrapRefreshForCurrentDirectory;
  const postBootstrapRefreshFailed = isPostBootstrapRefreshForCurrentDirectory
    && postBootstrapRefresh?.status === 'failed';

  const retryPostBootstrapRefresh = React.useCallback(() => {
    if (!normalizedRootDirectory) return;
    setPostBootstrapRefresh({
      directory: normalizedRootDirectory,
      status: 'refreshing',
    });
  }, [normalizedRootDirectory]);

  const initialSnapshot = React.useMemo(() => {
    if (!gitDirectory) return null;
    return gitViewSnapshots.get(gitDirectory) ?? null;
  }, [gitDirectory]);

  const [rootBranchHint, setRootBranchHint] = React.useState<string | null>(null);

  React.useEffect(() => {
    const projectRoot = authoritativeProjectRoot || worktreeMetadata?.projectDirectory;
    if (!projectRoot) {
      setRootBranchHint(null);
      return;
    }

    let cancelled = false;
    void getRootBranch(projectRoot)
      .then((branch) => {
        if (cancelled) return;
        const normalized = branch.trim();
        setRootBranchHint(normalized && normalized !== 'HEAD' ? normalized : null);
      })
      .catch(() => {
        if (!cancelled) {
          setRootBranchHint(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authoritativeProjectRoot, worktreeMetadata?.projectDirectory]);

  const [commitMessage, setCommitMessage] = React.useState(initialSnapshot?.commitMessage ?? '');
  const [visibleChangePaths, setVisibleChangePaths] = React.useState<string[]>([]);
  const [isStashesDialogOpen, setIsStashesDialogOpen] = React.useState(false);
  const [commitAction, setCommitAction] = React.useState<CommitAction>(null);
  const [logMaxCountLocal, setLogMaxCountLocal] = React.useState<number>(25);
  const [isSettingIdentity, setIsSettingIdentity] = React.useState(false);
  const commitCelebration = useCommitCelebration();

  const autoAppliedDefaultRef = React.useRef<Map<string, string>>(new Map());
  const identityApplyCountRef = React.useRef(0);

  const beginIdentityApply = React.useCallback(() => {
    identityApplyCountRef.current += 1;
    if (mountedRef.current) {
      setIsSettingIdentity(true);
    }
  }, []);

  const endIdentityApply = React.useCallback(() => {
    identityApplyCountRef.current = Math.max(0, identityApplyCountRef.current - 1);
    if (mountedRef.current && identityApplyCountRef.current === 0) {
      setIsSettingIdentity(false);
    }
  }, []);

  const [revertingPaths, setRevertingPaths] = React.useState<Set<string>>(new Set());
  const [isRevertingAll, setIsRevertingAll] = React.useState(false);
  const [integrateRefreshKey, setIntegrateRefreshKey] = React.useState(0);
  const [generatedHighlights, setGeneratedHighlights] = React.useState<string[]>(
    initialSnapshot?.generatedHighlights ?? []
  );

  const hasPendingIndexMutation = movingChangePaths.size > 0 || gitIndexMutationQueue.size() > 0 || gitIndexMutationQueue.isRunning();
  const { isGenerating: isGeneratingMessage, generate: generateCommitMessage } = useGenerateCommitMessage({
    directory: gitDirectory,
    git,
    onGenerated: setCommitMessage,
  });

  const repoRootForIntegrate = authoritativeProjectRoot || worktreeMetadata?.projectDirectory || null;
  const sourceBranchForIntegrate = status?.current || null;
  const shouldShowIntegrateCommits = React.useMemo(() => {
    const tracking = status?.tracking;
    if (!tracking) return true;
    return tracking.startsWith('origin/');
  }, [status?.tracking]);

  const defaultTargetBranch = React.useMemo(() => {
    const fromMeta = worktreeMetadata?.createdFromBranch;
    const normalizedFromMeta = typeof fromMeta === 'string' ? fromMeta.trim() : '';
    const current = typeof status?.current === 'string' ? status.current.trim() : '';
    const normalizedRoot = typeof rootBranchHint === 'string' ? rootBranchHint.trim() : '';

    if (normalizedFromMeta) {
      const looksLikeCorruptedSelfTarget =
        normalizedFromMeta === current &&
        normalizedFromMeta.startsWith('host/') &&
        normalizedRoot.length > 0 &&
        normalizedRoot !== normalizedFromMeta;

      if (looksLikeCorruptedSelfTarget) {
        return normalizedRoot;
      }

      return normalizedFromMeta;
    }
    if (normalizedRoot) return normalizedRoot;
    if (current) return current;
    return 'HEAD';
  }, [worktreeMetadata?.createdFromBranch, status, rootBranchHint]);

  const clearGeneratedHighlights = React.useCallback(() => {
    setGeneratedHighlights([]);
  }, []);

  const [expandedCommitHashes, setExpandedCommitHashes] = React.useState<Set<string>>(new Set());
  const [commitFilesMap, setCommitFilesMap] = React.useState<Map<string, CommitFileEntry[]>>(new Map());
  const [loadingCommitHashes, setLoadingCommitHashes] = React.useState<Set<string>>(new Set());
  const commitFilesMapRef = React.useRef(commitFilesMap);
  const loadingCommitHashesRef = React.useRef(loadingCommitHashes);
  const [historyBranchDivider, setHistoryBranchDivider] = React.useState<HistoryBranchDivider>(null);
  const [gitLogDialogMode, setGitLogDialogMode] = React.useState<'history' | 'graph' | null>(null);

  const [isUpdateBranchDialogOpen, setIsUpdateBranchDialogOpen] = React.useState(false);
  const [isIntegrateCommitsDialogOpen, setIsIntegrateCommitsDialogOpen] = React.useState(false);
  const [branchOperation, setBranchOperation] = React.useState<BranchOperation>(null);
  const [operationLogs, setOperationLogs] = React.useState<OperationLogEntry[]>([]);
  const [conflictDialogOpen, setConflictDialogOpen] = React.useState(false);
  const [conflictFiles, setConflictFiles] = React.useState<string[]>([]);
  const [conflictOperation, setConflictOperation] = React.useState<'merge' | 'rebase'>('merge');

  const conflictStorageKey = React.useMemo(() => {
    if (!currentSessionId) return null;
    return `pialo.conflict:${currentSessionId}`;
  }, [currentSessionId]);

  const persistConflictState = React.useCallback((
    directory: string,
    files: string[],
    operation: 'merge' | 'rebase',
  ) => {
    if (!conflictStorageKey || typeof window === 'undefined') return;
    window.localStorage.setItem(conflictStorageKey, JSON.stringify({ directory, conflictFiles: files, operation }));
  }, [conflictStorageKey]);

  const clearConflictState = React.useCallback(() => {
    if (!conflictStorageKey || typeof window === 'undefined') return;
    window.localStorage.removeItem(conflictStorageKey);
  }, [conflictStorageKey]);

  const openConflictDialog = React.useCallback((files: string[], operation: 'merge' | 'rebase') => {
    setConflictFiles(files);
    setConflictOperation(operation);
    setConflictDialogOpen(true);
    if (gitDirectory) {
      persistConflictState(gitDirectory, files, operation);
    }
  }, [gitDirectory, persistConflictState]);

  React.useEffect(() => {
    if (!active || !conflictStorageKey || typeof window === 'undefined' || !gitDirectory) return;

    const raw = window.localStorage.getItem(conflictStorageKey);
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw) as {
        directory: string;
        conflictFiles: string[];
        operation: 'merge' | 'rebase';
      };

      if (parsed.directory !== gitDirectory) {
        window.localStorage.removeItem(conflictStorageKey);
        return;
      }

      setConflictFiles(parsed.conflictFiles ?? []);
      setConflictOperation(parsed.operation ?? 'merge');
      setConflictDialogOpen(true);
    } catch {
      window.localStorage.removeItem(conflictStorageKey);
    }
  }, [active, conflictStorageKey, gitDirectory]);

  const [stashDialogOpen, setStashDialogOpen] = React.useState(false);
  const [pendingDirtySwitchBranch, setPendingDirtySwitchBranch] = React.useState<string | null>(null);
  const [stashDialogOperation, setStashDialogOperation] = React.useState<'merge' | 'rebase'>('merge');
  const [stashDialogBranch, setStashDialogBranch] = React.useState('');
  const [stashDialogBranchLabel, setStashDialogBranchLabel] = React.useState('');

  const handleCopyCommitHash = React.useCallback((hash: string) => {
    void copyTextToClipboard(hash).then((result) => {
      if (result.ok) {
        toast.success(t('gitView.toast.commitHashCopied'));
        return;
      }
      toast.error(t('gitView.toast.copyFailed'));
    });
  }, [t]);

  const handleToggleCommit = React.useCallback((hash: string) => {
    setExpandedCommitHashes((prev) => {
      const next = new Set(prev);
      if (next.has(hash)) next.delete(hash);
      else next.add(hash);
      return next;
    });
  }, []);

  React.useEffect(() => {
    commitFilesMapRef.current = commitFilesMap;
  }, [commitFilesMap]);

  React.useEffect(() => {
    loadingCommitHashesRef.current = loadingCommitHashes;
  }, [loadingCommitHashes]);

  React.useEffect(() => {
    if (!gitDirectory || !git) return;

    const hashesToLoad = Array.from(expandedCommitHashes).filter(
      (hash) => !commitFilesMapRef.current.has(hash) && !loadingCommitHashesRef.current.has(hash)
    );

    if (hashesToLoad.length === 0) return;

    let cancelled = false;

    setLoadingCommitHashes((prev) => {
      const next = new Set(prev);
      for (const hash of hashesToLoad) next.add(hash);
      loadingCommitHashesRef.current = next;
      return next;
    });

    void Promise.all(
      hashesToLoad.map((hash) =>
        (git.getCommitFiles ? git.getCommitFiles(gitDirectory, hash) : Promise.resolve({ files: [] }))
          .then((response) => ({ hash, files: response.files }))
          .catch((error) => {
            console.error('Failed to fetch commit files:', error);
            return { hash, files: [] as CommitFileEntry[] };
          })
      )
    ).then((results) => {
      if (cancelled) return;
      setCommitFilesMap((prev) => {
        const next = new Map(prev);
        for (const { hash, files } of results) next.set(hash, files);
        commitFilesMapRef.current = next;
        return next;
      });
      setLoadingCommitHashes((prev) => {
        const next = new Set(prev);
        for (const { hash } of results) next.delete(hash);
        loadingCommitHashesRef.current = next;
        return next;
      });
    });

    return () => {
      cancelled = true;
      setLoadingCommitHashes((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const hash of hashesToLoad) {
          if (next.delete(hash)) changed = true;
        }
        if (!changed) return prev;
        loadingCommitHashesRef.current = next;
        return next;
      });
    };
  }, [expandedCommitHashes, gitDirectory, git]);

  const snapshotDirRef = React.useRef<string | null>(gitDirectory);

  React.useEffect(() => {
    snapshotDirRef.current = gitDirectory;
    setGitLogDialogMode(null);
    setIsStashesDialogOpen(false);
    setIsUpdateBranchDialogOpen(false);
    setIsIntegrateCommitsDialogOpen(false);
    setPendingDirtySwitchBranch(null);
    setStashDialogOpen(false);
    setConflictDialogOpen(false);
    setConflictFiles([]);
    setOperationLogs([]);
    setBranchOperation(null);
    if (!gitDirectory) return;
    const snapshot = gitViewSnapshots.get(gitDirectory) ?? null;
    setCommitMessage(snapshot?.commitMessage ?? '');
    setGeneratedHighlights(snapshot?.generatedHighlights ?? []);
  }, [gitDirectory]);

  React.useEffect(() => {
    if (!gitDirectory || snapshotDirRef.current !== gitDirectory) return;
    rememberSnapshot(gitDirectory, {
      directory: gitDirectory,
      commitMessage,
      generatedHighlights,
    });
  }, [commitMessage, gitDirectory, generatedHighlights]);

  React.useEffect(() => {
    if (!active) return;
    loadProfiles();
    loadGlobalIdentity();
    loadDefaultGitIdentityId();
  }, [active, loadProfiles, loadGlobalIdentity, loadDefaultGitIdentityId]);

  const refreshRemotes = React.useCallback(async () => {
    if (!gitDirectory || !git?.getRemotes || isGitRepo !== true) {
      setRemoteList(null);
      return;
    }
    const isCurrent = captureRuntimeInstance();
    try {
      const nextRemotes = await git.getRemotes(gitDirectory);
      if (mountedRef.current && isCurrent()) {
        setRemoteList({ directory: gitDirectory, remotes: nextRemotes });
      }
    } catch {
      if (mountedRef.current && isCurrent()) {
        setRemoteList({ directory: gitDirectory, remotes: [] });
      }
    }
  }, [gitDirectory, git, isGitRepo]);

  React.useEffect(() => {
    if (!active) return;
    void refreshRemotes();
  }, [active, refreshRemotes]);

  React.useEffect(() => {
    if (!active) return;
    if (rootDirectory && gitDirectory) {
      void ensureAll(gitDirectory, git);
    }
  }, [active, rootDirectory, gitDirectory, ensureAll, git]);

  const refreshStatusAndBranches = React.useCallback(
    async (showErrors = true) => {
      if (!gitDirectory) return;
      try {
        await Promise.all([
          fetchStatus(gitDirectory, git),
          fetchBranches(gitDirectory, git),
        ]);
      } catch (err) {
        if (showErrors) {
          toast.error(err instanceof Error ? err.message : t('gitView.toast.refreshRepositoryFailed'));
        }
      }
    },
    [gitDirectory, git, fetchStatus, fetchBranches, t]
  );

  const refreshLog = React.useCallback(async () => {
    if (!gitDirectory) return;
    await fetchLog(gitDirectory, git, logMaxCountLocal);
  }, [gitDirectory, git, fetchLog, logMaxCountLocal]);

  const refreshAfterGitAction = React.useCallback(async (onBackgroundSettled?: () => void, options?: { force?: boolean }) => {
    if (!gitDirectory) return;
    const background = Promise.allSettled([fetchBranches(gitDirectory, git), refreshLog()]);
    if (onBackgroundSettled) void background.then(onBackgroundSettled);
    await fetchStatus(gitDirectory, git, options?.force ? { force: true } : undefined).catch(() => undefined);
  }, [gitDirectory, git, fetchBranches, fetchStatus, refreshLog]);

  const refreshIdentity = React.useCallback(async () => {
    if (!gitDirectory) return;
    await fetchIdentity(gitDirectory, git);
  }, [gitDirectory, git, fetchIdentity]);

  React.useEffect(() => {
    if (!active || !gitDirectory || !git?.hasLocalIdentity || isGitRepo !== true) return;

    const defaultId = typeof defaultGitIdentityId === 'string' ? defaultGitIdentityId.trim() : '';
    if (!defaultId || defaultId === 'global') return;

    const runtimeKey = getRuntimeKey();
    const attemptKey = JSON.stringify([runtimeKey, gitDirectory]);
    if (autoAppliedDefaultRef.current.get(attemptKey) === defaultId) return;

    let cancelled = false;
    let started = false;

    const run = async () => {
      try {
        const hasLocal = await git.hasLocalIdentity?.(gitDirectory);
        if (cancelled || getRuntimeKey() !== runtimeKey) return;
        if (hasLocal === true) return;

        if (git.setGitIdentity) {
          beginIdentityApply();
          started = true;
          await git.setGitIdentity(gitDirectory, defaultId);
          if (cancelled || getRuntimeKey() !== runtimeKey) return;
          autoAppliedDefaultRef.current.set(attemptKey, defaultId);
        }
        await refreshIdentity();
      } catch (error) {
        if (!cancelled && getRuntimeKey() === runtimeKey) {
          console.warn('Failed to auto-apply default git identity:', error);
        }
      } finally {
        if (started) endIdentityApply();
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [active, beginIdentityApply, gitDirectory, defaultGitIdentityId, endIdentityApply, git, isGitRepo, refreshIdentity]);

  const changeEntries = React.useMemo<GitStatusFile[]>(() => {
    if (!status) return [];
    return [...(status.files ?? [])].sort((a, b) => a.path.localeCompare(b.path));
  }, [status]);

  const stagedChangeEntries = React.useMemo<GitStatusFile[]>(
    () => changeEntries.filter(isStagedGitStatusFile),
    [changeEntries],
  );

  const unstagedChangeEntries = React.useMemo<GitStatusFile[]>(
    () => changeEntries.filter(isUnstagedGitStatusFile),
    [changeEntries],
  );

  React.useEffect(() => {
    if (!active || !gitDirectory || changeEntries.length === 0) return;

    const orderedPaths: string[] = [];
    const seen = new Set<string>();
    const pushPath = (path: string) => {
      if (!path || seen.has(path)) return;
      seen.add(path);
      orderedPaths.push(path);
    };

    stagedChangeEntries.forEach((entry) => pushPath(entry.path));
    visibleChangePaths.forEach(pushPath);
    changeEntries.slice(0, GIT_DIFF_PRIORITY_BASELINE_LIMIT).forEach((entry) => pushPath(entry.path));

    if (orderedPaths.length === 0) return;

    const timeoutId = window.setTimeout(() => {
      void prefetchDiffs(gitDirectory, git, orderedPaths, { maxFiles: GIT_DIFF_PRIORITY_PREFETCH_LIMIT });
    }, 120);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [active, changeEntries, gitDirectory, git, prefetchDiffs, stagedChangeEntries, visibleChangePaths]);

  const handleCommit = React.useCallback(async () => {
    if (!gitDirectory) return;
    if (!commitMessage.trim()) {
      toast.error(t('gitView.toast.enterCommitMessage'));
      return;
    }

    const filesToCommit = stagedChangeEntries.map((file) => file.path).sort();
    if (filesToCommit.length === 0) {
      toast.error(t('gitView.toast.stageFileToCommit'));
      return;
    }

    setCommitAction('commit');
    try {
      if (!git.createGitCommit) throw new Error('Git commit is unavailable on this runtime');
      const commit = await git.createGitCommit(gitDirectory, commitMessage.trim(), {
        files: filesToCommit,
        stageFiles: [],
      });
      bumpIndexRevision(gitDirectory);
      commitCelebration.committed(commit.summary);
      setCommitMessage('');
      clearGeneratedHighlights();
      onCommitted?.();
      await refreshAfterGitAction(() => setIntegrateRefreshKey((v) => v + 1));
    } catch (err) {
      const message = err instanceof Error ? gitRequestErrorMessage(err, t) : t('gitView.toast.createCommitFailed');
      toast.error(message);
    } finally {
      setCommitAction(null);
    }
  }, [bumpIndexRevision, clearGeneratedHighlights, commitCelebration, commitMessage, git, gitDirectory, onCommitted, refreshAfterGitAction, stagedChangeEntries, t]);

  const formatBlockingReason = (reason: ReturnType<typeof getMutationBlockingReasons>[number]): string => {
    if (reason.reason === 'attention') return `${reason.attentionReason} in progress`;
    if (reason.reason === 'missing') return 'worktree is missing';
    return 'worktree is invalid';
  };

  const handleCreateBranch = React.useCallback(async (branchName: string) => {
    if (!gitDirectory || !status) return;

    const blockingReasons = getMutationBlockingReasons(worktreeAttachment);
    if (blockingReasons.length > 0) {
      toast.error(t('gitView.toast.cannotCreateBranch', { reason: formatBlockingReason(blockingReasons[0]) }));
      return;
    }

    const checkoutBase = status.current ?? null;
    try {
      await git.createBranch(gitDirectory, branchName, checkoutBase ?? 'HEAD');
      toast.success(t('gitView.toast.createdBranch', { name: branchName }));
      if (!git.checkoutBranch) throw new Error('Branch checkout is unavailable on this runtime');
      await git.checkoutBranch(gitDirectory, branchName);
      await refreshStatusAndBranches();
      await refreshLog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.toast.createBranchFailed'));
      throw err;
    }
  }, [git, gitDirectory, refreshLog, refreshStatusAndBranches, status, t, worktreeAttachment]);

  const handleRenameBranch = React.useCallback(async (oldName: string, newName: string) => {
    if (!gitDirectory) return;

    const blockingReasons = getMutationBlockingReasons(worktreeAttachment);
    if (blockingReasons.length > 0) {
      toast.error(t('gitView.toast.cannotRenameBranch', { reason: formatBlockingReason(blockingReasons[0]) }));
      return;
    }

    try {
      await git.renameBranch(gitDirectory, oldName, newName);
      toast.success(t('gitView.toast.renamedBranch', { oldName, newName }));
      await refreshStatusAndBranches();
      await refreshLog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.toast.renameBranchFailed', { oldName, newName }));
    }
  }, [git, gitDirectory, refreshLog, refreshStatusAndBranches, t, worktreeAttachment]);

  const performCheckout = React.useCallback(async (branch: string) => {
    if (!gitDirectory) return;
    try {
      if (!git.checkoutBranch) throw new Error('Branch checkout is unavailable on this runtime');
      const result = await git.checkoutBranch(gitDirectory, branch);
      toast.success(t('gitView.toast.checkedOut', { name: result?.branch || branch }));
      await refreshStatusAndBranches();
      await refreshLog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.toast.checkoutFailed', { name: branch }));
    }
  }, [git, gitDirectory, refreshLog, refreshStatusAndBranches, t]);

  const handleCheckoutBranch = React.useCallback(async (branch: string) => {
    if (!gitDirectory) return;

    const blockingReasons = getMutationBlockingReasons(worktreeAttachment);
    if (blockingReasons.length > 0) {
      toast.error(t('gitView.toast.cannotCheckout', { reason: formatBlockingReason(blockingReasons[0]) }));
      return;
    }

    const normalized = branch.replace(/^remotes\//, '');
    if (status?.current === normalized) return;

    if ((status?.files?.length ?? 0) > 0) {
      setPendingDirtySwitchBranch(normalized);
      return;
    }

    await performCheckout(normalized);
  }, [gitDirectory, performCheckout, status, t, worktreeAttachment]);

  const handleApplyIdentity = React.useCallback(async (profile: GitIdentityProfile) => {
    if (!gitDirectory) return;
    const runtimeKey = getRuntimeKey();
    beginIdentityApply();

    try {
      const outcome = await applyIdentityToRepository(
        { directory: gitDirectory, identity: profile, remoteName: trackedRemote?.name ?? null },
        { git },
      );
      if (getRuntimeKey() !== runtimeKey) return;
      if (outcome.status === 'failed') toast.error(t('gitView.toast.applyIdentityFailed'));
      else toast.success(t('gitView.toast.appliedIdentity', { name: identityDisplayName(profile) || t('gitView.identity.system') }));
      await refreshIdentity();
    } catch (err) {
      if (getRuntimeKey() !== runtimeKey) return;
      toast.error(err instanceof Error ? err.message : t('gitView.toast.applyIdentityFailed'));
    } finally {
      endIdentityApply();
    }
  }, [beginIdentityApply, endIdentityApply, git, gitDirectory, refreshIdentity, t, trackedRemote?.name]);

  const localBranches = React.useMemo(() => {
    if (!branches?.all) return [];
    return branches.all
      .filter((branchName: string) => !branchName.startsWith('remotes/'))
      .sort();
  }, [branches]);

  const remoteBranches = React.useMemo(() => {
    if (!branches?.all) return [];
    return branches.all
      .filter((branchName: string) => branchName.startsWith('remotes/'))
      .map((branchName: string) => branchName.replace(/^remotes\//, ''))
      .sort();
  }, [branches]);

  const currentBranch = status?.current ?? null;
  const trackingRemoteName = status?.tracking?.split('/')[0] ?? null;
  const remoteNames = React.useMemo(() => new Set(remotes.map((remote) => remote.name)), [remotes]);
  const remoteIntegrationTargets = React.useMemo(
    () => createRemoteBranchIntegrationTargets([...remoteNames], remoteBranches.filter((branch) => !branch.endsWith('/HEAD'))),
    [remoteNames, remoteBranches],
  );

  const defaultBranch = React.useMemo(
    () => (trackingRemoteName ? branches?.defaultBranches?.[trackingRemoteName] : undefined),
    [branches, trackingRemoteName],
  );

  const derivedBaseBranch = React.useMemo(() => deriveBaseBranch({
    remoteNames: new Set(trackingRemoteName ? [trackingRemoteName] : []),
    knownRemoteNames: remoteNames,
    localBranches,
    worktreeCreatedFromBranch: worktreeMetadata?.createdFromBranch,
    rootBranchHint,
    defaultBranch,
    headBranch: currentBranch,
    fallbackToConventional: false,
  }), [
    currentBranch,
    defaultBranch,
    localBranches,
    remoteNames,
    rootBranchHint,
    trackingRemoteName,
    worktreeMetadata?.createdFromBranch,
  ]);

  const { base: comparedBaseBranch } = useBranchComparisonBase(
    gitDirectory,
    currentBranch,
    active && Boolean(gitDirectory),
    { branches, remoteNames, primaryRemote: trackingRemoteName },
  );
  const baseBranch = comparedBaseBranch ?? derivedBaseBranch;
  const updateTargetBranch = baseBranch;

  const availableIdentities = React.useMemo(
    () => offeredAuthors(profiles, globalIdentity),
    [profiles, globalIdentity],
  );

  const activeIdentityProfile = React.useMemo(
    () => activeAuthor(profiles, globalIdentity, currentIdentity),
    [currentIdentity, profiles, globalIdentity],
  );

  const stagedCount = stagedChangeEntries.length;
  const isBusy = isLoading || commitAction !== null;
  const transfers = useGitTransferActions({
    directory: gitDirectory,
    git,
    status,
    remotes,
    enabled: active && isGitRepo === true,
    disabled: isBusy || branchOperation !== null,
    refresh: (options) => refreshAfterGitAction(undefined, options),
  });
  const { start: startTransferRecovery } = transfers.recovery;

  const canShowIntegrateCommitsSection = Boolean(
    worktreeMetadata && repoRootForIntegrate && sourceBranchForIntegrate && shouldShowIntegrateCommits
  );
  const canShowBranchWorkflows = Boolean(currentBranch);
  const integrateCommitsProps =
    canShowIntegrateCommitsSection && repoRootForIntegrate && sourceBranchForIntegrate && worktreeMetadata
      ? {
          repoRoot: repoRootForIntegrate,
          sourceBranch: sourceBranchForIntegrate,
          worktreeMetadata,
        }
      : null;

  React.useEffect(() => {
    if (!gitDirectory || !git || !log?.all?.length || !currentBranch || !baseBranch || currentBranch === baseBranch) {
      setHistoryBranchDivider(null);
      return;
    }

    let cancelled = false;

    const resolveBranchDivider = async () => {
      try {
        if (!git.getGitLog) return;
        const branchOnlyLog = await git.getGitLog(gitDirectory, {
          from: baseBranch,
          to: 'HEAD',
          maxCount: logMaxCountLocal,
        });
        if (cancelled) return;

        const branchHashes = new Set(
          (branchOnlyLog?.all ?? [])
            .map((entry) => entry.hash)
            .filter((hash) => typeof hash === 'string' && hash.length > 0)
        );

        if (branchHashes.size === 0) {
          setHistoryBranchDivider(null);
          return;
        }

        const insertBeforeIndex = log.all.findIndex((entry) => !branchHashes.has(entry.hash));
        if (insertBeforeIndex === 0) {
          setHistoryBranchDivider(null);
          return;
        }

        setHistoryBranchDivider({
          insertBeforeIndex: insertBeforeIndex === -1 ? log.all.length : insertBeforeIndex,
          branchName: currentBranch,
          direction: 'up',
        });
      } catch {
        if (!cancelled) setHistoryBranchDivider(null);
      }
    };

    void resolveBranchDivider();
    return () => {
      cancelled = true;
    };
  }, [baseBranch, currentBranch, gitDirectory, git, log, logMaxCountLocal]);

  const moveChangePaths = React.useCallback((paths: string[], direction: GitIndexMutationDirection) => {
    if (!gitDirectory || paths.length === 0) return;
    const uniquePaths = Array.from(new Set(paths));
    setMovingChangePaths((previous) => {
      const next = new Set(previous);
      uniquePaths.forEach((path) => next.add(path));
      return next;
    });
    const previousStatus = moveStatusPathsOptimistically(gitDirectory, uniquePaths, direction);

    gitIndexMutationQueue.enqueue({
      directory: gitDirectory,
      direction,
      paths: new Set(uniquePaths),
      rollback: () => restoreStatus(gitDirectory, previousStatus),
    });

    scheduleGitMutationFlush();
  }, [gitDirectory, gitIndexMutationQueue, moveStatusPathsOptimistically, restoreStatus, scheduleGitMutationFlush]);

  const handleRevertFile = React.useCallback(
    async (filePath: string) => {
      if (!gitDirectory) return;

      setRevertingPaths((previous) => {
        const next = new Set(previous);
        next.add(filePath);
        return next;
      });

      try {
        await git.revertGitFile(gitDirectory, filePath, { scope: 'working' });
        toast.success(t('gitView.toast.revertedFile', { path: filePath }));
        await refreshStatusAndBranches(false);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('gitView.toast.revertFailed'));
      } finally {
        setRevertingPaths((previous) => {
          const next = new Set(previous);
          next.delete(filePath);
          return next;
        });
      }
    },
    [gitDirectory, refreshStatusAndBranches, git, t]
  );

  const handleRevertPaths = React.useCallback(
    async (paths: string[], setGlobalReverting: boolean, scope: 'all' | 'working' = 'all') => {
      if (!gitDirectory || paths.length === 0) return;

      const uniquePaths = Array.from(new Set(paths));
      if (isRevertingAll || uniquePaths.some((path) => revertingPaths.has(path))) return;

      const stagedPaths = new Set(stagedChangeEntries.map((entry) => entry.path));
      const touchesStagedIndex = scope === 'all' && uniquePaths.some((path) => stagedPaths.has(path));

      if (setGlobalReverting) setIsRevertingAll(true);
      setRevertingPaths((previous) => {
        const next = new Set(previous);
        uniquePaths.forEach((path) => next.add(path));
        return next;
      });

      const failed: Array<{ path: string; message: string }> = [];

      try {
        await mapWithConcurrency(uniquePaths, REVERT_PATHS_CONCURRENCY, async (filePath) => {
          try {
            await git.revertGitFile(gitDirectory, filePath, { scope });
          } catch (err) {
            failed.push({
              path: filePath,
              message: err instanceof Error ? err.message : t('gitView.toast.revertFailed'),
            });
          }
        });

        if (touchesStagedIndex && failed.length < uniquePaths.length) {
          bumpIndexRevision(gitDirectory);
        }

        await refreshStatusAndBranches(false);

        if (failed.length === 0) {
          toast.success(
            uniquePaths.length === 1
              ? t('gitView.toast.revertedFilesSingle', { count: uniquePaths.length })
              : t('gitView.toast.revertedFilesPlural', { count: uniquePaths.length })
          );
        } else if (failed.length === uniquePaths.length) {
          toast.error(failed[0]?.message || t('gitView.toast.revertFailed'));
        } else {
          const successCount = uniquePaths.length - failed.length;
          toast.warning(
            successCount === 1
              ? t('gitView.toast.revertedSomeSingle', { success: successCount, failed: failed.length })
              : t('gitView.toast.revertedSomePlural', { success: successCount, failed: failed.length })
          );
        }
      } finally {
        setRevertingPaths((previous) => {
          const next = new Set(previous);
          uniquePaths.forEach((path) => next.delete(path));
          return next;
        });
        if (setGlobalReverting) setIsRevertingAll(false);
      }
    },
    [bumpIndexRevision, gitDirectory, git, isRevertingAll, refreshStatusAndBranches, revertingPaths, stagedChangeEntries, t]
  );

  const handleRevertAll = React.useCallback(
    async (paths: string[]) => {
      await handleRevertPaths(paths, true);
    },
    [handleRevertPaths],
  );

  const handleRevertDirectory = React.useCallback(
    async (paths: string[]) => {
      await handleRevertPaths(paths, false, 'working');
    },
    [handleRevertPaths],
  );

  const openStashes = React.useCallback(() => setIsStashesDialogOpen(true), []);

  const changeGroups = React.useMemo<ChangesGroupConfig[]>(() => {
    const groups: ChangesGroupConfig[] = [];

    if (stagedChangeEntries.length > 0) {
      groups.push({
        id: 'staged',
        title: t('gitView.changes.stagedTitle'),
        entries: stagedChangeEntries,
        statsScope: 'staged',
        actionSymbol: '-',
        actionAllLabel: t('gitView.changes.unstageAllAria'),
        getActionLabel: (path) => t('gitView.changes.unstageFileAria', { path }),
        onActionFile: (path) => void moveChangePaths([path], 'unstage'),
        onActionAll: (paths) => void moveChangePaths(paths, 'unstage'),
        onViewDiff: (path) => onSelectChangeDiff(path, true),
        onRevertFile: handleRevertFile,
        showRevertActions: false,
        accent: true,
      });
    }

    if (unstagedChangeEntries.length > 0) {
      groups.push({
        id: 'unstaged',
        title: t('gitView.changes.title'),
        entries: unstagedChangeEntries,
        statsScope: 'working',
        actionSymbol: '+',
        actionAllLabel: t('gitView.changes.stageAllAria'),
        getActionLabel: (path) => t('gitView.changes.stageFileAria', { path }),
        onActionFile: (path) => void moveChangePaths([path], 'stage'),
        onActionAll: (paths) => void moveChangePaths(paths, 'stage'),
        onViewDiff: (path) => onSelectChangeDiff(path, false),
        onRevertFile: handleRevertFile,
      });
    }

    return groups;
  }, [
    handleRevertFile,
    moveChangePaths,
    onSelectChangeDiff,
    stagedChangeEntries,
    t,
    unstagedChangeEntries,
  ]);

  const handleInsertHighlights = React.useCallback((sourceHighlights: string[]) => {
    if (sourceHighlights.length === 0) return;
    const normalizedHighlights = sourceHighlights.map((text) => text.trim()).filter(Boolean);
    if (normalizedHighlights.length === 0) {
      clearGeneratedHighlights();
      return;
    }
    setCommitMessage((current) => {
      const base = current.trim();
      const separator = base.length > 0 ? '\n\n' : '';
      return `${base}${separator}${normalizedHighlights.join('\n')}`.trim();
    });
    clearGeneratedHighlights();
  }, [clearGeneratedHighlights]);

  const isUncommittedChangesError = React.useCallback((error: unknown): boolean => {
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    return (
      message.includes('uncommitted changes') ||
      message.includes('local changes') ||
      message.includes('your local changes would be overwritten') ||
      message.includes('please commit your changes or stash them') ||
      message.includes('cannot rebase: you have unstaged changes') ||
      message.includes('error: cannot pull with rebase')
    );
  }, []);

  const addOperationLog = React.useCallback((message: string, entryStatus: OperationLogEntry['status']) => {
    setOperationLogs((prev) => [...prev, { message, status: entryStatus, timestamp: Date.now() }]);
  }, []);

  const updateLastLog = React.useCallback((entryStatus: OperationLogEntry['status'], message?: string) => {
    setOperationLogs((prev) => {
      if (prev.length === 0) return prev;
      const updated = [...prev];
      const last = updated[updated.length - 1];
      updated[updated.length - 1] = {
        ...last,
        status: entryStatus,
        message: message ?? last.message,
      };
      return updated;
    });
  }, []);

  const resetOperationLogs = React.useCallback(() => {
    setOperationLogs([]);
  }, []);

  const handleOperationComplete = React.useCallback(() => {
    setOperationLogs([]);
    setBranchOperation(null);
  }, []);

  const handleBranchIntegration = React.useCallback(
    async (operation: Exclude<BranchOperation, null>, target: BranchIntegrationTarget) => {
      if (!gitDirectory) return;
      setBranchOperation(operation);
      resetOperationLogs();

      const branch = status?.current;
      const isCurrent = captureRuntimeInstance();
      let integrationRef = target.branch;

      try {
        integrationRef = await resolveBranchIntegrationRef({
          directory: gitDirectory,
          git,
          runPlannedFetch: async ({ remote, sourceRef, destinationRef }) => {
            if (!status) throw new Error(t('gitView.branch.actionsUnavailable'));
            const recovery = startTransferRecovery();
            if (!recovery) throw new Error(t('gitView.operation.recovery.reconciling'));
            try {
              await runGitNetworkOperation({
                directory: gitDirectory,
                action: 'fetch',
                remoteName: remote,
                current: status.current,
                tracking: status.tracking,
                git,
                fetchRef: { sourceRef, destinationRef },
                onOperation: recovery.onOperation,
              });
            } finally {
              recovery.finish();
            }
          },
          target,
        });
        if (!isCurrent()) return;

        if (operation === 'merge') {
          addOperationLog(`Merging ${target.label} into ${branch}...`, 'running');
          if (!git.merge) throw new Error('Git merge is unavailable on this runtime');
          const result = await git.merge(gitDirectory, { branch: integrationRef });

          if (result.conflict) {
            updateLastLog('error', 'Merge conflicts detected');
            openConflictDialog(result.conflictFiles ?? [], 'merge');
          } else {
            updateLastLog('done', `Merged ${target.label} into ${branch}`);
            clearConflictState();
            addOperationLog('Refreshing repository status...', 'running');
            await refreshStatusAndBranches();
            await refreshLog();
            updateLastLog('done', 'Repository status updated');
          }
        } else {
          addOperationLog(`Rebasing ${branch} onto ${target.label}...`, 'running');
          if (!git.rebase) throw new Error('Git rebase is unavailable on this runtime');
          const result = await git.rebase(gitDirectory, { onto: integrationRef });

          if (result.conflict) {
            updateLastLog('error', 'Rebase conflicts detected');
            openConflictDialog(result.conflictFiles ?? [], 'rebase');
          } else {
            updateLastLog('done', `Rebased ${branch} onto ${target.label}`);
            clearConflictState();
            addOperationLog('Refreshing repository status...', 'running');
            await refreshStatusAndBranches();
            await refreshLog();
            updateLastLog('done', 'Repository status updated');
          }
        }
      } catch (err) {
        if (isUncommittedChangesError(err)) {
          updateLastLog('error', 'Uncommitted changes detected');
          setStashDialogOperation(operation);
          setStashDialogBranch(integrationRef);
          setStashDialogBranchLabel(target.label);
          setStashDialogOpen(true);
        } else {
          const message = err instanceof Error
            ? err.message
            : operation === 'merge'
              ? `Failed to merge ${target.label}`
              : `Failed to rebase onto ${target.label}`;
          updateLastLog('error', message);
        }
      }
    },
    [gitDirectory, git, status, startTransferRecovery, refreshStatusAndBranches, refreshLog, isUncommittedChangesError, openConflictDialog, clearConflictState, addOperationLog, updateLastLog, resetOperationLogs, t]
  );

  const handleMerge = React.useCallback(
    (target: BranchIntegrationTarget) => { void handleBranchIntegration('merge', target); },
    [handleBranchIntegration],
  );

  const handleRebase = React.useCallback(
    (target: BranchIntegrationTarget) => { void handleBranchIntegration('rebase', target); },
    [handleBranchIntegration],
  );

  const handleAbortConflict = React.useCallback(async () => {
    if (!gitDirectory) return;
    try {
      if (conflictOperation === 'merge') {
        if (!git.abortMerge) throw new Error('Git abort merge is unavailable on this runtime');
        await git.abortMerge(gitDirectory);
        toast.success(t('gitView.toast.mergeAborted'));
      } else {
        if (!git.abortRebase) throw new Error('Git abort rebase is unavailable on this runtime');
        await git.abortRebase(gitDirectory);
        toast.success(t('gitView.toast.rebaseAborted'));
      }
      clearConflictState();
      await refreshStatusAndBranches();
      await refreshLog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to abort ${conflictOperation}`);
    }
  }, [gitDirectory, git, conflictOperation, refreshStatusAndBranches, refreshLog, clearConflictState, t]);

  const conflictCount = React.useMemo(
    () => (status?.files ?? []).filter(isConflictedStatusFile).length,
    [status?.files],
  );

  const handleContinueOperation = React.useCallback(async () => {
    if (!gitDirectory) return;
    try {
      const isMerge = !!status?.mergeInProgress?.head;
      const isRebase = !!(status?.rebaseInProgress?.headName || status?.rebaseInProgress?.onto);

      if (isMerge) {
        const result = git.continueMerge ? await git.continueMerge(gitDirectory) : null;
        if (result?.conflict) {
          openConflictDialog(result.conflictFiles ?? [], 'merge');
          toast.error(t('gitView.toast.mergeConflictsDetected'));
        } else if (result) {
          clearConflictState();
          toast.success(t('gitView.toast.mergeCompleted'));
          await refreshStatusAndBranches();
          await refreshLog();
        }
      } else if (isRebase) {
        const result = git.continueRebase ? await git.continueRebase(gitDirectory) : null;
        if (result?.conflict) {
          openConflictDialog(result.conflictFiles ?? [], 'rebase');
          toast.error(t('gitView.toast.rebaseConflictsDetected'));
        } else if (result) {
          clearConflictState();
          toast.success(t('gitView.toast.rebaseStepCompleted'));
          await refreshStatusAndBranches();
          await refreshLog();
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.toast.continueOperationFailed'));
    }
  }, [gitDirectory, git, status, refreshStatusAndBranches, refreshLog, openConflictDialog, clearConflictState, t]);

  const handleAbortOperation = React.useCallback(async () => {
    if (!gitDirectory) return;
    try {
      const isMerge = !!status?.mergeInProgress?.head;
      if (isMerge) {
        if (!git.abortMerge) throw new Error('Git abort merge is unavailable on this runtime');
        await git.abortMerge(gitDirectory);
        toast.success(t('gitView.toast.mergeAborted'));
      } else {
        if (!git.abortRebase) throw new Error('Git abort rebase is unavailable on this runtime');
        await git.abortRebase(gitDirectory);
        toast.success(t('gitView.toast.rebaseAborted'));
      }
      clearConflictState();
      await refreshStatusAndBranches();
      await refreshLog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.toast.abortOperationFailed'));
    }
  }, [gitDirectory, git, status, refreshStatusAndBranches, refreshLog, clearConflictState, t]);

  const handleResolveWithAIFromBanner = React.useCallback(() => {
    if (!gitDirectory) return;
    const isMerge = !!status?.mergeInProgress?.head;
    const operation = isMerge ? 'merge' : 'rebase';
    const filesWithConflicts = (status?.files ?? []).filter(isConflictedStatusFile).map((f) => f.path);
    if (filesWithConflicts.length > 0) setConflictFiles(filesWithConflicts);
    setConflictOperation(operation);
    setConflictDialogOpen(true);
  }, [gitDirectory, status]);

  const handleStashAndRetry = React.useCallback(
    async (restoreAfter: boolean) => {
      if (!gitDirectory) return;

      const branch = status?.current;
      const operation = stashDialogOperation;
      const targetBranch = stashDialogBranch;
      const branchLabel = stashDialogBranchLabel || targetBranch;
      const hadStagedChanges = (status?.files ?? []).some(isStagedGitStatusFile);

      const retry = createRetryStash(git, gitDirectory, operation, branchLabel);
      let stash: RetryStash;
      try {
        stash = await retry.push(restoreAfter);
        if (hadStagedChanges) bumpIndexRevision(gitDirectory);
      } catch (stashErr) {
        toast.error(stashErr instanceof Error ? stashErr.message : 'Failed to stash changes');
        if (await retry.mayHaveStashed()) toast.info(t('gitView.toast.restoreStashManually'));
        return;
      }

      let operationSucceeded = false;

      try {
        if (operation === 'merge') {
          if (!git.merge) throw new Error('Git merge is unavailable on this runtime');
          const result = await git.merge(gitDirectory, { branch: targetBranch });
          if (result.conflict) {
            setConflictFiles(result.conflictFiles ?? []);
            setConflictOperation('merge');
            setConflictDialogOpen(true);
          } else {
            operationSucceeded = true;
            toast.success(t('gitView.toast.mergedIntoBranch', { branch: branchLabel, currentBranch: branch || '' }));
          }
        } else {
          if (!git.rebase) throw new Error('Git rebase is unavailable on this runtime');
          const result = await git.rebase(gitDirectory, { onto: targetBranch });
          if (result.conflict) {
            setConflictFiles(result.conflictFiles ?? []);
            setConflictOperation('rebase');
            setConflictDialogOpen(true);
          } else {
            operationSucceeded = true;
            toast.success(t('gitView.toast.rebasedOntoBranch', { currentBranch: branch || '', branch: branchLabel }));
          }
        }

        if (restoreAfter && operationSucceeded && stash.pending && stash.hash) {
          try {
            await git.popGitStash(gitDirectory, { ref: stash.hash });
            bumpIndexRevision(gitDirectory);
            stash.pending = false;
            toast.success(t('gitView.toast.stashedRestored'));
          } catch (popErr) {
            toast.error(popErr instanceof Error ? popErr.message : t('gitView.toast.restoreStashFailed'));
          }
        }

        await refreshStatusAndBranches();
        await refreshLog();
      } catch (err) {
        if (restoreAfter && stash.pending && stash.hash) {
          await git.popGitStash(gitDirectory, { ref: stash.hash }).then(() => { bumpIndexRevision(gitDirectory); stash.pending = false; }).catch(() => undefined);
        }
        throw err;
      } finally {
        if (restoreAfter && stash.pending) toast.info(t('gitView.toast.restoreStashManually'));
      }
    },
    [bumpIndexRevision, gitDirectory, git, status, stashDialogOperation, stashDialogBranch, stashDialogBranchLabel, refreshStatusAndBranches, refreshLog, t]
  );

  const handleLogMaxCountChange = React.useCallback(
    (count: number) => {
      setLogMaxCountLocal(count);
      if (gitDirectory) {
        setLogMaxCount(gitDirectory, count);
        void fetchLog(gitDirectory, git, count);
      }
    },
    [gitDirectory, fetchLog, git, setLogMaxCount],
  );

  const handleGraphActionSuccess = React.useCallback(() => {
    setGitLogDialogMode(null);
    if (gitDirectory) {
      void fetchStatus(gitDirectory, git);
      void fetchBranches(gitDirectory, git);
      void fetchLog(gitDirectory, git, logMaxCountLocal);
    }
  }, [gitDirectory, fetchStatus, fetchBranches, fetchLog, logMaxCountLocal, git]);

  const handleGraphConflict = React.useCallback((result: {
    conflict: boolean;
    conflictFiles?: string[];
    operation: 'cherry-pick' | 'revert' | 'merge' | 'rebase';
  }) => {
    if (!result.conflict) return;
    if (result.operation === 'cherry-pick' || result.operation === 'revert') {
      toast.error(t('gitView.history.actions.conflictToastTitle'), {
        description: t('gitView.history.actions.conflictToastDescription', {
          files: result.conflictFiles?.join(', ') ?? 'unknown files',
        }),
      });
      if (gitDirectory) {
        void fetchStatus(gitDirectory, git);
        void fetchBranches(gitDirectory, git);
        void fetchLog(gitDirectory, git, logMaxCountLocal);
      }
      return;
    }
    openConflictDialog(result.conflictFiles ?? [], result.operation);
  }, [t, openConflictDialog, gitDirectory, fetchStatus, fetchBranches, fetchLog, logMaxCountLocal, git]);

  const handleCommitAndDirtySwitch = React.useCallback(async (message: string) => {
    const branch = pendingDirtySwitchBranch;
    if (!branch || !gitDirectory) return;
    const sourceBranch = status?.current ?? null;
    if (!git.createGitCommit) throw new Error('Git commit is unavailable on this runtime');
    await git.createGitCommit(gitDirectory, message, { addAll: true });
    bumpIndexRevision(gitDirectory);
    toast.success(sourceBranch
      ? t('gitView.dirtySwitch.committedNotPushed', { branch: sourceBranch })
      : t('gitView.toast.commitCreated'));
    await refreshStatusAndBranches();
    await refreshLog();
    setPendingDirtySwitchBranch(null);
    await performCheckout(branch);
  }, [bumpIndexRevision, git, gitDirectory, pendingDirtySwitchBranch, performCheckout, refreshLog, refreshStatusAndBranches, status, t]);

  const handleRevertAndDirtySwitch = React.useCallback(async () => {
    const branch = pendingDirtySwitchBranch;
    if (!branch || !gitDirectory) return;
    const paths = (status?.files ?? []).map((file) => file.path);
    await handleRevertPaths(paths, true, 'all');
    const fresh = await git.getGitStatus(gitDirectory);
    if (!fresh.isClean && (fresh.files?.length ?? 0) > 0) {
      toast.error(t('gitView.dirtySwitch.revertIncomplete'));
      return;
    }
    setPendingDirtySwitchBranch(null);
    await performCheckout(branch);
  }, [git, gitDirectory, handleRevertPaths, pendingDirtySwitchBranch, performCheckout, status, t]);

  const handleStashesChanged = React.useCallback(async (change?: { affectsIndex?: boolean }) => {
    if (gitDirectory && change?.affectsIndex) {
      bumpIndexRevision(gitDirectory);
    }
    await refreshStatusAndBranches(false);
    await refreshLog();
  }, [bumpIndexRevision, gitDirectory, refreshLog, refreshStatusAndBranches]);

  const handleRefreshIntegrate = React.useCallback(() => {
    if (!gitDirectory) return;
    void fetchStatus(gitDirectory, git);
    void fetchBranches(gitDirectory, git);
    void fetchLog(gitDirectory, git, logMaxCountLocal);
  }, [fetchBranches, fetchLog, fetchStatus, git, gitDirectory, logMaxCountLocal]);

  const retryNestedRepoDiscovery = React.useCallback(() => {
    if (rootDirectory) void ensureNestedRepos(rootDirectory, { force: true });
  }, [ensureNestedRepos, rootDirectory]);

  return {
    openingCount: opening.count,
    git,
    gitDirectory,
    status,
    branches,
    log,
    isLoading,
    isLogLoading,
    isBusy,
    worktreeMetadata,
    repairActions,
    shouldHideGitState,
    postBootstrapRefreshFailed,
    retryPostBootstrapRefresh,
    retryNestedRepoDiscovery,
    localBranches,
    remoteBranches,
    remoteIntegrationTargets,
    activeIdentityProfile,
    availableIdentities,
    identityApplicabilityOf,
    isSettingIdentity,
    handleApplyIdentity,
    handleCheckoutBranch,
    handleCreateBranch,
    handleRenameBranch,
    transfers,
    canShowBranchWorkflows,
    integrateCommitsProps,
    defaultTargetBranch,
    updateTargetBranch,
    integrateRefreshKey,
    conflictCount,
    handleContinueOperation,
    handleAbortOperation,
    handleResolveWithAIFromBanner,
    changeEntries,
    stagedChangeEntries,
    unstagedChangeEntries,
    changeGroups,
    stagedCount,
    revertingPaths,
    isRevertingAll,
    hasPendingIndexMutation,
    setVisibleChangePaths,
    moveChangePaths,
    handleRevertFile,
    handleRevertDirectory,
    handleRevertAll,
    commitMessage,
    setCommitMessage,
    generatedHighlights,
    handleInsertHighlights,
    generateCommitMessage,
    isGeneratingMessage,
    handleCommit,
    commitAction,
    openStashes,
    dialogs: {
      isUpdateBranchDialogOpen,
      setIsUpdateBranchDialogOpen,
      isIntegrateCommitsDialogOpen,
      setIsIntegrateCommitsDialogOpen,
      branchOperation,
      operationLogs,
      handleMerge,
      handleRebase,
      handleOperationComplete,
      gitLogDialogMode,
      setGitLogDialogMode,
      logMaxCountLocal,
      handleLogMaxCountChange,
      refreshLog,
      expandedCommitHashes,
      handleToggleCommit,
      commitFilesMap,
      loadingCommitHashes,
      handleCopyCommitHash,
      historyBranchDivider,
      handleGraphConflict,
      handleGraphActionSuccess,
      isStashesDialogOpen,
      setIsStashesDialogOpen,
      handleStashesChanged,
      conflictDialogOpen,
      setConflictDialogOpen,
      conflictFiles,
      conflictOperation,
      handleAbortConflict,
      clearConflictState,
      pendingDirtySwitchBranch,
      setPendingDirtySwitchBranch,
      handleCommitAndDirtySwitch,
      handleRevertAndDirtySwitch,
      stashDialogOpen,
      setStashDialogOpen,
      stashDialogOperation,
      stashDialogBranch,
      stashDialogBranchLabel,
      handleStashAndRetry,
      handleRefreshIntegrate,
    },
  };
}

export type GitWorkspaceController = ReturnType<typeof useGitWorkspaceController>;
