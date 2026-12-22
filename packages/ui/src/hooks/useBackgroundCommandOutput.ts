import React from 'react';
import type { BackgroundCommandOutputPage, WireBackgroundCommand } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import { observeBackgroundCommand, useBackgroundShellsStore } from '@/sync/background-shells';

const POLL_INTERVAL_MS = 1_000;
const MAX_POLL_INTERVAL_MS = 4_000;
export const BACKGROUND_CARD_PAGE_LINES = 200;
export const BACKGROUND_CARD_PAGE_BYTES = 16_384;
export const BACKGROUND_CARD_MAX_LINES = 1_000;

export type BackgroundCommandSnapshot = {
  command: WireBackgroundCommand;
  output: string;
  page?: BackgroundCommandOutputPage | undefined;
};

export type BackgroundCommandOutputState = {
  output: string;
  command: WireBackgroundCommand | undefined;
  page: BackgroundCommandOutputPage | undefined;
  settled: boolean;
  following: boolean;
  loadingEarlier: boolean;
  error: boolean;
  atCardLimit: boolean;
  loadEarlier: () => void;
  followLatest: () => void;
  retry: () => void;
};

export type BackgroundCommandPollScheduler = {
  setTimeout: (callback: () => void, delay: number) => number;
  clearTimeout: (timeoutId: number) => void;
};

const defaultScheduler: BackgroundCommandPollScheduler = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
};

function countLines(text: string): number {
  if (text.length === 0) return 0;
  let count = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 0x0a) count += 1;
  }
  return count;
}

function sameCommandState(left: WireBackgroundCommand, right: WireBackgroundCommand): boolean {
  return left.status === right.status
    && left.truncated === right.truncated
    && left.exitCode === right.exitCode
    && left.endedAt === right.endedAt;
}

