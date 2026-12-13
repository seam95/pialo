import React from 'react';
import { SessionActivityDuration } from './SessionActivityDuration';
import { SessionRelativeTime } from './SessionRelativeTime';

export type SessionRowTimeSlotInput = {
  waitingOnUser: boolean;
  running: boolean;
  busy?: boolean;
  durationSessionId: string | null;
  showActivityDuration: boolean;
  showSessionTime: boolean;
  timestamp: number | null | undefined;
  className?: string;
};

export const renderSessionRowTimeSlot = ({
  waitingOnUser,
  running,
  busy = false,
  durationSessionId,
  showActivityDuration,
  showSessionTime,
  timestamp,
  className,
}: SessionRowTimeSlotInput): React.ReactNode => {
  if (waitingOnUser) return null;
  if (showActivityDuration && durationSessionId) {
    return <SessionActivityDuration sessionId={durationSessionId} running={running} className={className} />;
  }
  if (!running && !busy && showSessionTime && typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) {
    return <SessionRelativeTime timestamp={timestamp} className={className} />;
  }
  return null;
};
