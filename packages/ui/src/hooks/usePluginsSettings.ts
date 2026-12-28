import React from 'react';
import type { CatalogChangedPush, PackagesCatalogResult, PackagesUpdateCheckResult, ProjectTrustSummary } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

export interface PluginsSettingsController {
  catalog: PackagesCatalogResult | null;
  trust: ProjectTrustSummary | null;
  loading: boolean;
  busyKey: string | null;
  error: string | null;
  updates: PackagesUpdateCheckResult | null;
  updatesError: string | null;
  refresh: () => Promise<void>;
  setPackageEnabled: (source: string, enabled: boolean) => Promise<void>;
  setResourceEnabled: (id: string, enabled: boolean, scope: 'user' | 'project') => Promise<void>;
  checkUpdates: (force?: boolean) => Promise<void>;
  install: (scope: 'user' | 'project', source: string) => Promise<string | null>;
  remove: (scope: 'user' | 'project', source: string) => Promise<void>;
  update: (scope: 'user' | 'project', source: string) => Promise<void>;
}

interface ListedCatalog {
  directory: string | null;
  catalog: PackagesCatalogResult;
}

interface ListedTrust {
  directory: string | null;
  trust: ProjectTrustSummary | null;
}

interface ListedUpdates {
  directory: string | null;
  updates: PackagesUpdateCheckResult;
}

interface DirectoryError {
  directory: string | null;
  message: string;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function usePluginsSettings(directory: string | null): PluginsSettingsController {
  const cache = useSettingsDataCache();
  const catalogKey = `plugins:catalog:${directory ?? ''}`;
  const trustKey = `plugins:trust:${directory ?? ''}`;
  const updatesKey = `plugins:updates:${directory ?? ''}`;

  const [listedCatalog, setListedCatalog] = React.useState<ListedCatalog | null>(() => {
    const cached = cache?.get<PackagesCatalogResult>(catalogKey);
    return cached ? { directory, catalog: cached } : null;
  });
  const [listedTrust, setListedTrust] = React.useState<ListedTrust | null>(() => {
    const cached = cache?.get<ProjectTrustSummary | null>(trustKey);
    return cached !== undefined ? { directory, trust: cached } : null;
  });
  const [listedUpdates, setListedUpdates] = React.useState<ListedUpdates | null>(() => {
    const cached = cache?.get<PackagesUpdateCheckResult>(updatesKey);
    return cached ? { directory, updates: cached } : null;
  });
  const [settled, setSettled] = React.useState<{ set: boolean; directory: string | null }>({
    set: false,
    directory,
  });
  const [loading, setLoading] = React.useState(false);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [errorState, setErrorState] = React.useState<DirectoryError | null>(null);
  const [updatesErrorState, setUpdatesErrorState] = React.useState<DirectoryError | null>(null);
  const requestSeq = React.useRef(0);
  const updatesSeq = React.useRef(0);
  const actionPending = React.useRef(false);
  const refreshAfterAction = React.useRef(false);

  const catalog = listedCatalog !== null && listedCatalog.directory === directory
    ? listedCatalog.catalog
    : (cache?.get<PackagesCatalogResult>(catalogKey) ?? null);
  const cachedTrust = cache?.get<ProjectTrustSummary | null>(trustKey);
  const trust = listedTrust !== null && listedTrust.directory === directory
    ? listedTrust.trust
    : (cachedTrust ?? null);
  const updates = listedUpdates !== null && listedUpdates.directory === directory
    ? listedUpdates.updates
    : (cache?.get<PackagesUpdateCheckResult>(updatesKey) ?? null);
  const isSettled = settled.set && settled.directory === directory;
  const effectiveLoading = loading || (catalog === null && !isSettled);
  const error = errorState !== null && errorState.directory === directory ? errorState.message : null;
  const updatesError = updatesErrorState !== null && updatesErrorState.directory === directory ? updatesErrorState.message : null;

  const fetchCatalog = React.useCallback(async (options?: { silent?: boolean }) => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    if (!options?.silent) setLoading(true);
    const [catalogResult, trustResult] = await Promise.allSettled([
      piClient.listPackages(directory ?? undefined),
      directory ? piClient.projectTrustSummary(directory) : Promise.resolve(null),
    ]);
    if (seq !== requestSeq.current || !isCurrent()) return;
    if (catalogResult.status === 'fulfilled') {
      cache?.set(catalogKey, catalogResult.value);
      setListedCatalog({ directory, catalog: catalogResult.value });
    }
    if (trustResult.status === 'fulfilled') {
      cache?.set(trustKey, trustResult.value);
      setListedTrust({ directory, trust: trustResult.value });
    }
    setErrorState(catalogResult.status === 'rejected'
      ? { directory, message: messageOf(catalogResult.reason) }
      : trustResult.status === 'rejected'
        ? { directory, message: messageOf(trustResult.reason) }
        : null);
    setSettled({ set: true, directory });
    setLoading(false);
  }, [cache, catalogKey, directory, trustKey]);

