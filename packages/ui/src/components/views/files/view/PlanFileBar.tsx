import React from 'react';
import type {
  ModelRef,
  PlanApproveMode,
  PlanDirtyPolicy,
  PlanVersion,
  SessionPlanApproveParams,
  SessionPlanReviewParams,
  ThinkingLevel,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { PlanDirtyWorktreeDialog } from './PlanDirtyWorktreeDialog';
import type { PlanFileViewState } from './useActiveSessionPlanFile';

const THINKING_LEVEL_BY_ID = new Map<string, ThinkingLevel>([
  ['off', 'off'],
  ['minimal', 'minimal'],
  ['low', 'low'],
  ['medium', 'medium'],
  ['high', 'high'],
  ['xhigh', 'xhigh'],
]);

const toThinkingLevel = (value: string): ThinkingLevel | undefined => THINKING_LEVEL_BY_ID.get(value);

interface PendingDirtyDecision {
  sessionId: string;
  directory: string;
  expected: PlanVersion;
  expectedLeafId: string;
  dirtyFiles: string[];
  totalDirtyFiles: number;
}

interface ReviewModelOption {
  key: string;
  label: string;
  model: ModelRef;
  variants: Array<{ id: string; label: string; thinking: ThinkingLevel }>;
}

export type PlanFileBarVariant = 'bar' | 'card-footer' | 'card-header';

export const PlanFileBar: React.FC<{
  state: PlanFileViewState;
  variant?: PlanFileBarVariant;
  leadingAction?: React.ReactNode;
}> = ({ state, variant = 'bar', leadingAction = null }) => {
  const { t } = useI18n();
  const [pendingAction, setPendingAction] = React.useState<'review' | 'stop' | 'execute' | null>(null);
  const [pendingDirty, setPendingDirty] = React.useState<PendingDirtyDecision | null>(null);

  const providers = useConfigStore(
    React.useCallback((configState) => selectProvidersForDirectory(configState, state.directory), [state.directory]),
  );

  const reviewModels = React.useMemo<ReviewModelOption[]>(() => {
    const items: ReviewModelOption[] = [];
    for (const provider of providers) {
      for (const model of provider.models) {
        if (!model.enabled) continue;
        const modelId = model.modelID || model.id;
        const variants: Array<{ id: string; label: string; thinking: ThinkingLevel }> = [];
        for (const variant of model.variants) {
          const thinking = toThinkingLevel(variant.id);
          if (!thinking) continue;
          variants.push({ id: variant.id, label: variant.name ?? variant.id, thinking });
        }
        items.push({
          key: `${model.providerID}:${modelId}`,
          label: model.name || modelId,
          model: { provider: model.providerID, id: modelId },
          variants,
        });
      }
    }
    return items;
  }, [providers]);

  if (!state.showPlanBar || !state.planState || !state.sessionId || !state.directory) {
    return null;
  }

  const sessionId = state.sessionId;
  const directory = state.directory;
  const { runningReview, pluginDisabledOnlyStop, expectedVersion, expectedLeafId } = state;
  const activePendingDirty = pendingDirty && pendingDirty.sessionId === sessionId && pendingDirty.directory === directory
    ? pendingDirty
    : null;

  const handleStopReview = (): void => {
    if (!runningReview || pendingAction !== null) return;
    setPendingAction('stop');
    const run = async (): Promise<void> => {
      try {
        await usePlanModeStore.getState()
          .stopPlanReview({ sessionId, directory, reviewId: runningReview.reviewId }, state.runtimeKey);
      } catch (caught) {
        const fallback = t('chat.planMode.stopReviewFailed');
        toast.error(caught instanceof Error && caught.message.trim().length > 0 ? caught.message : fallback);
      } finally {
        setPendingAction(null);
      }
    };
    void run();
  };

  const handleStartReview = (model?: ModelRef, thinking?: ThinkingLevel): void => {
    if (!state.canStartReview || !expectedVersion || !expectedLeafId || pendingAction !== null) return;
    setPendingAction('review');
    const params: SessionPlanReviewParams = {
      sessionId,
      directory,
      expected: expectedVersion,
      expectedLeafId,
    };
    if (model) params.model = model;
    if (thinking) params.thinking = thinking;
    const run = async (): Promise<void> => {
      try {
        await usePlanModeStore.getState().startPlanReview(params, state.runtimeKey);
      } catch (caught) {
        const fallback = t('files.plan.bar.reviewFailed');
        toast.error(caught instanceof Error && caught.message.trim().length > 0 ? caught.message : fallback);
      } finally {
        setPendingAction(null);
      }
    };
    void run();
  };

  const runApprove = (
    mode: PlanApproveMode,
    expected: PlanVersion,
    leafId: string,
    dirtyPolicy?: PlanDirtyPolicy,
  ): void => {
    if (pendingAction !== null) return;
    setPendingAction('execute');
    const params: SessionPlanApproveParams = {
      sessionId,
      directory,
      expected,
      expectedLeafId: leafId,
      mode,
    };
    if (dirtyPolicy) params.dirtyPolicy = dirtyPolicy;
    const run = async (): Promise<void> => {
      try {
        const result = await usePlanModeStore.getState().approvePlan(params, state.runtimeKey);
        if (!result.ok) {
          setPendingDirty({
            sessionId,
            directory,
            expected,
            expectedLeafId: leafId,
            dirtyFiles: result.dirtyFiles,
            totalDirtyFiles: result.totalDirtyFiles,
          });
          return;
        }
        setPendingDirty(null);
        if (result.targetSessionId !== sessionId) {
          useSessionUIStore.getState().setCurrentSession(result.targetSessionId, result.targetDirectory);
        }
      } catch (caught) {
        setPendingDirty(null);
        const fallback = t('files.plan.bar.executeFailed');
        toast.error(caught instanceof Error && caught.message.trim().length > 0 ? caught.message : fallback);
      } finally {
        setPendingAction(null);
      }
    };
    void run();
  };

  const handleApprove = (mode: PlanApproveMode): void => {
    if (!state.canExecute || !expectedVersion || !expectedLeafId) return;
    if (mode === 'worktree' && !state.isGitRepo) return;
    runApprove(mode, expectedVersion, expectedLeafId);
  };

  const handleDirtyPolicy = (policy: PlanDirtyPolicy): void => {
    if (!activePendingDirty) return;
    runApprove('worktree', activePendingDirty.expected, activePendingDirty.expectedLeafId, policy);
  };

  if (pluginDisabledOnlyStop) {
    if (variant === 'card-header') {
      return runningReview ? (
        <div data-testid="plan-file-bar" className="flex shrink-0 items-center gap-1.5">
          {leadingAction}
          <Button
            size="xs"
            variant="outline"
            disabled={pendingAction !== null}
            onClick={handleStopReview}
            className="max-sm:min-h-9"
            data-testid="plan-stop-review-button"
          >
            <Icon name="stop" className="size-3" />
            <span>{t('files.plan.bar.stopReview')}</span>
          </Button>
        </div>
      ) : null;
    }
    return (
      <div
        data-testid="plan-file-bar"
        className={
          variant === 'card-footer'
            ? 'flex flex-wrap items-center justify-between gap-2 border-t border-edge-muted px-3 py-2 typography-meta'
            : 'flex flex-wrap items-center justify-between gap-2 border-t border-edge-muted bg-[var(--surface-muted)] px-3 py-1.5 typography-meta'
        }
      >
        <div className="flex min-w-0 items-center gap-2 text-[var(--status-warning-text)]">
          <Icon name="alert" className="size-3.5 shrink-0" />
          <span className="min-w-0">{t('files.plan.bar.pluginDisabledHint')}</span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {leadingAction}
          {runningReview ? (
            <Button
              size="xs"
              variant="outline"
              disabled={pendingAction !== null}
              onClick={handleStopReview}
              className={variant === 'card-footer' ? 'max-sm:min-h-9' : undefined}
              data-testid="plan-stop-review-button"
            >
              <Icon name="stop" className="size-3" />
              <span>{t('files.plan.bar.stopReview')}</span>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const actionsBusy = pendingAction !== null;
  const isCardHeader = variant === 'card-header';
  const isCardVariant = variant !== 'bar';
  const touchSizeClass = isCardVariant ? 'max-sm:min-h-9' : undefined;
  const reviewDisabled = !state.canStartReview || actionsBusy;
  const containerClassName = isCardHeader
    ? 'flex shrink-0 flex-wrap items-center justify-end gap-1.5'
    : variant === 'card-footer'
      ? 'flex flex-wrap items-center justify-between gap-2 border-t border-edge-muted px-3 py-2 typography-meta'
      : 'flex flex-wrap items-center justify-between gap-2 border-t border-edge-muted bg-[var(--surface-muted)] px-3 py-1.5 typography-meta';

  return (
    <>
      <div
        data-testid="plan-file-bar"
        className={containerClassName}
      >
        {isCardHeader ? null : (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {variant === 'bar' ? (
              <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground">
                <Icon name="file-text" className="size-3.5 shrink-0" />
                <span>{t('files.plan.bar.title')}</span>
              </span>
            ) : null}
            {runningReview ? (
              <span className="inline-flex items-center gap-1 text-[var(--status-info-text)]">
                <Spinner className="size-3" />
                <span>{t('files.plan.bar.reviewing')}</span>
              </span>
            ) : null}
            {state.disabledReasonKey && !runningReview ? (
              <span className="text-muted-foreground" data-testid="plan-disabled-reason">
                {t(state.disabledReasonKey)}
              </span>
            ) : null}
            {state.showAbortedHint ? (
              <span className="text-[var(--status-warning-text)]" data-testid="plan-aborted-hint">
                {t('files.plan.bar.abortedHint')}
              </span>
            ) : null}
          </div>
        )}

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {leadingAction}
          {runningReview ? (
            <Button
              size="xs"
              variant="outline"
              disabled={actionsBusy}
              onClick={handleStopReview}
              className={touchSizeClass}
              data-testid="plan-stop-review-button"
            >
              <Icon name="stop" className="size-3" />
              <span>{t('files.plan.bar.stopReview')}</span>
            </Button>
          ) : reviewModels.length > 0 ? (
            <div
              className={cn(
                'tr-surface-elevated tr-raised inline-flex items-center rounded-md bg-[var(--surface-elevated)]',
                reviewDisabled && 'opacity-50',
              )}
              data-testid="plan-review-split"
            >
              <Button
                size="xs"
                variant="ghost"
                disabled={reviewDisabled}
                onClick={() => handleStartReview()}
                className={cn('rounded-e-none text-foreground disabled:opacity-100', touchSizeClass)}
                data-testid="plan-review-button"
              >
                <Icon name="search" className="size-3" />
                <span>{t('files.plan.bar.review')}</span>
              </Button>
              <span aria-hidden="true" className="h-3.5 w-px bg-edge-muted" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={reviewDisabled}
                    aria-label={t('files.plan.bar.reviewWithModel')}
                    className={cn('rounded-s-none px-1.5 text-foreground disabled:opacity-100', touchSizeClass)}
                    data-testid="plan-review-models-trigger"
                  >
                    <Icon name="arrow-down-s" className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-72 min-w-56">
                  <DropdownMenuLabel>{t('files.plan.bar.reviewWithModel')}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {reviewModels.map((item) => (
                    item.variants.length > 0 ? (
                      <DropdownMenuSub key={item.key}>
                        <DropdownMenuSubTrigger>{item.label}</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                          <DropdownMenuItem onSelect={() => handleStartReview(item.model)}>
                            {item.label}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {item.variants.map((variant) => (
                            <DropdownMenuItem
                              key={variant.id}
                              onSelect={() => handleStartReview(item.model, variant.thinking)}
                            >
                              {variant.label}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    ) : (
                      <DropdownMenuItem
                        key={item.key}
                        onSelect={() => handleStartReview(item.model)}
                      >
                        {item.label}
                      </DropdownMenuItem>
                    )
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={reviewDisabled}
              onClick={() => handleStartReview()}
              className={touchSizeClass}
              data-testid="plan-review-button"
            >
              <Icon name="search" className="size-3" />
              <span>{t('files.plan.bar.review')}</span>
            </Button>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="xs"
                variant="default"
                disabled={!state.canExecute || actionsBusy}
                className={touchSizeClass}
                data-testid="plan-execute-trigger"
              >
                <Icon name="play" className="size-3" />
                <span>{t('files.plan.bar.execute')}</span>
                <Icon name="arrow-down-s" className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-60">
              <DropdownMenuItem
                onSelect={() => handleApprove('current')}
                data-testid="plan-execute-current"
              >
                <Icon name="arrow-right" className="size-3.5 shrink-0" />
                <span>{t('files.plan.bar.executeCurrent')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => handleApprove('fresh')}
                data-testid="plan-execute-fresh"
              >
                <Icon name="sparkling" className="size-3.5 shrink-0" />
                <span>{t('files.plan.bar.executeFresh')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!state.isGitRepo}
                onSelect={() => handleApprove('worktree')}
                className="flex-col items-start gap-0.5"
                data-testid="plan-execute-worktree"
              >
                <span className="inline-flex items-center gap-2">
                  <Icon name="git-branch" className="size-3.5 shrink-0" />
                  <span>{t('files.plan.bar.executeWorktree')}</span>
                </span>
                {!state.isGitRepo ? (
                  <span className="ps-5 typography-meta text-muted-foreground">
                    {t('files.plan.bar.notGitRepo')}
                  </span>
                ) : null}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <PlanDirtyWorktreeDialog
        open={activePendingDirty !== null}
        dirtyFiles={activePendingDirty?.dirtyFiles ?? []}
        totalDirtyFiles={activePendingDirty?.totalDirtyFiles ?? 0}
        submitting={pendingAction === 'execute'}
        onCancel={() => {
          if (pendingAction !== 'execute') setPendingDirty(null);
        }}
        onSelect={handleDirtyPolicy}
      />
    </>
  );
};
