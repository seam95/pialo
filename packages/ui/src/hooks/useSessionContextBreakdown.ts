import React from 'react';
import type { SessionContextBreakdown } from '@pialo/contracts';

import type { Message } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { useConfigStore } from '@/stores/useConfigStore';
import { usePiCatalogRevision } from '@/stores/piCatalog';
import { useDirectorySync, useSessionMessagesSelector } from '@/sync/sync-context';
import type { State } from '@/sync/types';

type BreakdownState = {
  scopeKey: string;
  breakdown: SessionContextBreakdown | null;
  loading: boolean;
  error: string | null;
};

export interface SessionContextBreakdownResult {
  breakdown: SessionContextBreakdown | null;
  loading: boolean;
  error: string | null;
}

const isSessionBusySelector = (sessionId: string | null) => (state: State): boolean => {
  if (!sessionId) return false;
  const statusType = state.session_status[sessionId]?.type;
  return statusType === 'busy' || statusType === 'retry';
};

const sessionModelKeySelector = (sessionId: string | null) => (state: State): string => {
  if (!sessionId) return '';
  const model = state.session.find((candidate) => candidate.id === sessionId)?.model;
  return model?.providerID && model.id ? `${model.providerID}/${model.id}` : '';
};

const computeBranchSignature = (messages: readonly Message[]): string => {
  const count = messages.length;
  const lastId = count > 0 ? (messages[count - 1]?.id ?? '') : '';
  let latestCompaction = '';
  let latestAssistant = '';
  for (let index = count - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (!latestCompaction && message.role === 'compaction') {
      latestCompaction = `${message.id}:${message.status}`;
    } else if (!latestAssistant && message.role === 'assistant') {
      latestAssistant = `${message.id}:${message.finish ?? ''}`;
    }
    if (latestCompaction && latestAssistant) break;
  }
  return `${count}|${lastId}|${latestCompaction}|${latestAssistant}`;
};

const hasRunningCompaction = (messages: readonly Message[]): boolean => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'compaction' && message.status === 'running') {
      return true;
    }
  }
  return false;
};

export function useSessionContextBreakdown(
  sessionId: string | null,
  directory: string | null,
  options?: { enabled?: boolean },
): SessionContextBreakdownResult {
  const enabled = options?.enabled !== false && Boolean(sessionId) && Boolean(directory);
  const scopeKey = enabled && sessionId && directory ? `${directory}\0${sessionId}` : null;

  const statusBusy = useDirectorySync(
    React.useCallback((state: State) => isSessionBusySelector(sessionId)(state), [sessionId]),
    directory ?? undefined,
  );
  const isCompacting = useSessionMessagesSelector(
    sessionId ?? '',
    directory ?? undefined,
    hasRunningCompaction,
    Object.is,
    false,
  );
  const isBusy = statusBusy || isCompacting;

  const branchSignature = useSessionMessagesSelector(
    sessionId ?? '',
    directory ?? undefined,
    computeBranchSignature,
    Object.is,
    false,
  );
  const sessionModelKey = useDirectorySync(
    React.useCallback((state: State) => sessionModelKeySelector(sessionId)(state), [sessionId]),
    directory ?? undefined,
  );
  const currentProviderId = useConfigStore((state) => state.currentProviderId);
  const currentModelId = useConfigStore((state) => state.currentModelId);
  const modelKey = sessionModelKey || (currentProviderId && currentModelId ? `${currentProviderId}/${currentModelId}` : '');
  const catalogRevision = usePiCatalogRevision();

  const [mcpRevision, setMcpRevision] = React.useState(0);
  const [reconnectTick, setReconnectTick] = React.useState(0);
  const [reading, setReading] = React.useState<BreakdownState | null>(null);

  const requestSeqRef = React.useRef(0);
  const lastFetchedScopeRef = React.useRef<string | null>(null);
  const lastTriggerRef = React.useRef<{
    scopeKey: string;
    wasBusy: boolean;
    branchSignature: string;
    modelKey: string;
    catalogRevision: number;
    mcpRevision: number;
    reconnectTick: number;
  } | null>(null);

  React.useEffect(() => {
    if (!enabled) return undefined;
    const normalizedDirectory = normalizePath(directory);
    const unsubscribePush = piClient.subscribePushes((push) => {
      if (push.channel !== 'mcp.status') return;
      const payload = push.data;
      if (!payload || !('directory' in payload)) return;
      if (payload.directory === null || normalizePath(payload.directory) === normalizedDirectory) {
        setMcpRevision((revision) => revision + 1);
      }
    });
    const unsubscribeConnection = piClient.subscribeStatus((status) => {
      if (status === 'open') {
        setReconnectTick((tick) => tick + 1);
      }
    });
    return () => {
      unsubscribePush();
      unsubscribeConnection();
    };
  }, [directory, enabled]);

  React.useEffect(() => {
    if (!scopeKey || !sessionId || !directory) {
      lastFetchedScopeRef.current = null;
      lastTriggerRef.current = null;
      return undefined;
    }

    const previous = lastTriggerRef.current;
    const scopeChanged = previous === null || previous.scopeKey !== scopeKey;
    const settledFromBusy = previous !== null && previous.scopeKey === scopeKey && previous.wasBusy && !isBusy;
    const nonBusyTriggerChanged = !isBusy && previous !== null && previous.scopeKey === scopeKey && (
      previous.branchSignature !== branchSignature
      || previous.modelKey !== modelKey
      || previous.catalogRevision !== catalogRevision
      || previous.mcpRevision !== mcpRevision
      || previous.reconnectTick !== reconnectTick
    );

    lastTriggerRef.current = {
      scopeKey,
      wasBusy: isBusy,
      branchSignature,
      modelKey,
      catalogRevision,
      mcpRevision,
      reconnectTick,
    };

    const shouldFetch = scopeChanged || settledFromBusy || nonBusyTriggerChanged || lastFetchedScopeRef.current !== scopeKey;
    if (!shouldFetch) return undefined;

    lastFetchedScopeRef.current = scopeKey;
    const isCurrentRuntime = captureRuntimeInstance();
    const requestSeq = ++requestSeqRef.current;

    setReading((current) => {
      if (current?.scopeKey === scopeKey) {
        return { ...current, loading: true, error: null };
      }
      return { scopeKey, breakdown: null, loading: true, error: null };
    });

    void piClient.getSessionContextBreakdown({ directory, sessionId }).then((breakdown) => {
      if (!isCurrentRuntime() || requestSeq !== requestSeqRef.current) return;
      setReading({ scopeKey, breakdown, loading: false, error: null });
    }).catch((error) => {
      if (!isCurrentRuntime() || requestSeq !== requestSeqRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      setReading((current) => {
        if (current?.scopeKey === scopeKey) {
          return { scopeKey, breakdown: current.breakdown, loading: false, error: message };
        }
        return { scopeKey, breakdown: null, loading: false, error: message };
      });
    });

    return undefined;
  }, [branchSignature, catalogRevision, directory, isBusy, mcpRevision, modelKey, reconnectTick, scopeKey, sessionId]);

  if (!scopeKey || reading?.scopeKey !== scopeKey) {
    return { breakdown: null, loading: false, error: null };
  }

  return {
    breakdown: reading.breakdown,
    loading: reading.loading,
    error: reading.error,
  };
}
