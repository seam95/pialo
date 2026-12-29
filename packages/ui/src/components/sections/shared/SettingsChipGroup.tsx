import React from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface SettingsChipOption<T extends string> {
  value: T;
  label: React.ReactNode;
  disabled?: boolean;
  selectedClassName?: string;
  tooltip?: React.ReactNode;
}

interface SettingsChipGroupProps<T extends string> {
  value: T;
  options: Array<SettingsChipOption<T>>;
  onChange: (value: T) => void;
  className?: string;
  'aria-label'?: string;
}

const ChipTooltip: React.FC<{
  disabled?: boolean;
  content: React.ReactNode;
  children: React.ReactElement;
}> = ({ disabled, content, children }) => {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLSpanElement | null>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open || !disabled) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (triggerRef.current?.contains(event.target) || popupRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePress, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePress, true);
  }, [disabled, open]);

  const popup = (
    <TooltipContent side="top" sideOffset={6} className="max-w-xs">
      <div ref={popupRef}>{content}</div>
    </TooltipContent>
  );
  if (!disabled) {
    return (
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        {popup}
      </Tooltip>
    );
  }
  return (
    <Tooltip delayDuration={0} open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onPointerDown={(event) => event.preventBaseUIHandler()}
        onClick={(event) => {
          event.preventBaseUIHandler();
          setOpen(true);
        }}
      >
        <span ref={triggerRef} className="inline-flex" tabIndex={0}>{children}</span>
      </TooltipTrigger>
      {popup}
    </Tooltip>
  );
};

export function SettingsChipGroup<T extends string>({
  value,
  options,
  onChange,
  className,
  'aria-label': ariaLabel,
}: SettingsChipGroupProps<T>) {
  return (
    <SettingsChipTrack className={className} aria-label={ariaLabel}>
      {options.map((option) => {
        const chip = (
          <SettingsChip
            key={option.value}
            selected={value === option.value}
            selectedClassName={option.selectedClassName}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </SettingsChip>
        );
        if (!option.tooltip) return chip;
        return (
          <ChipTooltip key={option.value} disabled={option.disabled} content={option.tooltip}>
            {chip}
          </ChipTooltip>
        );
      })}
    </SettingsChipTrack>
  );
}

interface SettingsChipTrackProps {
  children: React.ReactNode;
  className?: string;
  'aria-label'?: string;
}

export const SettingsChipTrack: React.FC<SettingsChipTrackProps> = ({
  children,
  className,
  'aria-label': ariaLabel,
}) => {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'tr-recessed inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-md p-0.5',
        className,
      )}
    >
      {children}
    </div>
  );
};

type SettingsChipProps = Omit<
  React.ComponentProps<typeof Button>,
  'type' | 'variant' | 'size' | 'aria-pressed' | 'className' | 'onClick'
> & {
  selected: boolean;
  onClick: () => void;
  selectedClassName?: string;
};

export const SettingsChip: React.FC<SettingsChipProps> = ({
  selected,
  onClick,
  selectedClassName,
  children,
  ...buttonProps
}) => {
  return (
    <Button
      {...buttonProps}
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={selected}
      className={cn(
        'rounded-sm !font-normal',
        selected
          ? selectedClassName
            ?? 'tr-raised bg-[var(--surface-elevated)] text-foreground hover:bg-[var(--surface-elevated)]'
          : 'text-muted-foreground hover:bg-transparent hover:text-foreground',
      )}
      onClick={onClick}
    >
      {children}
    </Button>
  );
};
