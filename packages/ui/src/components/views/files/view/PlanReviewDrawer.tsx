import React from 'react';
import type { PlanReviewFinding, PlanReviewSeverity } from '@pialo/contracts';

import { openPiSubagentTab } from '@/components/chat/subagents/panel';
import { focusChatInput } from '@/components/chat/composer/editor/dom';
import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { useComposerDraftTarget } from '@/hooks/useComposerAddress';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import type { PlanFileViewState } from './useActiveSessionPlanFile';

const defaultSelectedIdsFor = (findings: readonly PlanReviewFinding[]): string[] => (
  findings
    .filter((finding) => finding.severity === 'high' || finding.severity === 'medium')
    .map((finding) => finding.id)
);

const SEVERITY_STYLE = {
  high: 'bg-[var(--status-error-background)] text-[var(--status-error-text)]',
  medium: 'bg-status-warning/10 text-[var(--status-warning-text)]',
  low: 'bg-[var(--surface-elevated)] text-muted-foreground',
} satisfies Record<PlanReviewSeverity, string>;

const SEVERITY_LABEL_KEY = {
  high: 'files.plan.drawer.severityHigh',
  medium: 'files.plan.drawer.severityMedium',
  low: 'files.plan.drawer.severityLow',
} as const;

interface DrawerLocalState {
  reviewId: string;
  open: boolean;
  selectedIds: readonly string[];
}

