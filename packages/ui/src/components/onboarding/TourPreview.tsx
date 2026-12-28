import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { DiffCount } from '@/components/ui/diff-count';
import { useI18n } from '@/lib/i18n';
import type { TourStep } from './tour';

type TourPreviewProps = {
  step: TourStep;
  enterpriseMode: boolean;
};

const FRAME_CLASS = 'tr-tile rounded-xl p-3.5 sm:p-4 space-y-3 select-none';
const INSET_CLASS = 'tr-tile-inset rounded-lg';

export const TourPreview: React.FC<TourPreviewProps> = ({ step, enterpriseMode }) => {
  const { t } = useI18n();

  if (step === 'welcome') {
    return (
      <div className={FRAME_CLASS} aria-hidden="true">
        <div className="flex items-center justify-between gap-2 border-b border-edge-muted pb-2.5">
          <span className="flex min-w-0 items-center gap-1.5 typography-micro text-foreground">
            <Icon name="pialo" className="size-3.5 shrink-0 text-[var(--primary-base)]" />
            <span dir="ltr" className="truncate font-mono">acme-api · fix/token-refresh</span>
          </span>
          <DiffCount added={42} removed={6} className="typography-micro" />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)]">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 rounded-md bg-interactive-selection px-2 py-1.5 typography-micro text-interactive-selection-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-info)]" />
              <span className="min-w-0 flex-1 truncate font-medium">{t('tour.preview.session.authTimeout')}</span>
              <span dir="ltr" className="shrink-0 tabular-nums text-muted-foreground">2m</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-md px-2 py-1.5 typography-micro text-muted-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-success)]" />
              <span className="min-w-0 flex-1 truncate">{t('tour.preview.session.rateLimit')}</span>
              <span dir="ltr" className="shrink-0 tabular-nums">18m</span>
            </div>
            <div className="flex items-center gap-1.5 rounded-md px-2 py-1.5 typography-micro text-muted-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-foreground/20" />
              <span className="min-w-0 flex-1 truncate">{t('tour.preview.session.upgradeRuntime')}</span>
              <span dir="ltr" className="shrink-0 tabular-nums">1d</span>
            </div>
          </div>

          <div className={`${INSET_CLASS} flex min-w-0 flex-col justify-between gap-2.5 p-2.5`}>
            <div className="ms-auto max-w-[92%] rounded-md bg-[var(--chat-user-message-bg)] px-2.5 py-1.5 typography-micro text-foreground">
              {t('tour.preview.welcome.prompt')}
            </div>
            <div className="space-y-1.5">
              <p className="typography-micro leading-snug text-foreground">
                {t('tour.preview.welcome.reply')}
              </p>
              <div className="flex min-w-0 items-center justify-between gap-2 border-t border-edge-muted pt-1.5 typography-micro text-muted-foreground tabular-nums">
                <span dir="ltr" className="min-w-0 truncate font-mono">src/auth/session.ts</span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[var(--status-success-text)]">
                  <Icon name="check" className="size-3 shrink-0" />
                  <span dir="ltr">14/14</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'providers') {
    return (
      <div className={FRAME_CLASS} aria-hidden="true">
        <div className="flex items-center justify-between gap-2">
          <span className="typography-micro font-medium text-muted-foreground">
            {t('tour.preview.providers.activeLabel')}
          </span>
          <span dir="ltr" className="typography-micro font-mono text-muted-foreground">
            fix/token-refresh
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 rounded-lg bg-interactive-selection px-3 py-2 text-interactive-selection-foreground">
            <div className="flex min-w-0 items-center gap-2">
              <Icon name="checkbox-circle" className="size-3.5 shrink-0 text-[var(--status-success)]" />
              <span dir="ltr" className="truncate typography-meta font-medium">Claude Sonnet</span>
            </div>
            <span className="shrink-0 rounded bg-background/70 px-1.5 py-0.5 typography-micro text-muted-foreground">
              {t('tour.preview.providers.oauthBadge')}
            </span>
          </div>

          <div className={`${INSET_CLASS} flex items-center justify-between gap-2 px-3 py-2`}>
            <div className="flex min-w-0 items-center gap-2">
              <Icon name="shield-check" className="size-3.5 shrink-0 text-muted-foreground" />
              <span dir="ltr" className="truncate typography-meta text-foreground">GPT-5</span>
            </div>
            <span className="shrink-0 typography-micro text-muted-foreground">
              {t('tour.preview.providers.apiKeyBadge')}
            </span>
          </div>
        </div>

        <div className={`${INSET_CLASS} px-3 py-2.5 space-y-2`}>
          <div className="flex items-center justify-between gap-2 typography-micro">
            <span className="text-muted-foreground">{t('tour.preview.providers.thinkingLabel')}</span>
            <span className="font-medium text-foreground">{t('tour.preview.providers.thinkingHigh')}</span>
          </div>
          <div dir="ltr" className="relative flex h-3 items-center">
            <div className="h-1 w-full rounded-full bg-interactive-hover">
              <div className="h-full w-3/4 rounded-full bg-[var(--primary-base)]" />
            </div>
            <span className="absolute start-3/4 size-3 -translate-x-1/2 rounded-full border border-background bg-[var(--primary-base)]" />
          </div>
        </div>
      </div>
    );
  }

  if (step === 'changes') {
    return (
      <div className={FRAME_CLASS} aria-hidden="true">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 typography-micro text-foreground">
            <Icon name="worktree" className="size-3.5 shrink-0 text-muted-foreground" />
            <span dir="ltr" className="truncate font-mono">fix/token-refresh</span>
          </span>
          <DiffCount added={42} removed={6} className="typography-micro" />
        </div>

        <div dir="ltr" className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)]">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1.5 rounded-md bg-interactive-selection px-2 py-1.5 text-[11px] font-mono text-interactive-selection-foreground">
              <span className="min-w-0 truncate">session.ts</span>
              <DiffCount added={14} removed={6} className="text-[10px]" />
            </div>
            <div className="flex items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-mono text-muted-foreground">
              <span className="min-w-0 truncate">session.test.ts</span>
              <DiffCount added={28} removed={0} hideZero className="text-[10px]" />
            </div>
          </div>

          <div className="min-w-0 overflow-hidden rounded-lg border border-edge-muted bg-[var(--syntax-background)] py-1.5 font-mono text-[11px] leading-5">
            <div className="truncate px-2.5 text-[var(--syntax-comment)]">
              {'  const ms = retryAfterMs ?? 1500'}
            </div>
            <div className="truncate bg-[var(--status-error)]/12 px-2.5 text-[var(--status-error-text)]">
              {'- await sleep(30_000)'}
            </div>
            <div className="truncate bg-[var(--status-success)]/12 px-2.5 text-[var(--status-success-text)]">
              {'+ await sleep(ms)'}
            </div>
            <div className="truncate bg-[var(--status-success)]/12 px-2.5 text-[var(--status-success-text)]">
              {'+ return refreshToken(user)'}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-edge-muted pt-2 typography-micro text-muted-foreground">
          <span className="truncate">{t('tour.preview.changes.isolatedHint')}</span>
          <span dir="ltr" className="shrink-0 font-mono text-foreground">main</span>
        </div>
      </div>
    );
  }

  if (step === 'workStatus') {
    const latencyBars = [
      { label: 't1', height: '92%', tone: 'bg-chart-muted' },
      { label: 't2', height: '84%', tone: 'bg-chart-muted' },
      { label: 't3', height: '66%', tone: 'bg-chart-muted' },
      { label: 't4', height: '30%', tone: 'bg-chart-1' },
      { label: 't5', height: '20%', tone: 'bg-chart-2' },
    ];

    return (
      <div className={FRAME_CLASS} aria-hidden="true">
        <div className={`${INSET_CLASS} p-2.5 space-y-1.5`} dir="ltr">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
              <Icon name="terminal" className="size-3.5 shrink-0 text-[var(--status-info)]" />
              <span className="truncate">$ bun test src/auth</span>
            </span>
            <span className="shrink-0 tabular-nums text-[var(--status-success-text)]">14 passed · 1.2s</span>
          </div>
          <div className="space-y-0.5 ps-5 font-mono text-[11px] text-muted-foreground">
            <div className="truncate">✓ refreshes expired session token</div>
            <div className="truncate">✓ deduplicates concurrent refreshes</div>
          </div>
        </div>

        <div className={`${INSET_CLASS} p-2.5 space-y-2`}>
          <div className="flex items-baseline justify-between gap-2 typography-micro">
            <span className="font-medium text-foreground">{t('tour.preview.workStatus.chartTitle')}</span>
            <span dir="ltr" className="shrink-0 tabular-nums text-[var(--status-success-text)]">420ms → 85ms</span>
          </div>
          <div dir="ltr" className="flex h-12 items-end gap-1.5 pt-1">
            {latencyBars.map((bar) => (
              <div key={bar.label} className="flex h-full flex-1 items-end">
                <span className={`block w-full rounded-t-[3px] ${bar.tone}`} style={{ height: bar.height }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (step === 'lead') {
    return (
      <div className={FRAME_CLASS} aria-hidden="true">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 typography-meta font-medium text-foreground">
            <Icon name="team" className="size-3.5 shrink-0 text-[var(--primary-base)]" />
            <span className="truncate">{t('tour.preview.session.authTimeout')}</span>
          </span>
          <span className="shrink-0 rounded bg-interactive-hover px-1.5 py-0.5 typography-micro text-muted-foreground">
            Lead
          </span>
        </div>

        <div className="ms-1.5 space-y-1.5 border-s border-edge-muted ps-3">
          <div className={`${INSET_CLASS} flex items-center justify-between gap-2 px-2.5 py-1.5 typography-micro`}>
            <span className="flex min-w-0 items-center gap-1.5 text-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-success)]" />
              <span className="truncate">{t('tour.preview.lead.subtaskRegression')}</span>
            </span>
            <span dir="ltr" className="shrink-0 font-mono tabular-nums text-[var(--status-success-text)]">38/38</span>
          </div>
          <div className={`${INSET_CLASS} flex items-center justify-between gap-2 px-2.5 py-1.5 typography-micro`}>
            <span className="flex min-w-0 items-center gap-1.5 text-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-info)]" />
              <span className="truncate">{t('tour.preview.lead.subtaskAudit')}</span>
            </span>
            <span className="shrink-0 text-muted-foreground">{t('tour.preview.lead.runningBadge')}</span>
          </div>
        </div>

        <div className={`${INSET_CLASS} flex items-center justify-between gap-3 px-3 py-2 typography-micro`}>
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Icon name="time" className="size-3.5 shrink-0 text-[var(--status-success)]" />
            <span className="truncate">{t('tour.preview.lead.compaction')}</span>
          </span>
          <span dir="ltr" className="shrink-0 font-mono tabular-nums text-foreground">148k → 32k</span>
        </div>
      </div>
    );
  }

  return (
    <div className={FRAME_CLASS} aria-hidden="true">
      <div className="grid grid-cols-1 items-stretch gap-2.5 sm:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)]">
        <div className={`${INSET_CLASS} flex flex-col justify-between gap-3 p-2.5`}>
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 typography-micro text-muted-foreground">
              <Icon name="computer" className="size-3.5 shrink-0" />
              <span>{t('tour.preview.remote.desktopLabel')}</span>
            </div>
            <div dir="ltr" className="truncate font-mono text-[11px] text-foreground">fix/token-refresh</div>
          </div>

          <div className="space-y-1.5 border-t border-edge-muted pt-2 typography-micro">
            <div className="flex items-center gap-1.5 text-[var(--status-warning-text)]">
              <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-warning)]" />
              <span className="truncate">{t('tour.preview.remote.waitingBadge')}</span>
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Icon name="shield" className="size-3.5 shrink-0 text-[var(--status-success)]" />
              <span className="truncate">
                {enterpriseMode ? 'Private Relay' : t('tour.preview.remote.relay')}
              </span>
            </div>
          </div>
        </div>

        <div className={`${INSET_CLASS} flex flex-col justify-between gap-2.5 rounded-xl p-2.5`}>
          <div className="mx-auto h-1 w-8 rounded-full bg-foreground/15" />
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 typography-micro font-medium text-foreground">
              <Icon name="smartphone" className="size-3.5 shrink-0 text-[var(--primary-base)]" />
              <span className="truncate">{t('tour.preview.remote.approvalTitle')}</span>
            </div>
            <div dir="ltr" className="truncate rounded-md bg-[var(--syntax-background)] px-2 py-1 font-mono text-[11px] text-foreground">
              git push origin fix/token-refresh
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-flex h-6 flex-1 items-center justify-center rounded-md bg-foreground px-2 typography-micro font-medium text-background">
              {t('tour.preview.remote.approveAction')}
            </span>
            <span className="inline-flex h-6 items-center justify-center rounded-md border border-edge px-2 typography-micro text-muted-foreground">
              {t('tour.preview.remote.denyAction')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
