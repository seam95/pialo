import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const WINDOWS_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1_000, 1_000];
const READ_RETRY_DELAYS_MS = [50, 100, 200, 400];
const BYTE_ORDER_MARK = '\uFEFF';

export const parseJsonFileText = (text) => JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const readOwnerToken = (raw) => {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed?.token === 'string' && parsed.token.length > 0 ? parsed.token : null;
  } catch {
    return null;
  }
};

export const withSettingsFileLock = async (settingsFilePath, task, options = {}) => {
  const fileSystem = options.fs ?? fsp;
  const lockPath = path.join(path.dirname(settingsFilePath), '.settings-write.lock');
  const waitMs = options.waitMs ?? 10_000;
  const staleMs = options.staleMs ?? 60_000;
  const pollMs = options.pollMs ?? 25;
  const now = options.now ?? Date.now;
  const wait = options.wait ?? sleep;

  await fileSystem.mkdir(path.dirname(lockPath), { recursive: true, mode: 0o700 }).catch(() => undefined);
  const ownerToken = `${process.pid}-${now()}-${crypto.randomUUID()}`;
  const deadline = now() + waitMs;
  let staleReclaims = 0;
  let handle;
  for (;;) {
    try {
      handle = await fileSystem.open(lockPath, 'wx', 0o600);
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const stats = await fileSystem.stat(lockPath).catch(() => null);
      if (stats && now() - stats.mtimeMs > staleMs && staleReclaims === 0) {
        const unlinked = await fileSystem.unlink(lockPath).then(() => true, () => false);
        staleReclaims += 1;
        if (unlinked) continue;
      }
      if (now() >= deadline) {
        throw new Error('Settings are busy in another process; retry in a moment');
      }
      await wait(pollMs);
    }
  }

  let acquiredStat = null;
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, token: ownerToken, at: now() }), 'utf8');
    if (typeof handle.stat === 'function') {
      acquiredStat = await handle.stat().catch(() => null);
    }
    await handle.close().catch(() => undefined);
    return await task();
  } finally {
    await handle.close().catch(() => undefined);
    let ownsLock = true;
    const currentStats = await fileSystem.stat(lockPath).catch(() => null);
    if (!currentStats) {
      ownsLock = false;
    } else if (acquiredStat && (currentStats.dev !== acquiredStat.dev || currentStats.ino !== acquiredStat.ino)) {
      ownsLock = false;
    } else if (typeof fileSystem.readFile === 'function') {
      const contents = await fileSystem.readFile(lockPath, 'utf8').catch(() => null);
      const diskToken = contents === null ? null : readOwnerToken(contents);
      if (diskToken !== null && diskToken !== ownerToken) {
        ownsLock = false;
      }
    }
    if (ownsLock) {
      await fileSystem.unlink(lockPath).catch(() => undefined);
    }
  }
};

export const mutateJsonFileLocked = async (filePath, readRoot, writeRoot, mutator) => (
  withSettingsFileLock(filePath, async () => {
    const current = readRoot();
    const result = await mutator(current);
    await writeRoot(result ?? current);
  })
);

export const persistSettingRootQuietly = async (mutate, warn, message, mutator) => {
  try {
    await mutate(mutator);
  } catch (error) {
    warn(message, error);
  }
};

const isTransientWindowsFileError = (error, platform) => {
  if (platform !== 'win32') return false;
  const code = error?.code;
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
};

export const replaceFileWithRetry = async (source, target, options = {}) => {
  const platform = options.platform ?? process.platform;
  const rename = options.rename ?? fsp.rename;
  const wait = options.wait ?? sleep;

  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      const delay = WINDOWS_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !isTransientWindowsFileError(error, platform)) throw error;
      await wait(delay);
    }
  }
};

const syncWait = (milliseconds) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};

const flushHandle = async (handle) => {
  try {
    await handle.datasync();
  } catch {
    await handle.sync();
  }
};

export const writeFileAtomicWithRetry = async (filePath, text, options = {}) => {
  const fileSystem = options.fs ?? fsp;
  const platform = options.platform ?? process.platform;
  const wait = options.wait ?? sleep;
  await fileSystem.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 }).catch(() => undefined);
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const handle = await fileSystem.open(tmp, 'w', 0o600);
    try {
      await handle.writeFile(text, 'utf8');
      await flushHandle(handle);
    } finally {
      await handle.close();
    }
    if (platform !== 'win32') await fileSystem.chmod(tmp, 0o600).catch(() => undefined);
    await replaceFileWithRetry(tmp, filePath, { platform, rename: fileSystem.rename, wait });
    if (platform !== 'win32') await fileSystem.chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    await fileSystem.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
};

const TRANSIENT_READ_CODES = new Set(['EBUSY', 'EACCES', 'EPERM']);

export const readJsonFileWithRetry = (filePath, options = {}) => {
  const platform = options.platform ?? process.platform;
  const readFileSync = options.readFileSync ?? fs.readFileSync;
  const parse = options.parse ?? parseJsonFileText;
  const wait = options.wait ?? syncWait;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return parse(readFileSync(filePath, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return {};
      const delay = READ_RETRY_DELAYS_MS[attempt];
      const retryable = error instanceof SyntaxError
        || (platform === 'win32' && TRANSIENT_READ_CODES.has(error?.code));
      if (delay === undefined || !retryable) throw error;
      wait(delay);
    }
  }
};
