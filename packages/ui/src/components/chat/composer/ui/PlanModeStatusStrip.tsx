import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';

const resolveAbsolutePlanPath = (directory: string | undefined, planPath: string): string => {
  if (!directory) return planPath;
  const trimmedDir = directory.replace(/\/+$/, '');
  return `${trimmedDir}/${planPath}`;
};

export const PlanModeStatusStrip: React.FC<{
  sessionId: string | null;
  directory?: string;
  newSessionDraftOpen?: boolean;
  isBtw?: boolean;
}> = ({ sessionId, directory, newSessionDraftOpen = false, isBtw = false }) => {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState<'exit' | 'stop' | null>(null);
  const pluginEnabled = useUIStore((state) => state.agentPlanModeEnabled);
  const draftId = useSessionUIStore((state) => state.newSessionDraft.draftId);
  const draftPlanEnabled = usePlanModeStore((state) => state.draftPlanEnabledByDraftId[draftId] === true);
  const runtimeKey = getRuntimeKey();
  const sessionPlan = usePlanModeStore((state) => (
    sessionId ? state.byRuntime[runtimeKey]?.bySessionId[sessionId] ?? null : null
  ));

  if (!isBtw && !sessionId && newSessionDraftOpen && pluginEnabled && draftPlanEnabled) {
    return (
      <div
        data-testid="plan-mode-status-strip"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-edge-muted px-3 py-1.5 typography-meta text-muted-foreground"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-[var(--status-info-text)]">
            <Icon name="file-text" className="size-3.5 shrink-0" />
            {t('chat.planMode.activeBadge')}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => usePlanModeStore.getState().setDraftPlanMode(draftId, false)}
          >
            {t('chat.planMode.exit')}
          </Button>
        </div>
      </div>
    );
  }

  if (isBtw || !sessionId || !sessionPlan) return null;
  const isPlanning = sessionPlan.status === 'planning';
  const runningReview = sessionPlan.review?.status === 'running' ? sessionPlan.review : null;
  if (!isPlanning && !runningReview) return null;

  const targetDirectory = directory ?? sessionPlan.directory;

  const handleOpenPlan = (): void => {
    if (!sessionPlan.planPath) return;
    useUIStore.getState().openContextFile(
      targetDirectory,
      resolveAbsolutePlanPath(targetDirectory, sessionPlan.planPath),
      { markdownPreview: true },
    );
  };

  const handleStopReview = (): void => {
    if (!runningReview || busy !== null) return;
    setBusy('stop');
    void usePlanModeStore.getState()
      .stopPlanReview({
        sessionId,
        directory: targetDirectory,
        reviewId: runningReview.reviewId,
      }, runtimeKey)
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message.trim().length > 0
          ? error.message
          : t('chat.planMode.stopReviewFailed');
        toast.error(message);
      })
      .finally(() => setBusy(null));
  };

  const handleExit = (): void => {
    if (busy !== null) return;
    setBusy('exit');
    void usePlanModeStore.getState()
      .setSessionPlanMode(sessionId, false, targetDirectory, runtimeKey)
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message.trim().length > 0
          ? error.message
          : t('chat.planMode.toggleFailed');
        toast.error(message);
      })
      .finally(() => setBusy(null));
  };

  return (
    <div
      data-testid="plan-mode-status-strip"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-edge-muted px-3 py-1.5 typography-meta text-muted-foreground"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {isPlanning ? (
          <span className="inline-flex items-center gap-1 font-medium text-[var(--status-info-text)]">
            <Icon name="file-text" className="size-3.5 shrink-0" />
            {t('chat.planMode.activeBadge')}
          </span>
        ) : null}
        {sessionPlan.planPath ? (
          <button
            type="button"
            dir="ltr"
            onClick={handleOpenPlan}
            className="max-w-[20rem] truncate font-mono text-foreground underline-offset-2 hover:underline"
            title={t('chat.planMode.openFile')}
          >
            {sessionPlan.planPath}
          </button>
        ) : null}
        {runningReview ? (
          <span className="inline-flex items-center gap-1 text-[var(--status-info-text)]">
            <Spinner className="size-3" />
            {t('chat.planMode.reviewRunning')}
          </span>
        ) : null}
        {!pluginEnabled && isPlanning ? (
          <span className="text-[var(--status-warning-text)]">{t('chat.planMode.disabledNotice')}</span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {runningReview ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy !== null}
            onClick={handleStopReview}
          >
            {t('chat.planMode.stopReview')}
          </Button>
        ) : null}
        {isPlanning ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy !== null}
            onClick={handleExit}
          >
            {t('chat.planMode.exit')}
          </Button>
        ) : null}
      </div>
    </div>
  );
};
