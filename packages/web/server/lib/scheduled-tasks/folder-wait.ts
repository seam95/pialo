import { setTimeout as sleep } from 'node:timers/promises';

export const DEFAULT_TASK_FOLDER_WAIT_MS = 5_000;
export const DEFAULT_TASK_FOLDER_POLL_MS = 500;

export interface TaskFolderWaitOptions {
  isReachable: (directory: string) => Promise<boolean>;
  timeoutMs?: number;
  pollMs?: number;
  signal?: AbortSignal;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export async function waitForTaskFolder(
  directory: string,
  options: TaskFolderWaitOptions,
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TASK_FOLDER_WAIT_MS;
  const pollMs = options.pollMs ?? DEFAULT_TASK_FOLDER_POLL_MS;
  const wait = options.wait ?? ((ms, signal) => sleep(ms, undefined, { signal }).then(() => undefined));
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    if (await options.isReachable(directory)) {
      return true;
    }
    if (Date.now() + pollMs > deadline) {
      return false;
    }
    try {
      await wait(pollMs, options.signal);
    } catch {
      return false;
    }
    if (options.signal?.aborted) {
      return false;
    }
  }
}
