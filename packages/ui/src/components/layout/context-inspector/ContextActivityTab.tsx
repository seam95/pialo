import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { formatTelemetryDuration } from '@/components/chat/work-status/telemetry';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type {
  CommandActivity,
  FileActivityEntry,
  InspectorEvent,
} from './contextInspectorModel';

type Props = {
  events: readonly InspectorEvent[];
  files: readonly FileActivityEntry[];
  commands: CommandActivity;
  partialTailCount: number | null;
  onOpenFile: (path: string) => void;
};

const eventLabel = (event: InspectorEvent, t: ReturnType<typeof useI18n>['t']): string => {
  if (event.kind === 'compaction') return t('contextInspector.activity.event.compaction');
  if (event.kind === 'branch_summary') return t('contextInspector.activity.event.branchSummary');
  if (event.kind === 'model_switch') {
    return t('contextInspector.activity.event.modelSwitch', {
      from: event.fromModel ?? '--',
      to: event.toModel ?? '--',
    });
  }
  if (event.kind === 'skill_load') return t('contextInspector.activity.event.skillLoad', { name: event.label ?? '--' });
  return t('contextInspector.activity.event.spike');
};

const eventDetail = (event: InspectorEvent, t: ReturnType<typeof useI18n>['t']): string => {
  if (event.kind === 'compaction') {
    const before = event.tokensBefore !== undefined ? t('contextInspector.activity.tokensBefore', { tokens: formatContextTokens(event.tokensBefore) }) : '';
    const after = event.tokensAfter !== undefined ? t('contextInspector.activity.tokensAfter', { tokens: formatContextTokens(event.tokensAfter) }) : '';
    return [before, after].filter(Boolean).join(' / ');
  }
  return event.summary ?? '';
};

export const ContextActivityTab: React.FC<Props> = ({ events, files, commands, partialTailCount, onOpenFile }) => {
  const { t } = useI18n();
  const programSummary = commands.programCounts
    .slice(0, 4)
    .map((entry) => `${entry.program} ${entry.count}`)
    .join(', ');

  return (
    <div className="space-y-5">
      {partialTailCount !== null ? (
        <div className="typography-micro text-muted-foreground">
          {t('contextInspector.browser.partialTail', { count: partialTailCount })}
        </div>
      ) : null}

      <section>
        <div className="mb-1.5 typography-micro text-muted-foreground">{t('contextInspector.activity.events')}</div>
        <div className="tr-tile divide-y divide-[var(--surface-subtle)] rounded-[10px]">
          {events.length === 0 ? (
            <div className="p-3 typography-micro text-muted-foreground">{t('contextInspector.state.empty')}</div>
          ) : events.map((event) => (
            <div key={event.id} data-activity-event={event.kind} className="flex items-start gap-2 px-3 py-1.5 typography-micro">
              <span
                className={cn(
                  'mt-1 size-1.5 shrink-0 rounded-full',
                  event.kind === 'compaction' ? 'bg-[var(--status-success)]'
                    : event.kind === 'spike' ? 'bg-[var(--status-warning)]'
                      : 'bg-[var(--muted-foreground)]',
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-foreground">{eventLabel(event, t)}</div>
                {eventDetail(event, t) ? (
                  <div className="truncate text-muted-foreground">{eventDetail(event, t)}</div>
                ) : null}
              </div>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {event.timestamp > 0 ? new Date(event.timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '--'}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-1.5 typography-micro text-muted-foreground">{t('contextInspector.activity.files')}</div>
        <div className="tr-tile divide-y divide-[var(--surface-subtle)] rounded-[10px]">
          {files.length === 0 ? (
            <div className="p-3 typography-micro text-muted-foreground">{t('contextInspector.state.empty')}</div>
          ) : files.map((file) => (
            <button
              key={file.path}
              type="button"
              aria-label={file.path}
              onClick={() => onOpenFile(file.path)}
              className="flex w-full items-center gap-2 overflow-hidden px-3 py-1.5 text-start typography-micro hover:bg-interactive-hover"
            >
              <span dir="ltr" className="min-w-0 flex-1 truncate">
                <span className="text-foreground">{file.name}</span>
                <span className="text-muted-foreground"> {file.directory}</span>
              </span>
              <span className="shrink-0 text-muted-foreground">
                {t('contextInspector.activity.reads', { count: file.reads })}
              </span>
              <span className="shrink-0 text-muted-foreground">
                {t('contextInspector.activity.edits', { count: file.edits })}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--status-success)]">
                {t('contextInspector.activity.linesAdded', { count: file.addedLines })}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--status-error)]">
                {t('contextInspector.activity.linesRemoved', { count: file.removedLines })}
              </span>
              <span className="w-14 shrink-0 text-end tabular-nums text-muted-foreground">
                {formatContextTokens(file.tokens)}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-1.5 flex items-center gap-2 typography-micro text-muted-foreground">
          <span>{t('contextInspector.activity.commands')}</span>
          {programSummary ? (
            <span className="ms-auto truncate">{t('contextInspector.activity.programs', { programs: programSummary })}</span>
          ) : null}
        </div>
        <div className="tr-tile divide-y divide-[var(--surface-subtle)] rounded-[10px]">
          {commands.entries.length === 0 ? (
            <div className="p-3 typography-micro text-muted-foreground">{t('contextInspector.state.empty')}</div>
          ) : commands.entries.map((entry) => (
            <div key={entry.id} className="flex items-center gap-2 px-3 py-1.5 typography-micro">
              <Icon
                name={entry.status === 'error' ? 'close-circle' : entry.status === 'running' ? 'time' : 'check'}
                className={cn(
                  'size-3.5 shrink-0',
                  entry.status === 'error' ? 'text-[var(--status-error)]'
                    : entry.status === 'running' ? 'text-[var(--status-info)]'
                      : 'text-[var(--status-success)]',
                )}
              />
              <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-foreground">{entry.command}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {t('contextInspector.activity.outputTokens', { tokens: formatContextTokens(entry.outputTokens) })}
              </span>
              <span className="w-14 shrink-0 text-end tabular-nums text-muted-foreground">
                {entry.durationMs === null ? '--' : formatTelemetryDuration(entry.durationMs)}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
