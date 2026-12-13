import React from 'react';

import type { SessionContextBreakdown } from '@pialo/contracts';
import { DiffCount } from '@/components/ui/diff-count';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { formatTelemetryDuration } from '@/components/chat/work-status/telemetry';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  aggregateCommandActivity,
  aggregateFileActivity,
  mergeContextEvents,
  type InspectorEvent,
  type InspectorEventKind,
  type RequestInspectTarget,
  type SessionMessageRecord,
} from './contextInspectorModel';
import { formatClockTime } from './contextInspectorFormat';
import { OverviewCard, SegmentedButton, SegmentedGroup } from './ContextOverviewPrimitives';

type Props = {
  records: readonly SessionMessageRecord[];
  serverBreakdown: SessionContextBreakdown | null;
  partialTailCount: number | null;
  familySlot?: React.ReactNode;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
};

type ActivityTab = 'files' | 'commands' | 'events' | 'family';

const EVENT_LABEL_KEYS = {
  compaction: 'contextInspector.overview.event.compaction',
  branch_summary: 'contextInspector.overview.event.branchSummary',
  model_switch: 'contextInspector.overview.event.modelSwitch',
  cache_miss: 'contextInspector.overview.event.cacheMiss',
  skill_load: 'contextInspector.overview.event.skillLoad',
  spike: 'contextInspector.overview.event.spike',
} satisfies Record<InspectorEventKind, I18nKey>;

const eventDetailText = (event: InspectorEvent): string => {
  if (event.kind === 'compaction' && event.tokensBefore !== undefined && event.tokensAfter !== undefined) {
    return `${formatContextTokens(event.tokensBefore)} → ${formatContextTokens(event.tokensAfter)}`;
  }
  if (event.kind === 'model_switch' && (event.fromModel || event.toModel)) {
    return [event.fromModel, event.toModel].filter(Boolean).join(' → ');
  }
  if (event.kind === 'skill_load' && event.label) {
    return event.label;
  }
  return event.summary ?? '';
};

const eventBadgeClass = (kind: InspectorEventKind): string => {
  if (kind === 'cache_miss' || kind === 'spike') {
    return 'bg-[var(--status-warning-background)] text-[var(--status-warning-text)]';
  }
  if (kind === 'compaction' || kind === 'model_switch') {
    return 'bg-[var(--status-info-background)] text-[var(--status-info-text)]';
  }
  return 'bg-[var(--surface-subtle)] text-muted-foreground';
};