  const refresh = React.useCallback(() => fetchCatalog(), [fetchCatalog]);

  const checkUpdates = React.useCallback(async (force = false) => {
    const seq = ++updatesSeq.current;
    const isCurrent = captureRuntimeInstance();
    try {
      const result = await piClient.checkPackageUpdates({ directory, force });
      if (seq !== updatesSeq.current || !isCurrent()) return;
      cache?.set(updatesKey, result);
      setListedUpdates({ directory, updates: result });
      setUpdatesErrorState(null);
    } catch (cause) {
      if (seq === updatesSeq.current && isCurrent()) {
        setUpdatesErrorState({ directory, message: messageOf(cause) });
      }
    }
  }, [cache, directory, updatesKey]);

  const latestFetch = React.useRef(fetchCatalog);
  const latestCheckUpdates = React.useRef(checkUpdates);
  React.useEffect(() => {
    latestFetch.current = fetchCatalog;
    const hasCached = cache?.get<PackagesCatalogResult>(catalogKey) !== undefined;
    void fetchCatalog({ silent: hasCached });
  }, [cache, catalogKey, fetchCatalog]);

  React.useEffect(() => {
    latestCheckUpdates.current = checkUpdates;
    updatesSeq.current += 1;
    void checkUpdates();
  }, [checkUpdates]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1;
    updatesSeq.current += 1;
    actionPending.current = false;
    refreshAfterAction.current = false;
    setListedCatalog(null);
    setListedTrust(null);
    setListedUpdates(null);
    setSettled({ set: false, directory: null });
    setBusyKey(null);
    setErrorState(null);
    setUpdatesErrorState(null);
    setLoading(false);
    void latestFetch.current({ silent: false });
    void latestCheckUpdates.current(false);
  }), []);

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel !== 'catalog.changed') return;
    // SAFETY: the Pi client validates catalog.changed before dispatching its payload.
    const { scope, directory: changedDirectory } = push.data as CatalogChangedPush;
    if (scope !== 'global' && (!changedDirectory || !directory || normalizePath(changedDirectory) !== normalizePath(directory))) return;
    if (actionPending.current) refreshAfterAction.current = true;
    else void refresh();
  }), [directory, refresh]);

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') void refresh();
  }), [refresh]);

  const runCatalogAction = React.useCallback(async (
    key: string,
    action: () => Promise<PackagesCatalogResult>,
  ): Promise<string | null> => {
    if (actionPending.current) return '';
    actionPending.current = true;
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    setBusyKey(key);
    try {
      const result = await action();
      if (seq !== requestSeq.current || !isCurrent()) return null;
      const next = directory ? await piClient.listPackages(directory) : result;
      if (seq !== requestSeq.current || !isCurrent()) return null;
      cache?.set(catalogKey, next);
      setListedCatalog({ directory, catalog: next });
      setErrorState(null);
      setSettled({ set: true, directory });
      return null;
    } catch (cause) {
      const message = messageOf(cause);
      if (seq === requestSeq.current && isCurrent()) setErrorState({ directory, message });
      return message;
    } finally {
      if (isCurrent()) {
        actionPending.current = false;
        setBusyKey(null);
        if (seq === requestSeq.current) setLoading(false);
        if (refreshAfterAction.current) {
          refreshAfterAction.current = false;
          void latestFetch.current();
        }
      }
    }
  }, [cache, catalogKey, directory]);

  const setPackageEnabled = React.useCallback(async (source: string, enabled: boolean) => {
    await runCatalogAction(`enable:${source}`, () => piClient.setPackageEnabled(source, enabled, directory));
  }, [directory, runCatalogAction]);

  const setResourceEnabled = React.useCallback(async (id: string, enabled: boolean, scope: 'user' | 'project') => {
    await runCatalogAction(`resource:${id}`, () => piClient.setResourceEnabled({
      id,
      scope,
      directory,
      enabled,
    }));
  }, [directory, runCatalogAction]);

  const install = React.useCallback(
    (scope: 'user' | 'project', source: string) => runCatalogAction(
      `install:${source}`,
      () => piClient.installPackage(scope, directory, source),
    ),
    [directory, runCatalogAction],
  );

  const remove = React.useCallback(async (scope: 'user' | 'project', source: string) => {
    await runCatalogAction(`remove:${source}`, () => piClient.removePackage(scope, directory, source));
  }, [directory, runCatalogAction]);

  const update = React.useCallback(async (scope: 'user' | 'project', source: string) => {
    await runCatalogAction(`update:${source}`, () => piClient.updatePackage(scope, directory, source));
  }, [directory, runCatalogAction]);

  return {
    catalog,
    trust,
    loading: effectiveLoading,
    busyKey,
    error,
    updates,
    updatesError,
    refresh,
    setPackageEnabled,
    setResourceEnabled,
    checkUpdates,
    install,
    remove,
    update,
  };
}
