import * as React from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { dropdownTriggerVariants } from '@/components/ui/dropdown-trigger';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { toast } from '@/components/ui';
import { Icon } from "@/components/icon/Icon";
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useInputStore } from '@/sync/input-store';
import { rankByQuery } from '@/lib/search/fuzzySearch';
import { getGitCommitSummaries } from '@/lib/gitApi';
import { loadMagicPrompts } from '@/lib/magicPrompts';
import {
  abortIntegrate,
  computeIntegratePlan,
  continueIntegrate,
  integrateWorktreeCommits,
  getIntegrateConflictDetails,
  isCherryPickInProgress,
  listIntegrateStates,
  type IntegrateCleanupRequest,
  type IntegrateCleanupResult,
  type IntegrateConflictDetails,
  type IntegrateInProgress,
  type IntegratePlan,
} from '@/lib/git/integrateWorktreeCommits';
import { cleanupOutcomeOf, cleanupRequestOf } from '@/lib/git/integrateCleanup';
import type { WorktreeMetadata } from '@/types/worktree';
import { useI18n } from '@/lib/i18n';
import { ButtonTooltip } from '@/components/ui/action-toolbar';

type IntegrateUiState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; plan: IntegratePlan }
  | { kind: 'running'; plan: IntegratePlan }
  | { kind: 'conflict'; state: IntegrateInProgress; details: IntegrateConflictDetails };