export const ContextActivityCard: React.FC<Props> = ({
  records,
  serverBreakdown,
  partialTailCount,
  familySlot,
  onInspectTarget,
  onOpenFile,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = React.useState<ActivityTab>('files');
  const events = React.useMemo(
    () => mergeContextEvents(serverBreakdown?.events, records),
    [records, serverBreakdown?.events],
  );
  const files = React.useMemo(() => aggregateFileActivity(records), [records]);
  const commands = React.useMemo(() => aggregateCommandActivity(records), [records]);
  const hasFamily = familySlot !== undefined;
  const effectiveTab = tab === 'family' && !hasFamily ? 'files' : tab;
  const rangeLabel = partialTailCount !== null
    ? t('contextInspector.overview.recentRange', { count: partialTailCount })
    : null;
  const maxFileTokens = Math.max(1, ...files.map((file) => file.tokens));

  const tabs: Array<{ id: ActivityTab; label: string }> = [
    { id: 'files', label: t('contextInspector.overview.activity.files') },
    { id: 'commands', label: t('contextInspector.overview.activity.commands') },
    { id: 'events', label: t('contextInspector.overview.activity.events') },
  ];
  if (hasFamily) tabs.push({ id: 'family', label: t('contextInspector.tab.family') });

  const activeCount = effectiveTab === 'files'
    ? files.length
    : effectiveTab === 'commands'
      ? commands.entries.length
      : effectiveTab === 'events'
        ? events.length
        : null;

  return (
    <OverviewCard className="@container/act-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedGroup>
          {tabs.map((entry) => (
            <SegmentedButton key={entry.id} active={effectiveTab === entry.id} onClick={() => setTab(entry.id)}>
              {entry.label}
            </SegmentedButton>
          ))}
        </SegmentedGroup>
        <span className="typography-micro tabular-nums text-muted-foreground">
          {activeCount !== null ? activeCount : null}
          {rangeLabel ? `${activeCount !== null ? ' · ' : ''}${rangeLabel}` : ''}
        </span>
      </div>

      <div className="mt-2.5 max-h-60">
        {effectiveTab === 'files' ? (
          files.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-60" disableHorizontal>
              <div className="space-y-0.5">
                {files.map((file) => {
                  const barPercent = Math.max(4, Math.round((file.tokens / maxFileTokens) * 100));
                  return (
                    <button
                      key={file.path}
                      type="button"
                      aria-label={file.path}
                      title={file.path}
                      onClick={() => onOpenFile(file.path)}
                      className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                    >
                      <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">
                        <span className="font-medium text-foreground">{file.name || file.path}</span>
                        {file.directory ? (
                          <span className="ms-1.5 font-mono text-[0.72rem] text-muted-foreground">
                            {file.directory}
                          </span>
                        ) : null}
                      </span>
                      {file.addedLines > 0 || file.removedLines > 0 ? (
                        <DiffCount
                          added={file.addedLines}
                          removed={file.removedLines}
                          hideZero
                          className="font-mono text-[0.72rem]"
                        />
                      ) : file.reads > 0 ? (
                        <span className="shrink-0 typography-micro text-muted-foreground">
                          {t('contextInspector.overview.reads', { count: file.reads })}
                        </span>
                      ) : null}
                      <span className="hidden h-1 w-10 shrink-0 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] @[26rem]/act-card:block">
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${barPercent}%`, backgroundColor: 'var(--chart-3)' }}
                        />
                      </span>
                      <span className="w-11 shrink-0 text-end font-medium tabular-nums text-foreground">
                        {formatContextTokens(file.tokens)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </ScrollableOverlay>
          ) : (
            <div className="py-2 typography-micro text-muted-foreground">
              {t('contextInspector.overview.activity.empty')}
            </div>
          )
        ) : null}

        {effectiveTab === 'commands' ? (
          commands.entries.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-60" disableHorizontal>
              <div className="space-y-0.5">
                {commands.entries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    aria-label={entry.command}
                    title={entry.command}
                    onClick={() => {
                      if (entry.toolCallId !== undefined) onInspectTarget({ toolCallId: entry.toolCallId });
                      else if (entry.entryId !== undefined) onInspectTarget({ entryId: entry.entryId });
                    }}
                    className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                  >
                    <span
                      className="size-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: entry.status === 'error'
                          ? 'var(--status-error)'
                          : entry.status === 'running'
                            ? 'var(--status-info)'
                            : 'var(--status-success)',
                      }}
                    />
                    <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[0.75rem] text-foreground tr-ui-start-align">
                      {entry.command}
                    </span>
                    {entry.durationMs !== null ? (
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {formatTelemetryDuration(entry.durationMs)}
                      </span>
                    ) : null}
                    {entry.outputTokens > 0 ? (
                      <span className="w-11 shrink-0 text-end tabular-nums text-muted-foreground">
                        {formatContextTokens(entry.outputTokens)}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </ScrollableOverlay>
          ) : (
            <div className="py-2 typography-micro text-muted-foreground">
              {t('contextInspector.overview.activity.empty')}
            </div>
          )
        ) : null}

        {effectiveTab === 'events' ? (
          events.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-60" disableHorizontal>
              <div className="space-y-0.5">
                {events.map((event) => {
                  const detail = eventDetailText(event);
                  const clock = formatClockTime(event.timestamp);
                  const eventLabel = t(EVENT_LABEL_KEYS[event.kind]);
                  const interactive = event.kind === 'cache_miss' || event.entryId !== undefined;
                  const rowInner = (
                    <>
                      <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[0.6875rem] font-medium', eventBadgeClass(event.kind))}>
                        {eventLabel}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-foreground">{detail}</span>
                      {clock ? (
                        <span className="shrink-0 font-mono text-[0.7rem] tabular-nums text-muted-foreground">
                          {clock}
                        </span>
                      ) : null}
                    </>
                  );
                  if (!interactive) {
                    return (
                      <div
                        key={event.id}
                        data-event-kind={event.kind}
                        className="flex w-full items-center gap-2 px-1.5 py-1 text-start typography-micro"
                      >
                        {rowInner}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={event.id}
                      type="button"
                      data-event-kind={event.kind}
                      aria-label={eventLabel}
                      onClick={() => {
                        if (event.kind === 'cache_miss') onInspectTarget({ latestCacheMiss: true });
                        else if (event.entryId !== undefined) onInspectTarget({ entryId: event.entryId });
                      }}
                      className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                    >
                      {rowInner}
                    </button>
                  );
                })}
              </div>
            </ScrollableOverlay>
          ) : (
            <div className="py-2 typography-micro text-muted-foreground">
              {t('contextInspector.overview.activity.empty')}
            </div>
          )
        ) : null}

        {effectiveTab === 'family' ? (
          <ScrollableOverlay outerClassName="max-h-60" disableHorizontal>
            {familySlot}
          </ScrollableOverlay>
        ) : null}
      </div>
    </OverviewCard>
  );
};
