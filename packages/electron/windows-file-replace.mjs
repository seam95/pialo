import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const WINDOWS_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1_000, 1_000];
const READ_RETRY_DELAYS_MS = [50, 100, 200, 400];

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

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
  const wait = options.wait ?? syncWait;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return JSON.parse(readFileSync(filePath, 'utf8'));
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
