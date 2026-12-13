import type cryptoModule from 'node:crypto';
import type fsModule from 'node:fs/promises';
import type pathModule from 'node:path';

import type { SettingsDocument } from './settings-helpers.js';
import { parseJsonFileText, stripByteOrderMark } from '../shared/json-values.js';

type StateFs = Pick<typeof fsModule, 'readFile' | 'rename' | 'stat'>;

export interface SettingsFileRevision {
  exists: boolean;
  mtimeMs: number;
  size: number;
  hash: string;
}

export type SettingsFileRead =
  | { status: 'ok'; text: string; document: SettingsDocument; revision: SettingsFileRevision }
  | { status: 'missing'; revision: SettingsFileRevision }
  | { status: 'invalid'; revision: SettingsFileRevision };

export interface SettingsFileStateOptions {
  fsPromises: StateFs;
  path: Pick<typeof pathModule, 'basename'>;
  crypto: Pick<typeof cryptoModule, 'createHash'>;
  now?: () => number;
  onSetAside?: (damagedFileName: string) => void;
  withRecoveryLock?: <Result>(filePath: string, task: () => Promise<Result>) => Promise<Result>;
}

const isErrorWithCode = (value: unknown): value is { code: string } => (
  value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
);

const isSettingsDocument = (value: unknown): value is SettingsDocument => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

const emptyRevision: SettingsFileRevision = { exists: false, mtimeMs: 0, size: 0, hash: '' };

const damagedStamp = (now: number) => new Date(now).toISOString().replace(/[:.]/g, '-');

export const createSettingsFileState = ({
  fsPromises,
  path,
  crypto,
  now = Date.now,
  onSetAside = () => {},
  withRecoveryLock = (_filePath, task) => task(),
}: SettingsFileStateOptions) => {
  const setAside: string[] = [];
  const contents = new Map<string, string>();
  const accepted = new Map<string, SettingsDocument>();
  const hashOf = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

  const revisionFor = async (filePath: string, text: string): Promise<SettingsFileRevision> => {
    const stats = await fsPromises.stat(filePath).catch(() => null);
    return {
      exists: stats !== null,
      mtimeMs: stats?.mtimeMs ?? 0,
      size: stats?.size ?? 0,
      hash: hashOf(text),
    };
  };

  const isBlankOrNull = (text: string) => stripByteOrderMark(text).replace(/\0/g, '').trim() === '';

  const setAsideIfDamaged = async (filePath: string, text: string): Promise<'ok' | 'missing' | 'recovered'> => {
    if (!isBlankOrNull(text)) return 'ok';
    return withRecoveryLock(filePath, async () => {
      let confirmed: string;
      try {
        confirmed = (await fsPromises.readFile(filePath)).toString('utf8');
      } catch (error) {
        if (isErrorWithCode(error) && error.code === 'ENOENT') {
          return 'missing';
        }
        throw error;
      }
      if (!isBlankOrNull(confirmed)) {
        return 'recovered';
      }
      const damagedPath = `${filePath}.damaged-${damagedStamp(now())}`;
      try {
        await fsPromises.rename(filePath, damagedPath);
        const name = path.basename(damagedPath);
        setAside.push(name);
        onSetAside(name);
      } catch {
        return 'ok';
      }
      return 'missing';
    });
  };

  const read = async (filePath: string): Promise<SettingsFileRead> => {
    let bytes: Buffer;
    try {
      bytes = await fsPromises.readFile(filePath);
    } catch (error) {
      if (isErrorWithCode(error) && error.code === 'ENOENT') {
        return { status: 'missing', revision: emptyRevision };
      }
      throw error;
    }

    let text = bytes.toString('utf8');
    const disposition = await setAsideIfDamaged(filePath, text);
    if (disposition === 'missing') {
      return { status: 'missing', revision: emptyRevision };
    }
    if (disposition === 'recovered') {
      try {
        text = (await fsPromises.readFile(filePath)).toString('utf8');
      } catch (error) {
        if (isErrorWithCode(error) && error.code === 'ENOENT') {
          return { status: 'missing', revision: emptyRevision };
        }
        throw error;
      }
    }
    const revision = await revisionFor(filePath, text);
    const unchanged = contents.get(filePath) === text;
    const cached = unchanged ? accepted.get(filePath) : undefined;
    if (cached) {
      return { status: 'ok', text, document: structuredClone(cached), revision };
    }
    try {
      const parsed: unknown = parseJsonFileText(text);
      if (!isSettingsDocument(parsed)) {
        contents.delete(filePath);
        accepted.delete(filePath);
        return { status: 'invalid', revision };
      }
      contents.set(filePath, text);
      accepted.set(filePath, parsed);
      return { status: 'ok', text, document: structuredClone(parsed), revision };
    } catch {
      contents.delete(filePath);
      accepted.delete(filePath);
      return { status: 'invalid', revision };
    }
  };

  return {
    read,
    setAsideFiles: () => setAside.splice(0),
  };
};

export type SettingsFileState = ReturnType<typeof createSettingsFileState>;
