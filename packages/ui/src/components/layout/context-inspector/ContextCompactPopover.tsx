import React from 'react';
import { Popover } from '@base-ui/react/popover';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { dropdownMenuPopupClass } from '@/components/ui/dropdown-menu.styles';
import { GlassRedrawGuard } from '@/components/ui/glass-redraw-guard';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { shortcutRegistry } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

export type CompactPopoverFormProps = {
  keepRecentTokens: number | null;
  onConfirm: (instructions: string) => void;
  onCancel: () => void;
};

export const CompactPopoverForm: React.FC<CompactPopoverFormProps> = ({ keepRecentTokens, onConfirm, onCancel }) => {
  const { t } = useI18n();
  const [instructions, setInstructions] = React.useState('');

  return (
    <div className="space-y-3">
      <div className="typography-ui-label text-foreground">{t('contextInspector.compact.title')}</div>
      {keepRecentTokens !== null ? (
        <div className="flex items-center justify-between gap-3 typography-micro text-muted-foreground">
          <span>{t('contextInspector.compact.keepRecent')}</span>
          <span className="tabular-nums">{keepRecentTokens.toLocaleString()}</span>
        </div>
      ) : null}
      <label className="block space-y-1">
        <span className="typography-micro text-muted-foreground">{t('contextInspector.compact.instructions')}</span>
        <Input
          inputSize="compact"
          value={instructions}
          placeholder={t('contextInspector.compact.instructionsPlaceholder')}
          onChange={(event) => setInstructions(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            onConfirm(instructions);
          }}
        />
      </label>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" className="px-2" onClick={onCancel}>
          {t('contextInspector.compact.cancel')}
        </Button>
        <Button variant="default" size="sm" className="px-2" onClick={() => onConfirm(instructions)}>
          {t('contextInspector.compact.confirm')}
        </Button>
      </div>
    </div>
  );
};

type Props = {
  disabled: boolean;
  compacting: boolean;
  keepRecentTokens: number | null;
  iconOnly: boolean;
  onConfirm: (instructions: string | undefined) => void;
};

export const ContextCompactPopover: React.FC<Props> = ({
  disabled,
  compacting,
  keepRecentTokens,
  iconOnly,
  onConfirm,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) return undefined;
    return shortcutRegistry.suspend();
  }, [open]);

  const label = compacting ? t('contextInspector.action.compacting') : t('contextInspector.action.compact');

  const trigger = (
    <Button
      variant="outline"
      size="sm"
      className={cn('shrink-0 gap-1.5', iconOnly ? 'size-7 p-0' : 'px-2')}
      disabled={disabled}
      aria-label={label}
    >
      {compacting
        ? <Spinner className="size-3.5" />
        : <Icon name="fullscreen-exit" className="size-3.5" />}
      {iconOnly ? null : <span>{label}</span>}
    </Button>
  );

  const triggerNode = (
    <Popover.Trigger disabled={disabled} render={trigger} />
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
      }}
    >
      {iconOnly ? (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>{triggerNode}</TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>{label}</TooltipContent>
        </Tooltip>
      ) : triggerNode}
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} className="z-50">
          <Popover.Popup
            className={cn(dropdownMenuPopupClass, 'w-[320px] max-w-[calc(100vw-2rem)] p-3')}
            initialFocus={false}
          >
            <GlassRedrawGuard />
            <CompactPopoverForm
              keepRecentTokens={keepRecentTokens}
              onConfirm={(text) => {
                onConfirm(text);
                setOpen(false);
              }}
              onCancel={() => setOpen(false)}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
