import React from 'react';
import type { SubagentStatus } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Spinner } from '@/components/ui/spinner';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { cn } from '@/lib/utils';

export type SubagentVisualState = SubagentStatus | 'blocked' | 'asked' | 'idle' | 'unknown';

const WaitingWarningDot: React.FC<{ active: boolean; className?: string }> = ({ active, className }) => {
  const blink = useWaitingBlink(active);
  return (
    <span
      className={cn('inline-flex size-3.5 shrink-0 items-center justify-center', className)}
      aria-hidden="true"
      data-subagent-status-glyph="blocked"
    >
      <span className={cn('size-2 rounded-full bg-[var(--status-warning)]', blink)} />
    </span>
  );
};

export const SubagentStatusGlyph: React.FC<{
  status: SubagentVisualState;
  active?: boolean;
  animateCompletion?: boolean;
  className?: string;
}> = ({ status, active = true, animateCompletion = false, className }) => {
  if (status === 'blocked' || status === 'asked') {
    return <WaitingWarningDot active={active} className={className} />;
  }
  if (status === 'running') {
    return (
      <span
        className={cn('inline-flex size-3.5 shrink-0 items-center justify-center text-[var(--status-info)]', className)}
        aria-hidden="true"
        data-subagent-status-glyph="running"
      >
        {active ? (
          <Spinner className="size-3.5" aria-hidden="true" />
        ) : (
          <svg viewBox="0 0 16 16" fill="none" className="size-3.5">
            <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" />
            <path d="M8 2.5A5.5 5.5 0 0 1 13.5 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
      </span>
    );
  }
  if (status === 'queued') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        className={cn('size-3.5 shrink-0 text-muted-foreground', className)}
        aria-hidden="true"
        data-subagent-status-glyph="queued"
      >
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.4 2.4" />
      </svg>
    );
  }
  if (status === 'completed' || status === 'idle') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        className={cn('size-3.5 shrink-0 text-[var(--status-success)]', className)}
        aria-hidden="true"
        data-subagent-status-glyph={status}
      >
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.55" />
        <path
          d="M5.4 8.2L7.2 10L10.8 6.3"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={animateCompletion ? 1 : undefined}
          className={animateCompletion ? 'tr-check-draw' : undefined}
        />
      </svg>
    );
  }
  if (status === 'failed') {
    return (
      <span
        className={cn('inline-flex size-3.5 shrink-0 items-center justify-center text-[var(--status-error)]', className)}
        aria-hidden="true"
        data-subagent-status-glyph="failed"
      >
        <Icon name="close-circle" className="size-3.5" />
      </span>
    );
  }
  if (status === 'stopped' || status === 'interrupted') {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        className={cn('size-3.5 shrink-0 text-muted-foreground', className)}
        aria-hidden="true"
        data-subagent-status-glyph={status}
      >
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
        <line x1="5.3" y1="8" x2="10.7" y2="8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <span
      className={cn('inline-flex size-3.5 shrink-0 items-center justify-center text-muted-foreground', className)}
      aria-hidden="true"
      data-subagent-status-glyph="unknown"
    >
      <Icon name="time" className="size-3.5" />
    </span>
  );
};
