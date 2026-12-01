import { beforeEach, describe, expect, test } from 'bun:test';

import {
    requestGitRemoteRefRefresh,
    resetGitRemoteRefRefresh,
    type RemoteRefRefreshOptions,
} from './gitRemoteRefRefresh';

const SHA = 'a'.repeat(40);

const responder = (result: { refreshed: boolean; sha: string | null }) => {
    const calls: string[] = [];
    const refresh = async (_directory: string, ref: string) => {
        calls.push(ref);
        return { refreshed: result.refreshed, ref, sha: result.sha, error: null };
    };
    return { calls, refresh };
};

const options = (refresh: RemoteRefRefreshOptions['refresh'], now = 1_000): RemoteRefRefreshOptions => ({ refresh, now });

describe('git remote ref refresh', () => {
    beforeEach(() => resetGitRemoteRefRefresh());

    test('reports the refreshed commit for a remote-tracking branch', async () => {
        const harness = responder({ refreshed: true, sha: SHA });
        expect(await requestGitRemoteRefRefresh('/repo', 'origin/main', options(harness.refresh)))
            .toEqual({ refreshed: true, sha: SHA });
        expect(harness.calls).toEqual(['origin/main']);
    });

    test('does nothing for a local branch or an empty directory', async () => {
        const harness = responder({ refreshed: true, sha: SHA });
        expect(await requestGitRemoteRefRefresh('/repo', 'main', options(harness.refresh)))
            .toEqual({ refreshed: false, sha: null });
        expect(await requestGitRemoteRefRefresh('', 'origin/main', options(harness.refresh)))
            .toEqual({ refreshed: false, sha: null });
        expect(harness.calls).toEqual([]);
    });

    test('refreshes one branch at most once a minute', async () => {
        const harness = responder({ refreshed: true, sha: SHA });
        await requestGitRemoteRefRefresh('/repo', 'origin/main', options(harness.refresh, 1_000));
        await requestGitRemoteRefRefresh('/repo', 'origin/main', options(harness.refresh, 30_000));
        expect(harness.calls).toHaveLength(1);

        await requestGitRemoteRefRefresh('/repo', 'origin/main', options(harness.refresh, 90_000));
        expect(harness.calls).toHaveLength(2);
    });

    test('collapses concurrent refreshes of the same branch', async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const calls: string[] = [];
        const refresh = async (_directory: string, ref: string) => {
            calls.push(ref);
            await gate;
            return { refreshed: true, ref, sha: SHA, error: null };
        };

        const first = requestGitRemoteRefRefresh('/repo', 'origin/main', options(refresh));
        const second = requestGitRemoteRefRefresh('/repo', 'origin/main', options(refresh));
        release();

        expect(await first).toEqual({ refreshed: true, sha: SHA });
        expect(await second).toEqual({ refreshed: true, sha: SHA });
        expect(calls).toHaveLength(1);
    });

    test('a failed request reports no refresh and does not throw', async () => {
        const refresh = async () => {
            throw new Error('offline');
        };
        expect(await requestGitRemoteRefRefresh('/repo', 'origin/main', options(refresh)))
            .toEqual({ refreshed: false, sha: null });
    });
});
