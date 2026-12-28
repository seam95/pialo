import React from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from "@/components/icon/Icon";
import { cn } from '@/lib/utils';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import type { OpenInAppOption } from '@/stores/useOpenInAppsStore';
import { useI18n } from '@/lib/i18n';
import { useOpenInApp } from './useOpenInApp';

type OpenInAppButtonProps = {
  directory: string;
  buttonClassName: string;
};

export type OpenInAppMenuItemsProps = {
  Item: React.ElementType;
  Separator: React.ElementType;
  availableApps: OpenInAppOption[];
  selectedAppId: string;
  onSelect: (app: OpenInAppOption) => void;
  onCopyPath: () => void;
  onRefresh?: () => void;
};

export const OpenInAppMenuItems: React.FC<OpenInAppMenuItemsProps> = ({ Item, Separator, availableApps, selectedAppId, onSelect, onCopyPath, onRefresh }) => {
  const { t } = useI18n();
  return (
    <>
      <Item className="flex items-center gap-2" onClick={onCopyPath}>
        <Icon name="file-copy" className="h-4 w-4" />
        <span className="typography-ui-label text-foreground">{t('openInApp.actions.copyPath')}</span>
      </Item>
      <Separator />
      {availableApps.map((app) => (
        <Item
          key={app.id}
          className="flex items-center gap-2"
          onClick={() => onSelect(app)}
        >
          <Icon name={app.icon} className="h-4 w-4" />
          <span className="typography-ui-label text-foreground">{app.label}</span>
          {selectedAppId === app.id ? (
            <Icon name="check" className="ms-auto h-4 w-4 text-primary" />
          ) : null}
        </Item>
      ))}
      {onRefresh ? (
        <Item className="flex items-center gap-2" onClick={onRefresh}>
          <Icon name="refresh" className="h-4 w-4" />
          <span className="typography-ui-label text-foreground">{t('openInApp.actions.refreshApps')}</span>
        </Item>
      ) : null}
    </>
  );
};

const OpenInAppButtonComponent = ({ directory, buttonClassName }: OpenInAppButtonProps) => {
  const { t } = useI18n();
  const { visible, selectedApp, isScanning, openSelected, menuProps } = useOpenInApp(directory);
  const blink = useWaitingBlink(isScanning);

  if (!visible) {
    return null;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger render={<div className="inline-flex items-center" />}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={openSelected}
              className={cn(buttonClassName, blink)}
              aria-label={t('openInApp.actions.openInAria', { app: selectedApp.label })}
            >
              <Icon name={selectedApp.icon} className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('openInApp.actions.openInAria', { app: selectedApp.label })}</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(buttonClassName, blink, 'w-4 ps-0.5')}
              aria-label={t('openInApp.actions.chooseApp')}
            >
              <Icon name="arrow-down-s" className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 max-h-[70vh] overflow-y-auto">
            <OpenInAppMenuItems {...menuProps} Item={DropdownMenuItem} Separator={DropdownMenuSeparator} />
          </DropdownMenuContent>
        </DropdownMenu>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56 max-h-[70vh] overflow-y-auto">
        <OpenInAppMenuItems {...menuProps} Item={ContextMenuItem} Separator={ContextMenuSeparator} />
      </ContextMenuContent>
    </ContextMenu>
  );
};

export const OpenInAppButton = React.memo(OpenInAppButtonComponent);