export const PlanReviewDrawer: React.FC<{
  state: PlanFileViewState;
  placement?: 'file' | 'card';
}> = ({ state, placement = 'file' }) => {
  const { t } = useI18n();
  const [localState, setLocalState] = React.useState<DrawerLocalState | null>(null);
  const [stopping, setStopping] = React.useState(false);
  const composerTarget = useComposerDraftTarget(state.directory);

  const review = state.planState?.review ?? null;
  if (!state.showReviewDrawer || !state.planState || !state.sessionId || !state.directory || !review) {
    return null;
  }

  const sessionId = state.sessionId;
  const directory = state.directory;
  const isCurrentReview = localState?.reviewId === review.reviewId;
  const isOpen = isCurrentReview ? localState.open : true;
  const selectedIds = isCurrentReview ? localState.selectedIds : defaultSelectedIdsFor(review.findings);
  const selectedSet = new Set(selectedIds);
  const isRunning = review.status === 'running';
  const isStale = state.planState.reviewStale;

  const updateOpen = (nextOpen: boolean): void => {
    setLocalState({
      reviewId: review.reviewId,
      open: nextOpen,
      selectedIds,
    });
  };

  const toggleFinding = (findingId: string, checked: boolean): void => {
    const next = new Set(selectedIds);
    if (checked) next.add(findingId);
    else next.delete(findingId);
    setLocalState({
      reviewId: review.reviewId,
      open: isOpen,
      selectedIds: [...next],
    });
  };

  const sendDraftText = (text: string): void => {
    const target = composerTarget ?? { directory, sessionKey: sessionId };
    const draftId = useInlineCommentDraftStore.getState().addDraft(target, {
      source: 'plan',
      fileLabel: review.planPath,
      startLine: 0,
      endLine: 0,
      code: '',
      language: '',
      text,
    });
    if (!draftId) {
      toast.error(t('inlineComment.toast.noRoom'));
      return;
    }
    queueMicrotask(() => {
      focusChatInput();
    });
  };

  const handleSendSelected = (): void => {
    const chosen = review.findings.filter((finding) => selectedSet.has(finding.id));
    if (chosen.length === 0) return;
    const lines = [t('files.plan.drawer.injectedHeading')];
    for (const finding of chosen) {
      const severityLabel = t(SEVERITY_LABEL_KEY[finding.severity]);
      const sectionSuffix = finding.section ? ` (${finding.section})` : '';
      lines.push(`- [${severityLabel}] ${finding.title}${sectionSuffix}: ${finding.detail}`);
    }
    sendDraftText(lines.join('\n'));
  };

  const handleSendRaw = (): void => {
    if (!review.rawFallback) return;
    sendDraftText(`${t('files.plan.drawer.injectedHeading')}\n\n${review.rawFallback}`);
  };

  const handleOpenSubagent = (): void => {
    if (!review.childSessionId) return;
    openPiSubagentTab(directory, {
      sessionId,
      childSessionId: review.childSessionId,
      label: t('files.plan.drawer.title'),
    });
  };

  const handleStop = (): void => {
    if (!isRunning || stopping) return;
    setStopping(true);
    const run = async (): Promise<void> => {
      try {
        await usePlanModeStore.getState()
          .stopPlanReview({ sessionId, directory, reviewId: review.reviewId }, state.runtimeKey);
      } catch (caught) {
        const message = caught instanceof Error && caught.message.trim().length > 0
          ? caught.message
          : t('chat.planMode.stopReviewFailed');
        toast.error(message);
      } finally {
        setStopping(false);
      }
    };
    void run();
  };

  const selectedCount = review.findings.filter((finding) => selectedSet.has(finding.id)).length;
  const isCard = placement === 'card';
  const touchSizeClass = isCard ? 'max-sm:min-h-9' : undefined;

  return (
    <section
      data-testid="plan-review-drawer"
      className={cn(
        'flex shrink-0 flex-col border-edge-muted',
        isCard ? 'border-t' : 'border-b bg-[var(--surface-muted)]',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={() => updateOpen(!isOpen)}
          aria-expanded={isOpen}
          className="inline-flex min-w-0 items-center gap-1.5 text-start typography-meta font-medium text-foreground"
          data-testid="plan-review-drawer-toggle"
        >
          <Icon name={isOpen ? 'arrow-up-s' : 'arrow-down-s'} className="size-3.5 shrink-0 text-muted-foreground" />
          <span>{t('files.plan.drawer.title')}</span>
          {review.findings.length > 0 ? (
            <span className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 typography-meta text-muted-foreground">
              {review.findings.length}
            </span>
          ) : null}
          {isRunning ? <Spinner className="size-3" /> : null}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {isRunning && review.childSessionId ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={handleOpenSubagent}
              data-testid="plan-review-open-subagent"
            >
              <Icon name="external-link" className="size-3" />
              <span>{t('files.plan.drawer.openSubagent')}</span>
            </Button>
          ) : null}
          {isRunning ? (
            <Button
              size="xs"
              variant="outline"
              disabled={stopping}
              onClick={handleStop}
              data-testid="plan-review-drawer-stop"
            >
              <Icon name="stop" className="size-3" />
              <span>{t('files.plan.bar.stopReview')}</span>
            </Button>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              aria-label={t('files.plan.drawer.close')}
              onClick={() => updateOpen(!isOpen)}
            >
              <Icon name={isOpen ? 'close' : 'eye'} className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {isOpen ? (
        <div className="flex max-h-64 flex-col gap-2 overflow-y-auto border-t border-edge-muted px-3 py-2 typography-meta">
          {isStale ? (
            <div
              data-testid="plan-review-stale-banner"
              className="flex items-center gap-2 rounded-md bg-status-warning/10 px-2.5 py-1.5 text-[var(--status-warning-text)]"
            >
              <Icon name="alert" className="size-3.5 shrink-0" />
              <span>{t('files.plan.drawer.staleBanner')}</span>
            </div>
          ) : null}

          {isRunning ? (
            <div className="flex items-center gap-2 text-[var(--status-info-text)]">
              <Spinner className="size-3.5" />
              <span>{t('files.plan.drawer.running')}</span>
            </div>
          ) : null}

          {review.error ? (
            <div
              data-testid="plan-review-error"
              className="rounded-md bg-[var(--status-error-background)] px-2.5 py-1.5 text-[var(--status-error-text)]"
            >
              {t('files.plan.drawer.errorPrefix', { error: review.error })}
            </div>
          ) : null}

          {review.summary ? (
            <p className="text-foreground">{review.summary}</p>
          ) : null}

          {review.findings.length > 0 ? (
            <div className="flex flex-col gap-2">
              <ul className="space-y-1.5">
                {review.findings.map((finding) => {
                  const checked = selectedSet.has(finding.id);
                  return (
                    <li
                      key={finding.id}
                      className={cn(
                        'flex items-start gap-2 rounded-md px-2.5 py-2',
                        isCard ? 'tr-tile-inset' : 'border border-edge-muted bg-background',
                      )}
                    >
                      <div className="pt-0.5">
                        <Checkbox
                          checked={checked}
                          onChange={(next) => toggleFinding(finding.id, next)}
                          ariaLabel={finding.title}
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={cn('rounded px-1.5 py-0.5 typography-meta font-medium', SEVERITY_STYLE[finding.severity])}>
                            {t(SEVERITY_LABEL_KEY[finding.severity])}
                          </span>
                          <span className="font-medium text-foreground">{finding.title}</span>
                          {finding.section ? (
                            <code dir="ltr" className="rounded bg-[var(--surface-muted)] px-1 font-mono text-muted-foreground">
                              {finding.section}
                            </code>
                          ) : null}
                        </div>
                        <p className="text-muted-foreground">{finding.detail}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="flex justify-end">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={selectedCount === 0}
                  onClick={handleSendSelected}
                  className={touchSizeClass}
                  data-testid="plan-review-send-selected"
                >
                  <Icon name="send-plane" className="size-3" />
                  <span>{t('files.plan.drawer.sendSelected', { count: selectedCount })}</span>
                </Button>
              </div>
            </div>
          ) : null}

          {review.rawFallback ? (
            <div
              data-testid="plan-review-raw-fallback"
              className={cn(
                'flex flex-col gap-2 rounded-md p-2.5',
                isCard ? 'tr-tile-inset' : 'border border-edge-muted bg-background',
              )}
            >
              <div className="font-medium text-foreground">{t('files.plan.drawer.rawFallbackTitle')}</div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words font-mono text-muted-foreground">
                {review.rawFallback}
              </pre>
              <div className="flex justify-end">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={handleSendRaw}
                  className={touchSizeClass}
                  data-testid="plan-review-send-raw"
                >
                  <Icon name="send-plane" className="size-3" />
                  <span>{t('files.plan.drawer.sendRaw')}</span>
                </Button>
              </div>
            </div>
          ) : null}

          {!isRunning && !review.error && review.findings.length === 0 && !review.rawFallback ? (
            <p className="text-muted-foreground">{t('files.plan.drawer.noFindings')}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};
