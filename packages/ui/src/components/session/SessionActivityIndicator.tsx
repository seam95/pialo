import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { ActivityWave } from '@/components/ui/activity-wave';
import type { IconName } from '@/components/icon/icons';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { cn } from '@/lib/utils';

type SessionActivityIndicatorState = 'running' | 'workflow' | 'subsession' | 'subagent' | 'shell' | 'image' | 'pullRequest' | 'extensionWait' | 'unread';

type Presentation = {
  icon: IconName;
  colorClass: string;
  labelKey: string;
  motion: 'wave' | 'blink' | 'none';
};

const PRESENTATION = {
  running: { icon: 'circle', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.active', motion: 'wave' },
  workflow: { icon: 'flow-chart', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.workflowRunning', motion: 'wave' },
  subagent: { icon: 'robot-2', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.backgroundSubagent', motion: 'blink' },
  subsession: { icon: 'team', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.backgroundSubsession', motion: 'blink' },
  shell: { icon: 'terminal', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.backgroundCommand', motion: 'wave' },
  image: { icon: 'image', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.backgroundImage', motion: 'wave' },
  pullRequest: { icon: 'circle', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.waitingOnPullRequest', motion: 'wave' },
  extensionWait: { icon: 'timer', colorClass: 'text-status-info', labelKey: 'sessions.sidebar.session.status.waitingOnExtension', motion: 'wave' },
  unread: { icon: 'checkbox-circle', colorClass: 'text-status-success', labelKey: 'sessions.sidebar.session.status.unread', motion: 'none' },
} as const satisfies Record<SessionActivityIndicatorState, Presentation>;

export const SessionActivityIndicator: React.FC<{
  state: SessionActivityIndicatorState;
  className?: string;
  runningClassName?: string;
  tooltip?: boolean;
}> = ({ state, className, runningClassName, tooltip = false }) => {
  const { t } = useI18n();
  const presentation = PRESENTATION[state];
  const label = t(presentation.labelKey);
  const running = presentation.motion !== 'none';
  const motion = prefersReducedMotion() ? 'none' : presentation.motion;
  const blink = useWaitingBlink(motion === 'blink');

  const mark = (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      aria-label={label}
      title={tooltip ? undefined : label}
      data-session-activity-indicator={state}
    >
      {motion === 'wave' ? (
        <ActivityWave className="h-3 w-3 text-status-info" />
      ) : (
        <Icon
          name={presentation.icon}
          className={cn('h-3 w-3', presentation.colorClass, blink, running && runningClassName)}
        />
      )}
    </span>
  );
  if (!tooltip) return mark;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{mark}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
};
