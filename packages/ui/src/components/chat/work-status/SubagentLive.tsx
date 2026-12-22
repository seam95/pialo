import React from 'react';

import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { formatCompactElapsed } from './telemetry';

import { getLastConversationMessage } from '@/lib/pi/model';
import { formatRetryCountdown, toRetryTargetTimestamp } from '@/lib/retryCountdown';
import { ACTION_ELAPSED_SHOWN_MS } from '@/lib/elapsedDisplay';
import { useDirectorySync } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import {
  SUBAGENT_SILENCE_MS,
  decodeSubagentActivity,
  encodeSubagentActivity,
  readSubagentActivity,
  subagentAlertInputs,
  toolCallText,
  type SubagentActivity,
} from './subagentActivity';

type ActivityInputs = { messages: State['message'][string] | undefined; latestParts: State['part'][string] | undefined; status: State['session_status'][string] | undefined; encoded: string };

const useSubagentActivity = (childId: string, directory: string | null, alertsOnly: boolean): SubagentActivity | null => {
  const last = React.useRef<ActivityInputs | null>(null);
  const encoded = useDirectorySync(
    React.useCallback((state: State) => {
      const messages = state.message[childId];
      const latest = getLastConversationMessage(messages);
      const latestParts = latest ? state.part[latest.id] : undefined;
      const status = state.session_status[childId];
      const previous = last.current;
      if (previous && previous.messages === messages && previous.latestParts === latestParts && previous.status === status) return previous.encoded;
      const activity = readSubagentActivity(messages, state.part, status);
      const next = encodeSubagentActivity(alertsOnly ? subagentAlertInputs(activity) : activity);
      last.current = { messages, latestParts, status, encoded: next };
      return next;
    }, [alertsOnly, childId]),
    directory ?? undefined,
  );
  return React.useMemo(() => decodeSubagentActivity(encoded), [encoded]);
};

type ActivityText = { text: string; tone: 'muted' | 'warning' } | null;

const useActivityText = (activity: SubagentActivity | null): ActivityText => {
  const { t, locale } = useI18n();
  const ticking = activity !== null && (activity.kind === 'tool' || activity.kind === 'waiting' || activity.kind === 'retry');
  const now = useDurationTickerNow(ticking);
  if (!activity) return null;
  switch (activity.kind) {
    case 'retry': {
      const at = activity.at !== null && activity.at > 0 ? toRetryTargetTimestamp(activity.at, now) : null;
      const seconds = at !== null ? Math.ceil(Math.max(0, at - now) / 1000) : 0;
      const time = seconds > 0 ? formatRetryCountdown(seconds, locale) : null;
      const attempt = activity.attempt !== null && activity.attempt > 1 ? activity.attempt : null;
      const retrying = time && attempt ? t('chat.agentStatus.retry.inAttempt', { time, attempt })
        : time ? t('chat.agentStatus.retry.in', { time })
          : attempt ? t('chat.agentStatus.retry.attempt', { attempt })
            : t('chat.agentStatus.retry');
      return { text: activity.error ? `${activity.error} · ${retrying}` : retrying, tone: 'warning' };
    }
    case 'tool': {
      const call = toolCallText(activity);
      const elapsed = now - activity.since;
      return {
        text: elapsed >= ACTION_ELAPSED_SHOWN_MS ? `${call} · ${formatCompactElapsed(elapsed)}` : call,
        tone: 'muted',
      };
    }
    case 'thinking':
      return { text: t('chat.workStatus.subagent.activity.thinking'), tone: 'muted' };
    case 'writing':
      return { text: t('chat.workStatus.subagent.activity.writing'), tone: 'muted' };
    case 'waiting': {
      const quiet = now - activity.since;
      if (quiet >= SUBAGENT_SILENCE_MS) {
        return { text: t('chat.workStatus.subagent.activity.silent', { time: formatCompactElapsed(quiet) }), tone: 'warning' };
      }
      const last = activity.last ? toolCallText(activity.last) : '';
      return last ? { text: last, tone: 'muted' } : null;
    }
  }
};

export const SubagentActivityText: React.FC<{ childId: string; directory: string | null; identity: string; alertsOnly?: boolean }> = ({ childId, directory, identity, alertsOnly }) => {
  const activity = useSubagentActivity(childId, directory, alertsOnly ?? false);
  const line = useActivityText(activity);
  if (!line || (alertsOnly && line.tone !== 'warning')) return <>{identity}</>;
  return (
    <>
      <span style={line.tone === 'warning' ? { color: 'var(--status-warning)' } : undefined}>{line.text}</span>
      {identity ? ` · ${identity}` : null}
    </>
  );
};
