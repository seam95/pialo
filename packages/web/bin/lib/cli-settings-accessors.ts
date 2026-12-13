import type { promises as FsPromises } from 'node:fs';
import type Path from 'node:path';
import { parseJsonFileText, type JsonValue } from '../../server/lib/shared/json-values.js';
import { withFileLock } from '../../server/lib/settings/file-lock.js';
import { mergeOwnedSettings } from '../../server/lib/settings/settings-reconciliation.js';
import type { SettingsDocument } from '../../server/lib/settings/settings-helpers.js';
import type { RelayLegacySettings } from '../../server/lib/relay/key-store.js';

export interface SettingsAccessorsDependencies {
  fsPromises: Pick<typeof FsPromises, 'readFile' | 'mkdir' | 'rename' | 'copyFile' | 'rm' | 'writeFile' | 'chmod' | 'open' | 'stat' | 'unlink'>;
  path: Pick<typeof Path, 'join' | 'dirname'>;
  dataDir: string;
  settingsFileName: string;
}

function hasSettingsErrorCode(value: unknown): value is { code?: unknown } {
  return Boolean(value) && typeof value === 'object';
}

function isSettingsObject(value: unknown): value is SettingsDocument {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export const createSettingsAccessors = ({ fsPromises, path, dataDir, settingsFileName }: SettingsAccessorsDependencies) => {
  const settingsPath = path.join(dataDir, settingsFileName);
  const lockPath = path.join(path.dirname(settingsPath), '.settings-write.lock');

  const readSettingsFromDiskMigrated = async (): Promise<JsonValue> => {
    try {
      return parseJsonFileText(await fsPromises.readFile(settingsPath, 'utf8'));
    } catch {
      return {};
    }
  };

  const readSettingsStrict = async (): Promise<SettingsDocument> => {
    let raw;
    try {
      raw = await fsPromises.readFile(settingsPath, 'utf8');
    } catch (error) {
      if (hasSettingsErrorCode(error) && error.code === 'ENOENT') {
        return {};
      }
      throw error;
    }
    const corruptSettingsError = (cause: unknown) =>
      new Error(`Settings file is corrupt or unreadable: ${settingsPath} (fix or remove it, then retry)`, { cause });

    let parsed: unknown;
    try {
      parsed = parseJsonFileText(raw);
    } catch (error) {
      throw corruptSettingsError(error);
    }
    if (!isSettingsObject(parsed)) {
      throw corruptSettingsError(new Error('non-object payload'));
    }
    return parsed;
  };

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const isTransientWindowsReplaceError = (error: unknown): error is { code: 'EPERM' | 'EACCES' | 'EBUSY' } => {
    if (process.platform !== 'win32' || !hasSettingsErrorCode(error)) {
      return false;
    }
    return error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'EBUSY';
  };

  const replaceFile = async (tmp: string, target: string) => {
    const maxAttempts = process.platform === 'win32' ? 6 : 1;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await fsPromises.rename(tmp, target);
        return;
      } catch (error) {
        lastError = error;
        if (!isTransientWindowsReplaceError(error) || attempt === maxAttempts) {
          break;
        }
        await sleep(25 * attempt);
      }
    }

    if (!isTransientWindowsReplaceError(lastError)) {
      throw lastError;
    }

    await fsPromises.copyFile(tmp, target);
    await fsPromises.rm(tmp, { force: true });
  };

  const flushFile = async (filePath: string) => {
    const handle = await fsPromises.open(filePath, 'r+');
    try {
      try {
        await handle.datasync();
      } catch {
        await handle.sync().catch(() => undefined);
      }
    } finally {
      await handle.close().catch(() => undefined);
    }
  };

  const writeSettingsToDisk = async (
    settings: JsonValue | RelayLegacySettings,
    options?: { ownedKeys?: Iterable<string> | null },
  ) => {
    const directory = path.dirname(settingsPath);
    const created = await fsPromises.mkdir(directory, { recursive: true, mode: 0o700 });
    if (created && process.platform !== 'win32') {
      await fsPromises.chmod(directory, 0o700);
    }
    await withFileLock(lockPath, async () => {
      const payload = options?.ownedKeys && isSettingsObject(settings)
        ? mergeOwnedSettings(await readSettingsStrict(), settings, options.ownedKeys)
        : settings;
      const tmp = `${settingsPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        await fsPromises.writeFile(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
        await flushFile(tmp);
        if (process.platform !== 'win32') {
          await fsPromises.chmod(tmp, 0o600);
        }
        await replaceFile(tmp, settingsPath);
        if (process.platform !== 'win32') {
          await fsPromises.chmod(settingsPath, 0o600);
        }
      } catch (error) {
        await fsPromises.rm(tmp, { force: true }).catch(() => undefined);
        throw error;
      }
    }, { fsPromises });
  };

  return { readSettingsFromDiskMigrated, readSettingsStrict, writeSettingsToDisk };
};
