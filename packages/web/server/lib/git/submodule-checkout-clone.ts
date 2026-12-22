import type { Stats } from 'node:fs';
import type fs from 'node:fs/promises';
import type path from 'node:path';
import { normalizeGitRemoteEndpoint } from './credential-resolver.js';
import { birthtimeHoldsStill } from './directory-birthtime.js';
import type {
  AuxiliaryAuthority, ExecutionControls, LeasedTransportContext, LocalGitOptions,
  PhaseControls, RunResult, TransportContext,
} from './network-execution-contracts.js';

const SUBMODULE_REFERENCE_LOOKUP_MS = 1_000;
const SUBMODULE_REFERENCE_WORKTREE_LIMIT = 16;
const SUBMODULE_REFERENCE_ATTEMPT_MS = 30_000;
const SUBMODULE_REFERENCE_TIP_LIMIT = 64;
const SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

export interface SubmoduleCloneOptions<Transfer extends { authority: AuxiliaryAuthority; context: LeasedTransportContext }> {
  operationId: string;
  directory: string;
  rootDirectory: string;
  submoduleName: string;
  submodulePath: string;
  childDirectory: string;
  childExists: boolean;
  gitlink: string;
  rawEndpoint: string;
  platform: NodeJS.Platform;
  controls: ExecutionControls;
  deadline: number;
  fsImpl: typeof fs;
  pathImpl: typeof path;
  openTransport: (directory: string) => Promise<Transfer>;
  transferGit: (transfer: Transfer, args: string[], context: TransportContext, deadline: number) => Promise<RunResult>;
  localGit: (directory: string, args: string[], controls: ExecutionControls, deadline: number, options?: LocalGitOptions & { rawOutput?: false }) => Promise<string>;
  ensureParentDirectories: () => Promise<void>;
  safeRevoke: (context: LeasedTransportContext | undefined) => Promise<boolean>;
  quarantineAndClean: (target: string, operationId: string, matches: (moved: string) => Promise<boolean>) => Promise<{ removed: boolean }>;
  directoryIdentity: (stats: Stats, birthtimeHolds: boolean) => string;
  operationError: (code: string, message: string, status: number) => Error;
  rethrow: (error: Error) => never;
  errorFields: (cause: unknown) => { cancelled?: unknown; timedOut?: unknown; code?: unknown };
  phaseError: (controls: PhaseControls | undefined, deadline: number) => Error | null;
  awaitPhase: <Value>(work: () => Value | PromiseLike<Value>, controls: PhaseControls | undefined, deadline: number) => Promise<Value>;
  awaitMutation: <Value>(work: () => Promise<Value>, controls: PhaseControls | undefined, deadline: number, record: (value: Value) => void | Promise<void>) => Promise<Value>;
}

const isSafeSubmoduleName = (name: string, platform: NodeJS.Platform) => (
  name.length > 0 && name.split(/[\\/]/).every((part) => (
    part.length > 0 && part !== '.' && part !== '..' && (platform !== 'win32' || !/[:]|[. ]$/.test(part))
  ))
);

const parseWorktreeRoots = (output: string): string[] => output
  .split(/\r?\n/)
  .filter((line) => line.startsWith('worktree '))
  .map((line) => line.slice('worktree '.length).trim())
  .filter(Boolean);

