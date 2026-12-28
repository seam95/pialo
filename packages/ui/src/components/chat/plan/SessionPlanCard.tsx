import React from 'react';

import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { PlanFileBar } from '@/components/views/files/view/PlanFileBar';
import { PlanReviewDrawer } from '@/components/views/files/view/PlanReviewDrawer';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionPlanCardState } from './useSessionPlanCardState';

const splitPlanPath = (planPath: string) => {
  const normalized = planPath.replace(/\\/g, '/');
  const slashIndex = normalized.lastIndexOf('/');
  if (slashIndex < 0) return { fileName: normalized, parentDir: '', fullPath: normalized };
  return {
    fileName: normalized.slice(slashIndex + 1) || normalized,
    parentDir: normalized.slice(0, slashIndex + 1),
    fullPath: normalized,
  };
};

export const SessionPlanCard: React.FC<{
  sessionId: string | null;
  directory?: string;
}> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const loadFailedMessage = t('chat.planMode.loadFailed');
  const cardState = useSessionPlanCardState(sessionId, directory, loadFailedMessage);
  const [collapseState, setCollapseState] = React.useState<{ key: string; expanded: boolean } | null>(null);
  const [busyCollapseState, setBusyCollapseState] = React.useState<{ key: string; expanded: boolean } | null>(null);
  if (!cardState.isSessionBusy && busyCollapseState !== null) {
    setBusyCollapseState(null);
  }

  const cardKey = cardState.visible && cardState.viewState.sessionId && cardState.planPath
    ? `${cardState.viewState.runtimeKey}\u0000${cardState.viewState.sessionId}\u0000${cardState.planPath}`
    : '';
  const expanded = cardState.isSessionBusy
    ? (busyCollapseState && busyCollapseState.key === cardKey ? busyCollapseState.expanded : false)
    : (collapseState && collapseState.key === cardKey ? collapseState.expanded : true);

  if (!cardState.visible || !cardState.planPath || !cardState.absolutePlanPath || !cardState.targetDirectory) {
    return null;
  }

  const { viewState, document: planDocument } = cardState;
  if (!viewState.showPlanBar && !viewState.showReviewDrawer) {
    return null;
  }

  const { fileName, parentDir, fullPath } = splitPlanPath(cardState.planPath);
  const contentId = `session-plan-card-body-${viewState.sessionId ?? 'active'}`;

  const handleToggleExpanded = (): void => {
    if (cardState.isSessionBusy) {
      setBusyCollapseState({ key: cardKey, expanded: !expanded });
      return;
    }
    setCollapseState({ key: cardKey, expanded: !expanded });
  };

  const handleEditInFile = (): void => {
    if (!cardState.targetDirectory || !cardState.absolutePlanPath) return;
    useUIStore.getState().openContextFile(
      cardState.targetDirectory,
      cardState.absolutePlanPath,
      { markdownPreview: true },
    );
  };

  const editInFileButton = (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      onClick={handleEditInFile}
      className="max-sm:min-h-9"
      data-testid="session-plan-edit-file"
    >
      <Icon name="pencil" className="size-3" />
      <span>{t('chat.planMode.editInFile')}</span>
    </Button>
  );

  const bodyNode = (
    <div id={contentId} className="border-t border-edge-muted px-4 py-3">
      {planDocument.error ? (
        <div
          data-testid="session-plan-card-error"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[var(--status-error-background)] px-3 py-2 typography-meta text-[var(--status-error-text)]"
        >
          <span>{planDocument.error}</span>
          <Button type="button" size="xs" variant="outline" className="max-sm:min-h-9" onClick={planDocument.retry}>
            {t('chat.planMode.retryLoad')}
          </Button>
        </div>
      ) : planDocument.content !== null ? (
        <div className="min-w-0">
          <SimpleMarkdownRenderer
            content={planDocument.content}
            messageId={`plan-card:${viewState.sessionId ?? ''}:${cardState.planPath}`}
            directory={cardState.targetDirectory}
            frontmatter="properties"
            readOnly
          />
        </div>
      ) : (
        <div
          data-testid="session-plan-card-loading"
          className="flex items-center gap-2 py-2 typography-meta text-muted-foreground"
        >
          <Spinner className="size-3.5" />
          <span>{t('chat.planMode.loadingContent')}</span>
        </div>
      )}
    </div>
  );

  return (
    <div className="chat-message-column mt-3">
      <section
        className="tr-tile w-full rounded-lg"
        data-session-plan-card=""
        data-testid="session-plan-card"
      >
        <div className={expanded ? 'flex flex-col' : 'flex flex-wrap items-center justify-between gap-2 p-1.5'}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={handleToggleExpanded}
            data-testid="session-plan-card-toggle"
            className={cn(
              'flex min-w-0 items-center gap-2 rounded-sm text-start outline-none transition-colors hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)] max-sm:min-h-9',
              expanded ? 'mx-1.5 my-1 px-2 py-1.5' : 'min-w-[10rem] flex-1 px-2 py-1',
            )}
          >
            <Icon
              name="arrow-right-s"
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                expanded && 'rotate-90 rtl:-rotate-90',
              )}
            />
            <Icon name="file-text" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate typography-meta font-medium text-foreground" dir="auto" title={fullPath}>
              {fileName}
            </span>
            {parentDir ? (
              <span
                className="hidden min-w-0 shrink-0 font-mono typography-meta text-muted-foreground sm:inline"
                dir="ltr"
                title={fullPath}
              >
                {parentDir}
              </span>
            ) : null}
            {cardState.planRevision > 0 ? (
              <span className="shrink-0 typography-meta text-muted-foreground" dir="ltr">
                {`· v${cardState.planRevision}`}
              </span>
            ) : null}
          </button>

          {expanded ? bodyNode : null}

          {expanded && viewState.showReviewDrawer ? (
            <PlanReviewDrawer state={viewState} placement="card" />
          ) : null}

          <PlanFileBar
            state={viewState}
            variant={expanded ? 'card-footer' : 'card-header'}
            leadingAction={editInFileButton}
          />
        </div>
      </section>
    </div>
  );
};
