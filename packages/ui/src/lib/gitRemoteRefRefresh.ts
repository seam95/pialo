import { runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeKey } from '@/lib/runtime-switch';

export interface RemoteRefRefreshResponse {
    refreshed: boolean;
    ref: string | null;
    sha: string | null;
    error: string | null;
}

export interface RemoteRefRefreshOutcome {
    refreshed: boolean;
    sha: string | null;
}

const COOLDOWN_MS = 60_000;
const inFlight = new Map<string, Promise<RemoteRefRefreshOutcome>>();
const attemptedAt = new Map<string, number>();

const keyOf = (directory: string, ref: string) => `${getRuntimeKey()}\u0000${directory}\u0000${ref}`;

const isRemoteTrackingRef = (ref: string): boolean => /^[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+$/.test(ref);

const failed = (): RemoteRefRefreshOutcome => ({ refreshed: false, sha: null });

const refreshUrl = (directory: string): string => {
    const query = new URLSearchParams({ directory });
    return `/api/git/refresh-remote-ref?${query.toString()}`;
};

export async function refreshGitRemoteRef(directory: string, ref: string): Promise<RemoteRefRefreshResponse> {
    const response = await runtimeFetch(refreshUrl(directory), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory, ref }),
    });
    if (!response.ok) {
        const message = await response.json().catch(() => ({ error: response.statusText }));
        throw new Error(message.error || 'Failed to refresh the remote ref');
    }
    const body: unknown = await response.json();
    if (body === null || typeof body !== 'object' || !('refreshed' in body) || !('sha' in body)) {
        throw new Error('The remote ref refresh answered an unexpected payload');
    }
    const { refreshed, sha } = body;
    return { refreshed: refreshed === true, ref, sha: typeof sha === 'string' ? sha : null, error: null };
}

export interface RemoteRefRefreshOptions {
    refresh?: (directory: string, ref: string) => Promise<RemoteRefRefreshResponse>;
    now?: number;
}

export async function requestGitRemoteRefRefresh(
    directory: string,
    ref: string,
    options: RemoteRefRefreshOptions = {},
): Promise<RemoteRefRefreshOutcome> {
    const now = options.now ?? Date.now();
    const refresh = options.refresh ?? refreshGitRemoteRef;
    if (!directory || !isRemoteTrackingRef(ref)) {
        return failed();
    }
    const key = keyOf(directory, ref);
    const running = inFlight.get(key);
    if (running) {
        return running;
    }
    const attempted = attemptedAt.get(key);
    if (attempted !== undefined && now - attempted < COOLDOWN_MS) {
        return failed();
    }
    attemptedAt.set(key, now);
    const task = refresh(directory, ref)
        .then((result): RemoteRefRefreshOutcome => ({
            refreshed: result.refreshed && Boolean(result.sha),
            sha: result.sha,
        }))
        .catch(failed)
        .finally(() => {
            inFlight.delete(key);
        });
    inFlight.set(key, task);
    return task;
}

export function resetGitRemoteRefRefresh(): void {
    inFlight.clear();
    attemptedAt.clear();
}
