import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { dropdownTriggerVariants } from '@/components/ui/dropdown-trigger';
import { AIHighlightsBox } from '@/components/views/git/AIHighlightsBox';
import { BranchComparisonSelector } from '@/components/views/git/BranchComparisonSelector';
import { BranchSelector } from '@/components/views/git/BranchSelector';
import { ChangeStats } from '@/components/views/git/ChangeRow';
import { ChangedPathLabel } from '@/components/views/git/ChangedPathLabel';
import { ChangesPanel, type ChangesGroupConfig } from '@/components/views/git/ChangesPanel';
import { CommitComparisonSelector } from '@/components/views/git/CommitComparisonSelector';
import { CommitInput } from '@/components/views/git/CommitInput';
import { ConflictDialog } from '@/components/views/git/ConflictDialog';
import { GitRepositoryUnreadableState } from '@/components/views/git/GitRepositoryUnreadableState';
import { InProgressOperationBanner } from '@/components/views/git/InProgressOperationBanner';
import { NestedRepoPicker } from '@/components/views/git/NestedRepoPicker';
import { NestedRepoResolutionStates } from '@/components/views/git/NestedRepoResolutionStates';
import { branchRefLabel, resolveBranchComparisonBase } from '@/components/views/git/baseBranch';
import { branchPathRevisions, canChooseBranchBase, isBranchScopeAvailable, isBranchScopeDefinitelyUnavailable, useRangeKeyedCache } from '@/components/views/branchDiffScope';
import { isConflictedStatusFile } from '@/components/views/git/changeStatus';
import { gitRequestErrorMessage } from '@/components/views/git/gitRequestErrorMessage';
import { useCommitCelebration } from '@/components/views/git/useCommitCelebration';
import { useGitCleanLine } from '@/components/views/git/useGitCleanLine';
import { PierreDiffViewer, type ContextExpansionRequest } from '@/components/views/PierreDiffViewer';
import { SubmoduleDiffSummary } from '@/components/views/SubmoduleDiffSummary';
import { statusToGitCode } from '@/components/views/turnSnapshotDiff';
import { useLastTurnDiff } from '@/components/views/useLastTurnDiff';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useCommitComparison } from '@/hooks/useCommitComparison';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useNestedGitDirectory } from '@/hooks/useNestedGitDirectory';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useGitTransferActions } from '@/components/views/git/useGitTransferActions';
import type { GitIdentityProfile, GitRemote, GitStatus, GitSubmoduleState } from '@/lib/api/types';
import { GitPathUnavailableError } from '@/lib/api/git-path-diff';
import { getBranchBase, stageGitFile, stageGitFiles, unstageGitFile, unstageGitFiles } from '@/lib/gitApi';
import { applyIdentityToRepository, describeIdentityApplicability, identityApplicability, identityDisplayName, remoteTraits } from '@/lib/gitIdentity';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import type { FileDiffMetadata } from '@pierre/diffs';
import { useI18n } from '@/lib/i18n';
import { findFileRepository } from '@/lib/nestedRepositories';
import { normalizePath } from '@/lib/pathNormalization';
import { isSameRepoFile, toAbsoluteFilePath } from '@/lib/path-utils';
import { getLanguageFromExtension, isImageFile, isOfficePreviewFile } from '@/lib/toolHelpers';
import { cn } from '@/lib/utils';
import { fileDiffFromPatch, isBinaryPatch } from '@/lib/diff/patchFileDiff';
import { isDocumentVersions } from '@/components/views/files/documentVersions';
import { OfficeDocumentDiff } from '@/components/views/files/OfficeDocumentDiff';
import { useWholeFileComment } from '@/components/comments';
import { useGitBaseBranchStore, gitBaseBranchEntryKey } from '@/stores/useGitBaseBranchStore';
import { useGitIdentitiesStore } from '@/stores/useGitIdentitiesStore';
import {
  useGitBranches,
  useGitIdentity,
  useGitLoadingStatus,
  useGitStatus,
  useGitStore,
  useIsGitRepo,
} from '@/stores/useGitStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { MOBILE_HEADER_BUTTON_CLASS, MOBILE_HEADER_CLASS, MOBILE_HEADER_TITLE_CLASS } from '@/components/ui/mobileHeader';

import { commitAndSwitchBranch } from './mobileDirtySwitch';
import { MobileDirtySwitchDialog } from './MobileDirtySwitchDialog';
import { mobileActiveIdentity, mobileSelectableIdentities } from './mobileGitIdentity';
import { settleGitFileReverts } from './mobileChangesOperations';
import { commitRequestRepository, commitRequestShown, type MobileChangesCommitRequest } from './mobileChangesCommitRequest';
import { useMobileGitComparison, type MobileComparisonSource } from './useMobileGitComparison';

type CommitAction = 'commit' | null;

type ChangesMode = 'working' | 'turn' | 'branch' | 'commit';
type ChangesRoute =
  | { type: 'list' }
  | { type: 'diff'; path: string; staged: boolean }
  | { type: 'turn'; path: string }
  | { type: 'comparison'; path: string; sourceKey: string };
interface ChangesNavigation {
  ownerKey: string;
  mode: ChangesMode;
  route: ChangesRoute;
}
interface MobileDiffData {
  original: string;
  modified: string;
  isBinary?: boolean;
  fileDiff?: FileDiffMetadata;
  submodule?: GitSubmoduleState | null;
}
type ComparisonDiff =
  | { status: 'loading' }
  | { status: 'ready'; diff: MobileDiffData }
  | { status: 'error'; message: string };
const LOADING_COMPARISON_DIFF: ComparisonDiff = { status: 'loading' };
const FULL_CONTEXT_DIFF_LINES = 1_000_000;
const LIST_ROUTE: ChangesRoute = { type: 'list' };

const REVERT_PATHS_CONCURRENCY = 2;

const isStagedStatusFile = (file: GitStatus['files'][number]): boolean => {
  const indexStatus = file.index?.trim();
  return Boolean(indexStatus && indexStatus !== '?');
};

const isUnstagedStatusFile = (file: GitStatus['files'][number]): boolean => {
  const workingStatus = file.working_dir?.trim();
  const indexStatus = file.index?.trim();
  return Boolean(workingStatus || indexStatus === '?');
};

const diffCacheKey = (path: string, staged: boolean): string => staged ? `${path}\u0000staged` : path;

type TurnFileRequest = {
  file: string;
  sessionId: string | null;
  step: 'turn' | 'changes';
  picked: boolean;
  statusReadFor: string | null;
};

const takenTurnRequests = new WeakSet<object>();
const switchedCommitRequests = new WeakSet<object>();
const takenCommitRequests = new WeakSet<object>();

const closestRepoFile = (file: string, directory: string, listed: readonly (string | undefined)[]): string | undefined => listed
  .filter((path): path is string => isSameRepoFile(file, directory, path))
  .sort((a, b) => a.length - b.length)[0];

type MobileChangesSurfaceProps = {
  onClose?: () => void;
  initialDiff?: { path: string; staged: boolean; scope?: 'turn' } | null;
  initialCommit?: MobileChangesCommitRequest | null;
  visible?: boolean;
  onNavigatedToChat?: () => void;
};

export const MobileChangesSurface: React.FC<MobileChangesSurfaceProps> = (props) => {
  const rootDirectory = normalizePath(useEffectiveDirectory()) ?? '';
  const discovered = useNestedGitDirectory(rootDirectory || null, { enabled: props.visible ?? true, recheckOnOpen: true });
  const commitRequest = props.initialCommit;
  React.useEffect(() => {
    if (!commitRequest || !rootDirectory || switchedCommitRequests.has(commitRequest)) return;
    switchedCommitRequests.add(commitRequest);
    const target = commitRequestRepository(rootDirectory, commitRequest);
    if (!target) return;
    useGitStore.getState().selectNestedRepo(rootDirectory, target);
  }, [commitRequest, rootDirectory]);
  return <MobileChangesPane {...props} rootDirectory={rootDirectory} repository={discovered} />;
};

interface MobileChangesPaneProps extends MobileChangesSurfaceProps {
  rootDirectory: string;
  repository: ReturnType<typeof useNestedGitDirectory>;
}

