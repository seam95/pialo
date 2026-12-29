import React from 'react';
import { useI18n } from '@/lib/i18n';

export const DiffReviewShortcutBar: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="flex h-6 shrink-0 items-center justify-end gap-3 border-t border-edge-muted bg-background px-3 typography-micro text-muted-foreground @max-[559px]/diff-view:hidden">
      <span className="inline-flex items-center gap-1">
        <kbd className="tr-tile-inset rounded-sm px-1 font-mono text-foreground">J</kbd>
        <kbd className="tr-tile-inset rounded-sm px-1 font-mono text-foreground">K</kbd>
        <span>{t('diffView.shortcuts.hunks')}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <kbd className="tr-tile-inset rounded-sm px-1 font-mono text-foreground">[</kbd>
        <kbd className="tr-tile-inset rounded-sm px-1 font-mono text-foreground">]</kbd>
        <span>{t('diffView.shortcuts.files')}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <kbd className="tr-tile-inset rounded-sm px-1 font-mono text-foreground">Z</kbd>
        <span>{t('diffView.shortcuts.undo')}</span>
      </span>
    </div>
  );
};
