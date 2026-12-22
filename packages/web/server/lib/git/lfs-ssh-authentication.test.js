import { describe, expect, it, vi } from 'vitest';
import { requestSshLfsLogin, withLfsLogin } from './lfs-ssh-authentication.js';
import { createAuxiliaryTransfers } from './auxiliary-transfer.js';

describe('SSH LFS authentication', () => {
  it('authenticates over ssh remote with pialo-ssh alias and attaches scoped extraHeader secrets', async () => {
    const runGit = vi.fn(async () => ({
      code: 0,
      signal: null,
      timedOut: false,
      cancelled: false,
      stdout: JSON.stringify({
        href: 'https://lfs.example.com/owner/repo.git/info/lfs',
        header: { Authorization: 'Basic secret-token' },
      }),
      stderr: '',
    }));
    const context = { env: { PATH: '/usr/bin' }, configArgs: [], secrets: [] };
    const login = await requestSshLfsLogin(context, 'git@example.com:owner/repo.git', 'https://example.com/owner/repo.git', runGit);
    expect(login).toEqual({
      endpoint: 'https://lfs.example.com/owner/repo.git/info/lfs',
      headers: [['Authorization', 'Basic secret-token']],
    });
    expect(runGit.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      '-c', expect.stringContaining('alias.pialo-ssh='),
      'pialo-ssh', 'git@example.com', 'git-lfs-authenticate owner/repo.git download',
    ]));
    const updated = withLfsLogin(context, login);
    expect(updated.env.GIT_CONFIG_COUNT).toBe('1');
    expect(updated.env.GIT_CONFIG_KEY_0).toBe('http.https://lfs.example.com/owner/repo.git/info/lfs/objects/batch.extraHeader');
    expect(updated.secrets).toContain('Basic secret-token');
  });

  it('refuses alternate LFS endpoint headers when that endpoint is not authorized', async () => {
    const commandResult = vi.fn(async () => ({ code: 0, signal: null, timedOut: false, cancelled: false, stdout: '', stderr: '' }));
    const run = vi.fn(async () => ({
      code: 0,
      signal: null,
      timedOut: false,
      cancelled: false,
      stdout: JSON.stringify({
        href: 'https://untrusted.example.com/repo.git',
        header: { Authorization: 'Bearer nope' },
      }),
      stderr: '',
    }));
    const currentAuxiliaryAuthority = vi.fn(async () => {
      throw Object.assign(new Error('not authorized'), { code: 'GIT_AUXILIARY_AUTHORIZATION_REQUIRED' });
    });
    const auxiliaryTransport = vi.fn();
    const { fetchLfsObjects } = createAuxiliaryTransfers({
      currentAuxiliaryAuthority,
      auxiliaryTransport,
      commandResult,
      run,
      safeRevoke: async () => false,
    });
    const derived = 'https://example.com/owner/repo.git';
    await fetchLfsObjects({
      transfer: {
        authority: { endpointFingerprint: 'fp', transportMode: 'system' },
        auxiliaryPlan: { operationId: 'op1', directory: '/repo', rawEndpoint: derived, transportMode: 'system', auxiliaryKind: 'lfs', target: { operation: 'clone' } },
        context: { env: {}, configArgs: [], secrets: [], revoke: async () => {} },
      },
      hydrationPlan: { operationId: 'op1', directory: '/repo', target: { operation: 'checkout-hydration' } },
      controls: { isCancellationRequested: () => false, onCancellationRequested: () => () => {}, attachChild: () => {}, detachChild: () => {}, markTransferStarted: () => {}, hasTransferStarted: () => false, markIntegrationStarted: () => {}, markStepCompleted: () => ({}), updateTransportMetadata: () => {} },
      remoteName: 'origin',
      sshRemote: 'git@example.com:owner/repo.git',
      context: { env: {}, configArgs: [], secrets: [] },
      deadline: Date.now() + 5000,
    });
    expect(auxiliaryTransport).not.toHaveBeenCalled();
    expect(commandResult.mock.calls[0]?.[3].secrets).toEqual([]);
  });
});
