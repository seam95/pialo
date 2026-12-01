import { directoryReachability, type DirectoryReachabilityRuntime } from './index.js';

export interface WaitForDirectoryReachableOptions {
  directory: string;
  runtime?: DirectoryReachabilityRuntime;
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export const waitForDirectoryReachable = async ({
  directory,
  runtime = directoryReachability,
  signal,
  intervalMs = 1_000,
  timeoutMs = Number.POSITIVE_INFINITY,
  sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}: WaitForDirectoryReachableOptions) => {
  const deadline = now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) throw new Error('Waiting for the directory was cancelled');
    const result = await runtime.check(directory, { force: true });
    if (result.state === 'reachable') return result;
    if (result.state === 'missing') return result;
    if (now() >= deadline) return result;
    await sleep(intervalMs);
  }
};
