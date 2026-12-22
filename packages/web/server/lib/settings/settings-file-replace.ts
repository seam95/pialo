import type fsModule from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';

type ReplaceFs = Pick<typeof fsModule, 'open' | 'rename' | 'rm'>
  & Partial<Pick<typeof fsModule, 'copyFile' | 'mkdir' | 'lstat' | 'realpath' | 'readlink'>>;

export interface AtomicSettingsWriteDependencies {
  fsPromises: ReplaceFs;
  platform?: NodeJS.Platform;
  sleep?: (ms: number) => Promise<void>;
  suffix?: () => string;
}

const isErrorWithCode = (value: unknown): value is { code: string } => (
  value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
);

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const TRANSIENT_REPLACE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const WINDOWS_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1_000, 1_000];
const MAX_SYMLINK_DEPTH = 40;

const isTransientReplaceError = (error: unknown): error is { code: string } => (
  isErrorWithCode(error) && TRANSIENT_REPLACE_CODES.has(error.code)
);

const nextSymlinkPath = async (
  current: string,
  target: string,
  realpath: NonNullable<ReplaceFs['realpath']>,
): Promise<string> => {
  if (path.isAbsolute(target)) return target;
  const directory = path.dirname(current);
  let physicalDirectory = directory;
  try {
    physicalDirectory = await realpath(directory);
  } catch (error) {
    if (!isErrorWithCode(error) || error.code !== 'ENOENT') throw error;
  }
  return path.resolve(physicalDirectory, target);
};

const resolveDanglingSymlinkTarget = async (
  filePath: string,
  lstat: NonNullable<ReplaceFs['lstat']>,
  realpath: NonNullable<ReplaceFs['realpath']>,
  readlink: NonNullable<ReplaceFs['readlink']>,
): Promise<string> => {
  let current = filePath;
  for (let depth = 0; depth < MAX_SYMLINK_DEPTH; depth += 1) {
    let stat;
    try {
      stat = await lstat(current);
    } catch (error) {
      if (isErrorWithCode(error) && error.code === 'ENOENT') return current;
      throw error;
    }
    if (!stat.isSymbolicLink()) return current;
    current = await nextSymlinkPath(current, await readlink(current), realpath);
  }
  throw Object.assign(new Error(`Too many levels of symbolic links: ${filePath}`), { code: 'ELOOP' });
};

export const resolveAtomicTargetPath = async (filePath: string, fsPromises: ReplaceFs): Promise<string> => {
  const { lstat, realpath, readlink } = fsPromises;
  if (!lstat || !realpath || !readlink) return filePath;
  let linkStat;
  try {
    linkStat = await lstat(filePath);
  } catch (error) {
    if (isErrorWithCode(error) && error.code === 'ENOENT') return filePath;
    throw error;
  }
  if (!linkStat.isSymbolicLink()) return filePath;
  try {
    return await realpath(filePath);
  } catch (error) {
    if (!isErrorWithCode(error) || error.code !== 'ENOENT') throw error;
  }
  return resolveDanglingSymlinkTarget(filePath, lstat, realpath, readlink);
};

const flushHandle = async (handle: Pick<FileHandle, 'datasync' | 'sync'>) => {
  try {
    await handle.datasync();
  } catch {
    await handle.sync().catch(() => undefined);
  }
};

export const writeSettingsFileAtomic = async ({
  filePath,
  text,
  fsPromises,
  platform = process.platform,
  sleep = defaultSleep,
  suffix = () => `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
}: AtomicSettingsWriteDependencies & { filePath: string; text: string }): Promise<string> => {
  const targetPath = await resolveAtomicTargetPath(filePath, fsPromises);
  if (targetPath !== filePath && fsPromises.mkdir) {
    await fsPromises.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  }
  const tmp = `${targetPath}.tmp-${suffix()}`;
  try {
    const handle = await fsPromises.open(tmp, 'w', 0o600);
    try {
      await handle.writeFile(text, 'utf8');
      await flushHandle(handle);
    } finally {
      await handle.close().catch(() => undefined);
    }

    for (let attempt = 0; ; attempt += 1) {
      try {
        await fsPromises.rename(tmp, targetPath);
        return targetPath;
      } catch (error) {
        const delay = platform === 'win32' ? WINDOWS_RETRY_DELAYS_MS[attempt] : undefined;
        if (delay === undefined || !isTransientReplaceError(error)) {
          throw error;
        }
        await sleep(delay);
      }
    }
  } catch (error) {
    await fsPromises.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
};
