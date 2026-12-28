import React from 'react';
import type {
  CatalogChangedPush,
  ManagedSkillView,
  ProjectTrustSummary,
  SkillDocument,
  SkillRemoveInput,
  SkillSaveInput,
  SkillSourcesStatus,
  SkillUpdateFromSourceInput,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
} from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

export interface SkillsSettingsController {
  skills: ManagedSkillView[];
  trust: ProjectTrustSummary | null;
  sourcesStatus: SkillSourcesStatus;
  sourcesError: string | null;
  loading: boolean;
  loaded: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setSkillEnabled: (id: string, scope: 'global' | 'project', enabled: boolean | null) => Promise<void>;
  saveSkill: (input: SkillSaveInput) => Promise<SkillDocument>;
  removeSkill: (input: Omit<SkillRemoveInput, 'directory'>) => Promise<void>;
  readSkill: (id: string) => Promise<SkillDocument>;
  updateSkill: (input: Omit<SkillUpdateFromSourceInput, 'directory'>) => Promise<SkillUpdateFromSourceResult>;
  checkUpdates: () => Promise<SkillUpdatesCheckResult>;
}

interface SkillsCacheEntry {
  skills: ManagedSkillView[];
  trust: ProjectTrustSummary | null;
  sourcesStatus: SkillSourcesStatus;
  sourcesError: string | null;
}

interface DirectoryEntry<T> {
  directory: string | null;
  data: T;
}

