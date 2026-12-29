import React from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useSlidingIndicator } from '@/hooks/useSlidingIndicator';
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
  const trackRef = React.useRef<HTMLDivElement>(null);
  const { rect, animated } = useSlidingIndicator(trackRef, {
    activeSelector: '[data-sliding-chip-active="true"]',
  });

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={ariaLabel}
      data-sliding-indicator={rect ? 'ready' : undefined}
      className={cn(
        'tr-recessed relative inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-md p-0.5',
        className,
      )}
    >
      {rect ? (
        <span
          aria-hidden="true"
          className={cn(
            // oxlint-disable-next-line pialo/no-physical-sides -- positioned from offsetLeft, which is physical in either direction
            'tr-sliding-indicator tr-raised absolute left-0 top-0 z-0 rounded-sm bg-[var(--surface-elevated)]',
            animated && 'tr-sliding-indicator--animated',
          )}
          style={{
            transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
          }}
        />
      ) : null}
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
      data-sliding-chip-active={selected && !selectedClassName ? 'true' : undefined}
      className={cn(
        'tr-segmented-btn relative z-10 rounded-sm !font-normal',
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
