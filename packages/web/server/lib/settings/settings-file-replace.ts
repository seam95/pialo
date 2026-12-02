import type fsModule from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';

type ReplaceFs = Pick<typeof fsModule, 'open' | 'rename' | 'rm'> & Partial<Pick<typeof fsModule, 'copyFile'>>;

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

const isTransientReplaceError = (error: unknown): error is { code: string } => (
  isErrorWithCode(error) && TRANSIENT_REPLACE_CODES.has(error.code)
);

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
}: AtomicSettingsWriteDependencies & { filePath: string; text: string }) => {
  const tmp = `${filePath}.tmp-${suffix()}`;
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
        await fsPromises.rename(tmp, filePath);
        return;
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
