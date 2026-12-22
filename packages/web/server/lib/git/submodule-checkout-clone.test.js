import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloneSubmoduleCheckout } from './submodule-checkout-clone.js';

const tempDirs = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const baseControls = {
  isCancellationRequested: () => false,
  onCancellationRequested: () => () => {},
  attachChild: () => {},
  detachChild: () => {},
  markTransferStarted: () => {},
  hasTransferStarted: () => false,
  markIntegrationStarted: () => {},
  markStepCompleted: () => ({}),
  updateTransportMetadata: () => {},
};

describe('cloneSubmoduleCheckout', () => {
  it('reuses a matching shared modules object store with --reference-if-able and --dissociate', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-sub-ref-'));
    tempDirs.push(root);
    const commonDir = path.join(root, '.git');
    const shared = path.join(commonDir, 'modules', 'vendor-lib');
    const childDirectory = path.join(root, 'vendor', 'lib');
    await fs.mkdir(path.join(shared, 'objects'), { recursive: true });
    await fs.mkdir(path.join(root, 'vendor'), { recursive: true });
    const sha = 'a'.repeat(40);
    const transferCalls = [];

    await cloneSubmoduleCheckout({
      operationId: 'op-1',
      directory: root,
      rootDirectory: root,
      submoduleName: 'vendor-lib',
      submodulePath: 'vendor/lib',
      childDirectory,
      childExists: false,
      gitlink: sha,
      rawEndpoint: 'https://example.com/owner/lib.git',
      platform: process.platform,
      controls: baseControls,
      deadline: Date.now() + 10_000,
      fsImpl: fs,
      pathImpl: path,
      openTransport: async () => ({
        authority: { endpointFingerprint: 'fp', transportMode: 'anonymous' },
        context: { env: {}, configArgs: [], secrets: [], revoke: async () => true },
      }),
      transferGit: async (_transfer, args) => {
        transferCalls.push(args);
        const dest = args[args.length - 1];
        await fs.mkdir(path.join(dest, '.git'), { recursive: true });
        return { code: 0, signal: null, timedOut: false, cancelled: false, stdout: '', stderr: '' };
      },
      localGit: async (_cwd, args) => {
        if (args.includes('--git-common-dir')) return commonDir;
        if (args[0] === 'remote') return 'https://example.com/owner/lib.git\n';
        if (args[0] === 'for-each-ref') return `${sha}\n`;
        if (args[0] === 'cat-file') return `${sha} commit 100\n`;
        if (args[0] === 'rev-parse') return `${sha}\n`;
        return '';
      },
      ensureParentDirectories: async () => {},
      safeRevoke: async () => false,
      quarantineAndClean: async () => ({ removed: true }),
      directoryIdentity: (stats) => `${stats.dev}:${stats.ino}`,
      operationError: (code, message) => Object.assign(new Error(message), { code }),
      rethrow: (error) => { throw error; },
      errorFields: (cause) => (cause && typeof cause === 'object' ? cause : {}),
      phaseError: () => null,
      awaitPhase: async (work) => work(),
      awaitMutation: async (work, _controls, _deadline, record) => {
        const value = await work();
        await record(value);
        return value;
      },
    });

    expect(transferCalls).toHaveLength(1);
    expect(transferCalls[0]).toEqual(expect.arrayContaining([
      '-c', 'fetch.negotiationAlgorithm=noop',
      '--reference-if-able', shared, '--dissociate',
    ]));
    expect(await fs.stat(path.join(childDirectory, '.git')).then((s) => s.isDirectory())).toBe(true);
  });

  it('falls back to a plain clone when the reference clone fails', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-sub-fallback-'));
    tempDirs.push(root);
    const commonDir = path.join(root, '.git');
    const shared = path.join(commonDir, 'modules', 'vendor-lib');
    const childDirectory = path.join(root, 'vendor', 'lib');
    await fs.mkdir(path.join(shared, 'objects'), { recursive: true });
    await fs.mkdir(path.join(root, 'vendor'), { recursive: true });
    const sha = 'b'.repeat(40);
    const transferCalls = [];

    await cloneSubmoduleCheckout({
      operationId: 'op-2',
      directory: root,
      rootDirectory: root,
      submoduleName: 'vendor-lib',
      submodulePath: 'vendor/lib',
      childDirectory,
      childExists: false,
      gitlink: sha,
      rawEndpoint: 'https://example.com/owner/lib.git',
      platform: process.platform,
      controls: baseControls,
      deadline: Date.now() + 10_000,
      fsImpl: fs,
      pathImpl: path,
      openTransport: async () => ({
        authority: { endpointFingerprint: 'fp', transportMode: 'anonymous' },
        context: { env: {}, configArgs: [], secrets: [], revoke: async () => true },
      }),
      transferGit: async (_transfer, args) => {
        transferCalls.push(args);
        if (transferCalls.length === 1) throw Object.assign(new Error('corrupt pack'), { code: 'TRANSPORT_FAILED' });
        const dest = args[args.length - 1];
        await fs.mkdir(path.join(dest, '.git'), { recursive: true });
        return { code: 0, signal: null, timedOut: false, cancelled: false, stdout: '', stderr: '' };
      },
      localGit: async (_cwd, args) => {
        if (args.includes('--git-common-dir')) return commonDir;
        if (args[0] === 'remote') return 'https://example.com/owner/lib.git\n';
        if (args[0] === 'for-each-ref') return `${sha}\n`;
        if (args[0] === 'cat-file') return `${sha} commit 100\n`;
        if (args[0] === 'rev-parse') return `${sha}\n`;
        return '';
      },
      ensureParentDirectories: async () => {},
      safeRevoke: async () => false,
      quarantineAndClean: async () => ({ removed: true }),
      directoryIdentity: (stats) => `${stats.dev}:${stats.ino}`,
      operationError: (code, message) => Object.assign(new Error(message), { code }),
      rethrow: (error) => { throw error; },
      errorFields: (cause) => (cause && typeof cause === 'object' ? cause : {}),
      phaseError: () => null,
      awaitPhase: async (work) => work(),
      awaitMutation: async (work, _controls, _deadline, record) => {
        const value = await work();
        await record(value);
        return value;
      },
    });

    expect(transferCalls).toHaveLength(2);
    expect(transferCalls[1]).not.toContain('--reference-if-able');
    expect(await fs.stat(path.join(childDirectory, '.git')).then((s) => s.isDirectory())).toBe(true);
  });
});
