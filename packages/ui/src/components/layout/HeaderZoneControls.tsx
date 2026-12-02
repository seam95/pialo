import React from 'react';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useContextPanelVisibleTabs } from '@/hooks/useContextPanelSession';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { CLOSED_ZONE_VIEW, getZoneView, zoneOfMode, type ContextZone } from '@/lib/workspace/zones';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';

type ZoneToggleItem = {
  zone: ContextZone;
  icon: IconName;
  isOpen: boolean;
  label: string;
};

export const HeaderZoneControls: React.FC<{ buttonClassName: string }> = ({ buttonClassName }) => {
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory();
  const directoryKey = effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : '';
  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const placement = useUIStore((state) => state.contextSurfaceZones);
  const emptyContextZones = useUIStore((state) => state.emptyContextZones);
  const toggleContextZone = useUIStore((state) => state.toggleContextZone);
  const visibleTabs = useContextPanelVisibleTabs();

  if (!directoryKey) {
    return null;
  }

  const hasTabsInZone = (zone: ContextZone) => visibleTabs.some((tab) => zoneOfMode(placement, tab.mode) === zone);
  const isZoneOpen = (zone: ContextZone) => Boolean(
    ((panelState ? getZoneView(panelState, zone) : CLOSED_ZONE_VIEW).isOpen && hasTabsInZone(zone))
    || (!hasTabsInZone(zone) && emptyContextZones[directoryKey]?.[zone]),
  );

  const leftOpen = isZoneOpen('left');
  const bottomOpen = isZoneOpen('bottom');
  const rightOpen = isZoneOpen('right');
  const showLeftToggle = leftOpen || hasTabsInZone('left');

  const items: ZoneToggleItem[] = [
    ...(showLeftToggle
      ? [{
          zone: 'left' as const,
          icon: 'layout-left' as const,
          isOpen: leftOpen,
          label: t(leftOpen ? 'contextPanel.zone.hideLeft' : 'contextPanel.zone.showLeft'),
        }]
      : []),
    {
      zone: 'bottom',
      icon: 'layout-bottom',
      isOpen: bottomOpen,
      label: t(bottomOpen ? 'contextPanel.zone.hideBottom' : 'contextPanel.zone.showBottom'),
    },
    {
      zone: 'right',
      icon: 'layout-right',
      isOpen: rightOpen,
      label: t(rightOpen ? 'contextPanel.zone.hideRight' : 'contextPanel.zone.showRight'),
    },
  ];

  return (
    <>
      {items.map((item) => (
        <Tooltip key={item.zone}>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-context-zone-toggle={item.zone}
              aria-pressed={item.isOpen}
              aria-label={item.label}
              onClick={() => toggleContextZone(directoryKey, item.zone)}
              className={cn(
                buttonClassName,
                item.isOpen && 'tr-selected text-interactive-selection-foreground hover:text-interactive-selection-foreground',
              )}
            >
              <Icon name={item.icon} className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {item.label}
          </TooltipContent>
        </Tooltip>
      ))}
    </>
  );
};
