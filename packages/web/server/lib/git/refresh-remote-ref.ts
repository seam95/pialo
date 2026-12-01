export interface RemoteRefRefreshResult {
  refreshed: boolean;
  ref: string | null;
  sha: string | null;
  error: string | null;
}

export interface RemoteRefRefresherDependencies {
  run: (directory: string, args: string[]) => Promise<{ success: boolean; stdout?: string; message?: string }>;
  now?: () => number;
  cooldownMs?: number;
}

export interface RemoteRefRefresher {
  refresh: (directory: string, ref: string) => Promise<RemoteRefRefreshResult>;
}

const DEFAULT_COOLDOWN_MS = 60_000;
const REF_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+$/;

export const isRefreshableRemoteRef = (ref: string): boolean => (
  REF_PATTERN.test(ref) && !ref.includes('..') && !ref.endsWith('/')
);

const messageOf = (error: Error | string): string => (error instanceof Error ? error.message : error);

const notRefreshed = (ref: string | null, error: string | null): RemoteRefRefreshResult => ({
  refreshed: false,
  ref,
  sha: null,
  error,
});

export const createRemoteRefRefresher = ({
  run,
  now = Date.now,
  cooldownMs = DEFAULT_COOLDOWN_MS,
}: RemoteRefRefresherDependencies): RemoteRefRefresher => {
  const inFlight = new Map<string, Promise<RemoteRefRefreshResult>>();
  const refreshedAt = new Map<string, number>();

  const remoteAndBranch = (ref: string): [string, string] => {
    const separator = ref.indexOf('/');
    return [ref.slice(0, separator), ref.slice(separator + 1)];
  };

  const fetchRef = async (directory: string, ref: string): Promise<RemoteRefRefreshResult> => {
    const [remote, branch] = remoteAndBranch(ref);
    if (!remote || !branch) {
      return notRefreshed(ref, 'The ref must name a remote and a branch');
    }
    const fetched = await run(directory, ['fetch', '--quiet', '--no-tags', remote, branch]);
    if (!fetched.success) {
      return notRefreshed(ref, fetched.message || 'git fetch failed');
    }
    const resolved = await run(directory, ['rev-parse', '--verify', ref]);
    if (!resolved.success) {
      return notRefreshed(ref, resolved.message || 'The remote ref could not be resolved');
    }
    const sha = String(resolved.stdout || '').trim();
    if (!/^[0-9a-f]{40,64}$/i.test(sha)) {
      return notRefreshed(ref, 'The remote ref resolved to an unexpected value');
    }
    refreshedAt.set(`${directory}\u0000${ref}`, now());
    return { refreshed: true, ref, sha: sha.toLowerCase(), error: null };
  };

  return {
    refresh(directory, ref) {
      if (!isRefreshableRemoteRef(ref)) {
        return Promise.resolve(notRefreshed(null, 'The ref is not a remote-tracking branch'));
      }
      const key = `${directory}\u0000${ref}`;
      const last = refreshedAt.get(key);
      if (last !== undefined && now() - last < cooldownMs) {
        return Promise.resolve(notRefreshed(ref, null));
      }
      const running = inFlight.get(key);
      if (running) {
        return running;
      }
      const task = fetchRef(directory, ref)
        .catch((error: Error | string) => notRefreshed(ref, messageOf(error)))
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, task);
      return task;
    },
  };
};
