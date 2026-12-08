import React from 'react';

import type { SessionWaitsSnapshot } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { listSessionWaits, parseSessionWaitsPush } from '@/lib/pi/host-api';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

export function useSessionWaits(sessionId: string | null | undefined): SessionWaitsSnapshot | null {
  const targetId = sessionId?.trim() ?? '';
  const [snapshot, setSnapshot] = React.useState<SessionWaitsSnapshot | null>(null);

  React.useEffect(() => {
    if (!targetId) {
      setSnapshot(null);
      return;
    }

    let active = true;
    let generation = 0;
    let isCurrent = captureRuntimeInstance();
    setSnapshot((current) => (current?.sessionId === targetId ? current : null));

    const accept = (next: SessionWaitsSnapshot, requestGeneration: number): void => {
      if (!active || requestGeneration !== generation || !isCurrent()) return;
      setSnapshot((current) => (
        current && current.sessionId === targetId && next.revision < current.revision ? current : next
      ));
    };

    const refresh = (): void => {
      generation += 1;
      const requestGeneration = generation;
      void listSessionWaits(piClient, targetId)
        .then((next) => {
          if (next.sessionId !== targetId) return;
          accept(next, requestGeneration);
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
      if (push.channel !== 'session.waitsChanged') return;
      const parsed = parseSessionWaitsPush(push.data);
      if (!parsed || parsed.sessionId !== targetId) return;
      generation += 1;
      accept(parsed, generation);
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

  return targetId && snapshot?.sessionId === targetId ? snapshot : null;
}
