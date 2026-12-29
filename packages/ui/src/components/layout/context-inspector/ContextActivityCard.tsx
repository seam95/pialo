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
  familyCount?: number | null;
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
  return 'tr-tile text-muted-foreground';
};

export const ContextActivityCard: React.FC<Props> = ({
  records,
  serverBreakdown,
  partialTailCount,
  familySlot,
  familyCount = null,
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

  const tabs: Array<{ id: ActivityTab; label: string; count: number | null }> = [
    { id: 'files', label: t('contextInspector.overview.activity.files'), count: files.length },
    { id: 'commands', label: t('contextInspector.overview.activity.commands'), count: commands.entries.length },
    { id: 'events', label: t('contextInspector.overview.activity.events'), count: events.length },
  ];
  if (hasFamily) {
    tabs.push({ id: 'family', label: t('contextInspector.tab.family'), count: familyCount });
  }

  return (
    <OverviewCard className="@container/act-card">
      <div className="flex items-end justify-between gap-2 border-b border-edge-muted">
        <div className="min-w-0 flex-1 overflow-x-auto scrollbar-none">
          <SegmentedGroup variant="underline" aria-label={t('contextInspector.view.overview')}>
            {tabs.map((entry) => (
              <SegmentedButton
                key={entry.id}
                active={effectiveTab === entry.id}
                count={entry.count}
                onClick={() => setTab(entry.id)}
              >
                {entry.label}
              </SegmentedButton>
            ))}
          </SegmentedGroup>
        </div>
        {rangeLabel ? (
          <span className="shrink-0 whitespace-nowrap pb-2 typography-micro tabular-nums text-muted-foreground">
            {rangeLabel}
          </span>
        ) : null}
      </div>

      <div className="mt-2.5 max-h-60">
        {effectiveTab === 'files' ? (
          files.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-60" disableHorizontal>
              <div className="space-y-0.5">
                {files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    aria-label={file.path}
                    title={file.path}
                    onClick={() => onOpenFile(file.path)}
                    className="-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                  >
                    <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">
                      <span className="font-medium text-foreground">{file.name || file.path}</span>
                      {file.directory ? (
                        <span className="ms-1.5 font-mono text-muted-foreground">
                          {file.directory}
                        </span>
                      ) : null}
                    </span>
                    {file.addedLines > 0 || file.removedLines > 0 ? (
                      <DiffCount
                        added={file.addedLines}
                        removed={file.removedLines}
                        hideZero
                        className="font-mono typography-micro"
                      />
                    ) : file.reads > 0 ? (
                      <span className="shrink-0 typography-micro text-muted-foreground">
                        {t('contextInspector.overview.reads', { count: file.reads })}
                      </span>
                    ) : null}
                    <span className="w-12 shrink-0 text-end font-medium tabular-nums text-foreground">
                      {formatContextTokens(file.tokens)}
                    </span>
                  </button>
                ))}
              </div>
            </ScrollableOverlay>
          ) : (
            <div className="py-5 text-center typography-micro text-muted-foreground">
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
                    className="-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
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
                    <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-foreground tr-ui-start-align">
                      {entry.command}
                    </span>
                    {entry.durationMs !== null ? (
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {formatTelemetryDuration(entry.durationMs)}
                      </span>
                    ) : null}
                    {entry.outputTokens > 0 ? (
                      <span className="w-12 shrink-0 text-end tabular-nums text-muted-foreground">
                        {formatContextTokens(entry.outputTokens)}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </ScrollableOverlay>
          ) : (
            <div className="py-5 text-center typography-micro text-muted-foreground">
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
                      <span className={cn('shrink-0 rounded-sm px-1.5 py-0.5 typography-micro font-medium', eventBadgeClass(event.kind))}>
                        {eventLabel}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-foreground">{detail}</span>
                      {clock ? (
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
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
                        className="-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 px-1.5 py-1 text-start typography-micro"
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
                      className="-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                    >
                      {rowInner}
                    </button>
                  );
                })}
              </div>
            </ScrollableOverlay>
          ) : (
            <div className="py-5 text-center typography-micro text-muted-foreground">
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
