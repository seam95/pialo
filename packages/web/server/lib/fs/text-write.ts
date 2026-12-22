import { createHash } from 'node:crypto';
import type fsModule from 'node:fs/promises';
import type pathModule from 'node:path';

import { decodeText, detectTextEncoding, encodeText, resolveWriteEncoding, type TextEncoding } from './text-encoding.js';

type TextWriteFs = Pick<typeof fsModule, 'mkdir' | 'open' | 'readFile' | 'writeFile'>;

export interface TextWriteRuntimeOptions {
  fsPromises: TextWriteFs;
  path: Pick<typeof pathModule, 'dirname'>;
}

export class FileExistsError extends Error {}

const BYTE_ORDER_MARK = '\uFEFF';

const isErrorWithCode = (value: unknown): value is { code: string } => (
  value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
);

const toBytes = (raw: Buffer | string): Buffer => (Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8'));

export const createTextWriteScheduler = () => {
  const tails = new Map<string, Promise<unknown>>();

  const schedule = <Result>(key: string, task: () => Promise<Result>): Promise<Result> => {
    const previous = tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.then(() => undefined, () => undefined);
    tails.set(key, tail);
    void tail.finally(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  };

  return { schedule };
};

const sha256Hex = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

export const createTextWriteRuntime = ({ fsPromises, path }: TextWriteRuntimeOptions) => {
  const scheduler = createTextWriteScheduler();

  const writeNow = async (filePath: string, content: string, expectedEncoding?: TextEncoding): Promise<{ sha256: string }> => {
    const rawExisting = await fsPromises.readFile(filePath).catch(() => null);
    const existing = rawExisting === null ? null : toBytes(rawExisting);
    const onDisk = existing ? decodeText(existing, detectTextEncoding(existing)) : null;
    // external: https://encoding.spec.whatwg.org/#utf-8-decode A browser's UTF-8 decode drops a leading byte order mark, so its save comes without the file's mark.
    const text = onDisk?.startsWith(BYTE_ORDER_MARK) && !content.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK + content : content;
    if (onDisk === text) return { sha256: sha256Hex(existing ?? Buffer.alloc(0)) };
    const data = encodeText(text, resolveWriteEncoding(existing, expectedEncoding));
    await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
    let handle;
    try {
      handle = await fsPromises.open(filePath, 'r+');
    } catch (error) {
      if (!isErrorWithCode(error) || error.code !== 'ENOENT') throw error;
      handle = await fsPromises.open(filePath, 'wx', 0o666);
    }

    try {
      await handle.writeFile(data);
      await handle.truncate(data.byteLength);
    } finally {
      await handle.close().catch(() => undefined);
    }
    return { sha256: sha256Hex(data) };
  };

  const createNow = async (filePath: string) => {
    try {
      await fsPromises.writeFile(filePath, '', { flag: 'wx' });
    } catch (error) {
      if (isErrorWithCode(error) && error.code === 'EEXIST') throw new FileExistsError(filePath);
      throw error;
    }
  };

  return {
    run: scheduler.schedule,
    write: writeNow,
    create: createNow,
  };
};
