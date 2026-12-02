import React from 'react';
import type { Message } from '@/lib/pi/model';

import { useContextWindowLimits } from '@/hooks/useContextWindowLimits';
import { useMcpStatusSnapshot } from '@/hooks/useMcpStatusSnapshot';
import { useI18n } from '@/lib/i18n';
import { normalizePath } from '@/lib/pathNormalization';
import { cn } from '@/lib/utils';
import { usePiCatalogStore, type SkillCatalogEntry } from '@/stores/piCatalog';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionMessagesSelector } from '@/sync/sync-context';
import {
  CONTEXT_BREAKDOWN_LABEL_KEYS,
  buildContextBreakdownView,
  formatPercentNumber,
  type ContextBreakdownSegmentId,
} from './contextBreakdownView';
import { computeContextUsage, computeLastReplyCacheHit, formatContextTokens } from './contextUsage';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import { useReportWorkStatusPresence } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';
import { formatCost } from './subagentCost';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { useSubagentCostRollup } from './useSubagentCostRollup';
import {
  WorkStatusMeter,
  WorkStatusNote,
  WorkStatusRow,
  WorkStatusSection,
  WorkStatusValue,
} from './WorkStatusPrimitives';
import { WorkStatusSegmentedMeter } from './WorkStatusSegmentedMeter';
import {
  SESSION_MEMORY_FILES_GROUP_ID,
  useLoadedSkills,
} from './sessionContextGroups';
import {
  MemoryFilesGroup,
  McpServersGroup,
  McpToolsGroup,
  SkillsGroup,
} from './WorkStatusSessionDetails';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

type SessionContextSummary = {
  contextUsage: ReturnType<typeof computeContextUsage>;
  lastReplyCacheHit: number | null;
};

const EMPTY_SKILLS: readonly SkillCatalogEntry[] = [];
const UNKNOWN_VALUE = '\u2014';

const resolveUsageTone = (percent: number): 'safe' | 'warn' | 'critical' => (
  percent >= 80 ? 'critical' : percent >= 50 ? 'warn' : 'safe'
);

const isSameContextSummary = (left: SessionContextSummary, right: SessionContextSummary): boolean => {
  if (left.lastReplyCacheHit !== right.lastReplyCacheHit) return false;
  if (left.contextUsage === right.contextUsage) return true;
  if (!left.contextUsage || !right.contextUsage) return false;
  if (left.contextUsage.state !== right.contextUsage.state) return false;
  if (left.contextUsage.limit !== right.contextUsage.limit) return false;
  if (left.contextUsage.state === 'measured' && right.contextUsage.state === 'measured') {
    return left.contextUsage.totalTokens === right.contextUsage.totalTokens
      && left.contextUsage.percent === right.contextUsage.percent;
  }
  return true;
};

