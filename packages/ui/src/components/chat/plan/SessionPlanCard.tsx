import React from 'react';

import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { PlanFileBar } from '@/components/views/files/view/PlanFileBar';
import { PlanReviewDrawer } from '@/components/views/files/view/PlanReviewDrawer';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { cn } from '@/lib/utils';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionPlanCardState } from './useSessionPlanCardState';

const PREVIEW_MAX_HEIGHT_CLASS = 'max-h-[152px]';
const PREVIEW_FADE_MASK_CLASS = '[mask-image:linear-gradient(to_bottom,black_55%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_bottom,black_55%,transparent_100%)]';

const SessionPlanCardContent: React.FC<{
  sessionId: string;
  directory?: string;
}> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const loadFailedMessage = t('chat.planMode.loadFailed');
  const cardState = useSessionPlanCardState(sessionId, directory, loadFailedMessage);
  const [expandState, setExpandState] = React.useState<{ key: string; expanded: boolean } | null>(null);
  const [busyExpandState, setBusyExpandState] = React.useState<{ key: string; expanded: boolean } | null>(null);
  if (!cardState.isSessionBusy && busyExpandState !== null) {
    setBusyExpandState(null);
  }

  const cardKey = cardState.visible && cardState.viewState.sessionId && cardState.planPath
    ? `${cardState.viewState.runtimeKey}\u0000${cardState.viewState.sessionId}\u0000${cardState.planPath}`
    : '';
  const expanded = cardState.isSessionBusy
    ? (busyExpandState && busyExpandState.key === cardKey ? busyExpandState.expanded : false)
    : (expandState && expandState.key === cardKey ? expandState.expanded : false);

  if (!cardState.visible || !cardState.planPath || !cardState.absolutePlanPath || !cardState.targetDirectory) {
    return null;
  }

  const { viewState, document: planDocument } = cardState;
  if (!viewState.showPlanBar && !viewState.showReviewDrawer) {
    return null;
  }

  const contentId = `session-plan-card-body-${viewState.sessionId ?? 'active'}`;
  const fullPath = cardState.planPath.replace(/\\/g, '/');

  const handleToggleExpanded = (): void => {
    if (cardState.isSessionBusy) {
      setBusyExpandState({ key: cardKey, expanded: !expanded });
      return;
    }
    setExpandState({ key: cardKey, expanded: !expanded });
  };

  const handleEditInFile = (): void => {
    if (!cardState.targetDirectory || !cardState.absolutePlanPath) return;
    useUIStore.getState().openContextFile(
      cardState.targetDirectory,
      cardState.absolutePlanPath,
      { markdownPreview: true },
    );
  };

  const showPreviewClamp = !expanded && planDocument.error === null && planDocument.content !== null;

  const expandToggleButton = (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      aria-expanded={expanded}
      aria-controls={contentId}
      onClick={handleToggleExpanded}
      className="max-sm:min-h-9"
      data-testid="session-plan-card-toggle"
    >
      <Icon
        name="arrow-down-s"
        className={cn(
          'size-3.5 transition-transform duration-150',
          expanded && 'rotate-180',
        )}
      />
      <span>{expanded ? t('chat.planMode.collapsePreview') : t('chat.planMode.expandFull')}</span>
    </Button>
  );

  const editInFileButton = (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      onClick={handleEditInFile}
      title={fullPath}
      className="max-sm:min-h-9"
      data-testid="session-plan-edit-file"
    >
      <Icon name="pencil" className="size-3" />
      <span>{t('chat.planMode.editInFile')}</span>
    </Button>
  );

  const cardNode = (
    <section
      className="tr-tile w-full rounded-lg"
      data-session-plan-card=""
      data-testid="session-plan-card"
    >
      <div className="flex flex-col">
        <div
          id={contentId}
          data-plan-preview-state={expanded ? 'expanded' : 'collapsed'}
          className={cn(
            'min-w-0 px-4 py-3.5',
            showPreviewClamp && cn(PREVIEW_MAX_HEIGHT_CLASS, 'overflow-hidden', PREVIEW_FADE_MASK_CLASS),
          )}
        >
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
            <div className="min-w-0 [&_.markdown-content>*:first-child]:mt-0 [&_.markdown-content>*:last-child]:mb-0">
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
              className="flex items-center gap-2 py-1 typography-meta text-muted-foreground"
            >
              <Spinner className="size-3.5" />
              <span>{t('chat.planMode.loadingContent')}</span>
            </div>
          )}
        </div>

        {viewState.showReviewDrawer ? (
          <PlanReviewDrawer state={viewState} placement="card" />
        ) : null}

        <PlanFileBar
          state={viewState}
          variant="card-footer"
          footerStart={expandToggleButton}
          leadingAction={editInFileButton}
        />
      </div>
    </section>
  );

  return <div className="mt-3">{cardNode}</div>;
};

export const SessionPlanCard: React.FC<{
  sessionId: string | null;
  directory?: string;
}> = ({ sessionId, directory }) => {
  const runtimeKey = getRuntimeKey();
  const agentPlanModeEnabled = useUIStore((state) => state.agentPlanModeEnabled);
  const shouldMount = usePlanModeStore((state) => {
    if (!sessionId) return false;
    const planState = state.byRuntime[runtimeKey]?.bySessionId[sessionId];
    if (!planState || !planState.planPath) return false;
    const hasRunningReview = planState.review?.status === 'running';
    if (!agentPlanModeEnabled && !hasRunningReview) return false;
    return planState.status === 'planning' || hasRunningReview;
  });

  if (!shouldMount || !sessionId) {
    return null;
  }

  return <SessionPlanCardContent sessionId={sessionId} directory={directory} />;
};
