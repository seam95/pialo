import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { CONTEXT_SURFACES, type ContextSurfaceDescriptor } from '@/lib/surfaces/registry';
import type { ContextZone } from '@/lib/workspace/zones';
import { useUIStore, type ContextPanelMode } from '@/stores/useUIStore';

type ContextPanelToolPickerProps = {
  zone: ContextZone;
  directoryKey: string;
  openModesInZone: ReadonlySet<ContextPanelMode>;
  changedFilesCount: number;
  hasSession: boolean;
};

const CORE_SURFACE_IDS = new Set(['context', 'git', 'diff', 'editor', 'terminal']);
const SESSION_SURFACE_IDS = new Set(['subagents', 'chat']);

export const ContextPanelToolPicker: React.FC<ContextPanelToolPickerProps> = ({
  zone,
  directoryKey,
  openModesInZone,
  changedFilesCount,
  hasSession,
}) => {
  const { t } = useI18n();
  const openToolInZone = useUIStore((state) => state.openToolInZone);

  const coreSurfaces = React.useMemo(
    () => CONTEXT_SURFACES.filter((surface) => CORE_SURFACE_IDS.has(surface.id)),
    [],
  );
  const sessionSurfaces = React.useMemo(
    () => (hasSession ? CONTEXT_SURFACES.filter((surface) => SESSION_SURFACE_IDS.has(surface.id)) : []),
    [hasSession],
  );

  const handleSelect = (surface: ContextSurfaceDescriptor) => {
    if (!directoryKey) return;
    if (surface.mode === 'terminal' && openModesInZone.has('terminal')) {
      openToolInZone(directoryKey, 'terminal', zone, { createNewTerminal: true });
      return;
    }
    openToolInZone(directoryKey, surface.mode, zone);
  };

  const renderItem = (surface: ContextSurfaceDescriptor) => {
    const label = surface.label ?? t(surface.labelKey);
    const isOpenHere = openModesInZone.has(surface.mode);
    return (
      <DropdownMenuItem key={surface.id} onClick={() => handleSelect(surface)} className="flex items-center gap-2">
        <Icon name={surface.icon} className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate typography-ui-label text-foreground">{label}</span>
        {surface.id === 'git' && changedFilesCount > 0 ? (
          <span className="ms-1 rounded-sm bg-surface-muted px-1.5 py-0.5 typography-micro tabular-nums text-muted-foreground">
            {changedFilesCount}
          </span>
        ) : null}
        {surface.mode === 'terminal' && isOpenHere ? (
          <span className="ms-auto typography-micro text-muted-foreground">
            {t('contextPanel.toolPicker.newTerminal')}
          </span>
        ) : isOpenHere ? (
          <Icon name="check" className="ms-auto size-3.5 shrink-0 text-muted-foreground" />
        ) : null}
      </DropdownMenuItem>
    );
  };

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-context-tool-picker={zone}
              aria-label={t('contextPanel.toolPicker.open')}
              className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-foreground"
            >
              <Icon name="add" className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>{t('contextPanel.toolPicker.open')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuLabel className="typography-micro text-muted-foreground">
          {t('contextPanel.toolPicker.sectionTools')}
        </DropdownMenuLabel>
        {coreSurfaces.map(renderItem)}
        {sessionSurfaces.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="typography-micro text-muted-foreground">
              {t('contextPanel.toolPicker.sectionSession')}
            </DropdownMenuLabel>
            {sessionSurfaces.map(renderItem)}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