export const WorkStatusSessionSection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const openContextOverview = useUIStore((state) => state.openContextOverview);
  const openSettingsAt = useUIStore((state) => state.openSettingsAt);
  const setSectionExpanded = useUIStore((state) => state.setWorkStatusSectionExpanded);
  const leaveWorkStatus = useLeaveWorkStatus();
  const memoryFilesAnchorRef = React.useRef<HTMLDivElement | null>(null);

  const { context: contextLimit } = useContextWindowLimits(sessionId, directory ?? undefined);
  const contextSummary = useSessionMessagesSelector(
    sessionId ?? '',
    directory ?? undefined,
    React.useCallback(
      (messages: Message[]): SessionContextSummary => ({
        contextUsage: computeContextUsage(messages, contextLimit),
        lastReplyCacheHit: computeLastReplyCacheHit(messages),
      }),
      [contextLimit],
    ),
    isSameContextSummary,
    false,
  );

  const { contextUsage, lastReplyCacheHit } = contextSummary;
  const liveTotalTokens = contextUsage?.state === 'measured' ? contextUsage.totalTokens : null;

  const { totalCost, ownCost, subagentCost, subagentCount } = useSubagentCostRollup(sessionId);
  const cost = totalCost !== null && totalCost > 0 ? totalCost : null;
  const showCostBreakdown = cost !== null && subagentCount > 0 && subagentCost > 0;

  const catalogKey = normalizePath(directory) ?? directory ?? '';
  const catalog = usePiCatalogStore((state) => state.directories.get(catalogKey));
  const skills = catalog?.skills ?? EMPTY_SKILLS;
  const availableSkillCount = catalog?.loaded ? skills.length : null;
  const loadedSkills = useLoadedSkills(sessionId, directory, skills);
  const loadedSkillCount = sessionId || catalog?.loaded ? loadedSkills.length : null;

  const mcpStatus = useMcpStatusSnapshot(directory);
  const mcpServers = mcpStatus && !mcpStatus.configErrors?.length
    ? mcpStatus.servers.filter((server) => server.enabled)
    : null;
  const mcpCount = mcpServers?.length ?? null;

  const { breakdown } = useSessionContextBreakdown(sessionId, directory);
  const effectiveBreakdown = React.useMemo(() => {
    if (!breakdown) return null;
    if (contextUsage?.state === 'compacted' && !breakdown.compacted) {
      const staticCategories = breakdown.categories.filter(
        (category) => category.id !== 'messages' && category.id !== 'free_space',
      );
      const staticUsedTokens = staticCategories
        .filter((category) => category.kind === 'used')
        .reduce((sum, category) => sum + category.tokens, 0);
      return {
        ...breakdown,
        usedTokens: staticUsedTokens,
        compacted: true,
        measured: false,
        categories: staticCategories,
      };
    }
    return breakdown;
  }, [breakdown, contextUsage?.state]);
  const breakdownView = React.useMemo(
    () => (effectiveBreakdown ? buildContextBreakdownView(effectiveBreakdown, liveTotalTokens) : null),
    [effectiveBreakdown, liveTotalTokens],
  );

  const hasContextReading = contextUsage !== null || breakdownView !== null;
  const hasSession = hasContextReading
    || cost !== null
    || Boolean(sessionId)
    || (availableSkillCount ?? 0) > 0
    || (mcpCount ?? 0) > 0;

  useReportWorkStatusPresence('session', hasSession);

  const openContext = React.useCallback(() => {
    if (!directory) return;
    leaveWorkStatus?.();
    openContextOverview(directory);
  }, [directory, leaveWorkStatus, openContextOverview]);

  const openSkillsSettings = React.useCallback(() => {
    leaveWorkStatus?.();
    openSettingsAt('skills.installed', 'skills.list');
  }, [leaveWorkStatus, openSettingsAt]);

  const openMcpSettings = React.useCallback(() => {
    leaveWorkStatus?.();
    openSettingsAt('mcp');
  }, [leaveWorkStatus, openSettingsAt]);

  const revealMemoryFiles = React.useCallback(() => {
    setSectionExpanded(SESSION_MEMORY_FILES_GROUP_ID, true);
    memoryFilesAnchorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [setSectionExpanded]);

  if (!hasSession) return null;

  const isCompacted = contextUsage?.state === 'compacted' || effectiveBreakdown?.compacted === true;
  const effectivePercent = isCompacted
    ? null
    : (breakdownView?.percentUsed ?? (contextUsage?.state === 'measured' ? contextUsage.percent : null));
  const effectiveUsed = isCompacted
    ? null
    : (breakdownView ? breakdownView.totalTokens : (contextUsage?.state === 'measured' ? contextUsage.totalTokens : null));
  const effectiveLimit = (breakdownView && breakdownView.contextWindow > 0 ? breakdownView.contextWindow : null)
    ?? contextUsage?.limit
    ?? null;

  const usageTone = effectivePercent === null ? null : resolveUsageTone(Math.round(effectivePercent));
  const meterColor = usageTone === 'critical'
    ? 'var(--status-error)'
    : usageTone === 'warn'
      ? 'var(--status-warning)'
      : 'var(--muted-foreground)';

  const tokensSummary = effectiveUsed !== null && effectiveLimit !== null
    ? `${formatContextTokens(effectiveUsed)} / ${formatContextTokens(effectiveLimit)}`
    : null;
  const headlineLabel = effectivePercent !== null
    ? t('chat.workStatus.context.percentUsed', { percent: formatPercentNumber(effectivePercent) })
    : t('chat.workStatus.context.label');
  const headlineValue = `${tokensSummary ?? UNKNOWN_VALUE}${cost !== null ? ` · ${formatCost(cost)}` : ''}`;

  const renderCategoryLabel = (id: ContextBreakdownSegmentId) => {
    const labelText = t(CONTEXT_BREAKDOWN_LABEL_KEYS[id]);
    let action: (() => void) | undefined;
    let actionAriaLabel: string | undefined;

    if (id === 'skills') {
      action = openSkillsSettings;
      actionAriaLabel = t('chat.workStatus.context.manageSkills');
    } else if (id === 'mcp_tools' || id === 'mcp_instructions' || id === 'mcp_tools_deferred') {
      action = openMcpSettings;
      actionAriaLabel = t('chat.workStatus.context.manageMcp');
    } else if (id === 'memory_files' && (breakdown?.memoryFiles.length ?? 0) > 0) {
      action = revealMemoryFiles;
      actionAriaLabel = t('chat.workStatus.context.revealMemoryFiles');
    }

    if (!action) return labelText;

    return (
      <button
        type="button"
        onClick={action}
        aria-label={actionAriaLabel}
        className="inline max-w-full cursor-pointer truncate rounded-xs border-b border-dotted border-muted-foreground/60 text-start text-muted-foreground transition-colors hover:border-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]"
      >
        {labelText}
      </button>
    );
  };

  const renderBreakdownRow = (
    id: ContextBreakdownSegmentId,
    tokens: number,
    percent: number | null,
    color: string,
    kind: 'used' | 'free' | 'deferred',
  ) => {
    const rowTooltip = id === 'since_last_update'
      ? t('chat.workStatus.context.sinceLastUpdateHint')
      : kind === 'deferred'
        ? t('chat.workStatus.context.deferredHint')
        : undefined;

    return (
      <WorkStatusRow
        key={id}
        leading={(
          <span
            className={cn(
              'inline-block size-2.5 shrink-0 rounded-[2.5px]',
              kind === 'free' && 'border border-foreground/15',
            )}
            style={{ backgroundColor: color }}
          />
        )}
        label={renderCategoryLabel(id)}
        muted={kind === 'deferred'}
        value={(
          <span className="flex items-center gap-2">
            <WorkStatusValue tone="muted">{formatContextTokens(tokens)}</WorkStatusValue>
            <span className="w-[2.75rem] text-end">
              <WorkStatusValue tone="muted">
                {percent !== null ? `${percent.toFixed(1)}%` : UNKNOWN_VALUE}
              </WorkStatusValue>
            </span>
          </span>
        )}
        tooltip={rowTooltip}
      />
    );
  };

  const hasDrillDownGroups = (breakdown?.memoryFiles.length ?? 0) > 0
    || loadedSkillCount !== null
    || loadedSkills.length > 0
    || (breakdown?.mcpTools.length ?? 0) > 0
    || mcpServers !== null;

  return (
    <WorkStatusSection title={t('chat.workStatus.section.session')} icon="chat-4">
      {hasContextReading ? (
        <>
          <WorkStatusRow
            icon="donut-chart"
            onClick={!touch && directory ? openContext : undefined}
            ariaLabel={!touch && directory ? t('chat.workStatus.action.openContext') : undefined}
            label={headlineLabel}
            value={<WorkStatusValue>{headlineValue}</WorkStatusValue>}
          />
          {breakdownView && breakdownView.segments.length > 0 && !isCompacted ? (
            <WorkStatusSegmentedMeter
              segments={breakdownView.segments}
              formatTooltip={(segment) => (
                `${t(CONTEXT_BREAKDOWN_LABEL_KEYS[segment.id])} · ${formatContextTokens(segment.tokens)} (${segment.percent.toFixed(1)}%)`
              )}
            />
          ) : (
            <WorkStatusMeter percent={effectivePercent ?? 0} color={meterColor} />
          )}
          {isCompacted ? (
            <WorkStatusNote tooltip={t('contextUsage.compacted.description')}>{t('contextUsage.compacted.short')}</WorkStatusNote>
          ) : null}
          {showCostBreakdown ? (
            <WorkStatusNote truncate>
              {t('chat.workStatus.cost.breakdown', {
                session: formatCost(ownCost),
                subagents: formatCost(subagentCost),
              })}
            </WorkStatusNote>
          ) : null}
          {breakdownView ? (
            <div data-session-breakdown className="mt-1">
              {breakdownView.usedRows.map((row) => renderBreakdownRow(row.id, row.tokens, row.percent, row.color, row.kind))}
              {breakdownView.freeRow || breakdownView.deferredRows.length > 0 ? (
                <div className="mt-1.5">
                  {breakdownView.freeRow
                    ? renderBreakdownRow(
                        breakdownView.freeRow.id,
                        breakdownView.freeRow.tokens,
                        breakdownView.freeRow.percent,
                        breakdownView.freeRow.color,
                        breakdownView.freeRow.kind,
                      )
                    : null}
                  {breakdownView.deferredRows.map((row) => renderBreakdownRow(row.id, row.tokens, row.percent, row.color, row.kind))}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {lastReplyCacheHit !== null ? (
        <WorkStatusRow
          icon="database-2"
          label={t('chat.workStatus.replyCacheHit')}
          value={<WorkStatusValue>{`${lastReplyCacheHit.toFixed(1)}%`}</WorkStatusValue>}
        />
      ) : null}

      {hasDrillDownGroups ? (
        <div className={cn((hasContextReading || lastReplyCacheHit !== null) && 'mt-1.5')}>
          <MemoryFilesGroup
            directory={directory}
            files={breakdown?.memoryFiles ?? []}
            anchorRef={memoryFilesAnchorRef}
          />
          <SkillsGroup
            directory={directory}
            installed={skills}
            loaded={loadedSkills}
            breakdownSkills={breakdown?.skills ?? []}
            count={loadedSkillCount}
            availableCount={availableSkillCount}
          />
          <McpToolsGroup tools={breakdown?.mcpTools ?? []} />
          <McpServersGroup
            servers={mcpServers}
            breakdownMcpTools={breakdown?.mcpTools ?? []}
            breakdownMcpInstructions={breakdown?.mcpInstructions ?? []}
          />
        </div>
      ) : null}
    </WorkStatusSection>
  );
};
