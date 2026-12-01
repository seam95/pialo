import React from 'react';

import type { SubsessionQueuedNotesSnapshot } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { listSubsessionQueuedNotes, parseSubsessionQueuedNotesPush } from '@/lib/pi/host-api';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

export function useSubsessionQueuedNotes(
  sessionId: string | null | undefined,
): SubsessionQueuedNotesSnapshot | null {
  const targetId = sessionId?.trim() ?? '';
  const [snapshot, setSnapshot] = React.useState<SubsessionQueuedNotesSnapshot | null>(null);

  React.useEffect(() => {
    if (!targetId) {
      setSnapshot(null);
      return;
    }

    let active = true;
    let generation = 0;
    let isCurrent = captureRuntimeInstance();
    setSnapshot((current) => (current?.parentSessionId === targetId ? current : null));

    const refresh = () => {
      generation += 1;
      const requestGeneration = generation;
      const checkRuntime = isCurrent;
      void listSubsessionQueuedNotes(piClient, targetId)
        .then((next) => {
          if (!active || requestGeneration !== generation || !checkRuntime()) return;
          if (next.parentSessionId !== targetId) return;
          setSnapshot(next);
        })
        .catch(() => undefined);
    };

    refresh();

    const unsubscribePushes = piClient.subscribePushes((push) => {
      if (!active || !isCurrent()) return;
      if (push.channel === 'server.welcome') {
        refresh();
        return;
      }
      if (push.channel !== 'subsession.queuedNotesChanged') return;
      const parsed = parseSubsessionQueuedNotesPush(push.data);
      if (!parsed || parsed.parentSessionId !== targetId) return;
      generation += 1;
      setSnapshot(parsed);
    });

    const unsubscribeRuntime = subscribeRuntimeEndpointChanged((detail) => {
      if (!active) return;
      if (detail.runtimeKey === detail.previousRuntimeKey && detail.apiBaseUrl === detail.previousApiBaseUrl) {
        return;
      }
      isCurrent = captureRuntimeInstance();
      generation += 1;
      setSnapshot(null);
    });

    return () => {
      active = false;
      unsubscribePushes();
      unsubscribeRuntime();
    };
  }, [targetId]);

  return targetId && snapshot?.parentSessionId === targetId ? snapshot : null;
}
