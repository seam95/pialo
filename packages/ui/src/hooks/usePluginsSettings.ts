import React from 'react';
import type { CatalogChangedPush, PackagesCatalogResult, PackagesUpdateCheckResult, ProjectTrustSummary } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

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

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function usePluginsSettings(directory: string | null): PluginsSettingsController {
  const [listedCatalog, setListedCatalog] = React.useState<ListedCatalog | null>(null);
  const [listedTrust, setListedTrust] = React.useState<ListedTrust | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [updates, setUpdates] = React.useState<PackagesUpdateCheckResult | null>(null);
  const [updatesError, setUpdatesError] = React.useState<string | null>(null);
  const requestSeq = React.useRef(0);
  const updatesSeq = React.useRef(0);
  const actionPending = React.useRef(false);
  const refreshAfterAction = React.useRef(false);

  const refresh = React.useCallback(async () => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    setLoading(true);
    const [catalogResult, trustResult] = await Promise.allSettled([
      piClient.listPackages(directory ?? undefined),
      directory ? piClient.projectTrustSummary(directory) : Promise.resolve(null),
    ]);
    if (seq !== requestSeq.current || !isCurrent()) return;
    if (catalogResult.status === 'fulfilled') setListedCatalog({ directory, catalog: catalogResult.value });
    if (trustResult.status === 'fulfilled') setListedTrust({ directory, trust: trustResult.value });
    setError(catalogResult.status === 'rejected'
      ? messageOf(catalogResult.reason)
      : trustResult.status === 'rejected'
        ? messageOf(trustResult.reason)
        : null);
    setLoading(false);
  }, [directory]);

  const latestRefresh = React.useRef(refresh);
  React.useEffect(() => {
    latestRefresh.current = refresh;
    updatesSeq.current += 1;
    setUpdates(null);
    setUpdatesError(null);
    void refresh();
  }, [refresh]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1;
    updatesSeq.current += 1;
    actionPending.current = false;
    refreshAfterAction.current = false;
    setListedCatalog(null);
    setListedTrust(null);
    setUpdates(null);
    setUpdatesError(null);
    setBusyKey(null);
    setError(null);
    void latestRefresh.current();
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
      setListedCatalog({ directory, catalog: next });
      setError(null);
      return null;
    } catch (cause) {
      const message = messageOf(cause);
      if (seq === requestSeq.current && isCurrent()) setError(message);
      return message;
    } finally {
      if (isCurrent()) {
        actionPending.current = false;
        setBusyKey(null);
        if (seq === requestSeq.current) setLoading(false);
        if (refreshAfterAction.current) {
          refreshAfterAction.current = false;
          void latestRefresh.current();
        }
      }
    }
  }, [directory]);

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

  const checkUpdates = React.useCallback(async (force = false) => {
    const seq = ++updatesSeq.current;
    const isCurrent = captureRuntimeInstance();
    try {
      const result = await piClient.checkPackageUpdates({ directory, force });
      if (seq !== updatesSeq.current || !isCurrent()) return;
      setUpdates(result);
      setUpdatesError(null);
    } catch (cause) {
      if (seq === updatesSeq.current && isCurrent()) setUpdatesError(messageOf(cause));
    }
  }, [directory]);

  React.useEffect(() => {
    void checkUpdates();
  }, [checkUpdates]);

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

  const catalog = listedCatalog !== null && listedCatalog.directory === directory ? listedCatalog.catalog : null;
  const trust = listedTrust !== null && listedTrust.directory === directory ? listedTrust.trust : null;
  return { catalog, trust, loading, busyKey, error, updates, updatesError, refresh, setPackageEnabled, setResourceEnabled, checkUpdates, install, remove, update };
}