const EMPTY_SKILLS: ManagedSkillView[] = [];
const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function useSkillsSettings(directory: string | null): SkillsSettingsController {
  const cache = useSettingsDataCache();
  const cacheKey = `skills:${directory ?? ''}`;
  const [listed, setListed] = React.useState<DirectoryEntry<SkillsCacheEntry> | null>(() => {
    const cached = cache?.get<SkillsCacheEntry>(cacheKey);
    return cached ? { directory, data: cached } : null;
  });
  const [unlistedTrust, setUnlistedTrust] = React.useState<DirectoryEntry<ProjectTrustSummary | null> | null>(null);
  const [settled, setSettled] = React.useState<{ set: boolean; directory: string | null }>({
    set: false,
    directory,
  });
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [errorState, setErrorState] = React.useState<DirectoryEntry<string> | null>(null);
  const requestSeq = React.useRef(0);
  const listedRef = React.useRef(listed);
  listedRef.current = listed;
  const unlistedTrustRef = React.useRef(unlistedTrust);
  unlistedTrustRef.current = unlistedTrust;

  const currentData = listed !== null && listed.directory === directory
    ? listed.data
    : (cache?.get<SkillsCacheEntry>(cacheKey) ?? null);
  const currentTrust = currentData !== null
    ? currentData.trust
    : (unlistedTrust !== null && unlistedTrust.directory === directory ? unlistedTrust.data : null);
  const loaded = currentData !== null;
  const isSettled = settled.set && settled.directory === directory;
  const effectiveLoading = loading || (!loaded && !isSettled);
  const error = errorState !== null && errorState.directory === directory ? errorState.data : null;

  const commitSkills = React.useCallback((nextSkills: ManagedSkillView[], overrides?: {
    trust?: ProjectTrustSummary | null;
    sourcesStatus?: SkillSourcesStatus;
    sourcesError?: string | null;
  }) => {
    const base = listedRef.current !== null && listedRef.current.directory === directory
      ? listedRef.current.data
      : cache?.get<SkillsCacheEntry>(cacheKey);
    const fallbackTrust = unlistedTrustRef.current !== null && unlistedTrustRef.current.directory === directory
      ? unlistedTrustRef.current.data
      : null;
    const next: SkillsCacheEntry = {
      skills: nextSkills,
      trust: overrides && 'trust' in overrides ? (overrides.trust ?? null) : (base?.trust ?? fallbackTrust),
      sourcesStatus: overrides?.sourcesStatus ?? base?.sourcesStatus ?? 'ok',
      sourcesError: overrides && 'sourcesError' in overrides ? (overrides.sourcesError ?? null) : (base?.sourcesError ?? null),
    };
    cache?.set(cacheKey, next);
    const entry = { directory, data: next };
    listedRef.current = entry;
    setListed(entry);
  }, [cache, cacheKey, directory]);

  const fetchSkills = React.useCallback(async (options?: { silent?: boolean }) => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    if (!options?.silent) setLoading(true);
    const [skillsResult, trustResult] = await Promise.allSettled([
      piClient.listManagedSkills(directory),
      directory ? piClient.projectTrustSummary(directory) : Promise.resolve(null),
    ]);
    if (seq !== requestSeq.current || !isCurrent()) return;
    if (skillsResult.status === 'fulfilled') {
      commitSkills(skillsResult.value.skills, {
        trust: trustResult.status === 'fulfilled'
          ? trustResult.value
          : (listedRef.current?.directory === directory
            ? listedRef.current.data.trust
            : (cache?.get<SkillsCacheEntry>(cacheKey)?.trust ?? null)),
        sourcesStatus: skillsResult.value.sourcesStatus ?? 'ok',
        sourcesError: skillsResult.value.sourcesError ?? null,
      });
    } else if (trustResult.status === 'fulfilled') {
      const base = listedRef.current !== null && listedRef.current.directory === directory
        ? listedRef.current.data
        : cache?.get<SkillsCacheEntry>(cacheKey);
      if (base) {
        commitSkills(base.skills, { trust: trustResult.value });
      } else {
        const trustEntry = { directory, data: trustResult.value };
        unlistedTrustRef.current = trustEntry;
        setUnlistedTrust(trustEntry);
      }
    }
    setErrorState(skillsResult.status === 'rejected'
      ? { directory, data: messageOf(skillsResult.reason) }
      : trustResult.status === 'rejected'
        ? { directory, data: messageOf(trustResult.reason) }
        : null);
    setSettled({ set: true, directory });
    setLoading(false);
  }, [cache, cacheKey, commitSkills, directory]);

  const refresh = React.useCallback(() => fetchSkills(), [fetchSkills]);

  const latestFetch = React.useRef(fetchSkills);
  React.useEffect(() => {
    latestFetch.current = fetchSkills;
    const hasCached = cache?.get<SkillsCacheEntry>(cacheKey) !== undefined;
    void fetchSkills({ silent: hasCached });
  }, [cache, cacheKey, fetchSkills]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1;
    listedRef.current = null;
    unlistedTrustRef.current = null;
    setListed(null);
    setUnlistedTrust(null);
    setSettled({ set: false, directory: null });
    setErrorState(null);
    setLoading(false);
    void latestFetch.current({ silent: false });
  }), []);

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel !== 'catalog.changed') return;
    // SAFETY: The host sends CatalogChangedPush on catalog.changed; ws-schemas parses it before delivery.
    const payload = push.data as CatalogChangedPush;
    if (payload.scope === 'global') {
      void refresh();
      return;
    }
    if (payload.directory === null || directory === null) return;
    if (normalizePath(payload.directory) !== normalizePath(directory)) return;
    void refresh();
  }), [directory, refresh]);

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') void refresh();
  }), [refresh]);

  const runMutation = React.useCallback(async <Value,>(
    action: () => Promise<Value>,
    apply: (value: Value) => void,
  ): Promise<Value> => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    setBusy(true);
    try {
      const value = await action();
      if (seq === requestSeq.current && isCurrent()) {
        apply(value);
        setErrorState(null);
        setSettled({ set: true, directory });
      }
      return value;
    } catch (cause) {
      if (seq === requestSeq.current && isCurrent()) {
        setErrorState({ directory, data: messageOf(cause) });
      }
      throw cause;
    } finally {
      if (seq === requestSeq.current && isCurrent()) {
        setBusy(false);
        setLoading(false);
      }
    }
  }, [directory]);

  const setSkillEnabled = React.useCallback(async (id: string, scope: 'global' | 'project', enabled: boolean | null) => {
    await runMutation(
      () => piClient.setSkillEnabled({ id, scope, directory: directory ?? undefined, enabled }),
      (snapshot) => commitSkills(snapshot.skills),
    );
  }, [commitSkills, directory, runMutation]);

  const saveSkill = React.useCallback(async (input: SkillSaveInput) => {
    const result = await runMutation(
      () => piClient.saveSkill(input),
      (saved) => commitSkills(saved.snapshot.skills),
    );
    return result.document;
  }, [commitSkills, runMutation]);

  const removeSkill = React.useCallback(async (input: Omit<SkillRemoveInput, 'directory'>) => {
    await runMutation(
      () => piClient.removeSkill({ ...input, directory: directory ?? undefined }),
      (removed) => commitSkills(removed.snapshot.skills),
    );
  }, [commitSkills, directory, runMutation]);

  const readSkill = React.useCallback(
    (id: string) => piClient.readSkill({ id, directory }),
    [directory],
  );

  const updateSkill = React.useCallback(
    (input: Omit<SkillUpdateFromSourceInput, 'directory'>) => piClient.updateSkillFromSource({
      ...input,
      directory: directory ?? undefined,
    }),
    [directory],
  );

  const checkUpdates = React.useCallback(
    () => piClient.checkSkillUpdates(directory),
    [directory],
  );

  return {
    skills: currentData?.skills ?? EMPTY_SKILLS,
    trust: currentTrust,
    sourcesStatus: currentData?.sourcesStatus ?? 'ok',
    sourcesError: currentData?.sourcesError ?? null,
    loading: effectiveLoading,
    loaded,
    busy,
    error,
    refresh,
    setSkillEnabled,
    saveSkill,
    removeSkill,
    readSkill,
    updateSkill,
    checkUpdates,
  };
}
