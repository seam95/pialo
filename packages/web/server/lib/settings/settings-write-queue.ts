import { AsyncLocalStorage } from 'node:async_hooks';

export interface SettingsWriteQueue {
  run: <Result>(task: () => Promise<Result>) => Promise<Result>;
  isBusy: () => boolean;
}

export const createSettingsWriteQueue = (): SettingsWriteQueue => {
  let tail: Promise<unknown> = Promise.resolve();
  let depth = 0;
  const context = new AsyncLocalStorage<true>();

  const run = <Result>(task: () => Promise<Result>): Promise<Result> => {
    if (context.getStore()) return task();
    const result = tail.then(async () => {
      depth += 1;
      try {
        return await context.run(true, task);
      } finally {
        depth -= 1;
      }
    });
    tail = result.then(() => undefined, () => undefined);
    return result;
  };

  return {
    run,
    isBusy: () => depth > 0,
  };
};
