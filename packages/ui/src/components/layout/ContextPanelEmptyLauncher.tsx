import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { CONTEXT_SURFACES } from '@/lib/surfaces/registry';
import type { ContextZone } from '@/lib/workspace/zones';
import { useUIStore } from '@/stores/useUIStore';

type ContextPanelEmptyLauncherProps = {
  zone: ContextZone;
  directoryKey: string;
  hasSession: boolean;
};

export const ContextPanelEmptyLauncher: React.FC<ContextPanelEmptyLauncherProps> = ({
  zone,
  directoryKey,
  hasSession,
}) => {
  const { t } = useI18n();
  const openToolInZone = useUIStore((state) => state.openToolInZone);

  const surfaces = React.useMemo(
    () => CONTEXT_SURFACES.filter((surface) => surface.availability === 'always' || hasSession),
    [hasSession],
  );

  return (
    <div className="@container flex h-full w-full items-center justify-center overflow-y-auto p-5">
      <div className="w-full max-w-md space-y-4">
        <div className="space-y-1 text-center">
          <div className="typography-ui-header text-foreground">{t('contextPanel.empty.title')}</div>
          <div className="typography-micro text-muted-foreground">{t('contextPanel.empty.description')}</div>
        </div>
        <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
          {surfaces.map((surface) => {
            const label = surface.label ?? t(surface.labelKey);
            return (
              <button
                key={surface.id}
                type="button"
                data-empty-tool-card={surface.id}
                onClick={() => openToolInZone(directoryKey, surface.mode, zone)}
                className="tr-tile tr-tile-hover flex items-start gap-2.5 rounded-lg p-3 text-start transition-colors"
              >
                <Icon name={surface.icon} className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <div className="truncate typography-ui-label text-foreground">{label}</div>
                  <div className="mt-0.5 line-clamp-1 typography-micro text-muted-foreground">
                    {t(surface.descriptionKey)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
