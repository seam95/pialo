import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { SimpleGit } from 'simple-git';
import { isGitString } from './input-guards.js';

type OpenRepository = (directory: string) => Promise<{ git: Pick<SimpleGit, 'raw'> }>;
type StartGit = (directory: string, args: string[]) => ChildProcessWithoutNullStreams | Promise<ChildProcessWithoutNullStreams>;

const STASH_COMMIT_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const STASH_POSITION = /^stash@\{\d+\}$/;
const FIELD_SEPARATOR = '\x1f';
const NOT_LISTED = 'This stash is no longer in the list';
const LIST_CHANGED = 'The stash list changed while this stash was being dropped';
const PREPARE_TIMEOUT_MS = 10_000;

type StashOptions = { ref?: unknown };
type StashEntry = { ref: string; message: string; relativeTime: string; hash: string };
type StashError = Error & { code?: string; statusCode?: number; applied?: boolean };

const fail = (message: string, fields: { code?: string; statusCode?: number; applied?: boolean } = {}): StashError => (
  Object.assign(new Error(message), fields)
);

const requestedRef = ({ ref }: StashOptions) => {
  if (ref === undefined) return 'stash@{0}';
  const trimmed = isGitString(ref) ? ref.trim() : '';
  if (!STASH_POSITION.test(trimmed) && !STASH_COMMIT_HASH.test(trimmed)) {
    throw fail('Invalid stash reference', { statusCode: 400 });
  }
  return trimmed;
};

