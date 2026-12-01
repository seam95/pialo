import type fsModule from 'node:fs/promises';

type TextWriteFs = Pick<typeof fsModule, 'open'>;

export interface TextWriteRuntimeOptions {
  fsPromises: TextWriteFs;
}

const isErrorWithCode = (value: unknown): value is { code: string } => (
  value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
);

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

export const createTextWriteRuntime = ({ fsPromises }: TextWriteRuntimeOptions) => {
  const scheduler = createTextWriteScheduler();

  const writeNow = async (filePath: string, content: string) => {
    const bytes = Buffer.byteLength(content, 'utf8');
    let handle;
    try {
      handle = await fsPromises.open(filePath, 'r+');
    } catch (error) {
      if (!isErrorWithCode(error) || error.code !== 'ENOENT') throw error;
      handle = await fsPromises.open(filePath, 'wx', 0o666);
    }

    try {
      await handle.writeFile(content, 'utf8');
      await handle.truncate(bytes);
    } finally {
      await handle.close().catch(() => undefined);
    }
  };

  return {
    run: scheduler.schedule,
    write: writeNow,
  };
};
