import React from 'react';
import { cn } from '@/lib/utils';
import { setRightToolsHeaderHost } from './rightSlot';

type HeaderRightToolsHostProps = {
  mode: 'inline' | 'full';
  endPadding: string;
  reserveEndPx?: number;
};

export const HeaderRightToolsHost: React.FC<HeaderRightToolsHostProps> = ({
  mode,
  endPadding,
  reserveEndPx = 0,
}) => {
  const inline = mode === 'inline';
  return (
    <div
      ref={setRightToolsHeaderHost}
      data-right-tools-header-host={mode}
      data-right-tools-divider={inline ? 'inline' : undefined}
      data-context-zone="right"
      className={cn(
        'relative flex h-full min-w-0 items-stretch ps-2',
        inline
          ? 'shrink ms-2 before:pointer-events-none before:absolute before:inset-s-0 before:top-1/2 before:h-[18px] before:w-px before:-translate-y-1/2 before:bg-[var(--tr-edge)]'
          : 'flex-1',
      )}
      style={inline
        ? {
          width: `calc(var(--tr-right-tools-width, 0px) + var(--tr-workspace-pane-gutter, 0px) - ${reserveEndPx}px)`,
          paddingInlineEnd: endPadding,
        }
        : { paddingInlineEnd: endPadding }}
    />
  );
};