export function createStashOperations(openRepository: OpenRepository, startGit?: StartGit) {
  async function readStashes(git: Pick<SimpleGit, 'raw'>): Promise<StashEntry[]> {
    const output = await git.raw(['stash', 'list', '--format=%gd%x1f%H%x1f%cr%x1f%gs']);
    return String(output || '')
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => {
        const [ref = '', hash = '', relativeTime = '', ...messageParts] = line.split(FIELD_SEPARATOR);
        return { ref: ref.trim(), message: messageParts.join(FIELD_SEPARATOR).trim(), relativeTime, hash };
      })
      .filter((entry) => entry.ref);
  }

  async function listStashes(directory: string) {
    const { git } = await openRepository(directory);
    return readStashes(git);
  }

  async function deleteSingleRefWithRecheck(
    directory: string,
    git: Pick<SimpleGit, 'raw'>,
    entry: StashEntry,
    runStartGit: StartGit,
    apply?: () => Promise<void>,
  ) {
    const child = await runStartGit(directory, ['update-ref', '--stdin']);
    let stdout = '';
    let stderr = '';
    let closed = false;
    let closeCode: number | null = null;
    let resolvePrepared: (locked: boolean) => void = () => {};
    let preparedSettled = false;
    const prepared = new Promise<boolean>((resolve) => { resolvePrepared = resolve; });
    const settlePrepared = (locked: boolean) => {
      if (preparedSettled) return;
      preparedSettled = true;
      resolvePrepared(locked);
    };
    const closePromise = new Promise<void>((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        closed = true;
        settlePrepared(false);
        resolve();
      };
      child.on('error', (error) => { stderr ||= error.message; finish(); });
      child.on('close', (code) => { closeCode = code; finish(); });
    });
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
      if (stdout.includes('prepare: ok\n')) settlePrepared(true);
    });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => settlePrepared(false), PREPARE_TIMEOUT_MS);
    const stopChild = async () => {
      try { child.stdin.end('abort\n'); } catch { void 0; }
      await Promise.race([closePromise, new Promise((resolve) => setTimeout(resolve, 1000))]);
      if (!closed) {
        try { child.kill('SIGKILL'); } catch { void 0; }
        await Promise.race([closePromise, new Promise((resolve) => setTimeout(resolve, 1000))]);
      }
    };
    try {
      child.stdin.write(`start\ndelete refs/stash ${entry.hash}\nprepare\n`);
      const locked = await prepared;
      clearTimeout(timer);
      if (!locked) {
        await stopChild();
        throw new Error(stderr.trim() || stdout.trim() || `git update-ref --stdin did not lock refs/stash within ${PREPARE_TIMEOUT_MS / 1000} seconds`);
      }
      let failure: Error | undefined;
      try {
        if (closed) throw new Error(stderr.trim() || 'Git released the stash lock');
        const rows = await readStashes(git);
        const matches = rows.filter((row) => row.hash === entry.hash);
        if (matches.length === 0) throw fail(NOT_LISTED, { code: 'STASH_NOT_LISTED' });
        if (rows.length !== 1 || matches[0]?.message !== entry.message) throw fail(LIST_CHANGED, { code: 'STASH_LIST_CHANGED' });
        if (closed) throw new Error(stderr.trim() || 'Git released the stash lock');
        await apply?.();
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
      }
      if (closed) throw failure ?? new Error(stderr.trim() || `git update-ref --stdin exited with code ${closeCode ?? 'unknown'}`);
      if (failure) {
        await stopChild();
        throw failure;
      }
      child.stdin.end('commit\n');
      await closePromise;
      if (!stdout.includes('commit: ok\n')) {
        throw new Error(stderr.trim() || `Git did not acknowledge the stash deletion (exit ${closeCode ?? 'unknown'})`);
      }
    } finally {
      clearTimeout(timer);
      if (!closed) {
        try { child.kill('SIGKILL'); } catch { void 0; }
      }
    }
  }

  async function resolveHashTarget(git: Pick<SimpleGit, 'raw'>, ref: string) {
    const rows = await readStashes(git);
    const matches = rows.filter((stash) => stash.hash === ref);
    if (matches.length === 0) throw fail(NOT_LISTED, { code: 'STASH_NOT_LISTED' });
    if (matches.length > 1) throw new Error('This stash is listed more than once; use git to pick the entry');
    const [entry] = matches;
    if (!entry) throw fail(NOT_LISTED, { code: 'STASH_NOT_LISTED' });
    return { entry, rows };
  }

  async function dropMatchedEntry(directory: string, git: Pick<SimpleGit, 'raw'>, entry: StashEntry, rows: StashEntry[]) {
    if (startGit && rows.length === 1) {
      try {
        await deleteSingleRefWithRecheck(directory, git, entry, startGit);
      } catch (error) {
        const reason = (error instanceof Error ? error.message : String(error)).trim();
        if (reason === NOT_LISTED) throw fail(NOT_LISTED, { code: 'STASH_NOT_LISTED' });
        if (reason === LIST_CHANGED || /cannot lock ref 'refs\/stash': is at [0-9a-f]+ but expected [0-9a-f]+/.test(reason)) {
          throw fail(LIST_CHANGED, { code: 'STASH_LIST_CHANGED' });
        }
        throw error;
      }
      return;
    }
    const verifiedHash = (await git.raw(['rev-parse', '--verify', entry.ref])).trim();
    if (verifiedHash !== entry.hash) throw fail(LIST_CHANGED, { code: 'STASH_LIST_CHANGED' });
    await git.raw(['stash', 'drop', entry.ref]);
  }

  async function stashApply(directory: string, options: StashOptions = {}) {
    const { git } = await openRepository(directory);
    const ref = requestedRef(options);
    await git.raw(['stash', 'apply', '--index', ref]).catch(async () => {
      await git.raw(['stash', 'apply', ref]);
    });
    return { success: true, ref };
  }

  async function stashDrop(directory: string, options: StashOptions = {}) {
    const { git } = await openRepository(directory);
    const ref = requestedRef(options);
    if (!STASH_COMMIT_HASH.test(ref)) {
      await git.raw(['stash', 'drop', ref]);
      return { success: true, ref };
    }
    const { entry, rows } = await resolveHashTarget(git, ref);
    await dropMatchedEntry(directory, git, entry, rows);
    return { success: true, ref };
  }

  async function stashPop(directory: string, options: StashOptions = {}) {
    const ref = requestedRef(options);
    const { git } = await openRepository(directory);
    if (!STASH_COMMIT_HASH.test(ref)) {
      await stashApply(directory, { ref });
      await git.raw(['stash', 'drop', ref]);
      return { success: true, ref };
    }
    const { entry, rows } = await resolveHashTarget(git, ref);
    if (startGit && rows.length === 1) {
      let applied = false;
      try {
        await deleteSingleRefWithRecheck(directory, git, entry, startGit, async () => {
          await git.raw(['stash', 'apply', '--index', entry.hash]).catch(async () => {
            await git.raw(['stash', 'apply', entry.hash]);
          });
          applied = true;
        });
      } catch (error) {
        if (!applied) throw error;
        const reason = (error instanceof Error ? error.message : String(error)).trim();
        throw fail(`The changes are applied, but Git did not confirm the stash was dropped: ${reason}`, { applied: true });
      }
      return { success: true, ref };
    }
    await stashApply(directory, { ref });
    const latest = await resolveHashTarget(git, ref);
    await dropMatchedEntry(directory, git, latest.entry, latest.rows);
    return { success: true, ref };
  }

  return { listStashes, stashApply, stashDrop, stashPop };
}
