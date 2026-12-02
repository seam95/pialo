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
const FAILURE_COOLDOWN_MS = 10_000;
const REF_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+$/;

export const isRefreshableRemoteRef = (ref: string): boolean => {
  if (!REF_PATTERN.test(ref) || ref.includes('..') || ref.endsWith('/')) return false;
  const separator = ref.indexOf('/');
  const remote = ref.slice(0, separator);
  const branch = ref.slice(separator + 1);
  return Boolean(remote && branch && !remote.startsWith('-') && !branch.startsWith('-'));
};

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
  const failedUntil = new Map<string, number>();

  const remoteAndBranch = (ref: string): [string, string] => {
    const separator = ref.indexOf('/');
    return [ref.slice(0, separator), ref.slice(separator + 1)];
  };

  const resolveTrackingSha = async (directory: string, fullRef: string) => {
    const resolved = await run(directory, ['rev-parse', '--verify', '--', fullRef]);
    if (!resolved.success) return { ok: false as const, message: resolved.message || 'The remote ref could not be resolved' };
    const sha = String(resolved.stdout || '').trim().toLowerCase();
    if (!/^[0-9a-f]{40,64}$/.test(sha)) {
      return { ok: false as const, message: 'The remote ref resolved to an unexpected value' };
    }
    return { ok: true as const, sha };
  };

  const fetchRef = async (directory: string, ref: string): Promise<RemoteRefRefreshResult> => {
    const key = `${directory}\u0000${ref}`;
    const [remote, branch] = remoteAndBranch(ref);
    if (!remote || !branch || remote.startsWith('-') || branch.startsWith('-')) {
      return notRefreshed(ref, 'The ref must name a remote and a branch');
    }
    const fullRef = `refs/remotes/${remote}/${branch}`;
    const before = await resolveTrackingSha(directory, fullRef);
    const fetched = await run(directory, ['fetch', '--quiet', '--no-tags', '--', remote, branch]);
    if (!fetched.success) {
      failedUntil.set(key, now() + Math.min(cooldownMs, FAILURE_COOLDOWN_MS));
      return notRefreshed(ref, fetched.message || 'git fetch failed');
    }
    const after = await resolveTrackingSha(directory, fullRef);
    if (!after.ok) {
      failedUntil.set(key, now() + Math.min(cooldownMs, FAILURE_COOLDOWN_MS));
      return notRefreshed(ref, after.message);
    }
    failedUntil.delete(key);
    refreshedAt.set(key, now());
    const changed = !before.ok || before.sha !== after.sha;
    return { refreshed: changed, ref, sha: after.sha, error: null };
  };

  return {
    refresh(directory, ref) {
      if (!isRefreshableRemoteRef(ref)) {
        return Promise.resolve(notRefreshed(null, 'The ref is not a remote-tracking branch'));
      }
      const key = `${directory}\u0000${ref}`;
      const ts = now();
      const last = refreshedAt.get(key);
      if (last !== undefined && ts - last < cooldownMs) {
        return Promise.resolve(notRefreshed(ref, null));
      }
      const blockedUntil = failedUntil.get(key);
      if (blockedUntil !== undefined && ts < blockedUntil) {
        return Promise.resolve(notRefreshed(ref, null));
      }
      const running = inFlight.get(key);
      if (running) {
        return running;
      }
      const task = fetchRef(directory, ref)
        .catch((error: Error | string) => {
          failedUntil.set(key, now() + Math.min(cooldownMs, FAILURE_COOLDOWN_MS));
          return notRefreshed(ref, messageOf(error));
        })
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, task);
      return task;
    },
  };
};
