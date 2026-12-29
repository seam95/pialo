import React from 'react';

import { useSlidingIndicator } from '@/hooks/useSlidingIndicator';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export type SegmentedVariant = 'tray' | 'subtle' | 'underline';

type SegmentedContextValue = {
  variant: SegmentedVariant;
  onTabKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
};

const SegmentedContext = React.createContext<SegmentedContextValue>({ variant: 'tray' });

export const SegmentedGroup: React.FC<{
  children: React.ReactNode;
  variant?: SegmentedVariant;
  className?: string;
  'aria-label'?: string;
}> = ({ children, variant = 'tray', className, 'aria-label': ariaLabel }) => {
  const { direction } = useI18n();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const { rect, animated } = useSlidingIndicator(containerRef);
  const isUnderline = variant === 'underline';

  const onTabKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLButtonElement>) => {
    const container = containerRef.current;
    if (!container) return;
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not(:disabled)'));
    if (tabs.length === 0) return;
    const currentIndex = tabs.indexOf(event.currentTarget);
    if (currentIndex === -1) return;

    const nextKey = direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const previousKey = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    let targetIndex = -1;
    if (event.key === nextKey) targetIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === previousKey) targetIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = tabs.length - 1;
    if (targetIndex === -1) return;

    event.preventDefault();
    const target = tabs[targetIndex];
    target?.focus();
    target?.click();
  }, [direction]);

  const contextValue = React.useMemo<SegmentedContextValue>(
    () => (isUnderline ? { variant, onTabKeyDown } : { variant }),
    [isUnderline, onTabKeyDown, variant],
  );

  return (
    <SegmentedContext.Provider value={contextValue}>
      <div
        ref={containerRef}
        role={isUnderline ? 'tablist' : 'group'}
        aria-label={ariaLabel}
        data-sliding-indicator={rect ? 'ready' : undefined}
        className={cn(
          'relative inline-flex items-center',
          variant === 'tray' && 'tr-recessed gap-0.5 rounded-md p-0.5',
          variant === 'subtle' && 'gap-0.5',
          isUnderline && 'shrink-0 gap-1',
          className,
        )}
      >
        {rect && isUnderline ? (
          <span
            aria-hidden="true"
            className={cn(
              // oxlint-disable-next-line pialo/no-physical-sides -- positioned from offsetLeft, which is physical in either direction
              'tr-sliding-indicator tr-sliding-indicator--underline absolute -bottom-px left-0 z-10 h-0.5 w-px bg-foreground',
              animated && 'tr-sliding-indicator--animated',
            )}
            style={{
              transform: `translate3d(${rect.left}px, 0, 0) scaleX(${rect.width})`,
            }}
          />
        ) : null}
        {rect && !isUnderline ? (
          <span
            aria-hidden="true"
            className={cn(
              // oxlint-disable-next-line pialo/no-physical-sides -- positioned from offsetLeft, which is physical in either direction
              'tr-sliding-indicator absolute left-0 top-0 z-0 rounded-sm',
              variant === 'tray'
                ? 'tr-raised bg-[var(--surface-elevated)]'
                : 'tr-tile',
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
    </SegmentedContext.Provider>
  );
};

export const SegmentedButton: React.FC<{
  active: boolean;
  onClick: () => void;
  count?: number | null;
  children: string;
}> = ({ active, onClick, count, children }) => {
  const { variant, onTabKeyDown } = React.useContext(SegmentedContext);
  const isUnderline = variant === 'underline';
  const labelNode = (
    <span className="tab-label-stable" data-label={children}>
      {children}
    </span>
  );

  return (
    <button
      type="button"
      role={isUnderline ? 'tab' : undefined}
      tabIndex={isUnderline ? (active ? 0 : -1) : undefined}
      aria-selected={isUnderline ? active : undefined}
      aria-pressed={isUnderline ? undefined : active}
      data-sliding-chip-active={!isUnderline && active ? 'true' : undefined}
      onClick={onClick}
      onKeyDown={isUnderline ? onTabKeyDown : undefined}
      className={cn(
        'tr-segmented-btn relative z-10 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap typography-micro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]',
        isUnderline
          ? cn(
              'rounded-sm px-2 pb-2 pt-1',
              active
                ? 'font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )
          : cn(
              'rounded-sm px-2 py-0.5',
              active
                ? variant === 'tray'
                  ? 'tr-raised bg-[var(--surface-elevated)] font-medium text-foreground'
                  : 'tr-tile font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            ),
      )}
    >
      {labelNode}
      {count !== undefined && count !== null ? (
        <>
          {' '}
          <span className="tabular-nums text-muted-foreground">{count}</span>
        </>
      ) : null}
    </button>
  );
};

export const OverviewCard: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <section className={cn('tr-raised rounded-lg bg-[var(--surface-elevated)] p-4', className)}>{children}</section>
);
