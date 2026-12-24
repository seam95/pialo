import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import type { TourStep } from './tour';

type TourPreviewProps = {
  step: TourStep;
  enterpriseMode: boolean;
};

const CARD_CLASS = 'tr-tile rounded-lg p-4 bg-[var(--surface-elevated)] space-y-3';
const INSET_ROW_CLASS = 'flex items-center justify-between gap-3 rounded-md border border-[var(--interactive-border)] bg-[var(--surface-muted)]/40 px-3 py-2';

export const TourPreview: React.FC<TourPreviewProps> = ({ step, enterpriseMode }) => {
  const { t } = useI18n();

  if (step === 'welcome') {
    return (
      <div className={CARD_CLASS} aria-hidden="true">
        <div className="flex items-center gap-2 text-foreground typography-ui-label font-medium">
          <Icon name="sparkling" className="size-4 text-[var(--primary-base)]" />
          <span>Pialo</span>
        </div>
        <div className="space-y-2">
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="server" className="size-3.5 text-[var(--primary-base)]" />
              {t('tour.preview.welcome.host')}
            </span>
            <Icon name="check" className="size-3.5 text-[var(--status-success)]" />
          </div>
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="computer" className="size-3.5 text-muted-foreground" />
              {t('tour.preview.welcome.surfaces')}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'providers') {
    return (
      <div className={CARD_CLASS} aria-hidden="true">
        <div className="flex items-center gap-2 text-foreground typography-ui-label font-medium">
          <Icon name="cpu" className="size-4 text-[var(--primary-base)]" />
          <span>{t('tour.providers.title')}</span>
        </div>
        <div className="space-y-2">
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="shield" className="size-3.5 text-[var(--status-success)]" />
              {t('tour.preview.providers.auth')}
            </span>
          </div>
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="settings-3" className="size-3.5 text-muted-foreground" />
              {t('tour.preview.providers.switch')}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'changes') {
    return (
      <div className={CARD_CLASS} aria-hidden="true">
        <div className="flex items-center gap-2 text-foreground typography-ui-label font-medium">
          <Icon name="git-branch" className="size-4 text-[var(--primary-base)]" />
          <span>{t('tour.changes.title')}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md border border-[var(--interactive-border)] bg-[var(--surface-muted)]/40 p-2.5 space-y-1.5">
            <span className="flex items-center gap-1.5 typography-meta text-foreground">
              <Icon name="code" className="size-3.5 text-[var(--status-info)]" />
              {t('tour.preview.changes.diff')}
            </span>
            <div className="h-1.5 w-4/5 rounded-full bg-[var(--status-success)]/30" />
            <div className="h-1.5 w-3/5 rounded-full bg-[var(--status-error)]/30" />
          </div>
          <div className="rounded-md border border-[var(--interactive-border)] bg-[var(--surface-muted)]/40 p-2.5 space-y-1.5">
            <span className="flex items-center gap-1.5 typography-meta text-foreground">
              <Icon name="folder" className="size-3.5 text-muted-foreground" />
              {t('tour.preview.changes.worktree')}
            </span>
            <div className="h-1.5 w-3/4 rounded-full bg-foreground/15" />
            <div className="h-1.5 w-2/3 rounded-full bg-foreground/10" />
          </div>
        </div>
      </div>
    );
  }

  if (step === 'workStatus') {
    return (
      <div className={CARD_CLASS} aria-hidden="true">
        <div className="flex items-center gap-2 text-foreground typography-ui-label font-medium">
          <Icon name="terminal" className="size-4 text-[var(--primary-base)]" />
          <span>{t('tour.workStatus.title')}</span>
        </div>
        <div className="space-y-2">
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="terminal" className="size-3.5 text-[var(--status-info)]" />
              {t('tour.preview.workStatus.logs')}
            </span>
          </div>
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="image" className="size-3.5 text-[var(--primary-base)]" />
              {t('tour.preview.workStatus.visuals')}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'lead') {
    return (
      <div className={CARD_CLASS} aria-hidden="true">
        <div className="flex items-center gap-2 text-foreground typography-ui-label font-medium">
          <Icon name="team" className="size-4 text-[var(--primary-base)]" />
          <span>{t('tour.lead.title')}</span>
        </div>
        <div className="space-y-2">
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="stack" className="size-3.5 text-[var(--status-info)]" />
              {t('tour.preview.lead.subsessions')}
            </span>
          </div>
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="time" className="size-3.5 text-[var(--status-success)]" />
              {t('tour.preview.lead.compaction')}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={CARD_CLASS} aria-hidden="true">
      <div className="flex items-center gap-2 text-foreground typography-ui-label font-medium">
        <Icon name="smartphone" className="size-4 text-[var(--primary-base)]" />
        <span>{t('tour.remote.title')}</span>
      </div>
      <div className="space-y-2">
        <div className={INSET_ROW_CLASS}>
          <span className="flex items-center gap-2 typography-meta text-foreground">
            <Icon name="shield" className="size-3.5 text-[var(--status-success)]" />
            {t('tour.preview.remote.relay')}
          </span>
        </div>
        {!enterpriseMode && (
          <div className={INSET_ROW_CLASS}>
            <span className="flex items-center gap-2 typography-meta text-foreground">
              <Icon name="server" className="size-3.5 text-muted-foreground" />
              {t('tour.preview.remote.tunnel')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
