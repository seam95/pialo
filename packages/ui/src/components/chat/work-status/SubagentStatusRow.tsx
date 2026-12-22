import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { useSessionActivityStartedAt } from '@/sync/session-activity-timing';
import { WorkStatusRow, WorkStatusValue } from './WorkStatusPrimitives';
import { formatCost } from './subagentCost';
import { SubagentActivityText } from './SubagentLive';
import { formatCompactElapsed, formatTelemetryTokens } from './telemetry';
import { subagentElapsedMs, subagentRowLook, type SubagentRow } from './useSubagentRows';

const RunningDuration: React.FC<{ sessionId: string; hasTrailing: boolean }> = ({ sessionId, hasTrailing }) => {
  const { t } = useI18n();
  const startedAt = useSessionActivityStartedAt(sessionId);
  const now = useDurationTickerNow(startedAt !== undefined);
  if (startedAt === undefined) return null;
  const label = formatCompactElapsed(now - startedAt);
  const description = t('sessions.sidebar.session.status.activeFor', { duration: label });
  return (
    <>
      <span className="text-[var(--status-info)]" aria-label={description} title={description}>{label}</span>
      {hasTrailing ? ' · ' : null}
    </>
  );
};

const RowDetail: React.FC<{ row: SubagentRow; directory: string | null; showActivity: boolean }> = ({ row, directory, showActivity }) => {
  const tokens = row.tokens > 0 ? formatTelemetryTokens(row.tokens) : null;
  const cost = row.cost > 0 ? formatCost(row.cost) : null;
  const showRunning = row.busy && !row.blocked && !row.asked;
  const showFinishedElapsed = row.finished;
  const hasStats = showFinishedElapsed || showRunning || tokens !== null || cost !== null;
  const stats = hasStats ? (
    <span dir="ltr" className="shrink-0 tabular-nums whitespace-nowrap">
      {showFinishedElapsed ? formatCompactElapsed(subagentElapsedMs(row.child)) : null}
      {showFinishedElapsed && tokens ? ' · ' : null}
      {showRunning ? <RunningDuration sessionId={row.child.id} hasTrailing={tokens !== null || cost !== null} /> : null}
      {tokens}
      {(showFinishedElapsed || tokens) && cost ? ' · ' : null}
      {cost}
    </span>
  ) : null;

  const meta = row.busy && !row.blocked && !row.asked ? (
    <span dir="auto" className="tr-ui-start-align min-w-0 flex-1 truncate">
      <SubagentActivityText childId={row.child.id} directory={row.child.directory || directory} identity={row.identity} alertsOnly={!showActivity} />
    </span>
  ) : (
    <span dir="auto" className="tr-ui-start-align min-w-0 flex-1 truncate">{row.identity}</span>
  );

  return (
    <span className="flex min-w-0 items-baseline justify-between gap-2">
      {meta}
      {stats}
    </span>
  );
};

export const SubagentStatusRow: React.FC<{
  row: SubagentRow;
  directory: string | null;
  onClick?: () => void;
  ariaLabel: string;
  expanded?: boolean;
  showActivity?: boolean;
}> = ({ row, directory, onClick, ariaLabel, expanded, showActivity = false }) => {
  const { t } = useI18n();
  const { child, blocked, asked, busy } = row;
  const label = child.title?.trim() || t('chat.workStatus.subagent.untitled');
  const look = subagentRowLook(row);
  const report = row.finished ? row.reportLine : null;
  return (
    <WorkStatusRow
      onClick={onClick}
      ariaLabel={[ariaLabel, look.labelKey ? t(look.labelKey) : ''].filter(Boolean).join('. ')}
      expanded={expanded}
      className={row.detached ? 'opacity-50' : undefined}
      leading={(
        <span className="flex size-[13px] shrink-0 items-center justify-center">
          <Icon name={look.icon} className="size-3" style={look.color ? { color: look.color } : undefined} />
        </span>
      )}
      label={<span className={row.finished ? 'tr-title-rest' : 'text-foreground'}>{label}</span>}
      labelDir="auto"
      detail={busy || row.identity || row.finished || row.tokens > 0 || row.cost > 0 ? <RowDetail row={row} directory={directory} showActivity={showActivity} /> : undefined}
      tooltip={report || row.identity ? (
        <span className="flex flex-col gap-0.5">
          {row.identity ? <span>{row.identity}</span> : null}
          {report ? <span dir="auto">{report}</span> : null}
        </span>
      ) : undefined}
      value={blocked ? (
        <WorkStatusValue tone="warning">{t('chat.workStatus.subagent.needsPermission')}</WorkStatusValue>
      ) : asked ? (
        <WorkStatusValue tone="warning">{t('chat.workStatus.subagent.askedQuestion')}</WorkStatusValue>
      ) : undefined}
    />
  );
};
