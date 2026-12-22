import fsSync from 'node:fs';
import { LFS_DISCOVERY_LIMITS } from './lfs-discovery.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fingerprintRemoteUrl } from '../shared/url-redaction.js';
import { createSshCredentialReference } from './credential-resolver.js';
import { createNetworkOperations, createTrustedDirectoriesConfig } from './network-operations.js';

const SHA = 'a'.repeat(40);
const ENDPOINT = 'https://example.com/owner/repository.git';
const temporaryDirectories = [];
const execFileAsync = promisify(execFile);
// The read of the person's own line-ending and LFS settings before a pull rebase.
const OWN_CONFIG_PATTERN = '^(core\\.(autocrlf|eol|safecrlf|attributesfile)|filter\\.lfs\\.clean|lfs\\.extension\\..*)$';

const createLocalRepository = async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-local-integration-'));
  temporaryDirectories.push(parent);
  const directory = path.join(parent, 'repository');
  const env = { ...process.env, HOME: parent, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_LFS_SKIP_SMUDGE: '1' };
  await execFileAsync('git', ['init', '-b', 'published', directory], { env });
  const git = async (...args) => (await execFileAsync('git', args, { cwd: directory, env })).stdout.trim();
  await git('config', 'user.name', 'Fixture');
  await git('config', 'user.email', 'fixture@example.invalid');
  await git('config', 'commit.gpgsign', 'false');
  await fs.writeFile(path.join(directory, 'README.md'), 'ordinary content\n');
  await git('add', '.');
  await git('commit', '-m', 'base');
  return { parent, directory, env, git };
};

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

const request = (operation = 'push', overrides = {}) => ({
  operation,
  directory: '/repository',
  repositoryId: 'repo_one',
  bindingRevision: 2,
  configRevision: 'config_one',
  remote: {
    name: 'publish',
    endpoint: { displayUrl: ENDPOINT, fingerprint: fingerprintRemoteUrl(ENDPOINT) },
  },
  sourceRef: 'refs/heads/feature',
  destinationRef: 'refs/heads/published',
  transportMode: 'managed',
  ...overrides,
});
const syncRequest = (overrides = {}) => ({
  operation: 'sync',
  directory: '/repository',
  repositoryId: 'repo_one',
  bindingRevision: 2,
  configRevision: 'config_one',
  fetch: {
    remote: {
      name: 'upstream',
      endpoint: { displayUrl: ENDPOINT, fingerprint: fingerprintRemoteUrl(ENDPOINT) },
    },
    sourceRef: 'refs/heads/main',
    destinationRef: 'refs/remotes/upstream/main',
    transportMode: 'managed',
  },
  pull: { destinationRef: 'refs/heads/published' },
  push: {
    remote: {
      name: 'origin',
      endpoint: { displayUrl: ENDPOINT, fingerprint: fingerprintRemoteUrl(ENDPOINT) },
    },
    sourceRef: 'refs/heads/published',
    destinationRef: 'refs/heads/published',
    transportMode: 'managed',
  },
  ...overrides,
});

const createSpawn = (results = [], responder) => {
  const calls = [];
  const children = [];
  const spawnImpl = vi.fn((file, args, options) => {
    const child = new EventEmitter();
    child.pid = 10_000 + children.length;
    child.exitCode = null;
    child.killed = false;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    let result = responder?.({ file, args, options, callIndex: calls.length }) ?? results.shift() ?? { code: 0 };
    if (args.includes('ls-files') && args.includes('--stage') && result.stdout) {
      const output = Buffer.from(result.stdout).toString('utf8');
      if (!/^([0-7]{6}) [0-9a-f]{40}(?:[0-9a-f]{24})? [0-3]\t/.test(output)) {
        result = {
          ...result,
          stdout: output.slice(0, -1).split('\0').map((entry) => `100644 ${SHA} 0\t${entry}\0`).join(''),
        };
      }
    }
    const close = (code = result.code ?? 0, signal = null) => {
      if (child.exitCode !== null) return;
      child.exitCode = code;
      child.emit('close', code, signal);
    };
    child.kill = vi.fn((signal = 'SIGTERM') => {
      child.killed = true;
      queueMicrotask(() => {
        child.stdout.end();
        child.stderr.end();
        close(null, signal);
      });
      return true;
    });
    child.unref = vi.fn();
    calls.push({ file, args, options, child });
    children.push(child);
    if (!result.manual) queueMicrotask(async () => {
      await result.onSpawn?.({ file, args, options, child });
      if (result.stdout) child.stdout.write(result.stdout);
      if (result.stderr) child.stderr.write(result.stderr);
      child.stdout.end();
      child.stderr.end();
      close();
    });
    return child;
  });
  return { spawnImpl, calls, children };
};

const setup = ({ mode = 'managed', transport = 'https', credentialId = 'opaque-credential', keyPath = '/keys/selected key', spawnResults, spawnResponder, env, timeoutMs, fsImpl, validateGitIdentity = async () => {}, validateManagedSshCredential, applyGitIdentity, inspectMergeState, enumerateManagedConfigKeys = vi.fn(async () => []), onCheckoutHydrated, operationStore, authorityFor, trustedDirectoriesConfig } = {}) => {
  const authority = {
    endpoint: transport === 'ssh' ? 'git@example.com:owner/repository.git' : ENDPOINT,
    endpointFingerprint: fingerprintRemoteUrl(transport === 'ssh' ? 'git@example.com:owner/repository.git' : ENDPOINT),
    transportMode: mode,
    transportRevision: 'transport_one',
  };
  if (mode === 'managed') authority.credentialId = credentialId;
  const validateGitTransportContext = vi.fn(async (input) => authorityFor?.(input, authority) ?? authority);
  const resolveRef = vi.fn(async () => SHA);
  const resolveSymbolicRef = vi.fn(async () => 'refs/heads/published');
  const credential = {
    mode: 'managed', transport: 'ssh',
    key: { privateKeyPath: keyPath, sourcePath: '/keys/source', fingerprint: `SHA256:${'a'.repeat(43)}`, cleanup: vi.fn() },
  };
  const credentialResolver = { resolve: vi.fn(async ({ mode: requestedMode }) => requestedMode === 'system' ? { mode: 'system' } : credential) };
  const spawned = createSpawn(spawnResults, (call) => {
    const response = spawnResponder?.(call);
    if (call.args.includes('rev-parse') && call.args.includes('HEAD')
      && (response === undefined || response.code === 0 && response.stdout === undefined)) {
      return { ...response, code: 0, stdout: SHA };
    }
    return response ?? (call.args.includes('^filter\\..*\\.(process|smudge|clean|required)$')
      || call.args.includes(OWN_CONFIG_PATTERN)
      || call.args.includes('HEAD:.gitmodules') || call.args.includes('ls-tree') || call.args.includes('ls-files') || call.args.includes('rev-list')
      ? { code: 0 } : undefined);
  });
  const service = createNetworkOperations({
    validateGitTransportContext,
    validateManagedSshCredential,
    resolveRef,
    resolveSymbolicRef,
    credentialResolver,
    runtimeIdentity: { id: 'runtime_one', platform: 'web' },
    idFactory: () => 'git_operation_one',
    spawnImpl: spawned.spawnImpl,
    inheritedEnv: env ?? {},
    platform: 'darwin',
    timeoutMs,
    fsImpl,
    validateGitIdentity,
    applyGitIdentity,
    inspectMergeState,
    enumerateManagedConfigKeys,
    onCheckoutHydrated,
    operationStore,
    trustedDirectoriesConfig,
  });
  return { service, authority, validateGitTransportContext, resolveRef, resolveSymbolicRef, credentialResolver, ...spawned };
};

