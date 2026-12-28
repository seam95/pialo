import React from 'react';
import type { PiResourceTrust, ProjectTrustSummary } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

export interface ProjectTrustController {
  summary: ProjectTrustSummary | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setPiResourceTrust: (trust: PiResourceTrust) => Promise<void>;
  setAliasSkillTrust: (trusted: boolean) => Promise<void>;
  acknowledgeSkills: (names: string[]) => Promise<void>;
  deferReview: () => Promise<void>;
}

interface ListedTrustSummary {
  directory: string;
  summary: ProjectTrustSummary;
}

interface DirectoryError {
  directory: string | null;
  message: string;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function useProjectTrust(directory: string | null): ProjectTrustController {
  const cache = useSettingsDataCache();
  const cacheKey = directory ? `project-trust:${directory}` : null;
  const [listed, setListed] = React.useState<ListedTrustSummary | null>(() => {
    if (!directory || !cacheKey) return null;
    const cached = cache?.get<ProjectTrustSummary>(cacheKey);
    return cached ? { directory, summary: cached } : null;
  });
  const [settled, setSettled] = React.useState<{ set: boolean; directory: string | null }>({
    set: directory === null,
    directory,
  });
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [errorState, setErrorState] = React.useState<DirectoryError | null>(null);
  const requestSeq = React.useRef(0);

  const summary = directory && cacheKey
    ? (listed !== null && listed.directory === directory
      ? listed.summary
      : (cache?.get<ProjectTrustSummary>(cacheKey) ?? null))
    : null;
  const isSettled = settled.set && settled.directory === directory;
  const effectiveLoading = directory !== null && (loading || (summary === null && !isSettled));
  const error = errorState !== null && errorState.directory === directory ? errorState.message : null;

  const fetchSummary = React.useCallback(async (options?: { silent?: boolean }) => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    setBusy(false);
    if (!directory || !cacheKey) {
      setListed(null);
      setLoading(false);
      setErrorState(null);
      setSettled({ set: true, directory });
      return;
    }
    if (!options?.silent) setLoading(true);
    try {
      const next = await piClient.projectTrustSummary(directory);
      if (seq !== requestSeq.current || !isCurrent()) return;
      cache?.set(cacheKey, next);
      setListed({ directory, summary: next });
      setErrorState(null);
      setSettled({ set: true, directory });
    } catch (cause) {
      if (seq !== requestSeq.current || !isCurrent()) return;
      setErrorState({ directory, message: messageOf(cause) });
      setSettled({ set: true, directory });
    } finally {
      if (seq === requestSeq.current && isCurrent()) setLoading(false);
    }
  }, [cache, cacheKey, directory]);

  const refresh = React.useCallback(() => fetchSummary(), [fetchSummary]);

  const latestFetch = React.useRef(fetchSummary);
  React.useEffect(() => {
    latestFetch.current = fetchSummary;
    const hasCached = cacheKey !== null && cache?.get<ProjectTrustSummary>(cacheKey) !== undefined;
    void fetchSummary({ silent: hasCached });
  }, [cache, cacheKey, fetchSummary]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1;
    setListed(null);
    setSettled({ set: false, directory: null });
    setErrorState(null);
    setBusy(false);
    setLoading(false);
    void latestFetch.current({ silent: false });
  }), []);

  const mutate = React.useCallback(async (
    action: (target: string) => Promise<ProjectTrustSummary>,
  ): Promise<void> => {
    if (!directory || !cacheKey) return;
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    setBusy(true);
    try {
      const next = await action(directory);
      if (seq !== requestSeq.current || !isCurrent()) return;
      cache?.set(cacheKey, next);
      setListed({ directory, summary: next });
      setErrorState(null);
      setSettled({ set: true, directory });
    } catch (cause) {
      if (seq !== requestSeq.current || !isCurrent()) return;
      setErrorState({ directory, message: messageOf(cause) });
    } finally {
      if (seq === requestSeq.current && isCurrent()) setBusy(false);
    }
  }, [cache, cacheKey, directory]);

  const setPiResourceTrust = React.useCallback(
    (trust: PiResourceTrust) => mutate((target) => piClient.setPiResourceTrust(target, trust)),
    [mutate],
  );

  const setAliasSkillTrust = React.useCallback(
    (trusted: boolean) => mutate((target) => piClient.setAliasSkillTrust(target, trusted)),
    [mutate],
  );

  const acknowledgeSkills = React.useCallback(
    (names: string[]) => mutate((target) => piClient.acknowledgeAliasSkills(target, names)),
    [mutate],
  );

  const deferReview = React.useCallback(
    () => mutate((target) => piClient.deferTrustReview(target)),
    [mutate],
  );

  return {
    summary,
    loading: effectiveLoading,
    busy,
    error,
    refresh,
    setPiResourceTrust,
    setAliasSkillTrust,
    acknowledgeSkills,
    deferReview,
  };
}
