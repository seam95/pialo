export interface SettingsWriteQueue {
  run: <Result>(task: () => Promise<Result>) => Promise<Result>;
  isBusy: () => boolean;
}

export const createSettingsWriteQueue = (): SettingsWriteQueue => {
  let tail: Promise<unknown> = Promise.resolve();
  let depth = 0;

  const run = <Result>(task: () => Promise<Result>): Promise<Result> => {
    if (depth > 0) return task();
    const result = tail.then(async () => {
      depth += 1;
      try {
        return await task();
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
