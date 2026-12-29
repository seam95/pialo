import React from 'react';
import type { WireSubagentSummary } from '@pialo/contracts';

import { openPiSubagentTab, openSubagentSessionTab, subagentStatusLabelKey } from '@/components/chat/subagents/panel';
import { SubagentStatusGlyph, type SubagentVisualState } from '@/components/chat/subagents/SubagentStatusGlyph';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { SubagentRow } from './useSubagentRows';
import { WorkStatusAgentsDetail, type WorkStatusAgentItem } from './WorkStatusInlineDetails';
import { WorkStatusRow } from './WorkStatusPrimitives';

type WorkStatusAgentsRowProps = {
  sessionId: string | null;
  directory: string | null;
  subagentRows: readonly SubagentRow[];
  piSubagents: readonly WireSubagentSummary[];
  expanded: boolean;
  onToggle: () => void;
  touch: boolean;
  onViewAll: (() => void) | null;
  onLeave: ((target?: 'tools' | 'chat') => void) | null;
  chevron: React.ReactNode;
};

const piStatusRank = (status: WireSubagentSummary['status']) => (
  status === 'running' || status === 'queued' ? 1 : status === 'failed' ? 2 : 3
);

export const WorkStatusAgentsRow: React.FC<WorkStatusAgentsRowProps> = ({
  sessionId,
  directory,
  subagentRows,
  piSubagents,
  expanded,
  onToggle,
  touch,
  onViewAll,
  onLeave,
  chevron,
}) => {
  const { t } = useI18n();
  const totalAgents = subagentRows.length + piSubagents.length;
  const busyAgents = subagentRows.filter((row) => row.busy).length
    + piSubagents.filter((item) => item.status === 'running' || item.status === 'queued').length;
  const blockedAgents = subagentRows.filter((row) => row.blocked || row.asked).length;

  const agentItems = React.useMemo<WorkStatusAgentItem[]>(() => {
    const items: WorkStatusAgentItem[] = [];
    for (const row of subagentRows) {
      const visualState: SubagentVisualState = row.blocked
        ? 'blocked'
        : row.asked
          ? 'asked'
          : row.busy
            ? 'running'
            : row.failed
              ? 'failed'
              : row.done
                ? 'completed'
                : 'unknown';
      const detailText = row.blocked
        ? t('chat.workStatus.agents.approvalWaiting')
        : row.asked
          ? t('chat.workStatus.agents.questionWaiting')
          : row.done && row.reportLine
            ? row.reportLine
            : row.identity || null;
      items.push({
        key: `session:${row.child.id}`,
        title: row.child.title?.trim() || t('chat.workStatus.subagent.untitled'),
        visualState,
        detailText,
        startedAt: row.child.time?.created,
        cost: row.cost,
        onOpen: () => {
          if (!sessionId || !directory) return;
          openSubagentSessionTab(directory, {
            parentSessionId: sessionId,
            childSessionId: row.child.id,
            directory: row.child.directory,
            label: row.child.title,
          });
          onLeave?.('tools');
        },
      });
    }
    const sortedPi = [...piSubagents].sort((left, right) => (piStatusRank(left.status) - piStatusRank(right.status)) || (right.startedAt - left.startedAt));
    for (const item of sortedPi) {
      const detailText = item.status === 'failed' && item.error
        ? item.error
        : item.description || t(subagentStatusLabelKey(item.status));
      items.push({
        key: `pi:${item.childSessionId}`,
        title: item.name || item.role || item.description || t('chat.workStatus.subagent.untitled'),
        visualState: item.status,
        detailText,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
        durationMs: item.durationMs,
        cost: item.cost,
        onOpen: () => {
          if (!sessionId || !directory) return;
          openPiSubagentTab(directory, {
            sessionId,
            childSessionId: item.childSessionId,
            label: item.description,
          });
          onLeave?.('tools');
        },
      });
    }
    return items;
  }, [directory, onLeave, piSubagents, sessionId, subagentRows, t]);

  if (totalAgents <= 0) return null;

  const hasBlocked = blockedAgents > 0;
  const previewItems = !expanded
    ? agentItems
      .filter((item) => item.visualState === 'blocked' || item.visualState === 'asked' || item.visualState === 'running')
      .slice(0, 2)
    : [];

  return (
    <>
      <WorkStatusRow
        leading={hasBlocked ? (
          <SubagentStatusGlyph status="blocked" />
        ) : busyAgents > 0 ? (
          <SubagentStatusGlyph status="running" />
        ) : (
          <Icon name="ai-agent" className="size-[13px] shrink-0 text-muted-foreground" />
        )}
        label={t('chat.workStatus.item.agents')}
        value={(
          <>
            <span
              dir="ltr"
              className={cn(hasBlocked && 'text-[var(--status-warning-text)]')}
              data-subagents-blocked-count={hasBlocked ? blockedAgents : undefined}
            >
              {hasBlocked ? `${blockedAgents}!` : busyAgents > 0 ? `${busyAgents}/${totalAgents}` : totalAgents}
            </span>
            {chevron}
          </>
        )}
        expanded={expanded}
        onClick={onToggle}
      />
      {!expanded && previewItems.length > 0 ? (
        <div data-work-status-agents-preview="" className="tr-status-reveal flex flex-col">
          {previewItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={item.onOpen}
              className={cn(
                'flex w-full min-w-0 items-center gap-2 rounded-sm text-start transition-colors hover:bg-interactive-hover',
                touch ? 'min-h-9 ps-7 pe-2.5 typography-meta' : 'min-h-5 ps-1.5 pe-1.5 text-xs leading-4',
              )}
            >
              {!touch ? (
                <span aria-hidden className="flex w-[13px] shrink-0 flex-col items-center self-stretch">
                  <span className="h-1.5 w-px bg-[var(--tr-edge-muted)]" />
                  <SubagentStatusGlyph status={item.visualState} active={item.visualState === 'running' || item.visualState === 'blocked' || item.visualState === 'asked'} />
                </span>
              ) : (
                <SubagentStatusGlyph status={item.visualState} active={item.visualState === 'running' || item.visualState === 'blocked' || item.visualState === 'asked'} />
              )}
              <span dir="auto" className="min-w-0 shrink truncate text-foreground tr-ui-start-align">
                {item.title}
              </span>
              {item.detailText ? (
                <span
                  dir="auto"
                  className={cn(
                    'min-w-0 flex-1 truncate typography-micro',
                    item.visualState === 'blocked' || item.visualState === 'asked'
                      ? 'text-[var(--status-warning-text)]'
                      : 'text-muted-foreground',
                  )}
                >
                  {item.detailText}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      {expanded ? (
        <WorkStatusAgentsDetail
          items={agentItems}
          touch={touch}
          onViewAll={onViewAll}
        />
      ) : null}
    </>
  );
};
