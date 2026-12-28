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
      data-context-zone="right"
      className={cn(
        'flex h-full min-w-0 items-stretch ps-1.5',
        inline ? 'shrink border-s border-edge-muted ms-2' : 'flex-1',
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
