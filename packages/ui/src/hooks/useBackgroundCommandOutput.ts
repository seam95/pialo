import React from 'react';
import type { WireBackgroundCommand } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import { observeBackgroundCommand, useBackgroundShellsStore } from '@/sync/background-shells';

const POLL_INTERVAL_MS = 1_000;
const MAX_POLL_INTERVAL_MS = 4_000;

export type BackgroundCommandSnapshot = {
  command: WireBackgroundCommand;
  output: string;
};

export type BackgroundCommandOutputState = {
  output: string;
  command: WireBackgroundCommand | undefined;
  settled: boolean;
};

export type BackgroundCommandPollScheduler = {
  setTimeout: (callback: () => void, delay: number) => number;
  clearTimeout: (timeoutId: number) => void;
};

const defaultScheduler: BackgroundCommandPollScheduler = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
};

export const useBackgroundCommandOutput = (
  sessionId: string,
  commandId: string,
  enabled: boolean,
  scheduler: BackgroundCommandPollScheduler = defaultScheduler,
): BackgroundCommandOutputState => {
  const generation = useBackgroundShellsStore((state) => state.generation);
  const [page, setSnapshot] = React.useState<(BackgroundCommandSnapshot & { sessionId: string; generation: number }) | undefined>();
  const snapshot = page?.sessionId === sessionId && page.generation === generation && page.command.id === commandId ? page : undefined;
  const scheduleTimeout = scheduler.setTimeout;
  const clearScheduledTimeout = scheduler.clearTimeout;

  React.useEffect(() => {
    if (!enabled) {
      setSnapshot(undefined);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let delay = POLL_INTERVAL_MS;
    const read = async () => {
      try {
        const result = await piClient.backgroundCommandOutput(sessionId, commandId);
        if (cancelled || result.command.id !== commandId) return;
        observeBackgroundCommand(sessionId, commandId, generation, result.command);
        setSnapshot({ ...result, sessionId, generation });
        if (result.command.status !== 'running') return;
        delay = POLL_INTERVAL_MS;
      } catch (error) {
        if (cancelled) return;
        if (piClient.errorCodeOf(error) === 'SESSION_NOT_FOUND') {
          observeBackgroundCommand(sessionId, commandId, generation, null);
          setSnapshot(undefined);
          return;
        }
        delay = Math.min(delay * 2, MAX_POLL_INTERVAL_MS);
      }
      if (!cancelled) timer = scheduleTimeout(read, delay);
    };
    void read();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearScheduledTimeout(timer);
    };
  }, [clearScheduledTimeout, commandId, enabled, generation, scheduleTimeout, sessionId]);

  return {
    output: snapshot?.output ?? '',
    command: snapshot?.command,
    settled: snapshot !== undefined && snapshot.command.status !== 'running',
  };
};
