import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useSessionWaits } from '@/hooks/useSessionWaits';
import { useI18n } from '@/lib/i18n';
import { resumeSubsessionWake, stopSessionWait } from '@/lib/pi/host-api';
import { piClient } from '@/lib/pi/client';
import type { SessionWaitItem, SubsessionWakePauseReason } from '@pialo/contracts';

interface SessionWaitsStripProps {
  sessionId: string | null;
}

const MINUTE_MS = 60_000;

const STOP_BUTTON_CLASS = 'shrink-0 text-status-error/80 hover:bg-transparent hover:text-status-error';

const pauseHintKey = (reason: SubsessionWakePauseReason): 'chat.sessionWaits.paused.wakeCap' | 'chat.sessionWaits.paused.stopped' | 'chat.sessionWaits.paused.error' => {
  switch (reason) {
    case 'stopped': return 'chat.sessionWaits.paused.stopped';
    case 'error': return 'chat.sessionWaits.paused.error';
    default: return 'chat.sessionWaits.paused.wakeCap';
  }
};

const statusKey = (wait: SessionWaitItem): 'chat.sessionWaits.status.waiting' | 'chat.sessionWaits.status.waking' | 'chat.sessionWaits.status.paused' => {
  switch (wait.status) {
    case 'waking': return 'chat.sessionWaits.status.waking';
    case 'paused': return 'chat.sessionWaits.status.paused';
    default: return 'chat.sessionWaits.status.waiting';
  }
};

const sourceKey = (wait: SessionWaitItem): 'chat.sessionWaits.source.timer' | 'chat.sessionWaits.source.script' => (
  wait.source === 'script' ? 'chat.sessionWaits.source.script' : 'chat.sessionWaits.source.timer'
);

const useMinuteTicker = (enabled: boolean): number => {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
};

const WaitRow: React.FC<{
  wait: SessionWaitItem;
  stopping: boolean;
  onStop: (wait: SessionWaitItem) => void;
}> = ({ wait, stopping, onStop }) => {
  const { t } = useI18n();
  const now = useMinuteTicker(wait.status === 'waiting');
  return (
    <div className="flex tr-composer-row items-center gap-2 ps-3 pe-1.5">
      <Icon name={wait.source === 'script' ? 'refresh' : 'timer'} className="size-3.5 shrink-0 text-muted-foreground" />
      <span dir="auto" className="min-w-0 flex-1 truncate typography-ui-label text-foreground" title={wait.label}>
        {wait.label}
      </span>
      <span className="shrink-0 typography-meta text-muted-foreground">{t(sourceKey(wait))}</span>
      <span className="shrink-0 typography-meta text-muted-foreground">{t(statusKey(wait))}</span>
      {wait.status === 'waiting' ? (
        <span className="shrink-0 typography-meta tabular-nums text-muted-foreground">
          {t('chat.sessionWaits.nextCheck', { minutes: Math.max(0, Math.round((wait.nextCheckAt - now) / MINUTE_MS)) })}
        </span>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={stopping}
        onClick={() => onStop(wait)}
        onMouseDown={(event) => event.preventDefault()}
        aria-label={t('chat.sessionWaits.stopAria', { label: wait.label })}
        className={STOP_BUTTON_CLASS}
      >
        {t('chat.sessionWaits.stop')}
      </Button>
    </div>
  );
};

export const SessionWaitsStrip: React.FC<SessionWaitsStripProps> = React.memo(({ sessionId }) => {
  const { t } = useI18n();
  const snapshot = useSessionWaits(sessionId);
  const [expanded, setExpanded] = React.useState(false);
  const [stoppingIds, setStoppingIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const [resumePending, setResumePending] = React.useState(false);
  const listId = React.useId();

  const waits = snapshot?.waits ?? [];
  const wakePausedReason = snapshot?.wakePausedReason ?? null;

  const stopWait = React.useCallback((wait: SessionWaitItem) => {
    if (!sessionId) return;
    setStoppingIds((current) => new Set([...current, wait.waitId]));
    stopSessionWait(piClient, sessionId, wait.waitId)
      .catch(() => {
        setStoppingIds((current) => {
          const next = new Set(current);
          next.delete(wait.waitId);
          return next;
        });
        toast.error(t('chat.sessionWaits.stopFailed'));
      });
  }, [sessionId, t]);

  const resumeWake = React.useCallback(async () => {
    if (!sessionId || resumePending) return;
    setResumePending(true);
    try {
      await resumeSubsessionWake(piClient, sessionId);
    } catch {
      toast.error(t('chat.sessionWaits.resumeFailed'));
    } finally {
      setResumePending(false);
    }
  }, [resumePending, sessionId, t]);

  const count = waits.length;
  const first = count === 1 ? waits[0] : undefined;
  if (!sessionId || (count === 0 && wakePausedReason === null)) return null;

  const pauseHint = wakePausedReason === null ? null : t(pauseHintKey(wakePausedReason));

  if (first && pauseHint === null) {
    return (
      <div role="group" className="border-b border-edge" aria-label={t('chat.sessionWaits.aria')}>
        <WaitRow wait={first} stopping={stoppingIds.has(first.waitId)} onStop={stopWait} />
      </div>
    );
  }

  return (
    <div role="group" className="border-b border-edge" aria-label={t('chat.sessionWaits.aria')}>
      <div className="flex tr-composer-row items-center gap-2 ps-3 pe-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpanded((value) => !value)}
              onMouseDown={(event) => event.preventDefault()}
              aria-expanded={expanded}
              aria-controls={expanded ? listId : undefined}
              className="min-w-0 flex-1 shrink justify-start gap-2 px-0 text-sm font-normal normal-case text-muted-foreground hover:!bg-transparent hover:text-foreground has-[>svg]:px-0"
            >
              <Icon name="timer" className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-start">
                {count > 0
                  ? t('chat.sessionWaits.count', { count })
                  : t('chat.sessionWaits.pausedOnly')}
              </span>
              {wakePausedReason !== null ? (
                <span className="shrink-0 rounded bg-[var(--surface-background)]/70 px-1.5 py-0.5 typography-micro font-medium text-[var(--status-warning-text)]">
                  {t('chat.sessionWaits.pausedBadge')}
                </span>
              ) : null}
              <Icon name={expanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-4 shrink-0" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>{t('chat.sessionWaits.aria')}</TooltipContent>
        </Tooltip>
        {count > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={waits.every((wait) => stoppingIds.has(wait.waitId))}
            onClick={() => stopSessionWait(piClient, sessionId).catch(() => toast.error(t('chat.sessionWaits.stopFailed')))}
            onMouseDown={(event) => event.preventDefault()}
            className={STOP_BUTTON_CLASS}
          >
            {t('chat.sessionWaits.stopAll')}
          </Button>
        ) : null}
      </div>
      {pauseHint !== null ? (
        <div className="flex items-center gap-2 ps-3 pe-1.5 pb-1">
          <p className="min-w-0 flex-1 typography-meta text-[var(--status-warning-text)]">{pauseHint}</p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="shrink-0"
            disabled={resumePending}
            onClick={() => void resumeWake()}
          >
            {resumePending ? t('chat.sessionWaits.resuming') : t('chat.sessionWaits.resume')}
          </Button>
        </div>
      ) : null}
      {expanded ? (
        <div id={listId}>
          {waits.map((wait) => (
            <WaitRow key={wait.waitId} wait={wait} stopping={stoppingIds.has(wait.waitId)} onStop={stopWait} />
          ))}
        </div>
      ) : null}
    </div>
  );
});

SessionWaitsStrip.displayName = 'SessionWaitsStrip';