export const MobileChangesPane: React.FC<MobileChangesPaneProps> = ({ rootDirectory, repository, onClose, initialDiff, initialCommit, visible = true, onNavigatedToChat }) => {
  const { t } = useI18n();
  const { git } = useRuntimeAPIs();
  const { rootIsGitRepo, gitDirectory, nestedRepos, repositoryOptions } = repository;
  const currentDirectory = gitDirectory ?? rootDirectory;
  const status = useGitStatus(currentDirectory || null);
  const branches = useGitBranches(currentDirectory || null);
  const currentIdentity = useGitIdentity(currentDirectory || null);
  const isGitRepo = useIsGitRepo(currentDirectory || null);
  const isLoadingStatus = useGitLoadingStatus(currentDirectory || null);

  const gitIdentityProfiles = useGitIdentitiesStore((state) => state.profiles);
  const globalGitIdentity = useGitIdentitiesStore((state) => state.globalIdentity);
  const loadGitIdentityProfiles = useGitIdentitiesStore((state) => state.loadProfiles);
  const loadGlobalGitIdentity = useGitIdentitiesStore((state) => state.loadGlobalIdentity);
  React.useEffect(() => {
    void loadGitIdentityProfiles();
    void loadGlobalGitIdentity();
  }, [loadGitIdentityProfiles, loadGlobalGitIdentity]);

  const [isApplyingIdentity, setIsApplyingIdentity] = React.useState(false);
  const availableIdentities = React.useMemo(
    () => mobileSelectableIdentities(gitIdentityProfiles, globalGitIdentity),
    [gitIdentityProfiles, globalGitIdentity],
  );
  const activeIdentityProfile = React.useMemo(
    () => mobileActiveIdentity(gitIdentityProfiles, globalGitIdentity, currentIdentity, currentIdentity?.userName ?? null),
    [currentIdentity, gitIdentityProfiles, globalGitIdentity],
  );

  const setActiveDirectory = useGitStore((state) => state.setActiveDirectory);
  const ensureAll = useGitStore((state) => state.ensureAll);
  const ensureNestedRepos = useGitStore((state) => state.ensureNestedRepos);
  const selectNestedRepo = useGitStore((state) => state.selectNestedRepo);
  const fetchStatus = useGitStore((state) => state.fetchStatus);
  const fetchBranches = useGitStore((state) => state.fetchBranches);
  const prefetchDiffs = useGitStore((state) => state.prefetchDiffs);
  const getDiff = useGitStore((state) => state.getDiff);
  const setDiff = useGitStore((state) => state.setDiff);
  const runtimeKey = useGitStore((state) => state.runtimeKey);

  const ownerKey = JSON.stringify([runtimeKey, currentDirectory]);
  const ownerKeyRef = React.useRef(ownerKey);
  ownerKeyRef.current = ownerKey;
  const [navigation, setNavigation] = React.useState<ChangesNavigation>(() => {
    if (initialDiff?.scope === 'turn') {
      return { ownerKey, mode: takenTurnRequests.has(initialDiff) ? 'working' : 'turn', route: LIST_ROUTE };
    }
    return {
      ownerKey,
      mode: 'working',
      route: initialDiff?.path ? { type: 'diff', path: initialDiff.path, staged: initialDiff.staged } : LIST_ROUTE,
    };
  });
  const [turnFileRequest, setTurnFileRequest] = React.useState<TurnFileRequest | null>(null);
  const modeOnNewOwner: ChangesMode = turnFileRequest?.step === 'turn' ? 'turn' : 'working';
  const mode = navigation.ownerKey === ownerKey ? navigation.mode : modeOnNewOwner;
  const route = navigation.ownerKey === ownerKey ? navigation.route : LIST_ROUTE;
  const [modeMenuOpen, setModeMenuOpen] = React.useState(false);
  const changeMode = React.useCallback((nextMode: ChangesMode) => {
    setNavigation({ ownerKey, mode: nextMode, route: LIST_ROUTE });
    setModeMenuOpen(false);
  }, [ownerKey]);
  const setRoute = React.useCallback((nextRoute: ChangesRoute) => {
    setNavigation((current) => ({ ownerKey, mode: current.ownerKey === ownerKey ? current.mode : 'working', route: nextRoute }));
  }, [ownerKey]);

  React.useEffect(() => {
    setNavigation((current) => current.ownerKey === ownerKey ? current : { ownerKey, mode: modeOnNewOwner, route: LIST_ROUTE });
    setModeMenuOpen(false);
  }, [modeOnNewOwner, ownerKey]);
  React.useEffect(() => { if (!visible) setModeMenuOpen(false); }, [visible]);

  const turnFileStatusReadRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!initialDiff?.path) return;
    if (initialDiff.scope === 'turn') {
      if (takenTurnRequests.has(initialDiff)) return;
      takenTurnRequests.add(initialDiff);
      turnFileStatusReadRef.current = null;
      setTurnFileRequest({ file: initialDiff.path, sessionId: useSessionUIStore.getState().currentSessionId, step: 'turn', picked: false, statusReadFor: null });
      setNavigation({ ownerKey: ownerKeyRef.current, mode: 'turn', route: LIST_ROUTE });
      return;
    }
    setTurnFileRequest(null);
    setNavigation({ ownerKey: ownerKeyRef.current, mode: 'working', route: { type: 'diff', path: initialDiff.path, staged: initialDiff.staged } });
  }, [initialDiff]);
  React.useEffect(() => {
    if (!initialCommit || takenCommitRequests.has(initialCommit) || !commitRequestShown(currentDirectory, initialCommit)) return;
    takenCommitRequests.add(initialCommit);
    setTurnFileRequest(null);
    setNavigation({ ownerKey: ownerKeyRef.current, mode: 'commit', route: LIST_ROUTE });
  }, [currentDirectory, initialCommit]);

  const [commitAction, setCommitAction] = React.useState<CommitAction>(null);
  const commitCelebration = useCommitCelebration();
  const [commitMessage, setCommitMessage] = React.useState('');
  const [revertingPaths, setRevertingPaths] = React.useState<Set<string>>(new Set());
  const [isRevertingAll, setIsRevertingAll] = React.useState(false);
  const [generatedHighlights, setGeneratedHighlights] = React.useState<string[]>([]);
  const [visibleChangePaths, setVisibleChangePaths] = React.useState<string[]>([]);
  const [remoteList, setRemoteList] = React.useState<{ owner: string; remotes: GitRemote[] } | null>(null);
  const remotes = React.useMemo(() => remoteList?.owner === ownerKey ? remoteList.remotes : [], [ownerKey, remoteList]);
  const [diffLoadError, setDiffLoadError] = React.useState<string | null>(null);
  const [unavailablePath, setUnavailablePath] = React.useState<{ key: string; reason: 'nested_repository' | 'untracked_directory' } | null>(null);
  const [diffRetryNonce, setDiffRetryNonce] = React.useState(0);
  const [pendingDirtySwitchBranch, setPendingDirtySwitchBranch] = React.useState<string | null>(null);
  const [conflictDialogOpen, setConflictDialogOpen] = React.useState(false);
  const [conflictFiles, setConflictFiles] = React.useState<string[]>([]);
  const [conflictOperation, setConflictOperation] = React.useState<'merge' | 'rebase'>('rebase');

  const openConflictDialog = React.useCallback((files: string[], operation: 'merge' | 'rebase') => {
    setConflictFiles(files);
    setConflictOperation(operation);
    setConflictDialogOpen(true);
  }, []);

  const currentBranch = status?.current ?? null;
  const setBaseOverride = useGitBaseBranchStore((state) => state.setOverride);
  const clearBaseOverride = useGitBaseBranchStore((state) => state.clearOverride);
  const commitComparison = useCommitComparison(currentDirectory || null, currentBranch, visible && mode === 'commit' && isGitRepo === true);
  const selectedCommitHash = commitComparison.selectedCommit?.hash ?? null;

  React.useEffect(() => {
    if (!visible || !currentDirectory || isGitRepo !== true) return;
    const isCurrent = captureRuntimeInstance();
    let cancelled = false;
    void git.getRemotes(currentDirectory).then((result) => {
      if (!cancelled && isCurrent()) setRemoteList({ owner: ownerKey, remotes: result });
    }).catch(() => {
      if (!cancelled && isCurrent()) setRemoteList(null);
    });
    return () => { cancelled = true; };
  }, [currentDirectory, git, isGitRepo, ownerKey, visible]);

  const primaryRemote = React.useMemo(
    () => remotes.find((remote) => remote.name === 'origin')?.name ?? remotes[0]?.name ?? null,
    [remotes],
  );
  const remoteNames = React.useMemo(() => new Set(remotes.map((remote) => remote.name)), [remotes]);
  const primaryRemoteTraits = React.useMemo(() => {
    const remote = remotes.find((entry) => entry.name === primaryRemote);
    return remote ? remoteTraits(remote.fetchUrl) : remoteTraits('');
  }, [primaryRemote, remotes]);

  const baseOverrideKey = currentDirectory && currentBranch ? gitBaseBranchEntryKey(currentDirectory, currentBranch) : null;
  const baseOverride = useGitBaseBranchStore((state) => baseOverrideKey ? state.overrides[baseOverrideKey] ?? null : null);
  const statusFetchedAt = useGitStore((state) => currentDirectory && visible
    ? state.directories.get(currentDirectory)?.lastStatusFetch ?? 0
    : 0);
  const branchKey = JSON.stringify([runtimeKey, currentDirectory, currentBranch]);
  const [detectedBase, setDetectedBase] = React.useState<{ key: string; base: string | null } | null>(null);
  React.useEffect(() => {
    if (!visible || !currentDirectory || !currentBranch) return;
    let cancelled = false;
    const requestRuntime = getRuntimeKey();
    getBranchBase(currentDirectory, currentBranch)
      .then(({ base }) => {
        if (cancelled || getRuntimeKey() !== requestRuntime) return;
        setDetectedBase((previous) => previous?.key === branchKey && previous.base === base ? previous : { key: branchKey, base });
      })
      .catch(() => {
        if (cancelled || getRuntimeKey() !== requestRuntime) return;
        setDetectedBase((previous) => previous?.key === branchKey ? previous : { key: branchKey, base: null });
      });
    return () => { cancelled = true; };
  }, [branchKey, currentBranch, currentDirectory, statusFetchedAt, visible]);
  const detectedBaseSettled = detectedBase?.key === branchKey;
  const branchResolution = React.useMemo(() => {
    if (!currentBranch || !branches) return null;
    const all = branches.all ?? [];
    return resolveBranchComparisonBase({
      chosen: baseOverride,
      createdFrom: detectedBaseSettled ? detectedBase.base : null,
      defaultBranch: detectedBaseSettled && primaryRemote ? branches.defaultBranches?.[primaryRemote] ?? null : null,
    }, {
      localBranches: all.filter((name) => !name.startsWith('remotes/')),
      remoteBranches: all.filter((name) => name.startsWith('remotes/')).map((name) => name.slice('remotes/'.length)),
      remoteNames,
      primaryRemote,
      headBranch: currentBranch,
    });
  }, [baseOverride, branches, currentBranch, detectedBase, detectedBaseSettled, primaryRemote, remoteNames]);
  const branchBase = branchResolution?.ref ?? null;
  const branchBaseSource = branchResolution?.source ?? null;
  const canChooseBase = canChooseBranchBase(mode, currentBranch, branchBase, branches?.all);
  const showBranchOption = isBranchScopeAvailable(currentBranch, branchBase) || canChooseBase;
  const branchUnavailable = isGitRepo === false
    || isBranchScopeDefinitelyUnavailable(currentBranch, branchBase, status !== null, (Boolean(branchResolution) || (detectedBaseSettled && branches !== null)) && !canChooseBase);
  const branchRevision = JSON.stringify([runtimeKey, statusFetchedAt]);

  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const {
    diffs: lastTurnDiffs,
    loaded: hasTurnData,
    settled: turnDiffSettled,
    error: turnDiffError,
    retry: retryTurnDiff,
  } = useLastTurnDiff(currentSessionId, rootDirectory || undefined, { enabled: visible && mode === 'turn', live: true });

  const comparisonSource = React.useMemo<MobileComparisonSource | null>(() => {
    if (mode === 'branch' && currentBranch && branchBase) return { kind: 'branch', baseRef: branchBase, headRef: currentBranch };
    if (mode === 'commit' && selectedCommitHash) return { kind: 'commit', hash: selectedCommitHash };
    return null;
  }, [branchBase, currentBranch, mode, selectedCommitHash]);
  const comparison = useMobileGitComparison(
    currentDirectory || null,
    comparisonSource,
    visible && isGitRepo === true,
    mode === 'branch' ? branchRevision : '',
  );
  const { fetchDiff: fetchComparisonFileDiff, fetchVersions: fetchComparisonVersions } = comparison;
  const comparisonFiles = React.useMemo(
    () => comparison.files ? [...comparison.files].sort((a, b) => a.path.localeCompare(b.path)) : null,
    [comparison.files],
  );
  const activeComparisonPath = route.type === 'comparison' && route.sourceKey === comparison.key ? route.path : null;
  const [comparisonRetry, setComparisonRetry] = React.useState(0);
  const fetchComparisonDiff = React.useCallback(async (path: string): Promise<ComparisonDiff> => {
    try {
      if (isOfficePreviewFile(path)) {
        const versions = await fetchComparisonVersions(path);
        return { status: 'ready', diff: isDocumentVersions(versions.original, versions.modified) ? versions : { original: '', modified: '', isBinary: true } };
      }
      const { diff: patch } = await fetchComparisonFileDiff(path);
      const diff: MobileDiffData = { original: '', modified: '', isBinary: isBinaryPatch(patch) };
      if (!diff.isBinary) diff.fileDiff = fileDiffFromPatch(path, patch);
      return { status: 'ready', diff };
    } catch (error) {
      return { status: 'error', message: error instanceof Error ? error.message : t('diffView.state.failedToLoadDiff') };
    }
  }, [fetchComparisonFileDiff, fetchComparisonVersions, t]);
  const branchDiffRevisions = React.useMemo(
    () => mode === 'branch' ? branchPathRevisions(comparison.files, branchRevision) : undefined,
    [branchRevision, comparison.files, mode],
  );
  const comparisonDiffs = useRangeKeyedCache<ComparisonDiff>(
    comparison.files ? comparison.key : null,
    visible && activeComparisonPath ? activeComparisonPath : '',
    visible ? fetchComparisonDiff : null,
    LOADING_COMPARISON_DIFF,
    JSON.stringify([comparison.revision, comparisonRetry]),
    branchDiffRevisions,
  );
  const activeComparisonDiff = activeComparisonPath ? comparisonDiffs.get(activeComparisonPath) ?? LOADING_COMPARISON_DIFF : null;
  const [contextExpansion, setContextExpansion] = React.useState<{ source: ComparisonDiff; request: ContextExpansionRequest } | null>(null);
  const [fullComparisonDiff, setFullComparisonDiff] = React.useState<{ source: ComparisonDiff; diff: MobileDiffData } | null>(null);
  const pendingContextExpansion = contextExpansion && contextExpansion.source === activeComparisonDiff ? contextExpansion.request : null;
  const activeFullComparisonDiff = fullComparisonDiff && fullComparisonDiff.source === activeComparisonDiff ? fullComparisonDiff.diff : null;
  React.useEffect(() => {
    const source = activeComparisonDiff;
    if (!pendingContextExpansion || !activeComparisonPath || source?.status !== 'ready' || activeFullComparisonDiff) return;
    let cancelled = false;
    const path = activeComparisonPath;
    void (async () => {
      try {
        const { diff: patch } = await fetchComparisonFileDiff(path, FULL_CONTEXT_DIFF_LINES);
        const diff: MobileDiffData = { original: '', modified: '', fileDiff: fileDiffFromPatch(path, patch) };
        if (!cancelled) setFullComparisonDiff({ source, diff });
      } catch (error) {
        if (cancelled) return;
        toast.error(error instanceof Error ? error.message : t('diffView.state.failedToLoadDiff'));
        setContextExpansion(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeComparisonDiff, activeComparisonPath, activeFullComparisonDiff, fetchComparisonFileDiff, pendingContextExpansion, t]);

  React.useEffect(() => {
    if (mode === 'branch' && branchUnavailable) changeMode('working');
  }, [branchUnavailable, changeMode, mode]);
  React.useEffect(() => {
    setNavigation((current) => current.ownerKey === ownerKey && current.route.type === 'comparison' && current.route.sourceKey !== comparison.key
      ? { ...current, route: LIST_ROUTE }
      : current);
  }, [comparison.key, ownerKey]);

  const turnFiles = React.useMemo(
    () => lastTurnDiffs
      .map((diff) => ({
        path: diff.file ?? '',
        status: statusToGitCode(diff.status),
        insertions: diff.additions ?? 0,
        deletions: diff.deletions ?? 0,
      }))
      .filter((file) => file.path)
      .sort((a, b) => a.path.localeCompare(b.path)),
    [lastTurnDiffs],
  );

  const turnDiffData = React.useMemo(() => {
    const map = new Map<string, MobileDiffData>();
    for (const diff of lastTurnDiffs) {
      if (!diff.file) continue;
      if (typeof diff.patch === 'string') {
        const isBinary = isBinaryPatch(diff.patch);
        map.set(diff.file, {
          original: '',
          modified: '',
          isBinary,
          fileDiff: isBinary ? undefined : fileDiffFromPatch(diff.file, diff.patch),
        });
        continue;
      }
      map.set(diff.file, { original: diff.before ?? '', modified: diff.after ?? '' });
    }
    return map;
  }, [lastTurnDiffs]);

  const changeEntries = React.useMemo(() => {
    const files = status?.files ?? [];
    const unique = new Map<string, (typeof files)[number]>();
    for (const file of files) unique.set(file.path, file);
    return Array.from(unique.values()).sort((a, b) => a.path.localeCompare(b.path));
  }, [status?.files]);

  React.useEffect(() => {
    if (!turnFileRequest || !visible) return;
    if (turnFileRequest.sessionId !== currentSessionId || route.type !== 'list' || mode !== (turnFileRequest.step === 'turn' ? 'turn' : 'working')) {
      setTurnFileRequest(null);
      return;
    }
    const file = toAbsoluteFilePath(rootDirectory, turnFileRequest.file);
    if (turnFileRequest.step === 'turn') {
      if (!turnDiffSettled) return;
      const inTurn = closestRepoFile(file, rootDirectory, lastTurnDiffs.map((diff) => diff.file));
      if (inTurn) {
        setTurnFileRequest(null);
        setNavigation({ ownerKey, mode: 'turn', route: { type: 'turn', path: inTurn } });
        return;
      }
      setTurnFileRequest({ ...turnFileRequest, step: 'changes' });
      setNavigation({ ownerKey, mode: 'working', route: LIST_ROUTE });
      return;
    }
    if (!repository.repositoriesKnown || !currentDirectory) return;
    const holder = findFileRepository(file, [
      ...(rootIsGitRepo && rootDirectory ? [rootDirectory] : []),
      ...(repositoryOptions ?? []),
    ]);
    if (holder && holder !== currentDirectory) {
      if (turnFileRequest.picked) {
        setTurnFileRequest(null);
        return;
      }
      setTurnFileRequest({ ...turnFileRequest, picked: true });
      selectNestedRepo(rootDirectory, holder);
      return;
    }
    if (turnFileRequest.statusReadFor !== currentDirectory) {
      if (turnFileStatusReadRef.current === currentDirectory) return;
      turnFileStatusReadRef.current = currentDirectory;
      void fetchStatus(currentDirectory, git, { silent: true }).finally(() => {
        setTurnFileRequest((current) => current && { ...current, statusReadFor: currentDirectory });
      });
      return;
    }
    setTurnFileRequest(null);
    const listed = closestRepoFile(file, currentDirectory, changeEntries.map((candidate) => candidate.path));
    const entry = changeEntries.find((candidate) => candidate.path === listed);
    if (!entry) return;
    setNavigation({
      ownerKey,
      mode: 'working',
      route: { type: 'diff', path: entry.path, staged: isStagedStatusFile(entry) && !isUnstagedStatusFile(entry) },
    });
  }, [changeEntries, currentDirectory, currentSessionId, fetchStatus, git, lastTurnDiffs, mode, ownerKey, repository.repositoriesKnown, repositoryOptions, rootDirectory, rootIsGitRepo, route.type, selectNestedRepo, turnDiffSettled, turnFileRequest, visible]);

  const stagedChangeEntries = React.useMemo(
    () => changeEntries.filter(isStagedStatusFile),
    [changeEntries],
  );

  const unstagedChangeEntries = React.useMemo(
    () => changeEntries.filter(isUnstagedStatusFile),
    [changeEntries],
  );

  const selectedDiff = useGitStore(React.useCallback((state) => {
    if (!currentDirectory || route.type !== 'diff') return null;
    return state.directories.get(currentDirectory)?.diffCache.get(diffCacheKey(route.path, route.staged)) ?? null;
  }, [currentDirectory, route]));

  const selectedFileEntry = React.useMemo(() => {
    if (route.type !== 'diff') return null;
    return changeEntries.find((entry) => entry.path === route.path) ?? null;
  }, [changeEntries, route]);

  const refreshStatusAndBranches = React.useCallback(async (showErrors = true, options?: { force?: boolean }) => {
    if (!currentDirectory) return;
    try {
      await Promise.all([
        fetchStatus(currentDirectory, git, options?.force ? { force: true } : undefined),
        fetchBranches(currentDirectory, git),
      ]);
    } catch (error) {
      if (showErrors) {
        toast.error(error instanceof Error ? error.message : t('gitView.toast.refreshRepositoryFailed'));
      }
    }
  }, [currentDirectory, fetchBranches, fetchStatus, git, t]);

  const transfers = useGitTransferActions({
    directory: currentDirectory, git, status, remotes, enabled: visible && mode === 'working' && isGitRepo === true,
    disabled: isLoadingStatus || commitAction !== null, refresh: (options) => refreshStatusAndBranches(false, options),
  });

  const localBranches = React.useMemo(
    () => (branches?.all ?? []).filter((branch) => !branch.startsWith('remotes/')).sort(),
    [branches],
  );

  const remoteBranches = React.useMemo(
    () => (branches?.all ?? [])
      .filter((branch) => branch.startsWith('remotes/'))
      .map((branch) => branch.replace(/^remotes\//, ''))
      .sort(),
    [branches],
  );

  const performCheckout = React.useCallback(async (branch: string) => {
    if (!currentDirectory) return;
    const normalized = branch.replace(/^remotes\//, '');
    try {
      if (!git.checkoutBranch) throw new Error('Branch checkout is unavailable on this runtime');
      const result = await git.checkoutBranch(currentDirectory, normalized);
      toast.success(t('gitView.toast.checkedOut', { name: result.branch || normalized }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.toast.checkoutFailed', { name: normalized }));
    }
    await refreshStatusAndBranches();
  }, [currentDirectory, git, refreshStatusAndBranches, t]);

  const handleCheckoutBranch = React.useCallback((branch: string) => {
    const normalized = branch.replace(/^remotes\//, '');
    if ((status?.files?.length ?? 0) > 0) {
      setPendingDirtySwitchBranch(normalized);
      return;
    }
    void performCheckout(normalized);
  }, [performCheckout, status?.files]);

  const handleCreateBranch = React.useCallback(async (branch: string) => {
    if (!currentDirectory) return;
    try {
      await git.createBranch(currentDirectory, branch, currentBranch ?? 'HEAD');
      if (!git.checkoutBranch) throw new Error('Branch checkout is unavailable on this runtime');
      await git.checkoutBranch(currentDirectory, branch);
      await refreshStatusAndBranches();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.toast.createBranchFailed'));
      throw error;
    }
  }, [currentBranch, currentDirectory, git, refreshStatusAndBranches, t]);

  React.useEffect(() => {
    if (!currentDirectory || !visible) return;
    setActiveDirectory(currentDirectory);
    void ensureAll(currentDirectory, git);
  }, [currentDirectory, ensureAll, git, setActiveDirectory, visible]);

  React.useEffect(() => {
    if (!visible || mode !== 'working' || !currentDirectory || changeEntries.length === 0) return;
    const orderedPaths = Array.from(new Set([
      ...stagedChangeEntries.map((entry) => entry.path),
      ...visibleChangePaths,
      ...changeEntries.slice(0, 20).map((entry) => entry.path),
    ])).filter(Boolean);
    if (orderedPaths.length === 0) return;
    const timeoutId = window.setTimeout(() => {
      void prefetchDiffs(currentDirectory, git, orderedPaths, { maxFiles: 40 });
    }, 120);
    return () => window.clearTimeout(timeoutId);
  }, [changeEntries, currentDirectory, git, mode, prefetchDiffs, stagedChangeEntries, visibleChangePaths, visible]);

  React.useEffect(() => {
    if (!visible) return;
    if (route.type !== 'diff') {
      setDiffLoadError(null);
      return;
    }
    const cacheKey = diffCacheKey(route.path, route.staged);
    setUnavailablePath(null);
    if (!currentDirectory || getDiff(currentDirectory, cacheKey)) {
      setDiffLoadError(null);
      return;
    }

    let cancelled = false;
    const requestRuntime = getRuntimeKey();
    setDiffLoadError(null);
    if (!git.getGitFileDiff) {
      setDiffLoadError('Diff is unavailable on this runtime');
      return;
    }
    const previousPath = changeEntries.find((entry) => entry.path === route.path)?.previousPath;
    void git.getGitFileDiff(currentDirectory, { path: route.path, staged: route.staged || undefined, previousPath })
      .then((response) => {
        if (cancelled) return;
        setDiff(currentDirectory, cacheKey, {
          original: response.original ?? '',
          modified: response.modified ?? '',
          isBinary: response.isBinary,
          submodule: response.submodule,
        }, requestRuntime);
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof GitPathUnavailableError && error.reason !== 'path_not_found') {
          setUnavailablePath({ key: `${currentDirectory}\u0000${route.path}`, reason: error.reason });
          return;
        }
        if (error instanceof GitPathUnavailableError) {
          void fetchStatus(currentDirectory, git, { force: true, silent: true });
        }
        setDiffLoadError(error instanceof Error ? error.message : String(error));
      });

    return () => {
      cancelled = true;
    };
  }, [changeEntries, currentDirectory, diffRetryNonce, fetchStatus, getDiff, git, route, setDiff, visible]);

  const handleApplyIdentity = async (profile: GitIdentityProfile) => {
    if (!currentDirectory || isApplyingIdentity) return;
    setIsApplyingIdentity(true);
    try {
      const outcome = await applyIdentityToRepository({ directory: currentDirectory, identity: profile }, git);
      if (outcome.status === 'failed') {
        toast.error(t('gitView.toast.applyIdentityFailed'));
        return;
      }
      toast.success(t('gitView.toast.appliedIdentity', { name: identityDisplayName(profile, t) }));
      await useGitStore.getState().fetchIdentity(currentDirectory, git);
    } finally {
      setIsApplyingIdentity(false);
    }
  };

  const moveChangePaths = React.useCallback(async (paths: string[], direction: 'stage' | 'unstage') => {
    if (!currentDirectory || paths.length === 0) return;
    try {
      if (direction === 'stage') {
        if (paths.length > 1) await stageGitFiles(currentDirectory, paths);
        else await stageGitFile(currentDirectory, paths[0]);
      } else {
        if (paths.length > 1) await unstageGitFiles(currentDirectory, paths);
        else await unstageGitFile(currentDirectory, paths[0]);
      }
      await refreshStatusAndBranches(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : direction === 'stage'
        ? t('gitView.toast.stageFileFailed')
        : t('gitView.toast.unstageFileFailed'));
    }
  }, [currentDirectory, refreshStatusAndBranches, t]);

  const handleViewChangeDiff = React.useCallback((path: string, staged = false) => {
    setRoute({ type: 'diff', path, staged });
  }, [setRoute]);

  const handleRevertFile = React.useCallback(async (filePath: string) => {
    if (!currentDirectory) return;
    setRevertingPaths((previous) => new Set(previous).add(filePath));
    try {
      await git.revertGitFile(currentDirectory, filePath);
      toast.success(t('gitView.toast.revertedFile', { path: filePath }));
      await refreshStatusAndBranches(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.toast.revertFailed'));
    } finally {
      setRevertingPaths((previous) => {
        const next = new Set(previous);
        next.delete(filePath);
        return next;
      });
    }
  }, [currentDirectory, git, refreshStatusAndBranches, t]);

  const handleRevertAll = React.useCallback(async (paths: string[]) => {
    if (!currentDirectory || paths.length === 0 || isRevertingAll) return;
    const uniquePaths = Array.from(new Set(paths));
    setIsRevertingAll(true);
    setRevertingPaths(new Set(uniquePaths));
    try {
      const result = await settleGitFileReverts(
        uniquePaths,
        (filePath) => git.revertGitFile(currentDirectory, filePath),
        REVERT_PATHS_CONCURRENCY,
      );
      await refreshStatusAndBranches(false);
      if (result.failures.length === 0) {
        toast.success(uniquePaths.length === 1
          ? t('gitView.toast.revertedFilesSingle', { count: uniquePaths.length })
          : t('gitView.toast.revertedFilesPlural', { count: uniquePaths.length }));
      } else if (result.failures.length === uniquePaths.length) {
        toast.error(result.failures[0]?.error?.message ?? t('gitView.toast.revertFailed'));
      } else {
        const successCount = uniquePaths.length - result.failures.length;
        toast.warning(successCount === 1
          ? t('gitView.toast.revertedSomeSingle', { success: successCount, failed: result.failures.length })
          : t('gitView.toast.revertedSomePlural', { success: successCount, failed: result.failures.length }));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.toast.revertFailed'));
    } finally {
      setRevertingPaths(new Set());
      setIsRevertingAll(false);
    }
  }, [currentDirectory, git, isRevertingAll, refreshStatusAndBranches, t]);

  const handleInsertHighlights = React.useCallback((highlights: string[]) => {
    const normalized = highlights.map((text) => text.trim()).filter(Boolean);
    if (normalized.length === 0) {
      setGeneratedHighlights([]);
      return;
    }
    setCommitMessage((current) => `${current.trim()}${current.trim() ? '\n\n' : ''}${normalized.join('\n')}`.trim());
    setGeneratedHighlights([]);
  }, []);

  const handleCommit = async () => {
    if (!currentDirectory) return;
    if (!commitMessage.trim()) {
      toast.error(t('gitView.toast.enterCommitMessage'));
      return;
    }
    const filesToCommit = stagedChangeEntries.map((file) => file.path).sort();
    if (filesToCommit.length === 0) {
      toast.error(t('gitView.toast.selectFileToCommit'));
      return;
    }

    setCommitAction('commit');
    try {
      if (!git.createGitCommit) throw new Error('Git commit is unavailable on this runtime');
      const commit = await git.createGitCommit(currentDirectory, commitMessage.trim(), { files: filesToCommit });
      commitCelebration.committed(commit.summary);
      setCommitMessage('');
      setGeneratedHighlights([]);
      await refreshStatusAndBranches(false);
    } catch (error) {
      toast.error(error instanceof Error ? gitRequestErrorMessage(error, t) : t('gitView.toast.createCommitFailed'));
    } finally {
      setCommitAction(null);
    }
  };

  const conflictCount = React.useMemo(
    () => (status?.files ?? []).filter(isConflictedStatusFile).length,
    [status?.files],
  );
  const mergeInProgress = Boolean(status?.mergeInProgress?.head);

  const handleContinueOperation = React.useCallback(async () => {
    if (!currentDirectory) return;
    try {
      if (mergeInProgress) {
        if (!git.continueMerge) throw new Error('Git continue merge is unavailable on this runtime');
        const result = await git.continueMerge(currentDirectory);
        if (result.conflict) {
          openConflictDialog(result.conflictFiles ?? [], 'merge');
          toast.error(t('gitView.toast.mergeConflictsDetected'));
        } else {
          toast.success(t('gitView.toast.mergeCompleted'));
        }
      } else {
        if (!git.continueRebase) throw new Error('Git continue rebase is unavailable on this runtime');
        const result = await git.continueRebase(currentDirectory);
        if (result.conflict) {
          openConflictDialog(result.conflictFiles ?? [], 'rebase');
          toast.error(t('gitView.toast.rebaseConflictsDetected'));
        } else {
          toast.success(t('gitView.toast.rebaseStepCompleted'));
        }
      }
      await refreshStatusAndBranches(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.toast.continueOperationFailed'));
    }
  }, [currentDirectory, git, mergeInProgress, openConflictDialog, refreshStatusAndBranches, t]);

  const abortOperation = React.useCallback(async (operation: 'merge' | 'rebase') => {
    if (!currentDirectory) return;
    try {
      if (operation === 'merge') {
        if (!git.abortMerge) throw new Error('Git abort merge is unavailable on this runtime');
        await git.abortMerge(currentDirectory);
        toast.success(t('gitView.toast.mergeAborted'));
      } else {
        if (!git.abortRebase) throw new Error('Git abort rebase is unavailable on this runtime');
        await git.abortRebase(currentDirectory);
        toast.success(t('gitView.toast.rebaseAborted'));
      }
      await refreshStatusAndBranches(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.toast.abortOperationFailed'));
    }
  }, [currentDirectory, git, refreshStatusAndBranches, t]);

  const handleResolveWithAIFromBanner = React.useCallback(() => {
    const filesWithConflicts = (status?.files ?? []).filter(isConflictedStatusFile).map((file) => file.path);
    openConflictDialog(filesWithConflicts, mergeInProgress ? 'merge' : 'rebase');
  }, [mergeInProgress, openConflictDialog, status?.files]);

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
        getActionLabel: (path: string) => t('gitView.changes.unstageFileAria', { path }),
        onActionFile: (path: string) => void moveChangePaths([path], 'unstage'),
        onActionAll: (paths: string[]) => void moveChangePaths(paths, 'unstage'),
        onViewDiff: (path: string) => handleViewChangeDiff(path, true),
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
        getActionLabel: (path: string) => t('gitView.changes.stageFileAria', { path }),
        onActionFile: (path: string) => void moveChangePaths([path], 'stage'),
        onActionAll: (paths: string[]) => void moveChangePaths(paths, 'stage'),
        onViewDiff: (path: string) => handleViewChangeDiff(path, false),
        onRevertFile: handleRevertFile,
      });
    }

    return groups;
  }, [handleRevertFile, handleViewChangeDiff, moveChangePaths, stagedChangeEntries, t, unstagedChangeEntries]);

  const nestedRepoPicker = repositoryOptions ? (
    <NestedRepoPicker
      repositories={repositoryOptions}
      selectedRepository={gitDirectory ?? null}
      onSelectRepository={(repository) => {
        if (!rootDirectory) return;
        selectNestedRepo(rootDirectory, repository);
      }}
      repositoryRoot={rootDirectory || undefined}
    />
  ) : null;

  const renderListState = (state: React.ReactNode) => (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <header className={cn(MOBILE_HEADER_CLASS, 'text-foreground')}>
        {onClose ? (
          <button
            type="button"
            className={MOBILE_HEADER_BUTTON_CLASS}
            aria-label={t('mobile.surface.closeAria')}
            onClick={onClose}
            style={{ touchAction: 'manipulation' }}
          >
            <Icon name="close" className="size-5" />
          </button>
        ) : null}
        <div className="min-w-0 flex-1 px-1">
          <h2 className={MOBILE_HEADER_TITLE_CLASS}>{t('mobile.nav.changes')}</h2>
          <p className="truncate typography-micro text-muted-foreground">
            {status?.current || currentDirectory || ''}
          </p>
        </div>
        {nestedRepoPicker}
      </header>
      <div className="min-h-0 flex-1">{state}</div>
    </div>
  );

  if (!currentDirectory) {
    return renderListState(<MobileChangesState message={t('gitView.empty.selectSessionOrDirectory')} />);
  }

  if (repository.unreadable) {
    return renderListState(
      <GitRepositoryUnreadableState directory={repository.unreadable.directory} message={repository.unreadable.message} />,
    );
  }

  if (rootIsGitRepo === false && isGitRepo !== true) {
    return renderListState(
      <NestedRepoResolutionStates
        root={rootDirectory}
        rootIsGitRepo={rootIsGitRepo}
        resolvedIsGitRepo={isGitRepo}
        nestedRepos={nestedRepos}
        onRetryDiscovery={() => {
          if (rootDirectory) void ensureNestedRepos(rootDirectory, { force: true });
        }}
      />
    );
  }

  if (isLoadingStatus && isGitRepo === null) {
    return renderListState(<MobileChangesState loading message={t('gitView.loading.checkingRepository')} />);
  }

  if (route.type === 'diff') {
    return (
      <MobileDiffDetail
        path={route.path}
        previousPath={selectedFileEntry?.previousPath}
        diff={selectedDiff}
        staged={route.staged}
        fileExists={Boolean(selectedFileEntry)}
        unavailableReason={unavailablePath?.key === `${currentDirectory}\u0000${route.path}` ? unavailablePath.reason : null}
        error={diffLoadError}
        onBack={() => setRoute({ type: 'list' })}
        onRetry={() => setDiffRetryNonce((value) => value + 1)}
      />
    );
  }

  if (route.type === 'turn') {
    return (
      <MobileDiffDetail
        path={route.path}
        subtitle={t('diffView.scope.lastTurn')}
        diff={turnDiffData.get(route.path) ?? null}
        fileExists={turnFiles.some((file) => file.path === route.path)}
        onBack={() => setRoute(LIST_ROUTE)}
      />
    );
  }

  const modeLabel = mode === 'branch' ? t('diffView.scope.branch') : mode === 'commit' ? t('commitComparison.mode') : mode === 'turn' ? t('diffView.scope.lastTurn') : t('mobile.nav.changes');
  const sourceLabel = mode === 'branch' && branchBase
    ? branchRefLabel(branchBase)
    : mode === 'commit' ? selectedCommitHash?.slice(0, 8) : null;
  if (activeComparisonPath && activeComparisonDiff) {
    return (
      <MobileDiffDetail
        path={activeComparisonPath}
        previousPath={comparison.files?.find((file) => file.path === activeComparisonPath)?.previousPath}
        subtitle={[modeLabel, sourceLabel].filter(Boolean).join(' · ')}
        diff={activeFullComparisonDiff ?? (activeComparisonDiff.status === 'ready' ? activeComparisonDiff.diff : null)}
        fileExists={!comparison.files || comparison.files.some((file) => file.path === activeComparisonPath)}
        error={comparison.error ?? (activeComparisonDiff.status === 'error' ? activeComparisonDiff.message : null)}
        onBack={() => setRoute(LIST_ROUTE)}
        onRetry={() => {
          if (comparison.error) void comparison.refresh();
          setComparisonRetry((value) => value + 1);
        }}
        onExpandContextRequest={activeComparisonDiff.status === 'ready'
          ? (request) => setContextExpansion({ source: activeComparisonDiff, request })
          : undefined}
        pendingContextExpansion={pendingContextExpansion}
        contextLoading={pendingContextExpansion !== null && !activeFullComparisonDiff}
      />
    );
  }

  const renderComparison = () => {
    if (mode === 'branch' && !branchBase) {
      return <MobileChangesState
        loading={!detectedBaseSettled || branches === null}
        message={detectedBaseSettled ? t('gitView.pr.toast.baseBranchRequired') : t('diffView.branch.resolvingBase')}
      />;
    }
    if (mode === 'commit' && !selectedCommitHash) {
      return <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        {commitComparison.loading && <Icon name="loader-4" className="size-5 animate-spin text-muted-foreground" />}
        <p className="typography-ui-label text-muted-foreground">{commitComparison.loading ? t('diffView.state.loadingChanges') : commitComparison.error ?? t('commitComparison.noCommits')}</p>
        {commitComparison.error && <Button variant="outline" size="lg" onClick={() => void commitComparison.refresh()}>{t('diffView.actions.retry')}</Button>}
      </div>;
    }
    if (comparison.error) {
      return <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="typography-ui-label font-semibold">{t('diffView.state.failedToLoadDiff')}</p>
        <p className="typography-meta text-muted-foreground">{comparison.error}</p>
        <Button variant="outline" size="lg" onClick={() => void comparison.refresh()}>{t('diffView.actions.retry')}</Button>
      </div>;
    }
    if (!comparisonFiles) return <MobileChangesState loading message={t('diffView.state.loadingChanges')} />;
    if (comparisonFiles.length === 0) {
      return <MobileChangesState icon={mode === 'branch'} message={mode === 'commit'
        ? t('commitComparison.emptyDiff')
        : t('diffView.branch.empty', { base: sourceLabel ?? '' })} />;
    }
    return <MobileComparisonFileList files={comparisonFiles} onSelect={(path) => {
      if (comparison.key) setRoute({ type: 'comparison', path, sourceKey: comparison.key });
    }} />;
  };

  const renderTurn = () => {
    if (turnDiffError) {
      return <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="typography-ui-label font-semibold">{t('diffView.state.failedToLoadDiff')}</p>
        <p className="typography-meta text-muted-foreground">{turnDiffError}</p>
        <Button variant="outline" size="lg" onClick={retryTurnDiff}>{t('diffView.actions.retry')}</Button>
      </div>;
    }
    if ((!hasTurnData || turnFileRequest) && currentSessionId) return <MobileChangesState loading message={t('diffView.state.loadingChanges')} />;
    if (turnFiles.length === 0) return <MobileChangesState message={t('diffView.state.noLastTurnChanges')} />;
    return <MobileComparisonFileList files={turnFiles} onSelect={(path) => setRoute({ type: 'turn', path })} />;
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-edge px-3 py-2">
        {onClose ? (
          <button
            type="button"
            className={MOBILE_HEADER_BUTTON_CLASS}
            aria-label={t('mobile.surface.closeAria')}
            onClick={onClose}
            style={{ touchAction: 'manipulation' }}
          >
            <Icon name="close" className="size-5" />
          </button>
        ) : null}
        <DropdownMenu open={modeMenuOpen} onOpenChange={setModeMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className={dropdownTriggerVariants({ size: 'mobile' })} data-mobile-comparison-trigger aria-label={t('diffView.scope.selectorAria')}>
              <span>{modeLabel}</span>
              <Icon name="arrow-down-s" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup value={mode} onValueChange={(value) => {
              if (value === 'working' || value === 'turn' || value === 'branch' || value === 'commit') changeMode(value);
            }}>
              <DropdownMenuRadioItem value="working" className="min-h-8 items-center">{t('mobile.nav.changes')}</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="turn" className="min-h-8 items-center">{t('diffView.scope.lastTurn')}</DropdownMenuRadioItem>
              {showBranchOption && <DropdownMenuRadioItem value="branch" className="min-h-8 items-center">{t('diffView.scope.branch')}</DropdownMenuRadioItem>}
              <DropdownMenuRadioItem value="commit" className="min-h-8 items-center">{t('commitComparison.mode')}</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {nestedRepoPicker}
        {visible && mode === 'branch' && (
          <BranchComparisonSelector mobile key={JSON.stringify([ownerKey, currentBranch])}
            branches={branches?.all ?? []} defaultBranches={branches?.defaultBranches} primaryRemote={primaryRemote} currentBranch={currentBranch} base={branchBase}
            automatic={branchBaseSource !== 'chosen'}
            onSelect={(base) => { if (currentDirectory && currentBranch) setBaseOverride(currentDirectory, currentBranch, base); }}
            onSelectAutomatic={() => { if (currentDirectory && currentBranch) clearBaseOverride(currentDirectory, currentBranch); }} />
        )}
        {visible && mode === 'commit' && (
          <CommitComparisonSelector mobile key={JSON.stringify([ownerKey, currentBranch])}
            commits={commitComparison.commits} selectedHash={selectedCommitHash}
            loading={commitComparison.loading} error={commitComparison.error}
            onSelect={commitComparison.select} onRefresh={() => void commitComparison.refresh()} />
        )}
      </header>
      {mode === 'working' && (
        <div className="flex shrink-0 items-center gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <BranchSelector
              currentBranch={status?.current}
              localBranches={localBranches}
              remoteBranches={remoteBranches}
              branchInfo={branches?.branches}
              currentBranchAhead={status?.ahead}
              onCheckout={(branch) => void handleCheckoutBranch(branch)}
              onCreate={handleCreateBranch}
              disabled={isLoadingStatus}
              directory={currentDirectory}
              switchBlockedNotice={(status?.files?.length ?? 0) > 0 ? t('gitView.branch.switchBlockedNotice') : null}
            />
          </div>
          {transfers.controls}
          <MobileIdentityMenu
            active={activeIdentityProfile}
            identities={availableIdentities}
            isApplying={isApplyingIdentity}
            applicability={(identity) => identityApplicability(identity, primaryRemoteTraits)}
            onSelect={(profile) => void handleApplyIdentity(profile)}
          />
        </div>
      )}
      {transfers.feedback}
      {mode === 'working' && (
        <InProgressOperationBanner
          mergeInProgress={status?.mergeInProgress}
          rebaseInProgress={status?.rebaseInProgress}
          onContinue={handleContinueOperation}
          onAbort={() => abortOperation(mergeInProgress ? 'merge' : 'rebase')}
          onResolveWithAI={handleResolveWithAIFromBanner}
          conflictCount={conflictCount}
          isLoading={commitAction !== null}
        />
      )}
      {mode === 'turn' ? (
        <div className="min-h-0 flex-1">{renderTurn()}</div>
      ) : mode !== 'working' ? (
        <div className="min-h-0 flex-1">{renderComparison()}</div>
      ) : changeEntries.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-hidden px-2 pt-1">
            <ChangesPanel
              groups={changeGroups}
              diffStats={status?.diffStats}
              revertingPaths={revertingPaths}
              onRevertAll={handleRevertAll}
              isRevertingAll={isRevertingAll}
              headerBackgroundClassName="bg-transparent"
              onVisiblePathsChange={setVisibleChangePaths}
            />
          </div>
          <div data-keyboard-rider="" className="tr-mobile-commit-bar shrink-0 border-t border-edge-muted bg-background px-4 py-3">
            <div className="flex flex-col gap-2">
              <AIHighlightsBox highlights={generatedHighlights} onInsert={handleInsertHighlights} />
              <CommitInput
                value={commitMessage}
                onChange={setCommitMessage}
                placeholder={t('gitView.commit.messagePlaceholder')}
                disabled={commitAction !== null}
                isMobile
                hasTouchInput
              />
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate typography-micro text-muted-foreground">
                  {stagedChangeEntries.length === 0 ? t('gitView.commit.stageFilesHint') : null}
                </span>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={() => void handleCommit()}
                  disabled={!commitMessage.trim() || stagedChangeEntries.length === 0 || commitAction !== null}
                  aria-label={t('gitView.commit.commitAria')}
                  style={{ touchAction: 'manipulation' }}
                >
                  <Icon name={commitAction !== null ? 'loader-4' : 'check'} className={cn('size-4', commitAction !== null && 'animate-spin')} />
                  {commitAction !== null ? t('gitView.commit.committing') : t('gitView.commit.commit')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <MobileCleanState />
        </div>
      )}
      {currentDirectory && (
        <ConflictDialog
          open={conflictDialogOpen}
          onOpenChange={setConflictDialogOpen}
          conflictFiles={conflictFiles}
          directory={currentDirectory}
          operation={conflictOperation}
          onAbort={() => void abortOperation(conflictOperation)}
          onNavigatedToChat={onNavigatedToChat}
        />
      )}
      <MobileDirtySwitchDialog
        open={pendingDirtySwitchBranch !== null}
        onOpenChange={(open) => { if (!open) setPendingDirtySwitchBranch(null); }}
        targetBranch={pendingDirtySwitchBranch ?? ''}
        changedFileCount={status?.files?.length ?? 0}
        onCommitAndSwitch={(message) => commitAndSwitchBranch(message, {
          targetBranch: pendingDirtySwitchBranch,
          directory: currentDirectory,
          sourceBranch: status?.current ?? null,
          git,
          toast,
          t,
          refreshStatusAndBranches,
          closeDialog: () => setPendingDirtySwitchBranch(null),
          performCheckout,
        })}
        onGenerateMessage={async () => ''}
        onRevertAndSwitch={async () => {
          const branch = pendingDirtySwitchBranch;
          if (!branch || !currentDirectory) return;
          await handleRevertAll((status?.files ?? []).map((file) => file.path));
          const fresh = await git.getGitStatus(currentDirectory);
          if (!fresh.isClean && (fresh.files?.length ?? 0) > 0) {
            toast.error(t('gitView.dirtySwitch.revertIncomplete'));
            return;
          }
          setPendingDirtySwitchBranch(null);
          await performCheckout(branch);
        }}
      />
    </div>
  );
};

const MobileIdentityMenu: React.FC<{
  active: GitIdentityProfile | null;
  identities: GitIdentityProfile[];
  isApplying: boolean;
  applicability: (identity: GitIdentityProfile) => ReturnType<typeof identityApplicability>;
  onSelect: (profile: GitIdentityProfile) => void;
}> = ({ active, identities, isApplying, applicability, onSelect }) => {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="min-w-0 max-w-[10rem] shrink justify-start gap-1.5 px-2 py-1 typography-ui-label"
          disabled={isApplying || identities.length === 0}
          aria-label={t('gitView.header.identityTooltip')}
        >
          {isApplying ? (
            <Icon name="loader-4" className="size-4 animate-spin" />
          ) : (
            <Icon name="user" className="size-4 text-muted-foreground" />
          )}
          <span className="git-identity-label min-w-0 flex-1 truncate text-start">
            {active ? identityDisplayName(active, t) : t('gitView.header.noIdentity')}
          </span>
          <Icon name="arrow-down-s" className="size-4 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 overflow-y-auto">
        {identities.length === 0 ? (
          <div className="px-2 py-1.5">
            <p className="typography-meta text-muted-foreground">{t('gitView.header.noProfiles')}</p>
          </div>
        ) : null}
        {identities.map((identity) => {
          const availability = applicability(identity);
          return (
            <DropdownMenuItem
              key={identity.id}
              disabled={!availability.applicable}
              onClick={() => onSelect(identity)}
            >
              <Icon name="user" className="me-2 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{identityDisplayName(identity, t)}</span>
              {availability.applicable ? null : (
                <span className="typography-micro text-muted-foreground">
                  {describeIdentityApplicability(availability, t)}
                </span>
              )}
              {active?.id === identity.id ? <Icon name="check" className="ms-2 size-4 text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const MobileChangesState: React.FC<{
  message: string;
  description?: string;
  loading?: boolean;
  icon?: boolean;
}> = ({ message, description, loading = false, icon = false }) => (
  <div className="flex h-full items-center justify-center px-6 text-center">
    <div className="flex max-w-sm flex-col items-center gap-2">
      {loading ? <Icon name="loader-4" className="size-5 animate-spin text-muted-foreground" /> : null}
      {icon ? <Icon name="git-branch" className="size-6 text-muted-foreground" /> : null}
      <p className="typography-ui-label font-semibold text-foreground">{message}</p>
      {description ? <p className="typography-meta text-muted-foreground">{description}</p> : null}
    </div>
  </div>
);

const MobileCleanState: React.FC = () => {
  const { t } = useI18n();
  const description = useGitCleanLine(t('mobile.changes.cleanDescription'));
  return <MobileChangesState icon message={t('gitView.empty.cleanTitle')} description={description} />;
};

const MobileDiffDetail: React.FC<{
  path: string;
  previousPath?: string;
  subtitle?: string;
  diff: MobileDiffData | null;
  staged?: boolean;
  fileExists: boolean;
  unavailableReason?: 'nested_repository' | 'untracked_directory' | null;
  error?: string | null;
  onBack: () => void;
  onRetry?: () => void;
  onExpandContextRequest?: (request: ContextExpansionRequest) => void;
  pendingContextExpansion?: ContextExpansionRequest | null;
  contextLoading?: boolean;
}> = ({ path, previousPath, subtitle, diff, staged = false, fileExists, unavailableReason = null, error = null, onBack, onRetry, onExpandContextRequest, pendingContextExpansion, contextLoading }) => {
  const { t } = useI18n();
  const language = React.useMemo(() => getLanguageFromExtension(path) || 'text', [path]);
  const wholeFileComment = useWholeFileComment({ fileLabel: path });
  const trimmedPath = path.replace(/\/$/, '');
  const lastSlash = trimmedPath.lastIndexOf('/');
  const fileName = trimmedPath.slice(lastSlash + 1);
  const folder = lastSlash > 0 ? trimmedPath.slice(0, lastSlash) : null;
  const location = previousPath ? `${previousPath} → ${folder ?? fileName}` : folder;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
      <header className={cn(MOBILE_HEADER_CLASS, 'border-b border-edge text-foreground')}>
        <button
          type="button"
          className={MOBILE_HEADER_BUTTON_CLASS}
          aria-label={t('header.actions.backAria')}
          onClick={onBack}
        >
          <Icon name="arrow-left" className="size-5" />
        </button>
        <div className="min-w-0 flex-1 px-1" title={previousPath ? `${previousPath} → ${path}` : path}>
          <h2 dir="ltr" className={cn('tr-ui-start-align truncate', MOBILE_HEADER_TITLE_CLASS)}>{fileName}</h2>
          <p className="flex min-w-0 items-baseline gap-1.5 typography-micro text-muted-foreground">
            {location ? <span dir="ltr" className="tr-ui-start-align min-w-0 truncate">{location}</span> : null}
            {location && subtitle ? <span aria-hidden className="shrink-0 opacity-60">·</span> : null}
            {subtitle ? <span className="min-w-0 max-w-full shrink-0 truncate">{subtitle}</span> : null}
          </p>
        </div>
        <button
          type="button"
          className={cn(
            MOBILE_HEADER_BUTTON_CLASS,
            wholeFileComment.isOpen ? 'text-foreground' : 'text-muted-foreground',
          )}
          aria-label={t('inlineComment.actions.commentOnFile')}
          aria-pressed={wholeFileComment.isOpen}
          title={t('inlineComment.actions.commentOnFile')}
          onClick={wholeFileComment.toggle}
        >
          <Icon name="chat-1" className="size-5" />
        </button>
      </header>
      {wholeFileComment.cards}
      {wholeFileComment.editor}
      <div className="min-h-0 flex-1 overflow-hidden">
        {!fileExists ? (
          <MobileChangesState icon message={t('mobile.changes.diffDetail.missingTitle')} description={t('mobile.changes.diffDetail.missingDescription')} />
        ) : unavailableReason === 'nested_repository' ? (
          <MobileChangesState icon message={t('diffView.unavailable.nestedRepositoryTitle')} description={t('diffView.unavailable.nestedRepositoryDescription')} />
        ) : unavailableReason === 'untracked_directory' ? (
          <MobileChangesState icon message={t('diffView.unavailable.untrackedDirectoryTitle')} description={t('diffView.unavailable.untrackedDirectoryDescription')} />
        ) : error ? (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <div className="flex max-w-sm flex-col items-center gap-3">
              <p className="typography-ui-label font-semibold text-foreground">{t('mobile.changes.diffDetail.loadFailed')}</p>
              <p className="typography-meta text-muted-foreground">{error}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => onRetry?.()}>{t('diffView.actions.retry')}</Button>
            </div>
          </div>
        ) : !diff ? (
          <MobileChangesState loading message={t('diffView.state.loadingDiff')} />
        ) : diff.submodule ? (
          <div className="p-3"><SubmoduleDiffSummary state={diff.submodule} staged={staged} /></div>
        ) : diff.isBinary ? (
          <MobileChangesState icon message={t('diffView.binary.unavailable')} />
        ) : isOfficePreviewFile(path) && isDocumentVersions(diff.original, diff.modified) ? (
          <ScrollableOverlay outerClassName="h-full" className="p-3" disableHorizontal data-diff-virtual-root data-diff-virtual-content>
            <OfficeDocumentDiff
              filePath={path}
              original={diff.original}
              modified={diff.modified}
              renderText={(text) => (
                <PierreDiffViewer
                  original={text.original}
                  modified={text.modified}
                  language="text"
                  fileName={path}
                  renderSideBySide={false}
                  wrapLines={true}
                  layout="inline"
                />
              )}
            />
          </ScrollableOverlay>
        ) : previousPath && (diff.fileDiff ? diff.fileDiff.hunks.length === 0 : diff.original === diff.modified) ? (
          <MobileChangesState icon message={t('diffView.change.renamedFrom', { from: previousPath })} />
        ) : isImageFile(path) && !diff.fileDiff ? (
          <MobileChangesState icon message={t('mobile.changes.diffDetail.imageUnavailable')} />
        ) : (
          <ScrollableOverlay
            outerClassName="h-full"
            className="p-3"
            useScrollShadow
            disableHorizontal
            data-diff-virtual-root
            data-diff-virtual-content
          >
            <PierreDiffViewer
              original={diff.original}
              modified={diff.modified}
              fileDiff={diff.fileDiff}
              language={language}
              fileName={path}
              renderSideBySide={false}
              wrapLines={true}
              layout="inline"
              onExpandContextRequest={onExpandContextRequest}
              pendingContextExpansion={pendingContextExpansion}
              contextLoading={contextLoading}
            />
          </ScrollableOverlay>
        )}
      </div>
    </div>
  );
};

type ComparisonFileListItem = { path: string; status: string; insertions: number; deletions: number; previousPath?: string };

const MobileComparisonFileList: React.FC<{ files: ComparisonFileListItem[]; onSelect: (path: string) => void }> = ({ files, onSelect }) => {
  const { t } = useI18n();
  return (
    <ScrollableOverlay outerClassName="h-full" className="px-2 py-1" useScrollShadow disableHorizontal>
      <ul aria-label={t('gitView.changes.changedFilesAria')} className="flex flex-col">
        {files.map((file) => {
          const statusLabel = file.status === 'A' ? t('diffView.change.new')
            : file.status === 'D' ? t('diffView.change.deleted')
            : file.status === 'R' ? t('diffView.change.renamed')
            : file.status === 'C' ? t('diffView.change.copied') : t('diffView.change.modified');
          const statusColor = file.status === 'A' ? 'var(--status-success)' : file.status === 'D' ? 'var(--status-error)'
            : file.status === 'R' || file.status === 'C' ? 'var(--status-info)' : 'var(--status-warning)';
          return <li key={file.path}>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-start touch-manipulation focus:outline-none active:bg-interactive-hover"
              onClick={() => onSelect(file.path)}
            >
              <span className="w-4 shrink-0 text-center typography-micro font-semibold uppercase" style={{ color: statusColor }} aria-label={statusLabel}>{file.status}</span>
              <FileTypeIcon filePath={file.path} className="size-3.5 shrink-0" />
              <ChangedPathLabel path={file.path} from={file.previousPath} nameFirst className="flex-1 typography-ui-label" />
              {(file.insertions > 0 || file.deletions > 0) && <ChangeStats insertions={file.insertions} deletions={file.deletions} hideZero />}
            </button>
          </li>;
        })}
      </ul>
    </ScrollableOverlay>
  );
};
