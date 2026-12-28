import React from 'react';
import type { PendingPairingRecord, RemoteClientRecord } from '@/lib/api/types';
import {
  desktopHostProbe,
  desktopHostsGet,
  desktopHostsSet,
  getDesktopHostApiUrl,
  normalizeHostUrl,
  probeRelayDesktopHost,
  type DesktopHost,
  type HostProbeResult,
} from '@/lib/desktopHosts';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

const DIRECT_HOSTS_CACHE_KEY = 'remote:direct-hosts';
export const REMOTE_CLIENTS_CACHE_KEY = 'remote:clients';

interface CachedDirectHostsState {
  hosts: DesktopHost[];
  defaultHostId: string | null;
  hostStatus: Record<string, HostProbeResult>;
}

export interface CachedRemoteClientsState {
  clients: RemoteClientRecord[];
  pendingPairings: PendingPairingRecord[];
}

export function useDirectHostsSettings(showInstanceManagement: boolean) {
  const cache = useSettingsDataCache();
  const cachedDirect = cache?.get<CachedDirectHostsState>(DIRECT_HOSTS_CACHE_KEY);
  const [directHosts, setDirectHosts] = React.useState<DesktopHost[]>(() => cachedDirect?.hosts ?? []);
  const [directHostStatus, setDirectHostStatus] = React.useState<Record<string, HostProbeResult>>(
    () => cachedDirect?.hostStatus ?? {},
  );
  const [directDefaultHostId, setDirectDefaultHostId] = React.useState<string | null>(
    () => cachedDirect?.defaultHostId ?? 'local',
  );
  const [directLoaded, setDirectLoaded] = React.useState(() => cachedDirect !== undefined);
  const [directLoading, setDirectLoading] = React.useState(() => cachedDirect === undefined);
  const [directSaving, setDirectSaving] = React.useState(false);
  const [directError, setDirectError] = React.useState<string | null>(null);
  const directCacheRef = React.useRef<CachedDirectHostsState>({
    hosts: cachedDirect?.hosts ?? [],
    defaultHostId: cachedDirect?.defaultHostId ?? 'local',
    hostStatus: cachedDirect?.hostStatus ?? {},
  });
  directCacheRef.current = { hosts: directHosts, defaultHostId: directDefaultHostId, hostStatus: directHostStatus };

  const writeDirectCache = React.useCallback((patch: Partial<CachedDirectHostsState>) => {
    if (!cache) return;
    const next: CachedDirectHostsState = { ...directCacheRef.current, ...patch };
    directCacheRef.current = next;
    cache.set(DIRECT_HOSTS_CACHE_KEY, next);
  }, [cache]);

  const loadDirectHosts = React.useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setDirectLoading(true);
    setDirectError(null);
    try {
      const config = await desktopHostsGet();
      const nextHosts = config.hosts || [];
      const nextDefaultHostId = config.defaultHostId || 'local';
      setDirectHosts(nextHosts);
      setDirectDefaultHostId(nextDefaultHostId);
      setDirectLoaded(true);
      writeDirectCache({ hosts: nextHosts, defaultHostId: nextDefaultHostId });
    } catch (err) {
      setDirectError(err instanceof Error ? err.message : String(err));
      setDirectLoaded(true);
    } finally {
      if (!options?.silent) setDirectLoading(false);
    }
  }, [writeDirectCache]);

  React.useEffect(() => {
    const hasCached = cache?.get<CachedDirectHostsState>(DIRECT_HOSTS_CACHE_KEY) !== undefined;
    void loadDirectHosts({ silent: hasCached });
  }, [cache, loadDirectHosts]);

  const persistDirectHosts = React.useCallback(async (hosts: DesktopHost[], defaultHostId: string | null = directDefaultHostId) => {
    setDirectSaving(true);
    setDirectError(null);
    try {
      await desktopHostsSet({ hosts, defaultHostId, initialHostChoiceCompleted: true });
      setDirectHosts(hosts);
      setDirectDefaultHostId(defaultHostId);
      setDirectLoaded(true);
      writeDirectCache({ hosts, defaultHostId });
      return true;
    } catch (err) {
      setDirectError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setDirectSaving(false);
    }
  }, [directDefaultHostId, writeDirectCache]);

  React.useEffect(() => {
    if (!showInstanceManagement || directHosts.length === 0) return;
    let cancelled = false;
    void Promise.all(directHosts.map(async (host) => {
      const relayProbe = () => probeRelayDesktopHost(host.relay!, { clientToken: host.clientToken || null, requestHeaders: host.requestHeaders || null }).catch((): HostProbeResult => ({ status: 'unreachable', latencyMs: 0 }));
      if (host.relay && !host.apiUrl) {
        return [host.id, await relayProbe()] as const;
      }
      const url = normalizeHostUrl(getDesktopHostApiUrl(host));
      if (!url) {
        return [host.id, host.relay ? await relayProbe() : ({ status: 'unreachable', latencyMs: 0 } as HostProbeResult)] as const;
      }
      const direct = await desktopHostProbe(url, {
        clientToken: host.clientToken || null,
        requestHeaders: host.requestHeaders || null,
        expectedServerId: host.relay?.serverId ?? null,
      })
        .catch((): HostProbeResult => ({ status: 'unreachable', latencyMs: 0 }));
      if ((direct.status === 'unreachable' || direct.status === 'wrong-service' || direct.status === 'incompatible') && host.relay) {
        const relayResult = await relayProbe();
        if (relayResult.status === 'ok' || relayResult.status === 'relay-limit') return [host.id, relayResult] as const;
      }
      return [host.id, direct] as const;
    })).then((entries) => {
      if (cancelled) return;
      const nextStatus = Object.fromEntries(entries);
      setDirectHostStatus(nextStatus);
      writeDirectCache({ hostStatus: nextStatus });
    });
    return () => {
      cancelled = true;
    };
  }, [directHosts, showInstanceManagement, writeDirectCache]);

  return {
    directHosts,
    directHostStatus,
    directDefaultHostId,
    directLoaded,
    directLoading,
    directSaving,
    directError,
    setDirectError,
    persistDirectHosts,
  };
}