export const IntegrateCommitsSection: React.FC<{
  repoRoot: string;
  sourceBranch: string;
  worktreeMetadata: WorktreeMetadata;
  localBranches: string[];
  defaultTargetBranch: string;
  refreshKey?: number;
  onRefresh?: () => void;
  onCleanupComplete?: () => void;
  showHeader?: boolean;
}> = ({
  repoRoot,
  sourceBranch,
  worktreeMetadata,
  localBranches,
  defaultTargetBranch,
  refreshKey,
  onRefresh,
  onCleanupComplete,
  showHeader = true,
}) => {
  const { t } = useI18n();
  const currentSessionId = useSessionUIStore((s) => s.currentSessionId);
  const [branchDropdownOpen, setBranchDropdownOpen] = React.useState(false);
  const [branchSearch, setBranchSearch] = React.useState('');
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const filteredBranches = React.useMemo(
    () => rankByQuery(localBranches, branchSearch, (branch) => [branch]),
    [localBranches, branchSearch]
  );

  const [targetBranch, setTargetBranch] = React.useState<string>(defaultTargetBranch);
  React.useEffect(() => {
    setTargetBranch(defaultTargetBranch);
  }, [defaultTargetBranch]);

  React.useEffect(() => {
    if (branchDropdownOpen) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [branchDropdownOpen]);

  const isEligible = Boolean(
    repoRoot && sourceBranch && targetBranch && targetBranch !== 'HEAD' && sourceBranch !== targetBranch
  );

  const [ui, setUi] = React.useState<IntegrateUiState>({ kind: 'idle' });
  const [showAllCommits, setShowAllCommits] = React.useState(false);
  const [cleanupWorktree, setCleanupWorktree] = React.useState(true);
  React.useEffect(() => {
    if (ui.kind !== 'conflict') return;
    setCleanupWorktree(ui.state.cleanupSourceWorktree !== false);
  }, [ui]);
  const [commitSummaries, setCommitSummaries] = React.useState<Array<{ sha: string; short: string; subject: string }>>([]);

  const cleanupRequest = React.useMemo<IntegrateCleanupRequest | undefined>(
    () => cleanupRequestOf(cleanupWorktree, worktreeMetadata.path),
    [cleanupWorktree, worktreeMetadata.path],
  );

  const conflictStorageKey = React.useMemo(() => {
    if (!currentSessionId) return null;
    return `pialo.integrate.conflict:${currentSessionId}`;
  }, [currentSessionId]);

  const conflictMatchesScope = React.useCallback(
    (candidate: IntegrateUiState): candidate is Extract<IntegrateUiState, { kind: 'conflict' }> =>
      candidate.kind === 'conflict'
      && candidate.state.repoRoot === repoRoot
      && candidate.state.sourceBranch === sourceBranch,
    [repoRoot, sourceBranch]
  );

  React.useEffect(() => {
    if (!conflictStorageKey || typeof window === 'undefined') return;
    const raw = window.localStorage.getItem(conflictStorageKey);
    if (!raw) return;
    let cancelled = false;
    try {
      const parsed = JSON.parse(raw) as IntegrateInProgress;
      if (!parsed?.tempWorktreePath || parsed.repoRoot !== repoRoot) {
        window.localStorage.removeItem(conflictStorageKey);
        return;
      }
      if (parsed.sourceBranch !== sourceBranch) {
        return;
      }
      void (async () => {
        const ok = await isCherryPickInProgress(parsed.tempWorktreePath).catch(() => false);
        if (cancelled) return;
        if (!ok) {
          window.localStorage.removeItem(conflictStorageKey);
          return;
        }
        const details = await getIntegrateConflictDetails(parsed.tempWorktreePath).catch(() => null);
        if (cancelled) return;
        if (!details) {
          return;
        }
        setUi({ kind: 'conflict', state: parsed, details });
      })();
    } catch {
      window.localStorage.removeItem(conflictStorageKey);
    }
    return () => {
      cancelled = true;
    };
  }, [conflictStorageKey, repoRoot, sourceBranch]);

  React.useEffect(() => {
    let cancelled = false;
    void listIntegrateStates(repoRoot).then(({ states }) => {
      if (cancelled || !states.length) return;
      const persisted = states.find((entry) => (
        entry.status === 'conflict'
        && (!entry.state.repoRoot || entry.state.repoRoot === repoRoot)
        && entry.state.sourceBranch === sourceBranch
      )) ?? null;
      if (!persisted?.details) return;
      setUi((current) => conflictMatchesScope(current)
        ? current
        : { kind: 'conflict', state: persisted.state, details: persisted.details as IntegrateConflictDetails });
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [repoRoot, sourceBranch, refreshKey, conflictMatchesScope]);

  React.useEffect(() => {
    if (!isEligible) {
      setUi((current) => (conflictMatchesScope(current) ? current : { kind: 'idle' }));
      return;
    }
    let cancelled = false;
    setUi((current) => (conflictMatchesScope(current) ? current : { kind: 'loading' }));
    void (async () => {
      try {
        const plan = await computeIntegratePlan({ repoRoot, sourceBranch, targetBranch });
        if (cancelled) return;
        setUi((current) => (conflictMatchesScope(current) ? current : { kind: 'ready', plan }));

        if (plan.commits.length > 0) {
          const max = 50;
          const subset = plan.commits.slice(-max).reverse();
          const parsed = await getGitCommitSummaries(repoRoot, subset);
          if (!cancelled) {
            setCommitSummaries(parsed);
            setShowAllCommits(false);
          }
        } else {
          if (!cancelled) {
            setCommitSummaries([]);
            setShowAllCommits(false);
          }
        }
      } catch {
        if (!cancelled) setUi((current) => (conflictMatchesScope(current) ? current : { kind: 'idle' }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEligible, repoRoot, sourceBranch, targetBranch, refreshKey, conflictMatchesScope]);

  const persistTarget = React.useCallback(
    (branch: string) => {
      if (!currentSessionId) return;
      useSessionUIStore.getState().setWorktreeMetadata(currentSessionId, {
        ...worktreeMetadata,
        createdFromBranch: branch,
      });
    },
    [currentSessionId, worktreeMetadata]
  );

  const openNewSessionDraft = useSessionUIStore((s) => s.openNewSessionDraft);

  const buildConflictContext = React.useCallback(async (payload: { state: IntegrateInProgress; details: IntegrateConflictDetails }) => {
    const prompts = await loadMagicPrompts(payload.state.repoRoot);
    const visibleText = prompts.render('git.integrate.cherrypick.resolve.visible', {
      current_commit: payload.state.currentCommit,
      target_branch: payload.state.targetBranch,
    });
    const instructionsText = prompts.render('git.integrate.cherrypick.resolve.instructions', {
      repo_root: payload.state.repoRoot,
      temp_worktree_path: payload.state.tempWorktreePath,
      source_branch: payload.state.sourceBranch,
      target_branch: payload.state.targetBranch,
      current_commit: payload.state.currentCommit,
    });
    const payloadText = `Cherry-pick conflict context (JSON)\n${JSON.stringify({
      repoRoot: payload.state.repoRoot,
      tempWorktreePath: payload.state.tempWorktreePath,
      sourceBranch: payload.state.sourceBranch,
      targetBranch: payload.state.targetBranch,
      currentCommit: payload.state.currentCommit,
      remainingCommits: payload.state.remainingCommits,
      statusPorcelain: payload.details.statusPorcelain,
      unmergedFiles: payload.details.unmergedFiles,
      currentPatchMeta: payload.details.currentPatchMeta,
      currentPatch: payload.details.currentPatch,
      diff: payload.details.diff,
    }, null, 2)}`;

    return { visibleText, instructionsText, payloadText };
  }, []);

  const setPendingInputText = useInputStore((s) => s.setPendingInputText);
  const setPendingSyntheticParts = useInputStore((s) => s.setPendingSyntheticParts);

  const handleResolveWithAi = React.useCallback(async (
    payload: { state: IntegrateInProgress; details: IntegrateConflictDetails },
    useNewSession: boolean
  ) => {
    let context: Awaited<ReturnType<typeof buildConflictContext>>;
    try {
      context = await buildConflictContext(payload);
    } catch (error) {
      toast.error(t('magicPrompts.toast.loadFailed'), { description: error instanceof Error ? error.message : undefined });
      return;
    }

    if (useNewSession) {
      openNewSessionDraft({
        directoryOverride: payload.state.tempWorktreePath,
        initialPrompt: context.visibleText,
        syntheticParts: [
          { text: context.instructionsText, synthetic: true },
          { text: context.payloadText, synthetic: true },
        ],
      });
      return;
    }

    if (!currentSessionId) {
      toast.error(t('gitView.integrate.noActiveSession'), { description: t('gitView.integrate.noActiveSessionDescription') });
      return;
    }

    setPendingInputText(context.visibleText, 'replace');
    setPendingSyntheticParts([
      { text: context.instructionsText, synthetic: true },
      { text: context.payloadText, synthetic: true },
    ]);
  }, [currentSessionId, buildConflictContext, openNewSessionDraft, setPendingInputText, setPendingSyntheticParts, t]);

  const finishCleanup = React.useCallback(async (cleanup: IntegrateCleanupResult | undefined): Promise<boolean> => {
    if (cleanupOutcomeOf(cleanup) !== 'removed') {
      if (cleanup?.status === 'skipped') {
        toast.warning(t('gitView.integrate.cleanupSkipped'), { description: cleanup.message });
      } else if (cleanup?.status === 'failed') {
        toast.error(t('gitView.integrate.cleanupFailed'), { description: cleanup.message });
      }
      return false;
    }
    toast.message(t('gitView.integrate.cleanupRemoved'));
    if (conflictStorageKey && typeof window !== 'undefined') {
      window.localStorage.removeItem(conflictStorageKey);
    }
    setUi({ kind: 'idle' });
    onCleanupComplete?.();
    return true;
  }, [conflictStorageKey, onCleanupComplete, t]);

  const handleMove = React.useCallback(async () => {
    if (ui.kind !== 'ready') return;
    if (ui.plan.commits.length === 0) {
      toast.message(t('gitView.integrate.noCommitsToMoveToast'));
      return;
    }
    setUi({ kind: 'running', plan: ui.plan });
    try {
      const result = await integrateWorktreeCommits(ui.plan, cleanupRequest);
      if (result.kind === 'success') {
        toast.success(t('gitView.integrate.commitsMovedToast'), {
          description: result.moved === 1
            ? t('gitView.integrate.commitsMovedDescriptionSingle', { count: result.moved, branch: ui.plan.targetBranch })
            : t('gitView.integrate.commitsMovedDescriptionPlural', { count: result.moved, branch: ui.plan.targetBranch }),
        });
        if (await finishCleanup(result.cleanup)) return;
        const next = await computeIntegratePlan(ui.plan);
        setUi({ kind: 'ready', plan: next });
        onRefresh?.();
        return;
      }
      if (result.kind === 'conflict') {
        toast.error(t('gitView.integrate.cherryPickConflictToast'), { description: t('gitView.integrate.cherryPickConflictDescription') });
        setUi({ kind: 'conflict', state: result.state, details: result.details });
        if (conflictStorageKey && typeof window !== 'undefined') {
          window.localStorage.setItem(conflictStorageKey, JSON.stringify(result.state));
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      toast.error(t('gitView.integrate.failedToMoveToast'), { description: message });
      const next = await computeIntegratePlan({ repoRoot, sourceBranch, targetBranch }).catch(() => null);
      if (next) setUi({ kind: 'ready', plan: next });
      else setUi({ kind: 'idle' });
    }
  }, [ui, onRefresh, repoRoot, sourceBranch, targetBranch, conflictStorageKey, cleanupRequest, finishCleanup, t]);

  const handleAbort = React.useCallback(async () => {
    if (ui.kind !== 'conflict') return;
    try {
      await abortIntegrate(ui.state);
      toast.message(t('gitView.integrate.cherryPickAbortedToast'));
      if (conflictStorageKey && typeof window !== 'undefined') {
        window.localStorage.removeItem(conflictStorageKey);
      }
    } finally {
      const next = await computeIntegratePlan({ repoRoot, sourceBranch, targetBranch }).catch(() => null);
      if (next) setUi({ kind: 'ready', plan: next });
      else setUi({ kind: 'idle' });
    }
  }, [ui, repoRoot, sourceBranch, targetBranch, conflictStorageKey, t]);

  const handleContinue = React.useCallback(async () => {
    if (ui.kind !== 'conflict') return;
    try {
      const result = await continueIntegrate(ui.state, cleanupRequest);
      if (result.kind === 'success') {
        toast.success(t('gitView.integrate.cherryPickFinishedToast'));
        if (conflictStorageKey && typeof window !== 'undefined') {
          window.localStorage.removeItem(conflictStorageKey);
        }
        if (await finishCleanup(result.cleanup)) return;
        const next = await computeIntegratePlan({ repoRoot, sourceBranch, targetBranch }).catch(() => null);
        if (next) setUi({ kind: 'ready', plan: next });
        else setUi({ kind: 'idle' });
        onRefresh?.();
        return;
      }
      if (result.kind === 'conflict') {
        setUi({ kind: 'conflict', state: result.state, details: result.details });
        if (conflictStorageKey && typeof window !== 'undefined') {
          window.localStorage.setItem(conflictStorageKey, JSON.stringify(result.state));
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      toast.error(t('gitView.integrate.cherryPickContinueFailedToast'), { description: message });
    }
  }, [ui, repoRoot, sourceBranch, targetBranch, onRefresh, conflictStorageKey, cleanupRequest, finishCleanup, t]);

  if (!repoRoot || !sourceBranch) {
    return null;
  }

  const containerClassName = 'border-0 bg-transparent rounded-none';
  const headerClassName = 'px-0 py-3 border-b border-edge-muted flex items-center justify-between gap-2';
  const bodyClassName = 'flex flex-col gap-3 py-3';

  return (
    <section className={containerClassName}>
      {showHeader ? (
        <div className={headerClassName}>
          <div className="flex items-center gap-2 min-w-0">
            <Icon name="split-cells-horizontal" className="size-4 text-muted-foreground" />
            <h3 className="typography-ui-header font-semibold text-foreground truncate">{t('gitView.integrate.title')}</h3>
            {ui.kind === 'ready' && ui.plan.commits.length > 0 ? (
              <span className="typography-meta text-muted-foreground truncate">
                {t('gitView.integrate.toMoveCount', { count: ui.plan.commits.length })}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {ui.kind === 'loading' || ui.kind === 'running' ? (
              <Icon name="loader-4" className="size-4 animate-spin text-muted-foreground" />
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={bodyClassName}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0">
            <div className="typography-ui-label text-foreground">{t('gitView.integrate.moveCommits')}</div>
              <div className="typography-micro text-muted-foreground truncate">
                {sourceBranch} → {targetBranch}
              </div>
            </div>

            <div className="flex-1" />

            <DropdownMenu open={branchDropdownOpen} onOpenChange={setBranchDropdownOpen}>
              <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.integrateTarget')}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={dropdownTriggerVariants({ size: 'default' })}
                  >
                    {t('gitView.integrate.target')}
                    <span className="max-w-[160px] truncate font-mono text-xs text-muted-foreground">{targetBranch}</span>
                    <Icon name="arrow-down-s" className="size-4 opacity-60" />
                  </button>
                </DropdownMenuTrigger>
              </ButtonTooltip>
              <DropdownMenuContent
                align="end"
                className="w-72 p-0 max-h-[var(--available-height)] flex flex-col overflow-hidden"
              >
                {/* external: https://github.com/dip/cmdk#command-commandmenu Disable cmdk filtering to preserve rankByQuery's ordering. */}
                <Command className="h-full min-h-0" shouldFilter={false}>
                  <CommandInput
                    ref={searchInputRef}
                    placeholder={t('gitView.branch.searchPlaceholder')}
                    value={branchSearch}
                    onValueChange={setBranchSearch}
                    onKeyDown={(event) => event.stopPropagation()}
                  />
                  <CommandList
                    className="h-full min-h-0"
                    scrollbarClassName="overlay-scrollbar--flush overlay-scrollbar--dense overlay-scrollbar--zero"
                    disableHorizontal
                  >
                    <CommandEmpty>{t('gitView.branch.empty')}</CommandEmpty>
                    <CommandGroup heading={t('gitView.branch.localBranches')}>
                      {filteredBranches.map((branch) => (
                        <CommandItem
                          key={branch}
                          value={branch}
                          onSelect={() => {
                            setTargetBranch(branch);
                            persistTarget(branch);
                            setBranchDropdownOpen(false);
                            setBranchSearch('');
                          }}
                        >
                          {branch}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </DropdownMenuContent>
            </DropdownMenu>

            {ui.kind === 'ready' ? (
              <label className="flex items-center gap-2 typography-meta text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-3.5 accent-[var(--primary)]"
                  checked={cleanupWorktree}
                  onChange={(event) => setCleanupWorktree(event.target.checked)}
                />
                {t('gitView.integrate.cleanupRemoveWorktree')}
              </label>
            ) : null}

            {ui.kind === 'ready' ? (
              <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.integrateMove')}>
                <Button size="sm" onClick={() => void handleMove()} disabled={!isEligible || ui.plan.commits.length === 0}>
                  {t('gitView.integrate.move')}
                </Button>
              </ButtonTooltip>
            ) : ui.kind === 'loading' ? (
              <Button size="sm" variant="outline" disabled>
                {t('gitView.integrate.checking')}
              </Button>
            ) : ui.kind === 'running' ? (
              <Button size="sm" variant="outline" disabled>
                {t('gitView.integrate.moving')}
              </Button>
            ) : null}
          </div>

          {ui.kind === 'ready' && ui.plan.commits.length === 0 && (
            <div className="typography-meta text-muted-foreground">{t('gitView.integrate.noCommitsToMove')}</div>
          )}

          {ui.kind === 'ready' && ui.plan.commits.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="typography-meta text-foreground">
                  {t('gitView.integrate.commitsToMove')}
                  <span className="text-muted-foreground"> ({ui.plan.commits.length})</span>
                </div>
                {commitSummaries.length > 0 && ui.plan.commits.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCommits((v) => !v)}
                    className="typography-micro text-muted-foreground hover:text-foreground"
                  >
                    {showAllCommits ? t('gitView.integrate.showLess') : t('gitView.integrate.showAll')}
                  </button>
                )}
              </div>

              <div className="space-y-1">
                {(showAllCommits ? commitSummaries : commitSummaries.slice(0, 5)).map((c) => (
                  <div key={c.sha} className="flex items-baseline gap-2 min-w-0">
                    <span className="font-mono text-xs text-muted-foreground flex-shrink-0">{c.short}</span>
                    <span className="typography-meta text-muted-foreground truncate">{c.subject || c.sha}</span>
                  </div>
                ))}
                {commitSummaries.length === 0 && (
                  <div className="typography-meta text-muted-foreground">{t('gitView.integrate.previewUnavailable')}</div>
                )}
                {ui.plan.commits.length > commitSummaries.length && (
                  <div className="typography-micro text-muted-foreground">
                    {t('gitView.integrate.showingFirstCommits', { count: commitSummaries.length })}
                  </div>
                )}
              </div>
            </div>
          )}

          {ui.kind === 'conflict' && (
            <div className="rounded-md tr-tile p-3 space-y-2">
              <div className="typography-meta text-foreground">
                {t('gitView.integrate.conflictsInFiles', { count: ui.details.unmergedFiles.length })}
              </div>
              <div className="typography-micro text-muted-foreground">
                {t('gitView.integrate.currentCommit')}: <span className="font-mono">{ui.state.currentCommit.slice(0, 7)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ui.details.unmergedFiles.slice(0, 6).map((file) => (
                  <span key={file} className="font-mono text-xs px-2 py-0.5 rounded tr-tile-inset text-muted-foreground">
                    {file}
                  </span>
                ))}
                {ui.details.unmergedFiles.length > 6 && (
                  <span className="text-xs text-muted-foreground">{t('gitView.integrate.moreFiles', { count: ui.details.unmergedFiles.length - 6 })}</span>
                )}
              </div>
              <label className="flex items-center gap-2 typography-meta text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-3.5 accent-[var(--primary)]"
                  checked={cleanupWorktree}
                  onChange={(event) => setCleanupWorktree(event.target.checked)}
                />
                {t('gitView.integrate.cleanupRemoveWorktree')}
              </label>
              <div className="flex items-center gap-2 pt-1">
                <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.abortOperation')}>
                  <Button size="sm" variant="ghost" className="typography-meta" onClick={() => void handleAbort()}>
                    {t('gitView.operation.abort')}
                  </Button>
                </ButtonTooltip>
                <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.resolveInCurrentSession')}>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="typography-meta gap-1"
                    disabled={!currentSessionId}
                    onClick={() => void handleResolveWithAi({ state: ui.state, details: ui.details }, false)}
                  >
                    <Icon name="sparkling" className="size-3.5" />
                    {t('gitView.integrate.currentSession')}
                  </Button>
                </ButtonTooltip>
                <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.resolveInNewSession')}>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="typography-meta gap-1"
                    onClick={() => void handleResolveWithAi({ state: ui.state, details: ui.details }, true)}
                  >
                    <Icon name="sparkling" className="size-3.5" />
                    {t('gitView.integrate.newSession')}
                  </Button>
                </ButtonTooltip>
                <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.continueOperation')}>
                  <Button size="sm" className="typography-meta" onClick={() => void handleContinue()}>
                    {t('gitView.operation.continue')}
                  </Button>
                </ButtonTooltip>
              </div>
            </div>
          )}
      </div>
    </section>
  );
};
