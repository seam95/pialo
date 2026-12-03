import React from 'react';

import type { SubsessionQueuedNotesSnapshot, WireSubagentSummary } from '@pialo/contracts';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { formatTelemetryDuration } from '@/components/chat/work-status/telemetry';
import { subagentElapsedMs, type SubagentRow } from '@/components/chat/work-status/useSubagentRows';
import { useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

type Props = {
  sessionTitle: string;
  parentTitle: string | null;
  rows: readonly SubagentRow[];
  piSubagents: readonly WireSubagentSummary[];
  queuedNotes: SubsessionQueuedNotesSnapshot | null;
  contextUsage: { tokens: number; contextWindow: number; percent: number } | null;
  onOpenChild: (childId: string, label: string, childDirectory?: string) => void;
  onOpenPiSubagent: (childSessionId: string, label: string) => void;
};

type StatusTone = 'running' | 'completed' | 'failed' | 'waiting';

const toneOf = (row: SubagentRow): StatusTone => {
  if (row.blocked || row.asked) return 'waiting';
  if (row.busy) return 'running';
  if (row.failed) return 'failed';
  if (row.done) return 'completed';
  return 'waiting';
};

const STATUS_COLOR = new Map<StatusTone, string>([
  ['running', 'bg-[var(--status-info)]'],
  ['completed', 'bg-[var(--status-success)]'],
  ['failed', 'bg-[var(--status-error)]'],
  ['waiting', 'bg-[var(--status-warning)]'],
]);

const STATUS_KEY = {
  running: 'contextInspector.family.status.running',
  completed: 'contextInspector.family.status.completed',
  failed: 'contextInspector.family.status.failed',
  waiting: 'contextInspector.family.status.waiting',
} as const;

const usageOfChild = (
  queuedNotes: SubsessionQueuedNotesSnapshot | null,
  childSessionId: string,
): { tokens: number; contextWindow: number; percent: number } | null => {
  const note = queuedNotes?.notes.find((entry) => entry.childSessionId === childSessionId && entry.contextUsage !== undefined);
  return note?.contextUsage ?? null;
};

const UsageBar: React.FC<{ usage: { tokens: number; contextWindow: number; percent: number } }> = ({ usage }) => (
  <div className="mt-1 flex items-center gap-2">
    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
      <div
        className={cn(
          'h-full rounded-full',
          usage.percent >= 92 ? 'bg-[var(--status-error)]' : usage.percent >= 80 ? 'bg-[var(--status-warning)]' : 'bg-[var(--chart-1)]',
        )}
        style={{ width: `${Math.max(0, Math.min(100, usage.percent))}%` }}
      />
    </div>
    <span className="typography-micro tabular-nums text-muted-foreground">
      {formatContextTokens(usage.tokens)} / {formatContextTokens(usage.contextWindow)}
    </span>
  </div>
);

export const ContextFamilyTab: React.FC<Props> = ({
  sessionTitle,
  parentTitle,
  rows,
  piSubagents,
  queuedNotes,
  contextUsage,
  onOpenChild,
  onOpenPiSubagent,
}) => {
  const { t } = useI18n();
  const notes = queuedNotes?.notes ?? [];

  return (
    <div className="space-y-5">
      <section>
        <div className="mb-1.5 typography-micro text-muted-foreground">{t('contextInspector.family.title')}</div>
        <div className="tr-tile divide-y divide-[var(--surface-subtle)] rounded-[10px]">
          <div className="px-3 py-2">
            <div className="flex items-center gap-2 typography-micro">
              <span className="size-1.5 rounded-full bg-[var(--status-info)]" />
              <span className="min-w-0 flex-1 truncate text-foreground">{sessionTitle}</span>
              <span className="shrink-0 text-muted-foreground">{t('contextInspector.family.current')}</span>
            </div>
            {contextUsage ? <UsageBar usage={contextUsage} /> : null}
          </div>
          {parentTitle ? (
            <div className="px-3 py-2">
              <div className="flex items-center gap-2 typography-micro">
                <span className="size-1.5 rounded-full bg-[var(--muted-foreground)]" />
                <span className="min-w-0 flex-1 truncate text-foreground">{parentTitle}</span>
                <span className="shrink-0 text-muted-foreground">{t('contextInspector.family.parent')}</span>
              </div>
            </div>
          ) : null}
          {rows.map((row) => {
            const tone = toneOf(row);
            const childUsage = usageOfChild(queuedNotes, row.child.id);
            return (
              <button
                key={row.child.id}
                type="button"
                aria-label={row.child.title}
                onClick={() => onOpenChild(row.child.id, row.child.title, row.child.directory)}
                className="flex w-full flex-col gap-1 px-3 py-2 text-start typography-micro hover:bg-interactive-hover"
              >
                <div className="flex w-full items-center gap-2">
                  <span className={cn('size-1.5 shrink-0 rounded-full', STATUS_COLOR.get(tone))} />
                  <span className="min-w-0 flex-1 truncate text-foreground">{row.child.title}</span>
                  <span className="shrink-0 text-muted-foreground">{t(STATUS_KEY[tone])}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatTelemetryDuration(subagentElapsedMs(row.child))}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {t('contextInspector.family.tokens', { tokens: formatContextTokens(row.tokens) })}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {t('contextInspector.family.cost', { cost: formatMoney(row.cost) })}
                  </span>
                </div>
                {childUsage ? <UsageBar usage={childUsage} /> : null}
              </button>
            );
          })}
          {piSubagents.map((subagent) => (
            <button
              key={subagent.childSessionId}
              type="button"
              aria-label={subagent.description}
              onClick={() => onOpenPiSubagent(subagent.childSessionId, subagent.description)}
              className="flex w-full items-center gap-2 px-3 py-2 text-start typography-micro hover:bg-interactive-hover"
            >
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  subagent.status === 'running' ? 'bg-[var(--status-info)]'
                    : subagent.status === 'completed' ? 'bg-[var(--status-success)]'
                      : subagent.status === 'failed' ? 'bg-[var(--status-error)]'
                        : 'bg-[var(--status-warning)]',
                )}
              />
              <span className="min-w-0 flex-1 truncate text-foreground">{subagent.description}</span>
              <span className="shrink-0 text-muted-foreground">{subagent.role}</span>
              <span className="shrink-0 text-muted-foreground">{t('contextInspector.family.subagent')}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatTelemetryDuration(
                  subagent.durationMs
                  ?? (subagent.endedAt !== undefined
                    ? Math.max(0, subagent.endedAt - subagent.startedAt)
                    : Math.max(0, Date.now() - subagent.startedAt)),
                )}
              </span>
            </button>
          ))}
          {rows.length === 0 && piSubagents.length === 0 && notes.length === 0 && !parentTitle ? (
            <div className="p-3 typography-micro text-muted-foreground">{t('contextInspector.family.empty')}</div>
          ) : null}
        </div>
      </section>

      {notes.length > 0 ? (
        <section>
          <div className="mb-1.5 typography-micro text-muted-foreground">{t('contextInspector.family.queued')}</div>
          <div className="tr-tile divide-y divide-[var(--surface-subtle)] rounded-[10px]">
            {notes.map((note) => (
              <div key={note.noteId} className="px-3 py-2 typography-micro">
                <div className="truncate text-foreground">
                  {t('contextInspector.family.queuedNote', { title: note.title, excerpt: note.excerpt })}
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-muted-foreground">
                  <span className="tabular-nums">
                    {t('contextInspector.family.queuedSize', { tokens: formatContextTokens(Math.ceil(note.totalChars / 4)) })}
                  </span>
                  {note.contextUsage ? (
                    <span className="tabular-nums">
                      {t('contextInspector.family.usage', { percent: note.contextUsage.percent.toFixed(0) })}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {queuedNotes?.wakePausedReason ? (
        <div className="typography-micro text-muted-foreground">
          {queuedNotes.wakePausedReason === 'wake_cap'
            ? t('contextInspector.family.wakePaused.wake_cap')
            : t('contextInspector.family.wakePaused.stopped')}
        </div>
      ) : null}
    </div>
  );
};
