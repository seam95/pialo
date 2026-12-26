import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';

export const TurnDiffEvidenceBanner: React.FC<{
  unverifiedFiles: readonly string[];
  empty: boolean;
  isGitRepo: boolean;
  onSwitchToWorking?: () => void;
}> = ({ unverifiedFiles, empty, isGitRepo, onSwitchToWorking }) => {
  const { t } = useI18n();
  if (!empty && unverifiedFiles.length === 0) return null;

  return (
    <div
      data-turn-diff-evidence-banner="true"
      className="flex flex-wrap items-center gap-2 border-b border-edge-muted px-3 py-2 typography-meta"
      style={{ backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' }}
    >
      <Icon name="alert" className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {unverifiedFiles.length > 0
          ? t('turnDiff.banner.unverified', { files: unverifiedFiles.join(', ') })
          : t('turnDiff.banner.empty')}
      </span>
      {isGitRepo && onSwitchToWorking ? (
        <Button type="button" variant="outline" size="xs" onClick={onSwitchToWorking}>
          {t('turnDiff.banner.switchToWorking')}
        </Button>
      ) : null}
    </div>
  );
};