export const useBackgroundCommandOutput = (
  sessionId: string,
  commandId: string,
  enabled: boolean,
  scheduler: BackgroundCommandPollScheduler = defaultScheduler,
): BackgroundCommandOutputState => {
  const generation = useBackgroundShellsStore((state) => state.generation);
  const [snapshotState, setSnapshotState] = React.useState<(BackgroundCommandSnapshot & { sessionId: string; generation: number }) | undefined>();
  const [following, setFollowing] = React.useState(true);
  const [loadingEarlier, setLoadingEarlier] = React.useState(false);
  const [error, setError] = React.useState(false);

  const snapshot = snapshotState?.sessionId === sessionId
    && snapshotState.generation === generation
    && snapshotState.command.id === commandId
    ? snapshotState
    : undefined;

  const scheduleTimeout = scheduler.setTimeout;
  const clearScheduledTimeout = scheduler.clearTimeout;

  const timerRef = React.useRef<number | undefined>(undefined);
  const requestSeqRef = React.useRef(0);
  const followingRef = React.useRef(true);
  const activeRef = React.useRef(false);
  const lastTotalBytesRef = React.useRef<number | undefined>(undefined);
  const snapshotRef = React.useRef<BackgroundCommandSnapshot | undefined>(undefined);
  const delayRef = React.useRef(POLL_INTERVAL_MS);

  snapshotRef.current = snapshot;

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== undefined) {
      clearScheduledTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, [clearScheduledTimeout]);

  const fetchTailRef = React.useRef<((conditional: boolean) => Promise<void>) | undefined>(undefined);

  fetchTailRef.current = async (conditional: boolean) => {
    if (!activeRef.current || !followingRef.current) return;
    const seq = (requestSeqRef.current += 1);
    const options = conditional && lastTotalBytesRef.current !== undefined
      ? {
        limit: BACKGROUND_CARD_PAGE_LINES,
        maxBytes: BACKGROUND_CARD_PAGE_BYTES,
        ifTotalBytesChanged: lastTotalBytesRef.current,
      }
      : {
        limit: BACKGROUND_CARD_PAGE_LINES,
        maxBytes: BACKGROUND_CARD_PAGE_BYTES,
      };
    try {
      const result = await piClient.backgroundCommandOutput(sessionId, commandId, options);
      if (!activeRef.current || requestSeqRef.current !== seq || result.command.id !== commandId) return;
      observeBackgroundCommand(sessionId, commandId, generation, result.command);
      setError(false);

      if (result.page?.unchanged) {
        if (result.command.status !== 'running') {
          await fetchTailRef.current?.(false);
          return;
        }
        const prev = snapshotRef.current;
        if (prev && !sameCommandState(prev.command, result.command)) {
          setSnapshotState({ ...prev, command: result.command, sessionId, generation });
        }
        delayRef.current = POLL_INTERVAL_MS;
      } else {
        lastTotalBytesRef.current = result.page?.totalBytes;
        const next: BackgroundCommandSnapshot & { sessionId: string; generation: number } = {
          command: result.command,
          output: result.output,
          page: result.page,
          sessionId,
          generation,
        };
        snapshotRef.current = next;
        setSnapshotState(next);
        delayRef.current = POLL_INTERVAL_MS;
        if (result.command.status !== 'running') return;
      }
    } catch (caught) {
      if (!activeRef.current || requestSeqRef.current !== seq) return;
      if (piClient.errorCodeOf(caught) === 'SESSION_NOT_FOUND') {
        observeBackgroundCommand(sessionId, commandId, generation, null);
        lastTotalBytesRef.current = undefined;
        snapshotRef.current = undefined;
        setSnapshotState(undefined);
        setError(false);
        return;
      }
      setError(true);
      delayRef.current = Math.min(delayRef.current * 2, MAX_POLL_INTERVAL_MS);
    }

    if (activeRef.current && followingRef.current) {
      clearTimer();
      timerRef.current = scheduleTimeout(() => {
        void fetchTailRef.current?.(true);
      }, delayRef.current);
    }
  };

  React.useEffect(() => {
    if (!enabled) {
      activeRef.current = false;
      requestSeqRef.current += 1;
      clearTimer();
      followingRef.current = true;
      lastTotalBytesRef.current = undefined;
      snapshotRef.current = undefined;
      delayRef.current = POLL_INTERVAL_MS;
      setSnapshotState(undefined);
      setFollowing(true);
      setLoadingEarlier(false);
      setError(false);
      return;
    }

    activeRef.current = true;
    followingRef.current = true;
    lastTotalBytesRef.current = undefined;
    snapshotRef.current = undefined;
    delayRef.current = POLL_INTERVAL_MS;
    setFollowing(true);
    setLoadingEarlier(false);
    setError(false);
    void fetchTailRef.current?.(false);

    return () => {
      activeRef.current = false;
      requestSeqRef.current += 1;
      clearTimer();
    };
  }, [clearTimer, commandId, enabled, generation, sessionId]);

  const loadEarlier = React.useCallback(() => {
    const current = snapshotRef.current;
    const currentPage = current?.page;
    if (!activeRef.current || !current || !currentPage || !currentPage.hasMoreBefore || currentPage.startLine <= 1 || loadingEarlier) {
      return;
    }
    if (countLines(current.output) >= BACKGROUND_CARD_MAX_LINES) return;

    clearTimer();
    followingRef.current = false;
    setFollowing(false);
    setLoadingEarlier(true);
    setError(false);
    const seq = (requestSeqRef.current += 1);
    const previousOutput = current.output;
    const previousPage = currentPage;

    void piClient.backgroundCommandOutput(sessionId, commandId, {
      beforeLine: previousPage.startLine,
      limit: BACKGROUND_CARD_PAGE_LINES,
      maxBytes: BACKGROUND_CARD_PAGE_BYTES,
    }).then((result) => {
      if (!activeRef.current || requestSeqRef.current !== seq || result.command.id !== commandId) return;
      observeBackgroundCommand(sessionId, commandId, generation, result.command);
      const nextPage = result.page;
      const isGap = Boolean(nextPage && nextPage.endLine >= nextPage.startLine && nextPage.endLine + 1 !== previousPage.startLine);
      const prevHasLines = previousPage.endLine >= previousPage.startLine;
      const nextHasLines = nextPage ? nextPage.endLine >= nextPage.startLine : result.output.length > 0;
      const mergedOutput = isGap
        ? result.output
        : nextHasLines && prevHasLines
          ? `${result.output}\n${previousOutput}`
          : (nextHasLines ? result.output : previousOutput);
      let mergedPage: BackgroundCommandOutputPage | undefined = previousPage;
      if (nextPage) {
        if (isGap) {
          mergedPage = { ...nextPage, unchanged: false };
        } else {
          mergedPage = {
            startLine: nextPage.startLine,
            endLine: previousPage.endLine,
            totalLines: nextPage.totalLines,
            totalBytes: nextPage.totalBytes,
            hasMoreBefore: nextPage.hasMoreBefore,
            hasMoreAfter: previousPage.hasMoreAfter,
            truncated: nextPage.truncated || previousPage.truncated,
            unchanged: false,
          };
          const issue = nextPage.issue ?? previousPage.issue;
          if (issue !== undefined) mergedPage.issue = issue;
          const retainedEndLine = nextPage.retainedEndLine ?? previousPage.retainedEndLine;
          if (retainedEndLine !== undefined) mergedPage.retainedEndLine = retainedEndLine;
        }
      }
      lastTotalBytesRef.current = mergedPage?.totalBytes;
      const nextState: BackgroundCommandSnapshot & { sessionId: string; generation: number } = {
        command: result.command,
        output: mergedOutput,
        page: mergedPage,
        sessionId,
        generation,
      };
      snapshotRef.current = nextState;
      setSnapshotState(nextState);
      setLoadingEarlier(false);
    }).catch((caught) => {
      if (!activeRef.current || requestSeqRef.current !== seq) return;
      setLoadingEarlier(false);
      if (piClient.errorCodeOf(caught) === 'SESSION_NOT_FOUND') {
        observeBackgroundCommand(sessionId, commandId, generation, null);
        lastTotalBytesRef.current = undefined;
        snapshotRef.current = undefined;
        setSnapshotState(undefined);
        setError(false);
        return;
      }
      setError(true);
    });
  }, [clearTimer, commandId, generation, loadingEarlier, sessionId]);

  const followLatest = React.useCallback(() => {
    if (!activeRef.current) return;
    clearTimer();
    followingRef.current = true;
    setFollowing(true);
    setLoadingEarlier(false);
    setError(false);
    delayRef.current = POLL_INTERVAL_MS;
    void fetchTailRef.current?.(false);
  }, [clearTimer]);

  const retry = React.useCallback(() => {
    if (!activeRef.current) return;
    if (followingRef.current || !snapshotRef.current?.page) {
      followLatest();
      return;
    }
    loadEarlier();
  }, [followLatest, loadEarlier]);

  const loadedLines = snapshot ? countLines(snapshot.output) : 0;

  return {
    output: snapshot?.output ?? '',
    command: snapshot?.command,
    page: snapshot?.page,
    settled: snapshot !== undefined && snapshot.command.status !== 'running',
    following,
    loadingEarlier,
    error,
    atCardLimit: Boolean(snapshot?.page?.hasMoreBefore && loadedLines >= BACKGROUND_CARD_MAX_LINES),
    loadEarlier,
    followLatest,
    retry,
  };
};