export async function cloneSubmoduleCheckout<Transfer extends { authority: AuxiliaryAuthority; context: LeasedTransportContext }>({
  operationId, directory, rootDirectory, submoduleName, submodulePath, childDirectory, childExists, gitlink,
  rawEndpoint, platform, controls, deadline, fsImpl, pathImpl, openTransport, transferGit, localGit,
  ensureParentDirectories, safeRevoke, quarantineAndClean, directoryIdentity, operationError, rethrow,
  errorFields, phaseError, awaitPhase, awaitMutation,
}: SubmoduleCloneOptions<Transfer>): Promise<void> {
  const findReferenceStore = async (): Promise<string | null> => {
    const lookupDeadline = Math.min(deadline, Date.now() + SUBMODULE_REFERENCE_LOOKUP_MS);
    const commonOutput = await localGit(directory, ['rev-parse', '--path-format=absolute', '--git-common-dir'], controls, lookupDeadline).catch(() => '');
    const common = commonOutput.replace(/^--path-format=absolute\r?\n/, '').trim();
    if (common && isSafeSubmoduleName(submoduleName, platform)) {
      const resolvedCommon = pathImpl.isAbsolute(common) ? common : pathImpl.resolve(directory, common);
      const shared = pathImpl.join(resolvedCommon, 'modules', submoduleName);
      if (await awaitPhase(() => fsImpl.lstat(pathImpl.join(shared, 'objects')), controls, lookupDeadline)
        .then((stats) => stats.isDirectory(), () => false)) return shared;
    }
    const listing = await localGit(rootDirectory, ['worktree', 'list', '--porcelain'], controls, lookupDeadline).catch(() => '');
    const roots = parseWorktreeRoots(listing)
      .filter((root) => root !== rootDirectory)
      .slice(0, SUBMODULE_REFERENCE_WORKTREE_LIMIT);
    for (const root of roots) {
      if (phaseError(controls, lookupDeadline)) return null;
      const candidate = pathImpl.join(root, submodulePath);
      const objectsDir = pathImpl.join(candidate, '.git', 'objects');
      if (await awaitPhase(() => fsImpl.lstat(objectsDir), controls, lookupDeadline)
        .then((stats) => stats.isDirectory(), () => false)) return candidate;
    }
    return null;
  };

  const readReference = async (): Promise<{ store: string; advertisedTips: string[] } | null> => {
    const store = await findReferenceStore().catch(() => null);
    if (!store) return null;
    const remoteOutput = await localGit(store, ['remote', 'get-url', 'origin'], controls, deadline).catch(() => '');
    const remote = remoteOutput.trim();
    if (!remote) return null;
    try {
      const candidate = normalizeGitRemoteEndpoint(remote);
      const expected = normalizeGitRemoteEndpoint(rawEndpoint);
      if (candidate.protocol !== expected.protocol || candidate.host !== expected.host || candidate.path !== expected.path) {
        return null;
      }
    } catch {
      return null;
    }
    const tipsOutput = await localGit(
      store,
      ['for-each-ref', `--count=${SUBMODULE_REFERENCE_TIP_LIMIT}`, '--format=%(objectname)', 'refs/'],
      controls,
      deadline,
    ).catch(() => '');
    const advertisedTips = [...new Set(tipsOutput.split(/\r?\n/).map((line) => line.trim().toLowerCase()).filter((sha) => SHA_PATTERN.test(sha)))];
    return advertisedTips.length > 0 ? { store, advertisedTips } : null;
  };

  const transfer = await openTransport(directory);
  if (transfer.authority.transportMode === 'managed') await controls.markStepCompleted('authenticated');
  let childHead = '';
  let keepChild = childExists;
  let childIdentity: string | undefined;
  let childBirthtimeHolds = false;
  let leasedContext: LeasedTransportContext | undefined = transfer.context;
  let clonedGitIdentity: string | undefined;
  let clonedGitBirthtimeHolds = false;
  const recordClonedGit = async () => {
    const gitPath = pathImpl.join(childDirectory, '.git');
    const stats = await fsImpl.lstat(gitPath).catch(() => null);
    if (stats?.isDirectory() && !stats.isSymbolicLink()) {
      clonedGitBirthtimeHolds = await birthtimeHoldsStill(fsImpl, pathImpl, gitPath);
      clonedGitIdentity = directoryIdentity(await fsImpl.lstat(gitPath), clonedGitBirthtimeHolds);
    }
  };

  try {
    if (!childExists) {
      await ensureParentDirectories();
      await awaitMutation(() => fsImpl.mkdir(childDirectory), controls, deadline, async () => {
        const stats = await fsImpl.lstat(childDirectory);
        if (stats.isSymbolicLink() || !stats.isDirectory()) {
          throw operationError('CONFLICT', 'Submodule checkout path ownership changed', 409);
        }
        childBirthtimeHolds = await birthtimeHoldsStill(fsImpl, pathImpl, childDirectory);
        childIdentity = directoryIdentity(await fsImpl.lstat(childDirectory), childBirthtimeHolds);
      });
    }

    const clone = (
      attempt: Transfer,
      destination: string,
      cloneDeadline: number,
      reference?: { store: string; advertisedTips: string[] },
    ) => {
      const env: TransportContext['env'] = { ...attempt.context.env, GIT_LFS_SKIP_SMUDGE: '1' };
      if (reference) {
        env.GIT_NO_REPLACE_OBJECTS = '1';
        env.GIT_NO_LAZY_FETCH = '1';
      }
      return transferGit(attempt, [
        ...(reference ? [
          '-c', 'fetch.negotiationAlgorithm=noop',
          '-c', `core.alternateRefsCommand=printf '${reference.advertisedTips.join('\\n')}\\n'`,
        ] : []),
        'clone', '--no-checkout', '--no-tags',
        ...(reference ? ['--reference-if-able', reference.store, '--dissociate'] : []),
        '--', rawEndpoint, destination,
      ], { ...attempt.context, env }, cloneDeadline);
    };

    const reference = await readReference();
    let cloned = false;
    if (reference) {
      let staging: string | undefined;
      try {
        staging = await fsImpl.mkdtemp(pathImpl.join(pathImpl.dirname(childDirectory), '.pialo-submodule-'));
        const stagingDestination = pathImpl.join(staging, 'checkout');
        const attemptDeadline = Math.min(deadline, Date.now() + SUBMODULE_REFERENCE_ATTEMPT_MS);
        await clone(transfer, stagingDestination, attemptDeadline, reference);
        const destinationStats = await awaitPhase(() => fsImpl.lstat(childDirectory), controls, deadline);
        if (!destinationStats.isDirectory() || (await awaitPhase(() => fsImpl.readdir(childDirectory), controls, deadline)).length > 0) {
          throw operationError('CONFLICT', 'Submodule checkout path changed or is not empty', 409);
        }
        await awaitMutation(
          () => fsImpl.rename(pathImpl.join(stagingDestination, '.git'), pathImpl.join(childDirectory, '.git')),
          controls,
          deadline,
          recordClonedGit,
        );
        cloned = true;
      } catch (cause) {
        const fields = errorFields(cause);
        if (fields.cancelled || fields.timedOut || phaseError(controls, deadline)) throw cause;
        if (fields.code === 'CONFLICT') throw cause;
      } finally {
        if (staging) await fsImpl.rm(staging, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (!cloned) {
      await clone(transfer, childDirectory, deadline);
      await recordClonedGit();
    }

    await controls.markStepCompleted('transferred');
    const gitlinkObject = await localGit(childDirectory, ['cat-file', '--batch-check'], controls, deadline, {
      input: Buffer.from(`${gitlink}\n`),
    });
    if (gitlinkObject === `${gitlink} missing\n`) {
      const cloneContext = leasedContext;
      leasedContext = undefined;
      if (await safeRevoke(cloneContext)) rethrow(operationError('UNKNOWN', 'Submodule credential cleanup failed', 500));
      const fetchTransfer = await openTransport(childDirectory);
      leasedContext = fetchTransfer.context;
      await transferGit(fetchTransfer, [
        'fetch', '--no-tags', '--no-recurse-submodules', '--', rawEndpoint, gitlink,
      ], { ...fetchTransfer.context, env: { ...fetchTransfer.context.env, GIT_LFS_SKIP_SMUDGE: '1' } }, deadline);
    }
    await localGit(childDirectory, ['checkout', '--force', '--detach', gitlink], controls, deadline, { disableLfsFilters: true });
    childHead = (await localGit(childDirectory, ['rev-parse', '--verify', 'HEAD'], controls, deadline)).trim().toLowerCase();
    if (childHead !== gitlink) {
      throw Object.assign(new Error('Submodule checkout does not match its gitlink'), { code: 'INVALID_SUBMODULE_GITLINK' });
    }
    keepChild = true;
  } finally {
    const cleanupFailed = await safeRevoke(leasedContext);
    if (!keepChild && childIdentity) {
      const cleanup = await quarantineAndClean(childDirectory, operationId, async (moved) => {
        const stats = await fsImpl.lstat(moved);
        return stats.isDirectory() && directoryIdentity(stats, childBirthtimeHolds) === childIdentity;
      });
      if (!cleanup.removed) rethrow(operationError('UNKNOWN', 'Submodule checkout cleanup failed', 500));
    }
    if (childHead !== gitlink && clonedGitIdentity) {
      const cleanup = await quarantineAndClean(pathImpl.join(childDirectory, '.git'), operationId, async (moved) => {
        const stats = await fsImpl.lstat(moved);
        return stats.isDirectory() && directoryIdentity(stats, clonedGitBirthtimeHolds) === clonedGitIdentity;
      });
      if (!cleanup.removed) rethrow(operationError('UNKNOWN', 'Submodule checkout cleanup failed', 500));
    }
    if (cleanupFailed) rethrow(operationError('UNKNOWN', 'Submodule credential cleanup failed', 500));
  }
}
