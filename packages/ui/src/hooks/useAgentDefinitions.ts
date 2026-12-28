import React from 'react';
import type { AgentDefinition, AgentDefinitionsSnapshot, CatalogChangedPush, RemoveAgentDefinitionInput, SaveAgentDefinitionInput } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import * as hostApi from '@/lib/pi/host-api';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

export type AgentDefinitionSaveOutcome =
  | { kind: 'saved'; definition: AgentDefinition }
  | { kind: 'conflict'; message: string; snapshot: AgentDefinitionsSnapshot | null }
  | { kind: 'failed'; message: string };

export type AgentDefinitionRemoveOutcome = { kind: 'removed' } | { kind: 'failed'; message: string };

export interface AgentDefinitionsController {
  snapshot: AgentDefinitionsSnapshot | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  refresh: () => Promise<AgentDefinitionsSnapshot | null>;
  save: (input: SaveAgentDefinitionInput) => Promise<AgentDefinitionSaveOutcome>;
  remove: (input: RemoveAgentDefinitionInput) => Promise<AgentDefinitionRemoveOutcome>;
}

interface Listed {
  directory: string | null;
  snapshot: AgentDefinitionsSnapshot;
}

interface DirectoryError {
  directory: string | null;
  message: string;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function useAgentDefinitions(directory: string | null): AgentDefinitionsController {
  const cache = useSettingsDataCache();
  const cacheKey = `agents:${directory ?? ''}`;
  const [listed, setListed] = React.useState<Listed | null>(() => {
    const cached = cache?.get<AgentDefinitionsSnapshot>(cacheKey);
    return cached ? { directory, snapshot: cached } : null;
  });
  const [settled, setSettled] = React.useState<{ set: boolean; directory: string | null }>({
    set: false,
    directory,
  });
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [errorState, setErrorState] = React.useState<DirectoryError | null>(null);
  const requestSeq = React.useRef(0);
  const saveInFlight = React.useRef(false);
  const reloadAfterSave = React.useRef(false);

  const snapshot = listed !== null && listed.directory === directory
    ? listed.snapshot
    : (cache?.get<AgentDefinitionsSnapshot>(cacheKey) ?? null);
  const isSettled = settled.set && settled.directory === directory;
  const effectiveLoading = loading || (snapshot === null && !isSettled);
  const error = errorState !== null && errorState.directory === directory ? errorState.message : null;

  const fetchSnapshot = React.useCallback(async (options?: { silent?: boolean }): Promise<AgentDefinitionsSnapshot | null> => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    if (!options?.silent) setLoading(true);
    try {
      const next = await hostApi.listAgentDefinitions(piClient, directory);
      if (seq !== requestSeq.current || !isCurrent()) return null;
      cache?.set(cacheKey, next);
      setListed({ directory, snapshot: next });
      setErrorState(null);
      setSettled({ set: true, directory });
      return next;
    } catch (cause) {
      if (seq !== requestSeq.current || !isCurrent()) return null;
      setErrorState({ directory, message: messageOf(cause) });
      setSettled({ set: true, directory });
      return null;
    } finally {
      if (seq === requestSeq.current && isCurrent()) setLoading(false);
    }
  }, [cache, cacheKey, directory]);

  const refresh = React.useCallback(() => fetchSnapshot(), [fetchSnapshot]);

  const latestFetch = React.useRef(fetchSnapshot);
  React.useEffect(() => {
    latestFetch.current = fetchSnapshot;
    const hasCached = cache?.get<AgentDefinitionsSnapshot>(cacheKey) !== undefined;
    void fetchSnapshot({ silent: hasCached });
  }, [cache, cacheKey, fetchSnapshot]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1;
    setListed(null);
    setSettled({ set: false, directory: null });
    setErrorState(null);
    setLoading(false);
    void latestFetch.current({ silent: false });
  }), []);

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel !== 'catalog.changed') return;
    // SAFETY: the Pi client validates catalog.changed before dispatching its payload.
    const { scope, directory: changedDirectory } = push.data as CatalogChangedPush;
    if (scope !== 'global' && (!changedDirectory || !directory || normalizePath(changedDirectory) !== normalizePath(directory))) return;
    if (saveInFlight.current) reloadAfterSave.current = true;
    else void refresh();
  }), [directory, refresh]);

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') void refresh();
  }), [refresh]);

  const save = React.useCallback(async (input: SaveAgentDefinitionInput): Promise<AgentDefinitionSaveOutcome> => {
    const isCurrent = captureRuntimeInstance();
    setSaving(true);
    saveInFlight.current = true;
    try {
      const answer = await hostApi.saveAgentDefinition(piClient, input);
      if (!answer.ok) {
        const next = await refresh();
        return { kind: 'conflict', message: answer.message, snapshot: next };
      }
      if (isCurrent() && (input.directory ?? null) === directory) {
        cache?.set(cacheKey, answer.snapshot);
        setListed({ directory, snapshot: answer.snapshot });
        setErrorState(null);
        setSettled({ set: true, directory });
      }
      return { kind: 'saved', definition: answer.definition };
    } catch (cause) {
      return { kind: 'failed', message: messageOf(cause) };
    } finally {
      saveInFlight.current = false;
      setSaving(false);
      if (reloadAfterSave.current) {
        reloadAfterSave.current = false;
        void refresh();
      }
    }
  }, [cache, cacheKey, directory, refresh]);

  return {
    snapshot,
    loading: effectiveLoading,
    saving,
    error,
    refresh,
    save,
    remove: React.useCallback(async (input: RemoveAgentDefinitionInput): Promise<AgentDefinitionRemoveOutcome> => {
      const isCurrent = captureRuntimeInstance();
      try {
        const answer = await hostApi.removeAgentDefinition(piClient, input);
        if (!answer.ok) {
          await refresh();
          return { kind: 'failed', message: answer.message };
        }
        if (isCurrent() && (input.directory ?? null) === directory) {
          cache?.set(cacheKey, answer.snapshot);
          setListed({ directory, snapshot: answer.snapshot });
          setErrorState(null);
          setSettled({ set: true, directory });
        }
        return { kind: 'removed' };
      } catch (cause) {
        return { kind: 'failed', message: messageOf(cause) };
      }
    }, [cache, cacheKey, directory, refresh]),
  };
}