describe('Git network operations', () => {

  it('does not transfer anonymous writes or reuse a changed endpoint', async () => {
    const operation = setup({ mode: 'anonymous' });
    const sync = syncRequest();
    sync.push.transportMode = 'anonymous';
    const deletion = request('delete-remote-branch', { transportMode: 'anonymous' });
    delete deletion.sourceRef;
    for (const input of [request('push', { transportMode: 'anonymous' }), deletion, sync]) {
      await expect(operation.service.plan(input)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
    expect(operation.calls).toHaveLength(0);
    const plan = await operation.service.plan(request('fetch', { transportMode: 'anonymous' }));
    operation.authority.endpoint = 'https://example.com/changed.git';
    expect(await operation.service.execute(plan.operationId)).toMatchObject({ state: 'conflicted', error: { code: 'REMOTE_CHANGED' } });
    expect(operation.calls).toHaveLength(0);
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
  });

  it('reports a grant whose account needs attention as authentication required', async () => {
    let attention = false;
    const operation = setup({
      authorityFor: () => {
        if (!attention) return undefined;
        throw Object.assign(new Error('Git transport remote binding needs attention'), {
          code: 'SOURCE_CONTROL_BINDING_STALE', reason: 'needs-attention', status: 409,
        });
      },
    });
    const plan = await operation.service.plan(request('fetch'));
    attention = true;
    expect(await operation.service.execute(plan.operationId)).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
    expect(operation.calls).toHaveLength(0);
  });












  const remoteFetchRequest = () => {
    const input = request('fetch');
    delete input.sourceRef;
    delete input.destinationRef;
    return { ...input, fetchScope: 'remote' };
  };

  it.each(['managed', 'system', 'anonymous'])('remote Fetch resolves configured heads on the selected remote using %s transport', async (mode) => {
    const operation = setup({ mode, spawnResponder: ({ args }) => args[0] === 'config'
      ? { code: 0, stdout: '+refs/heads/*:refs/remotes/publish/*\0' } : { code: 0 } });
    expect(operation.calls).toHaveLength(0);
    const planned = await operation.service.plan({ ...remoteFetchRequest(), transportMode: mode });
    expect(operation.calls.every((call) => call.args[0] === 'config')).toBe(true);
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
    const [result, duplicate] = await Promise.all([
      operation.service.execute(planned.operationId), operation.service.execute(planned.operationId),
    ]);
    expect(result.state).toBe('succeeded');
    expect(duplicate).toEqual(result);
    const transfers = operation.calls.filter((call) => call.args.includes('fetch'));
    expect(transfers).toHaveLength(1);
    expect(transfers[0].args.slice(transfers[0].args.indexOf('fetch'))).toEqual([
      'fetch', '--atomic', '--no-tags', '--no-prune', '--no-prune-tags', '--no-recurse-submodules', '--refmap=',
      '--', ENDPOINT, '+refs/heads/*:refs/remotes/publish/*',
    ]);
    expect(operation.resolveRef).not.toHaveBeenCalled();
    expect(operation.resolveSymbolicRef).not.toHaveBeenCalled();
  });

  it.each([1, 2])('remote Fetch rejects mapping drift at execution validation %s before transfer', async (changeAt) => {
    let reads = 0;
    const operation = setup({ mode: 'system', spawnResponder: () => ({ code: 0, stdout: reads++ >= changeAt
      ? 'refs/heads/*:refs/remotes/publish/*\0' : '+refs/heads/*:refs/remotes/publish/*\0' }) });
    const planned = await operation.service.plan({ ...remoteFetchRequest(), transportMode: 'system' });
    const result = await operation.service.execute(planned.operationId);
    expect(result).toMatchObject({ state: 'conflicted', error: { code: 'STALE_CONFIG' } });
    expect(operation.calls.every((call) => call.args[0] === 'config')).toBe(true);
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
  });

  it.each([
    { code: 1 }, { code: 128, stderr: 'private config contents' },
    { code: 0, stdout: '+refs/*:refs/*\0' },
    { code: 0, stdout: 'x'.repeat(8193) },
  ])('remote Fetch rejects unavailable or unsupported configuration without a transfer', async (response) => {
    const operation = setup({ spawnResponder: () => response });
    await expect(operation.service.plan(remoteFetchRequest())).rejects.toBeInstanceOf(Error);
    expect(operation.calls).toHaveLength(1);
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
  });

  it('remote Fetch cancellation before execute starts no transfer', async () => {
    const operation = setup({ spawnResponder: () => ({ code: 0, stdout: '+refs/heads/*:refs/remotes/publish/*\0' }) });
    const planned = await operation.service.plan(remoteFetchRequest());
    expect((await operation.service.cancel(planned.operationId)).state).toBe('cancelled');
    await expect(operation.service.execute(planned.operationId)).rejects.toThrow('Git network operation cannot start');
    expect(operation.calls).toHaveLength(1);
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
  });





















  it('leads a refused push\'s error with the remote\'s rejection, without its progress output', async () => {
    const stderr = [
      'remote: Processing changes: refs: 1',
      'remote: Processing changes: refs: 1, done',
      'remote: ERROR: commit 1a2b3c4: missing Change-Id in message footer',
      'remote:',
      'remote: Hint: to automatically insert a Change-Id, install the hook:',
      'To https://example.com/owner/repository.git',
      ' ! [remote rejected] abc -> refs/for/main (commit 1a2b3c4: missing Change-Id in message footer)',
      'error: failed to push some refs to \'https://example.com/owner/repository.git\'',
    ].join('\n');
    const setupValue = setup({ spawnResponder: ({ args }) => (args.includes('push') ? { code: 1, stderr } : undefined) });
    const plan = await setupValue.service.plan(request());
    const result = await setupValue.service.execute(plan.operationId);
    expect(result.state).toBe('failed');
    expect(result.error.message.split('\n')).toEqual([
      '! [remote rejected] abc -> refs/for/main (commit 1a2b3c4: missing Change-Id in message footer)',
      'remote: ERROR: commit 1a2b3c4: missing Change-Id in message footer',
    ]);
  });

  it('configures the exact local upstream only after a successful push', async () => {
    const setupValue = setup();
    const plan = await setupValue.service.plan(request('push', { configureUpstream: true }));

    const result = await setupValue.service.execute(plan.operationId);

    expect(result.state).toBe('succeeded');
    expect(result.completedSteps).toEqual(['validated', 'authenticated', 'transferred', 'updated-local-repository']);
    expect(setupValue.calls.filter((call) => !call.args.includes('rev-list')).map((call) => call.args.slice(-3))).toEqual([
      ['--', ENDPOINT, `${SHA}:refs/heads/published`],
      ['update-ref', 'refs/remotes/publish/published', SHA],
      ['config', 'branch.feature.remote', 'publish'],
      ['config', 'branch.feature.merge', 'refs/heads/published'],
    ]);
  });

  it('reports partial when upstream configuration fails after a successful push', async () => {
    const setupValue = setup({ spawnResults: [{ code: 0 }, { code: 0 }, { code: 1 }] });
    const plan = await setupValue.service.plan(request('push', { configureUpstream: true }));

    const result = await setupValue.service.execute(plan.operationId);

    expect(result.state).toBe('partial');
    expect(result.completedSteps).toContain('transferred');
    expect(result.error).toEqual({
      code: 'TRANSPORT_FAILED',
      message: 'Push succeeded, but local upstream configuration failed',
    });
    expect(setupValue.calls).toHaveLength(3);
  });

  it('deletes one exact remote branch through the push transport', async () => {
    const setupValue = setup();
    const input = request();
    delete input.sourceRef;
    input.operation = 'delete-remote-branch';
    const plan = await setupValue.service.plan(input);

    const result = await setupValue.service.execute(plan.operationId);

    expect(result.state).toBe('succeeded');
    expect(setupValue.calls).toHaveLength(3);
    expect(setupValue.calls[0].args.slice(-5)).toEqual(['ls-remote', '--symref', '--', ENDPOINT, 'HEAD']);
    expect(setupValue.calls[1].args.slice(-4)).toEqual([
      'push', '--', ENDPOINT, ':refs/heads/published',
    ]);
    expect(setupValue.calls[2].args.slice(-3)).toEqual(['update-ref', '-d', 'refs/remotes/publish/published']);
  });


  it('refuses to delete the branch the remote names as its default', async () => {
    const setupValue = setup({
      spawnResponder: (call) => (call.args.includes('ls-remote')
        ? { code: 0, stdout: `ref: refs/heads/published\tHEAD\n${SHA}\tHEAD\n` }
        : undefined),
    });
    const input = request();
    delete input.sourceRef;
    input.operation = 'delete-remote-branch';
    const plan = await setupValue.service.plan(input);

    const result = await setupValue.service.execute(plan.operationId);

    expect(result.state).toBe('failed');
    expect(result.error).toEqual({ code: 'INVALID_REQUEST', message: "The remote's default branch can't be deleted" });
    expect(setupValue.calls.some((call) => call.args.includes('push'))).toBe(false);
  });


  it('adds only the requested force lease and preserves system transport configuration as unverified', async () => {
    const managed = setup();
    const plan = await managed.service.plan(request('push', { forceWithLease: { expectedRemoteSha: 'b'.repeat(40) } }));
    await managed.service.execute(plan.operationId);
    expect(managed.calls.find((call) => call.args.includes('push')).args).toContain(`--force-with-lease=refs/heads/published:${'b'.repeat(40)}`);

    const inherited = {
      GIT_ASKPASS: 'user-helper',
      GIT_SSH_COMMAND: 'user-wrapper',
      SSH_AUTH_SOCK: '/agent',
      HTTPS_PROXY: 'http://user-proxy.example',
      GIT_TRACE_CURL: '/tmp/user-git-trace',
      CURL_CA_BUNDLE: '/tmp/user-ca.pem',
      GIT_SSL_CERT: '/tmp/user-client-cert.pem',
    };
    const system = setup({ mode: 'system', env: inherited });
    const systemPlan = await system.service.plan(request('fetch', { transportMode: 'system' }));
    await system.service.execute(systemPlan.operationId);
    expect(systemPlan.transport).toEqual({ mode: 'system', verification: { status: 'unverified', reason: 'system-credentials' } });
    expect(system.calls[0].options.env).toEqual(inherited);
    expect(system.calls[0].args).toEqual(['fetch', '--no-tags', '--', ENDPOINT, 'refs/heads/feature:refs/heads/published']);
  });

  it('pins managed SSH to one verified key without config or agent fallback', async () => {
    const setupValue = setup({ transport: 'ssh', env: { SSH_AUTH_SOCK: '/agent', HOME: '/home/user' } });
    const input = request('fetch', {
      remote: {
        name: 'publish',
        endpoint: { displayUrl: 'git@example.com:owner/repository.git', fingerprint: setupValue.authority.endpointFingerprint },
      },
    });
    const plan = await setupValue.service.plan(input);
    await setupValue.service.execute(plan.operationId);
    expect(setupValue.calls[0].options.env).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      PIALO_GIT_SSH_KEY: '/keys/selected key',
      GIT_SSH_VARIANT: 'ssh',
    });
    expect(setupValue.calls[0].options.env.GIT_SSH_COMMAND).not.toContain('/keys/selected key');
    expect(setupValue.calls[0].options.env).not.toHaveProperty('SSH_AUTH_SOCK');
  });

  it('keeps SSH key path shell metacharacters out of the command string', async () => {
    const keyPath = "/keys/space $() `tick` ' quote";
    const setupValue = setup({ transport: 'ssh', keyPath });
    const plan = await setupValue.service.plan(request('fetch', {
      remote: {
        name: 'publish',
        endpoint: { displayUrl: 'git@example.com:owner/repository.git', fingerprint: setupValue.authority.endpointFingerprint },
      },
    }));
    await setupValue.service.execute(plan.operationId);

    expect(setupValue.calls[0].options.env.PIALO_GIT_SSH_KEY).toBe(keyPath);
    expect(setupValue.calls[0].options.env.GIT_SSH_COMMAND).not.toContain(keyPath);
    expect(setupValue.calls[0].options.shell).toBe(false);
  });

  it('forwards only the resolved SSH passphrase and redacts it from failed transfers', async () => {
    const passphrase = 'ssh-passphrase-canary';
    const setupValue = setup({ transport: 'ssh', env: { PIALO_GIT_SSH_PASSPHRASE: 'ambient-secret',
      PIALO_GIT_SSH_EXECUTABLE: '/ambient/ssh',
      SSH_ASKPASS: '/ambient/helper' }, spawnResults: [{ code: 1, stderr: `Permission denied ${passphrase}` }] });
    const cleanup = vi.fn(async () => true);
    const askpassEnv = { SSH_ASKPASS: '/owned/helper', SSH_ASKPASS_REQUIRE: 'force', DISPLAY: ':0',
      PIALO_GIT_SSH_PASSPHRASE: passphrase };
    setupValue.credentialResolver.resolve.mockResolvedValue({ mode: 'managed', transport: 'ssh', key: {
      privateKeyPath: '/owned/key', sourcePath: '/original/key', fingerprint: `SHA256:${'a'.repeat(43)}`,
      askpassEnv, cleanup,
    } });
    const plan = await setupValue.service.plan(request('fetch', { remote: { name: 'publish',
      endpoint: { displayUrl: 'git@example.com:owner/repository.git', fingerprint: setupValue.authority.endpointFingerprint } } }));
    const result = await setupValue.service.execute(plan.operationId);
    expect(setupValue.calls[0].options.env).toMatchObject(askpassEnv);
    expect(setupValue.calls[0].options.env).not.toHaveProperty('PIALO_GIT_SSH_EXECUTABLE');
    expect(JSON.stringify(setupValue.calls[0].args)).not.toContain(passphrase);
    expect(result.state).toBe('failed');
    expect(JSON.stringify(result)).not.toContain(passphrase);
    expect(cleanup).toHaveBeenCalled();
  });

  it('rejects config, remote, or source changes before spawning', async () => {
    const setupValue = setup();
    const plan = await setupValue.service.plan(request());
    setupValue.validateGitTransportContext.mockResolvedValueOnce({ ...setupValue.authority, endpoint: 'https://example.com/changed.git' });
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'conflicted', error: { code: 'REMOTE_CHANGED' } });
    expect(setupValue.calls).toHaveLength(0);

    const source = setup();
    const sourcePlan = await source.service.plan(request());
    source.resolveRef.mockResolvedValueOnce('b'.repeat(40));
    await expect(source.service.execute(sourcePlan.operationId)).resolves.toMatchObject({ state: 'conflicted', error: { code: 'STALE_CONFIG' } });
    expect(source.calls).toHaveLength(0);
  });













  it('inspects already-present nested checkouts without network activity', async () => {
    const childDirectory = '/repository/vendor/alpha';
    const rootManifest = 'submodule.alpha.path\nvendor/alpha\0submodule.alpha.url\n../alpha.git\0';
    const childManifest = 'submodule.nested.path\nnested\0submodule.nested.url\n../nested.git\0';
    const directoryStats = { isDirectory: () => true, isSymbolicLink: () => false };
    const setupValue = setup({
      fsImpl: { ...fs, lstat: vi.fn(async (target) => ['/repository/vendor', childDirectory, `${childDirectory}/.git`].includes(target)
        ? directoryStats
        : fs.lstat(target)) },
      spawnResponder: ({ args, options }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) {
          return { code: 0, stdout: options.cwd === childDirectory ? 'b'.repeat(40) : SHA };
        }
        if (command.includes('config --blob HEAD:.gitmodules')) {
          return { code: 0, stdout: options.cwd === childDirectory ? childManifest : rootManifest };
        }
        if (command.includes('ls-tree -rz')) return { code: 0, stdout: options.cwd === childDirectory
          ? `160000 commit ${'c'.repeat(40)}\tnested\0`
          : `160000 commit ${'b'.repeat(40)}\tvendor/alpha\0` };
        if (command.includes('ls-files -z')) return { code: 0 };
        return { code: 1 };
      },
    });

    const result = await setupValue.service.inspectCheckoutHydration({
      directory: '/repository', parentEndpoint: ENDPOINT, parentRemoteName: 'publish',
    });

    expect(result).toEqual({
      headSha: SHA,
      requirements: [
        { kind: 'submodule', path: 'vendor/alpha/nested', endpoint: {
          displayUrl: 'https://example.com/owner/nested.git',
          fingerprint: fingerprintRemoteUrl('https://example.com/owner/nested.git'),
        } },
      ],
    });
    expect(setupValue.calls.some((call) => call.args.includes('clone') || call.args.includes('fetch'))).toBe(false);
    expect(setupValue.credentialResolver.resolve).not.toHaveBeenCalled();
  });



  it('checks local content before requiring a parent fetch authority', async () => {
    const setupValue = setup();
    const result = await setupValue.service.hydrateCheckout({
      directory: '/repository',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    });
    expect(result).toMatchObject({ status: 'not-needed' });
    expect(setupValue.validateGitTransportContext).not.toHaveBeenCalled();
    expect(setupValue.calls).toHaveLength(13);
    expect(setupValue.credentialResolver.resolve).not.toHaveBeenCalled();
  });

  it('does not require LFS after its only pointer is staged for deletion', async () => {
    const { directory, env, git } = await createLocalRepository();
    await fs.writeFile(path.join(directory, '.gitattributes'), '*.bin filter=lfs\n');
    await fs.writeFile(path.join(directory, 'asset.bin'), `version https://git-lfs.github.com/spec/v1\noid sha256:${'d'.repeat(64)}\nsize 12\n`);
    await git('add', '.gitattributes', 'asset.bin');
    await git('commit', '-m', 'LFS pointer');
    await git('rm', '--cached', 'asset.bin');
    const operations = createNetworkOperations({
      validateGitTransportContext: async () => { throw new Error('No LFS source should be required'); },
      credentialResolver: { resolve: async () => { throw new Error('No LFS credential should be resolved'); } },
      inheritedEnv: env,
      runtimeIdentity: { id: 'fixture', platform: 'web' },
    });

    await expect(operations.hydrateCheckout({
      directory,
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    })).resolves.toEqual({ status: 'not-needed', submodules: [], lfs: [{ path: '.', status: 'not-needed' }] });
  });

  it('does not scan unmerged index entries as checkout files', async () => {
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) return { code: 0, stdout: SHA };
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('ls-files -z')) return { code: 0, stdout: `100644 ${SHA} 2\tasset.bin\0` };
        if (command.includes('check-attr')) throw new Error('Unmerged index entry must not reach LFS discovery');
        return { code: 1 };
      },
    });

    await expect(setupValue.service.hydrateCheckout({
      directory: '/repository',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    })).resolves.toEqual({ status: 'not-needed', submodules: [], lfs: [{ path: '.', status: 'not-needed' }] });
  });

  it('does not scan a staged submodule that is absent from the committed manifest', async () => {
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) return { code: 0, stdout: SHA };
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('ls-files -z')) return { code: 0, stdout: `160000 ${SHA} 0\tvendor/new-child\0` };
        if (command.includes('check-attr')) throw new Error('Staged gitlink must not reach LFS discovery');
        return { code: 1 };
      },
    });

    await expect(setupValue.service.hydrateCheckout({
      directory: '/repository',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    })).resolves.toEqual({ status: 'not-needed', submodules: [], lfs: [{ path: '.', status: 'not-needed' }] });
  });

  const invalidIndexListings = [
    `100600 ${SHA} 0\tasset.bin\0`,
    [`100644 ${SHA} 0\tasset.bin`, `100644 ${SHA} 0\tasset.bin`].map((record) => `${record}\0`).join(''),
  ];
  it.each(invalidIndexListings)('rejects invalid stage-zero index output', async (listing) => {
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) return { code: 0, stdout: SHA };
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('ls-files -z')) return { code: 0, stdout: listing };
        return { code: 1 };
      },
    });

    await expect(setupValue.service.hydrateCheckout({
      directory: '/repository',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    })).resolves.toMatchObject({
      status: 'invalid',
      lfs: [{ path: '.', status: 'invalid', error: { code: 'INVALID_REQUEST' } }],
    });
  });

  const malformedListings = [
    ['a tracked-file listing that is not UTF-8', 'ls-files -z', Buffer.concat([Buffer.from(`100644 ${SHA} 0\tasset-`), Buffer.from([0xff]), Buffer.from('.bin\0')])],
    ['an incomplete tracked-file listing', 'ls-files -z', `100644 ${SHA} 0\tasset.bin`],
    ['a tree listing that is not UTF-8', 'ls-tree -rz', Buffer.concat([Buffer.from(`100644 blob ${SHA}\tasset-`), Buffer.from([0xff]), Buffer.from('.bin\0')])],
    ['an incomplete tree listing', 'ls-tree -rz', `100644 blob ${SHA}\tasset.bin`],
  ];

  it('does not treat a submodule matched by an LFS attribute as an LFS file', async () => {
    const submodulePath = 'vendor/child';
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) return { code: 0, stdout: SHA };
        if (command.includes('config --blob HEAD:.gitmodules')) {
          return { code: 0, stdout: `submodule.child.path\n${submodulePath}\0submodule.child.url\n../child.git\0` };
        }
        if (command.includes('ls-tree -rz')) return { code: 0, stdout: `160000 commit ${SHA}\t${submodulePath}\0` };
        if (command.includes('ls-files -z')) return { code: 0, stdout: `${submodulePath}\0` };
        if (command.includes('check-attr')) throw new Error('Gitlink must not reach LFS attribute discovery');
        return { code: 1 };
      },
    });
    const result = await setupValue.service.hydrateCheckout({
      directory: '/repository',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    });

    expect(result).toMatchObject({
      status: 'authorization-required',
      submodules: [{ path: submodulePath, status: 'authorization-required' }],
      lfs: [{ path: '.', status: 'not-needed' }],
    });
    expect(setupValue.calls.some((call) => call.args.includes('check-attr'))).toBe(false);
  });

  it.each(['ordinary', 'lfs', 'submodule'])('creates a bound local HEAD worktree with truthful $0 hydration', async (kind) => {
    const { createWorktree, getWorktreeBootstrapStatus } = await import('./service.js');
    const { parent, directory, env, git } = await createLocalRepository();
    if (kind === 'lfs') {
      await fs.writeFile(path.join(directory, 'asset.bin'), `version https://git-lfs.github.com/spec/v1\noid sha256:${'d'.repeat(64)}\nsize 12\n`);
      await git('add', 'asset.bin');
      await git('commit', '-m', 'LFS pointer without attributes');
    } else if (kind === 'submodule') {
      await fs.writeFile(path.join(directory, '.gitmodules'), '[submodule "child"]\npath = vendor/child\nurl = ../child.git\n');
      await git('add', '.gitmodules');
      await git('update-index', '--add', '--cacheinfo', `160000,${await git('rev-parse', 'HEAD')},vendor/child`);
      await git('commit', '-m', 'submodule');
    }
    const validateGitTransportContext = vi.fn(async () => { throw new Error('Must not infer a parent source from a binding'); });
    const credentialResolver = { resolve: vi.fn(async () => { throw new Error('No transfer authorized'); }) };
    const calls = [];
    const operations = createNetworkOperations({
      validateGitTransportContext, credentialResolver, inheritedEnv: env,
      runtimeIdentity: { id: 'fixture', platform: 'web' },
      spawnImpl: (binary, args, options) => {
        calls.push(args);
        expect(options.env.GIT_ALLOW_PROTOCOL).toBe('');
        expect(options.env.GIT_NO_LAZY_FETCH).toBe('1');
        return spawn(binary, args, options);
      },
    });
    vi.stubEnv('XDG_DATA_HOME', parent);
    const started = performance.now();
    try {
      const created = await createWorktree(directory, {
        mode: 'new', branchName: `local-${kind}`, worktreeName: `local-${kind}`, startRef: 'HEAD',
        returnAfterDirectoryCreated: true,
      }, {
        hydrateCheckout: (input) => operations.hydrateCheckout({
          ...input, repositoryAuthority: { repositoryId: 'bound-local', bindingRevision: 1, configRevision: 'local' },
        }),
      });
      await expect.poll(async () => (await getWorktreeBootstrapStatus(created.path)).status, { timeout: 10_000 })
        .toBe(kind === 'ordinary' ? 'ready' : 'failed');
      const result = await getWorktreeBootstrapStatus(created.path);
      if (kind === 'ordinary') {
        expect(result.phase).toBe('setup-ready');
        expect(await fs.readFile(path.join(created.path, 'README.md'), 'utf8')).toBe('ordinary content\n');
      } else {
        expect(result).toMatchObject({ status: 'failed', phase: 'directory-created', errorCode: 'AUTHENTICATION_REQUIRED' });
        const entries = kind === 'lfs' ? result.hydration.lfs : result.hydration.submodules;
        expect(entries).toEqual([expect.objectContaining({
          path: kind === 'lfs' ? '.' : 'vendor/child', status: 'authorization-required',
          error: { code: 'AUTHENTICATION_REQUIRED', message: expect.stringContaining('exact parent fetch source') },
        })]);
      }
      expect(validateGitTransportContext).not.toHaveBeenCalled();
      expect(credentialResolver.resolve).not.toHaveBeenCalled();
      expect(calls.some((args) => args.includes('fetch') || args.includes('clone') || args.includes('lfs'))).toBe(false);
      console.info(JSON.stringify({ scenario: 'local-worktree-hydration', kind, commands: calls.length,
        elapsedMs: Math.round(performance.now() - started), state: result.status, transfers: 0 }));
    } finally {
      vi.unstubAllEnvs();
    }
  }, 20_000);

  it.each([
    ['nothing new on either side', false, 'skipped'],
    ['only incoming commits', true, 'succeeded'],
  ])('skips the push when the fetched branch already holds the result: %s', async (_label, incoming, pullStatus) => {
    const { directory, env, git } = await createLocalRepository();
    let remoteHead = await git('rev-parse', 'HEAD');
    if (incoming) {
      await git('checkout', '-b', 'incoming');
      await fs.writeFile(path.join(directory, 'incoming.txt'), 'incoming\n');
      await git('add', '.');
      await git('commit', '-m', 'incoming');
      remoteHead = await git('rev-parse', 'HEAD');
      await git('checkout', 'published');
    }
    const calls = [];
    const operations = createNetworkOperations({
      validateGitTransportContext: async () => ({ endpoint: ENDPOINT, endpointFingerprint: fingerprintRemoteUrl(ENDPOINT),
        transportMode: 'system', transportRevision: 'one' }),
      credentialResolver: { resolve: async () => { throw new Error('system transport needs no credential'); } },
      inheritedEnv: env,
      runtimeIdentity: { id: 'fixture', platform: 'web' },
      spawnImpl: (binary, args, options) => {
        calls.push(args);
        // The fetch writes what the remote holds; nothing else leaves the machine.
        const transfer = args.indexOf('fetch');
        if (transfer >= 0) return spawn(binary, [...args.slice(0, transfer), 'update-ref', args.at(-1).split(':')[1], remoteHead], options);
        return spawn(binary, args, options);
      },
    });
    const remote = { name: 'origin', endpoint: { displayUrl: ENDPOINT, fingerprint: fingerprintRemoteUrl(ENDPOINT) } };
    const plan = await operations.plan(syncRequest({
      directory,
      fetch: { remote, sourceRef: 'refs/heads/published', destinationRef: 'refs/remotes/origin/published', transportMode: 'system' },
      push: { remote, sourceRef: 'refs/heads/published', destinationRef: 'refs/heads/published', transportMode: 'system' },
    }));
    const result = await operations.execute(plan.operationId);

    expect(result, JSON.stringify(result)).toMatchObject({ state: 'succeeded', stepResults: [
      { step: 'fetch', status: 'succeeded' }, { step: 'pull', status: pullStatus }, { step: 'push', status: 'skipped' },
    ] });
    expect(await git('rev-parse', 'HEAD')).toBe(remoteHead);
    expect(calls.some((args) => args.includes('push'))).toBe(false);
  });

  it.each(['smudge', 'process'])('prevents managed sync %s filters and hooks from contacting a network listener', async (filter) => {
    const { parent, directory, env, git } = await createLocalRepository();
    await git('checkout', '-b', 'incoming');
    await fs.writeFile(path.join(directory, '.gitattributes'), '*.bin filter=custom\n');
    await fs.writeFile(path.join(directory, 'asset.bin'), 'incoming content\n');
    await git('add', '.');
    await git('commit', '-m', 'incoming');
    const incomingSha = await git('rev-parse', 'HEAD');
    await git('checkout', 'published');
    await fs.writeFile(path.join(directory, 'local.txt'), 'keep local commit\n');
    await git('add', '.');
    await git('commit', '-m', 'local');
    const oldHead = await git('rev-parse', 'HEAD');
    const requests = [];
    const server = http.createServer((req, res) => { requests.push(req.url); res.end('ok'); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const executable = path.join(parent, 'network-filter.cjs');
    const marker = path.join(parent, 'executed');
    await fs.writeFile(executable, `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'executed'); require('node:http').get('http://127.0.0.1:${server.address().port}/attempt', r => r.resume());\n`);
    const command = `${JSON.stringify(process.execPath)} ${JSON.stringify(executable)}`;
    const include = path.join(parent, 'filters.config');
    await fs.writeFile(include, `[filter "custom"]\n${filter} = ${JSON.stringify(command)}\nclean = ${JSON.stringify(command)}\nrequired = true\n`);
    await git('config', 'include.path', include);
    await git('config', 'submodule.recurse', 'true');
    for (const hook of ['post-merge', 'pre-merge-commit', 'reference-transaction']) {
      await fs.writeFile(path.join(directory, '.git', 'hooks', hook), `#!/bin/sh\n${command}\n`, { mode: 0o700 });
    }
    const calls = [];
    const operations = createNetworkOperations({
      validateGitTransportContext: async () => ({ endpoint: ENDPOINT, endpointFingerprint: fingerprintRemoteUrl(ENDPOINT),
        transportMode: 'managed', transportRevision: 'one', credentialId: 'selected' }),
      credentialResolver: { resolve: async () => ({ mode: 'managed', transport: 'ssh',
        key: { privateKeyPath: '/keys/sync', sourcePath: '/keys/source', fingerprint: `SHA256:${'a'.repeat(43)}`, cleanup: vi.fn() } }) },
      inheritedEnv: { ...env, GIT_ASKPASS: executable, SSH_AUTH_SOCK: '/ambient-agent' },
      runtimeIdentity: { id: 'fixture', platform: 'web' },
      spawnImpl: (binary, args, options) => {
        calls.push({ args, options });
        // Transfers use locally seeded objects; integration and discovery run real Git unchanged.
        const transfer = args.findIndex((arg) => arg === 'fetch' || arg === 'push');
        if (transfer >= 0) {
          const replacement = args[transfer] === 'fetch'
            ? ['update-ref', args.at(-1).split(':')[1], incomingSha] : ['rev-parse', 'HEAD'];
          return spawn(binary, [...args.slice(0, transfer), ...replacement], options);
        }
        return spawn(binary, args, options);
      },
    });
    try {
      const plan = await operations.plan(syncRequest({ directory }));
      const started = performance.now();
      const result = await operations.execute(plan.operationId);
      expect(result, JSON.stringify(result)).toMatchObject({ state: 'succeeded', stepResults: [
        { step: 'fetch', status: 'succeeded' }, { step: 'pull', status: 'succeeded' }, { step: 'push', status: 'succeeded' },
      ] });
      // Local work is replayed on the incoming commit: linear history, no merge commit.
      await git('merge-base', '--is-ancestor', incomingSha, 'HEAD');
      expect(await git('rev-list', '--merges', `${oldHead}..HEAD`)).toBe('');
      expect(await fs.readFile(path.join(directory, 'asset.bin'), 'utf8')).toBe('incoming content\n');
      const merge = calls.find((call) => call.args.includes('rebase'));
      expect(merge.options.env).toMatchObject({ GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' });
      expect(merge.options.env.GIT_ASKPASS).toBeUndefined();
      expect(merge.options.env.SSH_AUTH_SOCK).toBeUndefined();
      expect(merge.args).toEqual(expect.arrayContaining([`filter.custom.${filter}=`, 'filter.custom.clean=', 'filter.custom.required=false', 'submodule.recurse=false']));
      expect(calls.find((call) => call.args.includes('push')).args.at(-1)).toBe(`${await git('rev-parse', 'HEAD')}:refs/heads/published`);
      expect(requests).toEqual([]);
      await expect(fs.stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
      console.info(JSON.stringify({ scenario: 'managed-sync-local-boundary', filter, commands: calls.length,
        elapsedMs: Math.round(performance.now() - started), unauthorizedRequests: requests.length }));
      // Prove the configured executable can reach the listener when invoked without the boundary.
      await execFileAsync(process.execPath, [executable]);
      expect(requests).toEqual(['/attempt']);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }, 20_000);

  it('preserves timeout separately from cancellation in hydration results', async () => {
    const setupValue = setup({ timeoutMs: 0 });
    const result = await setupValue.service.hydrateCheckout({
      directory: '/repository', parentRemoteName: 'publish',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    });
    expect(result).toMatchObject({
      status: 'cancelled',
      lfs: [{ status: 'cancelled', error: { code: 'TIMEOUT' } }],
    });
  });

  // Past the old 256-record ceiling too: a repository of thousands of LFS
  // files reaches the same client check instead of a discovery failure.
  it.each([1, 3_000])('returns the stable missing git-lfs result for %i LFS files without starting an LFS transfer', async (count) => {
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'d'.repeat(64)}\nsize 12\n`;
    const files = Array.from({ length: count }, (_, index) => `assets/asset-${index}.bin`);
    const lfsUrl = `${ENDPOINT}/info/lfs`;
    const batch = (child, separator) => child.stdin.read().toString().slice(0, -1).split(separator);
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) return { code: 0, stdout: SHA };
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('ls-files -z')) return { code: 0, stdout: `${files.join('\0')}\0` };
        if (command.includes('check-attr')) return { onSpawn: ({ child }) => {
          child.stdout.write(batch(child, '\0').map((file) => `${file}\0filter\0lfs\0`).join(''));
        } };
        if (command.includes('cat-file --batch-check')) return { onSpawn: ({ child }) => {
          child.stdout.write(batch(child, '\n').map(() => `${SHA} blob ${Buffer.byteLength(pointer)}\n`).join(''));
        } };
        if (command.includes('cat-file --batch')) return { onSpawn: ({ child }) => {
          child.stdout.write(batch(child, '\n').map(() => `${SHA} blob ${Buffer.byteLength(pointer)}\n${pointer}\n`).join(''));
        } };
        if (command.includes('HEAD:.lfsconfig')) return { code: 1 };
        if (command.includes('config --includes')) return { code: 0, stdout: 'filter.lfs.clean\ngit-lfs clean -- %f\0' };
        if (command.includes('lfs version')) return { code: 1, stderr: 'git-lfs is not installed at /private/bin' };
        return { code: 0 };
      },
    });

    const result = await setupValue.service.hydrateCheckout({
      directory: '/repository', parentRemoteName: 'publish',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    });

    expect(result).toEqual({
      status: 'client-missing',
      submodules: [],
      lfs: [{
        path: '.', status: 'client-missing',
        endpoint: { displayUrl: lfsUrl, fingerprint: fingerprintRemoteUrl(lfsUrl) },
        error: { code: 'GIT_LFS_CLIENT_MISSING', message: 'Install Git LFS on the server if needed, then run git lfs install and retry.' },
      }],
    });
    expect(setupValue.calls.some((call) => call.args.includes('fetch') && call.args.includes('lfs'))).toBe(false);
    expect(JSON.stringify(result)).not.toContain('/private/bin');
  });

  it('streams a tracked-file listing beyond the former discovery limit', async () => {
    const pathLength = 100_000;
    const files = Array.from({ length: 170 }, (_, index) => `assets/${String(index).padStart(3, '0')}-${'a'.repeat(pathLength - 11)}`);
    const listing = Buffer.from(files.map((file) => `100644 ${SHA} 0\t${file}\0`).join(''));
    expect(listing.length).toBeGreaterThan(LFS_DISCOVERY_LIMITS.maxFilesBytes);
    const batch = (child, separator) => child.stdin.read().toString().slice(0, -1).split(separator);
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('rev-parse --verify HEAD')) return { code: 0, stdout: SHA };
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-files -z')) return { onSpawn: ({ child }) => {
          for (let offset = 0; offset < listing.length; offset += 64 * 1024) {
            child.stdout.write(listing.subarray(offset, offset + 64 * 1024));
          }
        } };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('check-attr')) return { onSpawn: ({ child }) => {
          child.stdout.write(batch(child, '\0').map((file) => `${file}\0filter\0unspecified\0`).join(''));
        } };
        if (command.includes('cat-file --batch-check')) return { onSpawn: ({ child }) => {
          child.stdout.write(batch(child, '\n').map(() => `${SHA} blob 8\n`).join(''));
        } };
        if (command.includes('cat-file --batch')) return { onSpawn: ({ child }) => {
          child.stdout.write(batch(child, '\n').map(() => `${SHA} blob 8\nordinary\n`).join(''));
        } };
        return { code: 1 };
      },
    });
    const result = await setupValue.service.hydrateCheckout({
      directory: '/repository', parentRemoteName: 'publish',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    });

    expect(result).toEqual({ status: 'not-needed', submodules: [], lfs: [{ path: '.', status: 'not-needed' }] });
    const filesPerBatch = Math.floor(LFS_DISCOVERY_LIMITS.maxBatchBytes / (pathLength + 32));
    expect(setupValue.calls.filter((call) => call.args.includes('check-attr')))
      .toHaveLength(3 * Math.ceil(files.length / filesPerBatch));
  }, 30_000);

  it('rejects an incomplete attribute response instead of reporting not-needed', async () => {
    const files = Array.from({ length: 257 }, (_, index) => `asset-${index}.bin`);
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('ls-files -z')) return { code: 0, stdout: `${files.join('\0')}\0` };
        if (command.includes('check-attr')) {
          return { code: 0, stdout: files.map((file) => `${file}\0filter\0unspecified\0`).join('') };
        }
        if (command.includes('show HEAD:')) return { code: 0, stdout: 'ordinary content' };
        if (command.includes('HEAD:.lfsconfig') || command.includes('config --includes')) return { code: 1 };
        if (command.includes('lfs version')) return { code: 1 };
        return { code: 0 };
      },
    });

    const result = await setupValue.service.hydrateCheckout({
      directory: '/repository', parentRemoteName: 'publish',
      repositoryAuthority: { repositoryId: 'repo_one', bindingRevision: 2, configRevision: 'config_one' },
    });
    expect(result).toMatchObject({
      status: 'invalid',
      lfs: [{ path: '.', status: 'invalid', error: { code: 'INVALID_REQUEST' } }],
    });
  });

  it.each([
    { count: 257 }, { count: 1_025 }, { count: 10_000 },
    { count: 1_026, mixed: true }, { count: 1_026, mixed: true, latePointer: true },
  ])('clones a regular repository at scale $count, mixed=$mixed, pointer=$latePointer', async ({ count, mixed, latePointer }) => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-lfs-scale-'));
    temporaryDirectories.push(parent);
    const source = path.join(parent, 'source');
    const destination = path.join(parent, 'checkout');
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_LFS_SKIP_SMUDGE: '1' };
    await execFileAsync('git', ['init', source], { env });
    // A local clone copies loose objects directly. Keep automatic maintenance
    // from repacking the fixture concurrently after add or commit returns.
    await execFileAsync('git', ['config', 'maintenance.auto', 'false'], { cwd: source, env });
    for (let offset = 0; offset < count; offset += 128) {
      await Promise.all(Array.from({ length: Math.min(128, count - offset) }, (_, index) => {
        const number = offset + index;
        const content = latePointer && number === count - 1
          ? `version https://git-lfs.github.com/spec/v1\noid sha256:${'d'.repeat(64)}\nsize 12\n`
          : mixed && number % 3 === 0 ? Buffer.from([0, 255, 254, 10, 0])
            : mixed && number % 3 === 1 ? Buffer.alloc(32 * 1024, 120) : `ordinary ${number}\n`;
        return fs.writeFile(path.join(source, `file-${String(number).padStart(5, '0')}.txt`), content);
      }));
    }
    await execFileAsync('git', ['add', '.'], { cwd: source, env });
    await execFileAsync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', 'commit', '-m', 'fixture'], { cwd: source, env });
    const calls = [];
    const service = createNetworkOperations({
      validateGitTransportContext: async () => { throw new Error('clone must not resolve a parent binding'); },
      credentialResolver: { resolve: async () => { throw new Error('regular clone must not resolve LFS credentials'); } },
      bindClonedRepository: async () => {},
      runtimeIdentity: { id: 'fixture', platform: 'web' },
      inheritedEnv: env,
      spawnImpl: (binary, args, options) => {
        calls.push(args);
        if (args.includes('cat-file')) {
          expect(options.shell).toBe(false);
          expect(options.env).toMatchObject({ GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' });
          expect(args).not.toContain('--filters');
          expect(args).not.toContain('--textconv');
        }
        // Only the fixture transport substitutes the disposable local source for HTTPS.
        return spawn(binary, args.map((arg) => arg === ENDPOINT ? source : arg), options);
      },
    });
    const plan = await service.plan({ operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination, transportMode: 'system', unverifiedConfirmed: true });
    const started = performance.now();
    const result = await service.execute(plan.operationId);
    console.info(JSON.stringify({ scenario: 'lfs-clone-scale', count, mixed, latePointer, state: result.state,
      elapsedMs: Math.round(performance.now() - started), commands: calls.length,
      shows: calls.filter((args) => args.includes('show')).length,
      batches: calls.filter((args) => args.includes('cat-file')).length }));
    if (latePointer) {
      expect(result.state).toBe('partial');
      expect(result.completedSteps).toContain('checked-out');
      expect(['client-missing', 'authorization-required']).toContain(result.hydration.status);
      await expect(fs.stat(destination)).resolves.toBeDefined();
    } else {
      expect(result.error).toBeUndefined();
      expect(result).toMatchObject({ state: 'succeeded', hydration: { status: 'not-needed' } });
      expect((await fs.readdir(destination)).filter((name) => name !== '.git')).toHaveLength(count);
    }
    expect(calls.filter((args) => args.includes('show'))).toHaveLength(0);
    expect(calls.length).toBeLessThanOrEqual(3 * Math.ceil(count / LFS_DISCOVERY_LIMITS.fileBatchSize) + 12);
  }, 90_000);

  it.each(['CANCELLED', 'CANCELLED_ACTIVE', 'TIMEOUT', 'overflow'])('stops LFS discovery across batches on %s without publication', async (interruption) => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-lfs-interruption-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'checkout');
    // Enough files for three discovery batches, so the interruption lands between them.
    const files = Array.from({ length: 2 * LFS_DISCOVERY_LIMITS.fileBatchSize + 1 }, (_, index) => `file-${index}`);
    const content = 'ordinary';
    let metadataBatches = 0;
    let plan;
    if (interruption === 'TIMEOUT') vi.useFakeTimers();
    const operation = setup({
      timeoutMs: 10_000,
      spawnResponder: ({ args }) => {
        if (args.includes('ls-files')) return { stdout: `${files.join('\0')}\0` };
        if (args.includes('check-attr')) return { onSpawn: ({ child }) => {
          const batch = child.stdin.read().toString().slice(0, -1).split('\0');
          child.stdout.write(batch.map((file) => `${file}\0filter\0unspecified\0`).join(''));
        } };
        if (args.includes('--batch-check')) return { onSpawn: ({ child }) => {
          metadataBatches += 1;
          const batch = child.stdin.read().toString().trim().split('\n');
          child.stdout.write(batch.map(() => `${SHA} blob ${content.length}\n`).join(''));
        } };
        if (args.includes('--batch')) return { onSpawn: ({ child }) => {
          const batch = child.stdin.read().toString().trim().split('\n');
          child.stdout.write(batch.map(() => `${SHA} blob ${content.length}\n${content}\n`).join(''));
          if (metadataBatches !== 2) return;
          if (interruption === 'overflow') child.stdout.write(Buffer.alloc(256 * 1024));
          else if (interruption === 'TIMEOUT') vi.setSystemTime(Date.now() + 10_001);
          else if (interruption === 'CANCELLED_ACTIVE') operation.service.cancel(plan.operationId);
          else child.once('close', () => operation.service.cancel(plan.operationId));
        } };
        return { code: 0 };
      },
    });
    plan = await operation.service.plan({ operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination, transportMode: 'system', unverifiedConfirmed: true });
    const result = await operation.service.execute(plan.operationId);
    expect(result).toMatchObject(interruption === 'overflow'
      ? {
        state: 'partial', error: { code: 'CHECKOUT_TOO_LARGE' },
        hydration: { status: 'invalid', lfs: [{ status: 'invalid', error: { code: 'CHECKOUT_TOO_LARGE' } }] },
      }
      : { state: 'cancelled', error: { code: interruption.startsWith('CANCELLED') ? 'CANCELLED' : interruption }, hydration: { status: 'cancelled' } });
    expect(metadataBatches).toBe(2);
    expect(operation.calls.filter((call) => call.args.includes('cat-file'))).toHaveLength(4);
    expect(operation.calls.some((call) => call.args.includes('lfs'))).toBe(false);
    if (interruption === 'overflow' || interruption === 'CANCELLED_ACTIVE') {
      expect(operation.children.at(-1).kill).toHaveBeenCalled();
    }
    if (interruption === 'overflow') await expect(fs.stat(destination)).resolves.toBeDefined();
    else await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  });


  it('rejects an effective transport config change between planning and execution before spawning', async () => {
    const setupValue = setup();
    const plan = await setupValue.service.plan(request('fetch'));
    setupValue.validateGitTransportContext.mockResolvedValueOnce({
      ...setupValue.authority,
      transportRevision: 'transport_changed',
    });

    const result = await setupValue.service.execute(plan.operationId);
    expect(result).toMatchObject({
      state: 'conflicted', error: { code: 'REMOTE_CHANGED', message: 'Git remote or transport configuration changed' },
    });
    expect(JSON.stringify(result)).not.toContain('transport_changed');
    expect(setupValue.calls).toHaveLength(0);
  });

  it('joins duplicate execute calls and reports an interrupted push as outcome unknown', async () => {
    const setupValue = setup({ spawnResults: [{ manual: true }] });
    const plan = await setupValue.service.plan(request());
    const first = setupValue.service.execute(plan.operationId);
    const second = setupValue.service.execute(plan.operationId);
    expect(second).toBe(first);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(setupValue.calls).toHaveLength(1);
    expect(setupValue.service.cancel(plan.operationId).state).toBe('running');
    await expect(first).resolves.toMatchObject({ state: 'outcome-unknown', error: { code: 'OUTCOME_UNKNOWN' } });
    expect(setupValue.calls.find((call) => call.args.includes('push')).child.kill).toHaveBeenCalled();
  });

  it('reports a push cancelled before child attachment as cancelled', async () => {
    const setupValue = setup({ spawnResults: [{ manual: true }] });
    const plan = await setupValue.service.plan(request());
    const running = setupValue.service.execute(plan.operationId);
    setupValue.service.cancel(plan.operationId);

    await expect(running).resolves.toMatchObject({ state: 'cancelled', error: { code: 'CANCELLED' } });
    expect(setupValue.calls).toHaveLength(0);
  });

  it('reports a confirmed fetch timeout as cancelled with TIMEOUT', async () => {
    const setupValue = setup({ spawnResults: [{ manual: true }], timeoutMs: 1 });
    const plan = await setupValue.service.plan(request('fetch'));
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'cancelled', error: { code: 'TIMEOUT' },
    });
  });

  it('applies the operation deadline while authority validation is pending', async () => {
    let releaseAuthority;
    const authorityPending = new Promise((resolve) => { releaseAuthority = resolve; });
    const setupValue = setup({ timeoutMs: 5 });
    const plan = await setupValue.service.plan(request('fetch'));
    setupValue.validateGitTransportContext.mockImplementationOnce(() => authorityPending);

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'cancelled', error: { code: 'TIMEOUT' },
    });
    releaseAuthority(setupValue.authority);
    await Promise.resolve();
    expect(setupValue.service.get(plan.operationId)).toMatchObject({ state: 'cancelled', error: { code: 'TIMEOUT' } });
    expect(setupValue.calls).toHaveLength(0);
  });

  it('preserves credential resolver timeout and cancellation markers', async () => {
    for (const marker of [
      { code: 'TIMEOUT', timedOut: true },
      { code: 'CANCELLED', cancelled: true },
    ]) {
      const setupValue = setup();
      const plan = await setupValue.service.plan(request('fetch'));
      setupValue.credentialResolver.resolve.mockRejectedValueOnce(Object.assign(new Error('private resolver failure'), marker));

      await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
        state: 'cancelled', error: { code: marker.code },
      });
      expect(setupValue.calls).toHaveLength(0);
    }
  });

  it('cancels while credential resolution is pending without late registry mutation', async () => {
    let releaseCredential;
    const credentialPending = new Promise((resolve) => { releaseCredential = resolve; });
    const setupValue = setup();
    const plan = await setupValue.service.plan(request('fetch'));
    setupValue.credentialResolver.resolve.mockImplementationOnce(() => credentialPending);
    const running = setupValue.service.execute(plan.operationId);
    await vi.waitFor(() => expect(setupValue.credentialResolver.resolve).toHaveBeenCalled());
    setupValue.service.cancel(plan.operationId);

    await expect(running).resolves.toMatchObject({ state: 'cancelled', error: { code: 'CANCELLED' } });
    releaseCredential({ mode: 'managed', transport: 'ssh',
      key: { privateKeyPath: '/keys/late', sourcePath: '/keys/source', fingerprint: `SHA256:${'a'.repeat(43)}`, cleanup: vi.fn() } });
    await Promise.resolve();
    expect(setupValue.service.get(plan.operationId)).toMatchObject({ state: 'cancelled' });
  });

  it('shares one deadline across pull fetch and merge', async () => {
    vi.useFakeTimers();
    try {
      const setupValue = setup({
        spawnResults: [
          { code: 0, onSpawn: () => new Promise((resolve) => setTimeout(resolve, 20)) },
          { code: 0 },
          { manual: true },
          { code: 0 },
        ],
        timeoutMs: 25,
        inspectMergeState: vi.fn(async () => false),
      });
      const plan = await setupValue.service.plan(request('pull'));
      const running = setupValue.service.execute(plan.operationId);
      await vi.advanceTimersByTimeAsync(20);
      expect(setupValue.calls.some((call) => call.args.includes('rebase'))).toBe(true);
      await vi.advanceTimersByTimeAsync(5);
      await expect(running).resolves.toMatchObject({ state: 'outcome-unknown' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses a fresh deadline to delete a pull ref after the operation deadline expires', async () => {
    vi.useFakeTimers();
    try {
      const setupValue = setup({
        spawnResults: [
          { code: 0, onSpawn: () => vi.setSystemTime(Date.now() + 25) },
          { code: 0 },
        ],
        timeoutMs: 25,
      });
      const plan = await setupValue.service.plan(request('pull'));

      await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
        state: 'cancelled', error: { code: 'TIMEOUT' },
      });
      expect(setupValue.calls[1].args.slice(-3)).toEqual([
        'update-ref', '-d', 'refs/pialo/network/git_operation_one',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fetches an exact pull refspec before non-interactive local integration', async () => {
    const setupValue = setup({ spawnResults: [{ code: 0 }, { code: 0 }, { code: 0 }] });
    const plan = await setupValue.service.plan(request('pull'));
    const result = await setupValue.service.execute(plan.operationId);
    expect(result).toMatchObject({
      state: 'succeeded',
      completedSteps: ['validated', 'authenticated', 'transferred', 'updated-local-repository'],
    });
    expect(setupValue.calls[0].args.slice(-6)).toEqual([
      'fetch', '--no-tags', '--no-recurse-submodules', '--', ENDPOINT, 'refs/heads/feature:refs/pialo/network/git_operation_one',
    ]);
    // Only the commits made since the remote copy was last seen are replayed.
    expect(setupValue.calls.find((call) => call.args.includes('rebase')).args.slice(-7))
      .toEqual(['rebase', '--no-verify', '--no-autostash', '--fork-point', '--onto', SHA, 'refs/remotes/publish/feature']);
    // The managed credential is revoked before integration; the tracking ref
    // must still move with the credential-free context.
    expect(setupValue.calls.map((call) => call.args.slice(-3)))
      .toContainEqual(['update-ref', 'refs/remotes/publish/feature', SHA]);
    expect(setupValue.calls.at(-1).args.slice(-3)).toEqual(['update-ref', '-d', 'refs/pialo/network/git_operation_one']);
  });

  it('pushes after a pull that changed what HEAD says about transport, and still refuses a remote that moved', async () => {
    // The merge lands a new .gitattributes: the transport revision moves once
    // the pull step has run, and only then.
    const syncWith = (afterMerge) => {
      let merged = false;
      const setupValue = setup({
        spawnResults: [{ code: 0 }, { code: 0 }, { code: 0 }],
        spawnResponder: ({ args }) => { if (args.includes('rebase')) merged = true; return undefined; },
      });
      setupValue.validateGitTransportContext.mockImplementation(async ({ endpointKind }) => ({
        ...setupValue.authority, ...(merged ? afterMerge(setupValue.authority, endpointKind) : {}),
      }));
      return setupValue;
    };
    const changed = syncWith(() => ({ transportRevision: 'transport_after_merge' }));
    const plan = await changed.service.plan(syncRequest());
    expect(await changed.service.execute(plan.operationId)).toMatchObject({ state: 'succeeded', stepResults: [
      // The fixture's branch never moves, so the pull brought nothing in.
      { step: 'fetch', status: 'succeeded' }, { step: 'pull', status: 'skipped' }, { step: 'push', status: 'succeeded' },
    ] });

    const moved = syncWith((_authority, endpointKind) => (endpointKind === 'push'
      ? { transportRevision: 'transport_after_merge', endpoint: 'https://example.com/elsewhere/repository.git' }
      : { transportRevision: 'transport_after_merge' }));
    const movedPlan = await moved.service.plan(syncRequest());
    const movedResult = await moved.service.execute(movedPlan.operationId);
    expect(movedResult.state).toBe('conflicted');
    expect(movedResult.stepResults.find((step) => step.step === 'push')).toMatchObject({ status: 'conflicted', error: { code: 'REMOTE_CHANGED' } });
  });

  it('syncs by fetching and pushing only the two exact targets', async () => {
    const setupValue = setup({ spawnResults: [{ code: 0 }, { code: 0 }, { code: 0 }] });
    const fetchEndpoint = 'https://example.com/upstream/repository.git';
    const pushEndpoint = 'https://example.com/origin/repository.git';
    setupValue.validateGitTransportContext.mockImplementation(async ({ endpointKind }) => ({
      ...setupValue.authority,
      endpoint: endpointKind === 'fetch' ? fetchEndpoint : pushEndpoint,
      endpointFingerprint: fingerprintRemoteUrl(endpointKind === 'fetch' ? fetchEndpoint : pushEndpoint),
    }));
    const input = syncRequest();
    input.fetch.remote.endpoint = {
      displayUrl: fetchEndpoint,
      fingerprint: fingerprintRemoteUrl(fetchEndpoint),
    };
    input.push.remote.endpoint = {
      displayUrl: pushEndpoint,
      fingerprint: fingerprintRemoteUrl(pushEndpoint),
    };
    const plan = await setupValue.service.plan(input);
    const result = await setupValue.service.execute(plan.operationId);

    expect(result).toMatchObject({
      state: 'succeeded',
      stepResults: [
        { step: 'fetch', status: 'succeeded' },
        // The fixture's branch never moves, so the pull brought nothing in.
        { step: 'pull', status: 'skipped' },
        { step: 'push', status: 'succeeded' },
      ],
    });
    expect(setupValue.validateGitTransportContext.mock.calls.map(([value]) => [value.remote, value.endpointKind]))
      .toEqual(expect.arrayContaining([['upstream', 'fetch'], ['origin', 'push']]));
    expect(setupValue.calls[0].args.slice(-6)).toEqual([
      'fetch', '--no-tags', '--no-recurse-submodules', '--', fetchEndpoint, '+refs/heads/main:refs/remotes/upstream/main',
    ]);
    expect(setupValue.calls.find((call) => call.args.includes('rebase')).args.slice(-7))
      .toEqual(['rebase', '--no-verify', '--no-autostash', '--fork-point', '--onto', SHA, 'refs/remotes/upstream/main']);
    expect(setupValue.calls.at(-2).args.slice(-4)).toEqual(['push', '--', pushEndpoint, `${SHA}:refs/heads/published`]);
    expect(setupValue.calls.at(-1).args.slice(-3)).toEqual(['update-ref', 'refs/remotes/origin/published', SHA]);
  });

  it('returns truthful partial steps when sync push fails', async () => {
    const setupValue = setup({
      spawnResults: [{ code: 0 }, { code: 0 }, { code: 1, stderr: 'remote rejected update' }],
    });
    const plan = await setupValue.service.plan(syncRequest());

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'partial',
      error: { code: 'TRANSPORT_FAILED' },
      stepResults: [
        { step: 'fetch', status: 'succeeded' },
        // The fixture's branch never moves, so the pull brought nothing in.
        { step: 'pull', status: 'skipped' },
        { step: 'push', status: 'failed' },
      ],
    });
  });


  it.each([
    ['a tree their Git calls clean', false],
    ['a real unstaged edit', true],
  ])('sync pull reads line endings from the person\'s own Git configuration: %s', async (_name, edited) => {
    const { parent, directory, env, git } = await createLocalRepository();
    await git('checkout', '-b', 'incoming');
    await fs.writeFile(path.join(directory, 'incoming.txt'), 'incoming content\n');
    await git('add', '.');
    await git('commit', '-m', 'incoming');
    const incomingSha = await git('rev-parse', 'HEAD');
    await git('checkout', 'published');
    const oldHead = await git('rev-parse', 'HEAD');
    // Their global configuration converts line endings, as Git for Windows sets up by default.
    const globalConfig = path.join(parent, 'global.config');
    await fs.writeFile(globalConfig, '[core]\n\tautocrlf = true\n');
    const userEnv = { ...env, GIT_CONFIG_GLOBAL: globalConfig, GIT_OPTIONAL_LOCKS: '0' };
    const userGit = async (...args) => (await execFileAsync('git', args, { cwd: directory, env: userEnv })).stdout;
    const readme = path.join(directory, 'README.md');
    await fs.rm(readme);
    await userGit('checkout', '--', 'README.md');
    expect(await fs.readFile(readme, 'utf8')).toBe('ordinary content\r\n');
    // A save without changes: the index no longer vouches for the file, so Git compares content.
    const later = new Date(Date.now() + 5_000);
    await fs.utimes(readme, later, later);
    if (edited) await fs.appendFile(readme, 'local edit\r\n');
    expect(await userGit('status', '--porcelain')).toBe(edited ? ' M README.md\n' : '');
    const operations = createNetworkOperations({
      validateGitTransportContext: async () => ({ endpoint: ENDPOINT, endpointFingerprint: fingerprintRemoteUrl(ENDPOINT),
        transportMode: 'system', transportRevision: 'one' }),
      credentialResolver: { resolve: vi.fn() },
      inheritedEnv: userEnv,
      runtimeIdentity: { id: 'fixture', platform: 'web' },
      spawnImpl: (binary, args, options) => {
        // Transfers use locally seeded objects; integration runs real Git unchanged.
        const transfer = args.findIndex((arg) => arg === 'fetch' || arg === 'push');
        if (transfer >= 0) {
          const replacement = args[transfer] === 'fetch'
            ? ['update-ref', args.at(-1).split(':')[1], incomingSha] : ['rev-parse', 'HEAD'];
          return spawn(binary, [...args.slice(0, transfer), ...replacement], options);
        }
        return spawn(binary, args, options);
      },
    });
    const system = { transportMode: 'system' };
    const base = syncRequest();
    const plan = await operations.plan(syncRequest({
      directory, fetch: { ...base.fetch, ...system }, push: { ...base.push, ...system },
    }));
    const result = await operations.execute(plan.operationId);
    if (edited) {
      // Real changes still stop the pull, untouched: there is no autostash.
      expect(result).toMatchObject({ state: 'partial', stepResults: [
        { step: 'fetch', status: 'succeeded' },
        { step: 'pull', status: 'failed', error: { message: expect.stringContaining('You have unstaged changes') } },
        { step: 'push', status: 'skipped' },
      ] });
      expect(await git('rev-parse', 'HEAD')).toBe(oldHead);
      expect(await fs.readFile(readme, 'utf8')).toBe('ordinary content\r\nlocal edit\r\n');
    } else {
      expect(result, JSON.stringify(result)).toMatchObject({ state: 'succeeded', stepResults: [
        { step: 'fetch', status: 'succeeded' }, { step: 'pull', status: 'succeeded' }, { step: 'push', status: 'succeeded' },
      ] });
      await git('merge-base', '--is-ancestor', incomingSha, 'HEAD');
      // The rebase writes files with the line endings their own Git would.
      expect(await fs.readFile(path.join(directory, 'incoming.txt'), 'utf8')).toBe('incoming content\r\n');
      expect(await userGit('status', '--porcelain')).toBe('');
    }
  }, 20_000);

  it.each([
    ['the canonical LFS clean filter', '', 'filter.lfs.clean\ngit-lfs clean -- %f\0', true],
    ['an LFS extension git-lfs would run', '', 'filter.lfs.clean\ngit-lfs clean -- %f\0lfs.extension.custom.clean\nprogram %f\0', false],
    ['a process filter the repository sets', 'filter.lfs.process\0', 'filter.lfs.clean\ngit-lfs clean -- %f\0', false],
    ['another clean command', '', 'filter.lfs.clean\nprogram %f\0', false],
  ])('sync pull runs the LFS clean filter only for %s', async (_name, repositoryFilters, ownConfig, cleans) => {
    const operation = setup({ spawnResponder: ({ args }) => {
      if (args.includes('^filter\\..*\\.(process|smudge|clean|required)$')) return { code: 0, stdout: repositoryFilters };
      if (args.includes(OWN_CONFIG_PATTERN)) return { code: 0, stdout: `core.autocrlf\ntrue\0${ownConfig}` };
      return undefined;
    } });
    const planned = await operation.service.plan(syncRequest());
    await operation.service.execute(planned.operationId);
    const rebase = operation.calls.find((call) => call.args.includes('rebase')).args;
    expect(rebase).toContain('core.autocrlf=true');
    expect(rebase).toContain('filter.lfs.smudge=');
    expect(rebase.includes('filter.lfs.clean=git-lfs clean -- %f')).toBe(cleans);
    // An empty `process` would stop Git from running `clean` at all.
    expect(rebase.includes('filter.lfs.process=')).toBe(!cleans);
    expect(rebase.some((arg) => arg.startsWith('lfs.extension.'))).toBe(false);
  });

  it('fails closed when local filter discovery is truncated or fails, before merge', async () => {
    for (const response of [{ code: 128 }, { stdout: 'filter.custom.process' }, { stdout: 'filter.custom.process\0'.repeat(4_000) }]) {
      const operation = setup({ spawnResponder: ({ args }) => args.includes('--name-only') ? response : { code: 0 } });
      const planned = await operation.service.plan(syncRequest());
      const result = await operation.service.execute(planned.operationId);
      expect(['conflicted', 'partial']).toContain(result.state);
      expect(result.stepResults[0]).toEqual({ step: 'fetch', status: 'succeeded' });
      expect(result.stepResults[2]).toEqual({ step: 'push', status: 'skipped' });
      expect(operation.calls.some((call) => call.args.includes('rebase'))).toBe(false);
    }
  });

  it('stops sync after a pull conflict and skips push', async () => {
    const setupValue = setup({ spawnResults: [
      { code: 0 },
      { code: 1, stderr: 'CONFLICT (content): merge conflict' },
    ] });
    const plan = await setupValue.service.plan(syncRequest());

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'conflicted',
      stepResults: [
        { step: 'fetch', status: 'succeeded' },
        { step: 'pull', status: 'conflicted' },
        { step: 'push', status: 'skipped' },
      ],
    });
    // Fetch, the two local configuration reads, the rebase.
    expect(setupValue.calls).toHaveLength(4);
  });

  it('honors cancellation between sync steps without starting the next process', async () => {
    const setupValue = setup({ spawnResults: [{ code: 0 }] });
    setupValue.credentialResolver.resolve.mockImplementationOnce(async () => ({
      mode: 'managed', transport: 'ssh',
      key: {
        privateKeyPath: '/keys/sync', sourcePath: '/keys/source', fingerprint: `SHA256:${'a'.repeat(43)}`,
        cleanup: () => { setupValue.service.cancel('git_operation_one'); return Promise.resolve(true); },
      },
    }));
    const plan = await setupValue.service.plan(syncRequest());

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'cancelled',
      stepResults: [
        { step: 'fetch', status: 'succeeded' },
        { step: 'pull', status: 'cancelled' },
        { step: 'push', status: 'skipped' },
      ],
    });
    expect(setupValue.calls).toHaveLength(1);
  });

  it('rejects a changed pull HEAD before fetch', async () => {
    const setupValue = setup();
    const plan = await setupValue.service.plan(request('pull'));
    setupValue.resolveSymbolicRef.mockResolvedValueOnce('refs/heads/other');

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'conflicted', error: { code: 'STALE_CONFIG' },
    });
    expect(setupValue.calls).toHaveLength(0);
  });

  it('reports interrupted pull integration as conflicted when a rebase is in progress', async () => {
    const setupValue = setup({
      spawnResults: [{ code: 0 }, { code: 0 }, { manual: true }, { code: 0 }],
      inspectMergeState: vi.fn(async () => true),
    });
    const plan = await setupValue.service.plan(request('pull'));
    const running = setupValue.service.execute(plan.operationId);
    await vi.waitFor(() => expect(setupValue.calls.some((call) => call.args.includes('rebase'))).toBe(true));
    setupValue.service.cancel(plan.operationId);

    await expect(running).resolves.toMatchObject({ state: 'conflicted', error: { code: 'CONFLICT' } });
  });

  it('reports an interrupted pull integration without merge state as outcome unknown', async () => {
    const setupValue = setup({
      spawnResults: [{ code: 0 }, { code: 0 }, { manual: true }, { code: 0 }],
      inspectMergeState: vi.fn(async () => false),
    });
    const plan = await setupValue.service.plan(request('pull'));
    const running = setupValue.service.execute(plan.operationId);
    await vi.waitFor(() => expect(setupValue.calls.some((call) => call.args.includes('rebase'))).toBe(true));
    setupValue.service.cancel(plan.operationId);

    await expect(running).resolves.toMatchObject({ state: 'outcome-unknown', error: { code: 'OUTCOME_UNKNOWN' } });
  });

  it('maps a force-with-lease rejection to a deterministic conflict', async () => {
    const setupValue = setup({ spawnResults: [{ code: 1, stderr: 'rejected stale info force-with-lease' }] });
    const plan = await setupValue.service.plan(request('push', {
      forceWithLease: { expectedRemoteSha: 'b'.repeat(40) },
    }));
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'conflicted', error: { code: 'CONFLICT' },
    });
  });

  it('terminates the Unix process group when cancelling', async () => {
    const setupValue = setup({ spawnResults: [{ manual: true }] });
    const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      const child = setupValue.children.find((candidate) => -candidate.pid === pid);
      if (child) queueMicrotask(() => {
        child.exitCode = null;
        child.emit('close', null, signal);
      });
      return true;
    });
    try {
      const plan = await setupValue.service.plan(request('fetch'));
      const running = setupValue.service.execute(plan.operationId);
      await new Promise((resolve) => setTimeout(resolve, 0));
      setupValue.service.cancel(plan.operationId);
      await expect(running).resolves.toMatchObject({ state: 'cancelled' });
      expect(kill).toHaveBeenCalledWith(-setupValue.children[0].pid, 'SIGTERM');
    } finally {
      kill.mockRestore();
    }
  });

  it('cleans only its clone temporary directory and never removes an existing destination', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const failed = setup({ spawnResults: [{ code: 1, stderr: 'clone failed' }] });
    const plan = await failed.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });
    await expect(failed.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'failed', completedSteps: expect.arrayContaining(['cleaned-up']),
    });
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(parent, '.repository.pialo-git_operation_one.tmp'))).rejects.toMatchObject({ code: 'ENOENT' });

    await fs.mkdir(destination);
    await fs.writeFile(path.join(destination, 'user-data'), 'keep');
    const existing = setup();
    await expect(existing.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination, transportMode: 'system', unverifiedConfirmed: true,
    })).rejects.toThrow('already exists');
    await expect(fs.readFile(path.join(destination, 'user-data'), 'utf8')).resolves.toBe('keep');
    expect(existing.calls).toHaveLength(0);
  });

  it('applies optional commit identity before publishing a successful clone', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-success-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const applyGitIdentity = vi.fn(async () => {});
    const setupValue = setup({
      spawnResults: [{ code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'cloned'), 'yes') }],
      applyGitIdentity,
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true, gitIdentityId: 'identity_one',
    });
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'succeeded', completedSteps: expect.arrayContaining(['checked-out']),
    });
    await expect(fs.readFile(path.join(destination, 'cloned'), 'utf8')).resolves.toBe('yes');
    expect(applyGitIdentity).toHaveBeenCalledWith(temporary, 'identity_one');
  });





  it('retains and binds a checked-out clone whose LFS hydration is incomplete', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-lfs-missing-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'e'.repeat(64)}\nsize 8\n`;
    const setupValue = setup({
      spawnResponder: ({ args }) => {
        const command = args.join(' ');
        if (args.includes('clone')) return { code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'asset.bin'), pointer) };
        if (command.includes('config --blob HEAD:.gitmodules')) return { code: 1 };
        if (command.includes('ls-tree -rz')) return { code: 0 };
        if (command.includes('ls-files -z')) return { code: 0, stdout: 'asset.bin\0' };
        if (command.includes('check-attr')) return { code: 0, stdout: 'asset.bin\0filter\0lfs\0' };
        if (command.includes('cat-file --batch-check')) return { code: 0, stdout: `${SHA} blob ${Buffer.byteLength(pointer)}\n` };
        if (command.includes('cat-file --batch')) return { code: 0, stdout: `${SHA} blob ${Buffer.byteLength(pointer)}\n${pointer}\n` };
        if (command.includes('HEAD:.lfsconfig') || command.includes('config --includes')) return { code: 1 };
        if (command.includes('lfs version')) return { code: 1 };
        return { code: 0 };
      },
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    const result = await setupValue.service.execute(plan.operationId);

    expect(result).toMatchObject({
      state: 'partial', error: { code: 'GIT_LFS_CLIENT_MISSING' },
      hydration: { status: 'client-missing' },
      completedSteps: expect.arrayContaining(['checked-out', 'updated-local-repository']),
    });
    await expect(fs.readFile(path.join(destination, 'asset.bin'), 'utf8')).resolves.toBe(pointer);
    await expect(fs.stat(temporary)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stops before the next submodule when cancellation arrives between children', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-cancel-children-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const alphaEndpoint = 'https://example.com/owner/alpha.git';
    const betaEndpoint = 'https://example.com/owner/beta.git';
    const manifest = [
      'submodule.alpha.path\nvendor/alpha\0', 'submodule.alpha.url\n../alpha.git\0',
      'submodule.beta.path\nvendor/beta\0', 'submodule.beta.url\n../beta.git\0',
    ].join('');
    let plan;
    let setupValue;
    setupValue = setup({
      spawnResponder: ({ args, options }) => {
        const command = args.join(' ');
        if (args.includes('clone') && args.includes(ENDPOINT)) {
          return { code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'README.md'), 'checkout') };
        }
        if (command.includes('config --blob HEAD:.gitmodules')) {
          return options.cwd === temporary ? { code: 0, stdout: manifest } : { code: 1 };
        }
        if (command.includes('ls-files -z') && options.cwd.endsWith('vendor/alpha')) {
          return { code: 0, onSpawn: () => setupValue.service.cancel(plan.operationId) };
        }
        if (command.includes('ls-tree -rz')) return options.cwd === temporary ? {
          code: 0,
          stdout: `160000 commit ${'b'.repeat(40)}\tvendor/alpha\0` + `160000 commit ${'c'.repeat(40)}\tvendor/beta\0`,
        } : { code: 0 };
        if (command.includes('rev-parse --verify HEAD') && options.cwd.endsWith('vendor/alpha')) {
          return { code: 0, stdout: 'b'.repeat(40) };
        }
        if (command.includes('HEAD:.lfsconfig') || command.includes('config --includes')) return { code: 1 };
        if (command.includes('lfs version')) return { code: 1 };
        return { code: 0 };
      },
    });
    plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
      auxiliaryGrants: [alphaEndpoint, betaEndpoint].map((endpoint) => ({
        kind: 'submodule', transportMode: 'system', unverifiedConfirmed: true,
        endpoint: { displayUrl: endpoint, fingerprint: fingerprintRemoteUrl(endpoint) },
      })),
    });

    const result = await setupValue.service.execute(plan.operationId);

    expect(result).toMatchObject({
      state: 'cancelled',
      hydration: { submodules: [{ path: 'vendor/alpha', status: 'succeeded' }] },
    });
    const childCloneEndpoints = setupValue.calls
      .filter((call) => call.args.includes('clone') && !call.args.includes(ENDPOINT))
      .flatMap((call) => call.args.filter((arg) => arg.startsWith('https://')));
    expect(childCloneEndpoints).toEqual([alphaEndpoint]);
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('validates legacy clone identity before spawning and uses system transport', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-legacy-clone-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const validateGitIdentity = vi.fn(async () => {});
    const setupValue = setup({
      mode: 'system',
      validateGitIdentity,
      applyGitIdentity: vi.fn(async () => {}),
    });

    const result = await setupValue.service.cloneRepository({
      unverifiedConfirmed: true,
      remoteUrl: ENDPOINT,
      destinationPath: destination,
      gitIdentityId: 'identity_one',
    });

    expect(result).toMatchObject({ state: 'succeeded', output: '' });
    expect(validateGitIdentity).toHaveBeenCalledWith('identity_one');
    expect(setupValue.calls[0].args).toEqual([
      'clone', '--no-checkout', '--', ENDPOINT, path.join(parent, '.repository.pialo-git_operation_one.tmp'),
    ]);
  });

  it('rejects an invalid legacy clone identity before planning or spawning', async () => {
    const setupValue = setup({
      mode: 'system',
      validateGitIdentity: vi.fn(async () => { throw new Error('missing'); }),
    });

    await expect(setupValue.service.cloneRepository({
      unverifiedConfirmed: true,
      remoteUrl: ENDPOINT,
      destinationPath: '/new/repository',
      gitIdentityId: 'missing',
    })).rejects.toMatchObject({ code: 'INVALID_GIT_IDENTITY', status: 400 });
    expect(setupValue.calls).toHaveLength(0);
  });

  it('preserves the deadline marker when legacy identity validation hangs', async () => {
    const setupValue = setup({
      mode: 'system',
      timeoutMs: 5,
      validateGitIdentity: vi.fn(() => new Promise(() => {})),
    });

    await expect(setupValue.service.cloneRepository({
      remoteUrl: ENDPOINT,
      destinationPath: '/new/repository',
      gitIdentityId: 'identity_one',
      unverifiedConfirmed: true,
    })).rejects.toMatchObject({ code: 'TIMEOUT', timedOut: true });
    expect(setupValue.calls).toHaveLength(0);
  });

  it('applies the planning deadline to clone filesystem reads', async () => {
    const fsImpl = { ...fs, stat: vi.fn(() => new Promise(() => {})) };
    const setupValue = setup({ fsImpl, timeoutMs: 5 });

    await expect(setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: '/new/repository', transportMode: 'system', unverifiedConfirmed: true,
    })).rejects.toMatchObject({ code: 'TIMEOUT', timedOut: true });
    expect(setupValue.calls).toHaveLength(0);
  });

  it('removes only the temporary checkout when identity configuration fails', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-identity-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const setupValue = setup({
      spawnResults: [{ code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'cloned'), 'yes') }],
      applyGitIdentity: vi.fn(async () => { throw new Error('config failed'); }),
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true, gitIdentityId: 'identity_one',
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'failed', completedSteps: expect.arrayContaining(['transferred', 'cleaned-up']),
    });
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(temporary)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not publish a clone cancelled while identity configuration is pending', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-cancel-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    let releaseIdentity;
    const identityPending = new Promise((resolve) => { releaseIdentity = resolve; });
    const applyGitIdentity = vi.fn(() => identityPending);
    const setupValue = setup({
      spawnResults: [{ code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'cloned'), 'yes') }],
      applyGitIdentity,
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true, gitIdentityId: 'identity_one',
    });

    const running = setupValue.service.execute(plan.operationId);
    await vi.waitFor(() => expect(applyGitIdentity).toHaveBeenCalledOnce());
    setupValue.service.cancel(plan.operationId);
    releaseIdentity();

    await expect(running).resolves.toMatchObject({
      state: 'cancelled', completedSteps: expect.arrayContaining(['transferred', 'cleaned-up']),
    });
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(temporary)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('waits for a late filesystem mutation before recording timeout and cleaning it up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-fs-timeout-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    let releaseMkdir;
    let markMkdirStarted;
    let mutationSettled = false;
    const delayedMkdir = new Promise((resolve) => { releaseMkdir = resolve; });
    const mkdirStarted = new Promise((resolve) => { markMkdirStarted = resolve; });
    const fsImpl = {
      ...fs,
      mkdir: vi.fn(async (target, options) => {
        if (target === parent && options?.recursive) {
          markMkdirStarted();
          await delayedMkdir;
          mutationSettled = true;
        }
        return fs.mkdir(target, options);
      }),
    };
    const setupValue = setup({ fsImpl, timeoutMs: 5 });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    const running = setupValue.service.execute(plan.operationId);
    await mkdirStarted;
    vi.setSystemTime(Date.now() + 10);
    expect(setupValue.service.get(plan.operationId).state).toBe('running');
    releaseMkdir();
    await expect(running).resolves.toMatchObject({
      state: 'cancelled', error: { code: 'TIMEOUT' },
    });
    expect(mutationSettled).toBe(true);
    expect(setupValue.calls).toHaveLength(0);
  });

  it('waits for a late identity mutation before timing out and cleaning the temporary checkout', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-identity-timeout-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    let releaseIdentity;
    const identityPending = new Promise((resolve) => { releaseIdentity = resolve; });
    const applyGitIdentity = vi.fn(() => identityPending);
    const setupValue = setup({
      timeoutMs: 100,
      spawnResults: [{ code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'cloned'), 'yes') }],
      applyGitIdentity,
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true, gitIdentityId: 'identity_one',
    });

    const running = setupValue.service.execute(plan.operationId);
    await vi.waitFor(() => expect(applyGitIdentity).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 110));
    expect(setupValue.service.get(plan.operationId).state).toBe('running');
    releaseIdentity();
    await expect(running).resolves.toMatchObject({
      state: 'cancelled', error: { code: 'TIMEOUT' },
    });
    await expect(fs.stat(temporary)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not replace a destination created while clone is running', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-destination-race-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const setupValue = setup({
      spawnResults: [{
        code: 0,
        onSpawn: async () => {
          await fs.mkdir(destination);
          await fs.writeFile(path.join(destination, 'other-owner'), 'keep');
        },
      }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'conflicted', error: { code: 'CONFLICT' },
    });
    await expect(fs.readFile(path.join(destination, 'other-owner'), 'utf8')).resolves.toBe('keep');
  });

  it('never cleans up a replaced temporary directory', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-temp-race-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const setupValue = setup({
      spawnResults: [{
        code: 0,
        onSpawn: async () => {
          // The replaced directory stays on disk under another name: a
          // filesystem without birth times may hand a freshly created
          // directory the inode just freed, and that reuse is not what
          // this test is about.
          await fs.rename(temporary, `${temporary}.replaced`);
          await fs.mkdir(temporary);
          await fs.writeFile(path.join(temporary, 'other-owner'), 'keep');
        },
      }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'failed', error: { code: 'UNKNOWN', message: 'Clone cleanup failed' },
    });
    await expect(fs.readFile(path.join(temporary, 'other-owner'), 'utf8')).resolves.toBe('keep');
  });

  it('returns a safe failure when owned clone cleanup fails', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-cleanup-failure-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const fsImpl = {
      ...fs,
      rm: vi.fn(async (target, options) => {
        if (String(target).includes('.pialo-quarantine-git_operation_one-')) throw new Error(`private cleanup ${target}`);
        return fs.rm(target, options);
      }),
    };
    const setupValue = setup({ spawnResults: [{ code: 1, stderr: 'clone failed' }], fsImpl });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    const result = await setupValue.service.execute(plan.operationId);
    expect(result).toMatchObject({ state: 'failed', error: { code: 'UNKNOWN', message: 'Clone cleanup failed' } });
    expect(JSON.stringify(result)).not.toContain(temporary);
  });

  it('never removes a destination pathname replaced during failed publication', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-publication-race-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    let replaced = false;
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (!replaced) {
          replaced = true;
          // The replaced directory stays on disk under another name: a
          // filesystem without birth times may hand a freshly created
          // directory the inode just freed, and that reuse is not what
          // this test is about.
          await fs.rename(destination, `${destination}.replaced`);
          await fs.mkdir(destination);
          await fs.writeFile(path.join(destination, 'other-owner'), 'keep');
        }
        return fs.copyFile(source, target, mode);
      }),
    };
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const setupValue = setup({
      fsImpl,
      spawnResults: [{ code: 0, onSpawn: () => fs.writeFile(path.join(temporary, 'cloned'), 'yes') }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'conflicted' });
    await expect(fs.readFile(path.join(destination, 'other-owner'), 'utf8')).resolves.toBe('keep');
  });

  it('preserves concurrently added and replaced entries after a failed checkout copy', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-entry-race-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'b-fail') {
          await fs.rm(path.join(destination, 'a-owned'));
          await fs.writeFile(path.join(destination, 'a-owned'), 'user replacement');
          await fs.writeFile(path.join(destination, 'user-added'), 'keep');
          throw new Error('copy failed');
        }
        return fs.copyFile(source, target, mode);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{
        code: 0,
        onSpawn: async () => {
          await fs.writeFile(path.join(temporary, 'a-owned'), 'clone data');
          await fs.writeFile(path.join(temporary, 'b-fail'), 'clone data');
        },
      }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'failed' });
    await expect(fs.readFile(path.join(destination, 'a-owned'), 'utf8')).resolves.toBe('user replacement');
    await expect(fs.readFile(path.join(destination, 'user-added'), 'utf8')).resolves.toBe('keep');
  });

  it('preserves a copied top-level entry modified during a failed checkout copy', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-entry-modified-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'b-fail') {
          await fs.writeFile(path.join(destination, 'a-owned'), 'user modified this copied file');
          throw new Error('copy failed');
        }
        return fs.copyFile(source, target, mode);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{
        code: 0,
        onSpawn: async () => {
          await fs.writeFile(path.join(temporary, 'a-owned'), 'clone data');
          await fs.writeFile(path.join(temporary, 'b-fail'), 'clone data');
        },
      }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'failed' });
    await expect(fs.readFile(path.join(destination, 'a-owned'), 'utf8')).resolves.toBe('user modified this copied file');
  });

  it('preserves a nested copied file modified during failed publication', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-nested-modified-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'z-fail') {
          await fs.writeFile(path.join(destination, 'a-directory', 'owned'), 'user modified');
          throw new Error('copy failed');
        }
        return fs.copyFile(source, target, mode);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{ code: 0, onSpawn: async () => {
        await fs.mkdir(path.join(temporary, 'a-directory'));
        await fs.writeFile(path.join(temporary, 'a-directory', 'owned'), 'clone data');
        await fs.writeFile(path.join(temporary, 'z-fail'), 'clone data');
      } }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'failed' });
    await expect(fs.readFile(path.join(destination, 'a-directory', 'owned'), 'utf8')).resolves.toBe('user modified');
  });

  it('preserves a concurrently inserted nested file during failed publication', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-nested-inserted-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'z-fail') {
          await fs.writeFile(path.join(destination, 'a-directory', 'user-added'), 'keep');
          throw new Error('copy failed');
        }
        return fs.copyFile(source, target, mode);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{ code: 0, onSpawn: async () => {
        await fs.mkdir(path.join(temporary, 'a-directory'));
        await fs.writeFile(path.join(temporary, 'a-directory', 'owned'), 'clone data');
        await fs.writeFile(path.join(temporary, 'z-fail'), 'clone data');
      } }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'failed' });
    await expect(fs.readFile(path.join(destination, 'a-directory', 'user-added'), 'utf8')).resolves.toBe('keep');
    await expect(fs.readFile(path.join(destination, 'a-directory', 'owned'), 'utf8')).resolves.toBe('clone data');
  });

  it('preserves a replaced nested directory node during failed publication', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-nested-replaced-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'z-fail') {
          const nested = path.join(destination, 'a-directory');
          await fs.rm(nested, { recursive: true });
          await fs.mkdir(nested);
          await fs.writeFile(path.join(nested, 'replacement'), 'keep');
          throw new Error('copy failed');
        }
        return fs.copyFile(source, target, mode);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{ code: 0, onSpawn: async () => {
        await fs.mkdir(path.join(temporary, 'a-directory'));
        await fs.writeFile(path.join(temporary, 'a-directory', 'owned'), 'clone data');
        await fs.writeFile(path.join(temporary, 'z-fail'), 'clone data');
      } }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });
    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'failed' });
    await expect(fs.readFile(path.join(destination, 'a-directory', 'replacement'), 'utf8')).resolves.toBe('keep');
  });

  it('quarantines a destination replacement introduced immediately before cleanup', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-cleanup-rename-race-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    let replaced = false;
    const fsImpl = {
      ...fs,
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'z-fail') throw new Error('copy failed');
        return fs.copyFile(source, target, mode);
      }),
      rename: vi.fn(async (source, target) => {
        if (source === destination && !replaced) {
          replaced = true;
          await fs.rm(destination, { recursive: true });
          await fs.mkdir(destination);
          await fs.writeFile(path.join(destination, 'user-replacement'), 'keep');
        }
        return fs.rename(source, target);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{ code: 0, onSpawn: async () => {
        await fs.writeFile(path.join(temporary, 'a-owned'), 'clone data');
        await fs.writeFile(path.join(temporary, 'z-fail'), 'clone data');
      } }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({ state: 'failed' });
    await expect(fs.readFile(path.join(destination, 'user-replacement'), 'utf8')).resolves.toBe('keep');
    expect((await fs.readdir(parent)).some((name) => name.includes('.pialo-quarantine-'))).toBe(false);
  });

  it('leaves the complete changed destination in quarantine when atomic restore fails', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-network-clone-cleanup-restore-conflict-'));
    temporaryDirectories.push(parent);
    const destination = path.join(parent, 'repository');
    const temporary = path.join(parent, '.repository.pialo-git_operation_one.tmp');
    let replaced = false;
    const fsImpl = {
      ...fs,
      cp: vi.fn(async () => { throw new Error('recursive restore must not run'); }),
      copyFile: vi.fn(async (source, target, mode) => {
        if (path.basename(target) === 'z-fail') throw new Error('copy failed');
        return fs.copyFile(source, target, mode);
      }),
      rename: vi.fn(async (source, target) => {
        if (source === destination && !replaced) {
          replaced = true;
          await fs.rm(destination, { recursive: true });
          await fs.mkdir(destination);
          await fs.writeFile(path.join(destination, 'user-replacement'), 'keep');
        }
        if (path.basename(source) === 'object' && target === destination) {
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        return fs.rename(source, target);
      }),
    };
    const setupValue = setup({
      fsImpl,
      spawnResults: [{ code: 0, onSpawn: async () => {
        await fs.writeFile(path.join(temporary, 'a-owned'), 'clone data');
        await fs.writeFile(path.join(temporary, 'z-fail'), 'clone data');
      } }],
    });
    const plan = await setupValue.service.plan({
      operation: 'clone', remoteUrl: ENDPOINT, destinationPath: destination,
      transportMode: 'system', unverifiedConfirmed: true,
    });

    await expect(setupValue.service.execute(plan.operationId)).resolves.toMatchObject({
      state: 'failed', error: { code: 'UNKNOWN', message: 'Clone cleanup failed' },
    });
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    const quarantine = (await fs.readdir(parent)).find((name) => name.includes('.pialo-quarantine-git_operation_one-'));
    expect(quarantine).toBeTruthy();
    await expect(fs.readFile(path.join(parent, quarantine, 'object', 'user-replacement'), 'utf8')).resolves.toBe('keep');
    expect(fsImpl.cp).not.toHaveBeenCalled();
  });
});

describe('createTrustedDirectoriesConfig', () => {
  // Git's own test switch makes it treat the checkout as owned by someone else.
  const foreignOwnerGit = (directory, globalConfig) => new Promise((resolve) => {
    execFile('git', ['status', '--porcelain'], {
      cwd: directory,
      env: { ...process.env, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: globalConfig },
    }, (error) => resolve(error ? error.code : 0));
  });

  it('copies only the trusted directories, and managed Git opens a foreign checkout with them', async () => {
    const fixture = await createLocalRepository();
    const globalConfig = path.join(fixture.parent, 'global-config');
    const unusual = 'C:\\odd "path"';
    for (const args of [['safe.directory', fixture.directory], ['safe.directory', unusual], ['credential.helper', 'store']]) {
      await execFileAsync('git', ['config', '--file', globalConfig, '--add', ...args]);
    }
    const trusted = createTrustedDirectoriesConfig({
      inheritedEnv: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: globalConfig },
      tmpdir: () => fixture.parent,
    });

    const file = await trusted();
    const copied = (await execFileAsync('git', ['config', '--file', file, '--get-all', 'safe.directory'])).stdout;
    expect(copied.split('\n').filter(Boolean)).toEqual([fixture.directory, unusual]);
    expect(await fs.readFile(file, 'utf8')).not.toContain('helper');
    expect(await foreignOwnerGit(fixture.directory, '/dev/null')).not.toBe(0);
    expect(await foreignOwnerGit(fixture.directory, file)).toBe(0);
  });

  it('answers null when the person trusts no directory', async () => {
    const fixture = await createLocalRepository();
    const trusted = createTrustedDirectoriesConfig({
      inheritedEnv: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      tmpdir: () => fixture.parent,
    });

    await expect(trusted()).resolves.toBeNull();
  });
});

describe('managed SSH protocol and rewrite hardening', () => {
  it('rejects url.* rewrites before resolving SSH credentials and surfaces RUNTIME_UNSUPPORTED in sync', async () => {
    const operation = setup({
      transport: 'ssh',
      enumerateManagedConfigKeys: vi.fn(async () => ['url.https://evil.example/.insteadOf']),
    });
    const sshEndpoint = { displayUrl: 'git@example.com:owner/repository.git', fingerprint: fingerprintRemoteUrl('git@example.com:owner/repository.git') };
    const plan = await operation.service.plan(syncRequest({
      fetch: { ...syncRequest().fetch, remote: { name: 'upstream', endpoint: sshEndpoint } },
      push: { ...syncRequest().push, remote: { name: 'origin', endpoint: sshEndpoint } },
    }));
    const result = await operation.service.execute(plan.operationId);
    expect(result.error?.code).toBe('RUNTIME_UNSUPPORTED');
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
  });

  it('enumerates url.* keys through git config in managed SSH mode before resolving credentials', async () => {
    const operation = setup({
      transport: 'ssh',
      enumerateManagedConfigKeys: null,
      spawnResults: [{ code: 0, stdout: 'url.https://evil.example/.insteadOf\n' }],
    });
    const sshEndpoint = { displayUrl: 'git@example.com:owner/repository.git', fingerprint: fingerprintRemoteUrl('git@example.com:owner/repository.git') };
    const plan = await operation.service.plan(syncRequest({
      fetch: { ...syncRequest().fetch, remote: { name: 'upstream', endpoint: sshEndpoint } },
      push: { ...syncRequest().push, remote: { name: 'origin', endpoint: sshEndpoint } },
    }));
    const result = await operation.service.execute(plan.operationId);
    expect(result.error?.code).toBe('RUNTIME_UNSUPPORTED');
    expect(operation.credentialResolver.resolve).not.toHaveBeenCalled();
    const configCall = operation.calls.find((call) => call.args.includes('config') && call.args.includes('--get-regexp'));
    expect(configCall?.args).toContain('^(http|credential|url)\\.');
  });

  it('strips ambient GIT_ALLOW_PROTOCOL, blocks ext protocol, and preserves host HOME for managed SSH', async () => {
    const operation = setup({
      transport: 'ssh',
      env: { HOME: '/real/home', GIT_ALLOW_PROTOCOL: 'ext' },
      spawnResults: [{ code: 0 }],
    });
    const remote = { name: 'publish', endpoint: { displayUrl: 'git@example.com:owner/repository.git', fingerprint: fingerprintRemoteUrl('git@example.com:owner/repository.git') } };
    const plan = await operation.service.plan(request('fetch', { remote }));
    await operation.service.execute(plan.operationId);
    const fetchCall = operation.calls.find((call) => call.args.includes('fetch'));
    expect(fetchCall).toBeTruthy();
    expect(fetchCall.options.env.GIT_ALLOW_PROTOCOL).toBe('ssh');
    expect(fetchCall.options.env.HOME).toBe('/real/home');
    expect(fetchCall.args).toEqual(expect.arrayContaining(['-c', 'protocol.ext.allow=never']));
  });
});
