import { probeDirectoryWithProcess, type DirectoryProbeResult } from './probe-process.js';

export type { DirectoryProbeResult, DirectoryProbeState } from './probe-process.js';

export interface DirectoryReachabilityOptions {
  probe?: (directory: string) => Promise<DirectoryProbeResult>;
  ttlMs?: number;
  unreachableTtlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export interface DirectoryCacheEntry {
  result: DirectoryProbeResult;
  checkedAt: number;
}

const DEFAULT_TTL_MS = 30_000;
const DEFAULT_UNREACHABLE_TTL_MS = 5_000;
const DEFAULT_MAX_ENTRIES = 256;

export const createDirectoryReachabilityRuntime = ({
  probe = (directory) => probeDirectoryWithProcess(directory),
  ttlMs = DEFAULT_TTL_MS,
  unreachableTtlMs = DEFAULT_UNREACHABLE_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now,
}: DirectoryReachabilityOptions = {}) => {
  const cache = new Map<string, DirectoryCacheEntry>();
  const inFlight = new Map<string, Promise<DirectoryProbeResult>>();

  const entryTtlFor = (entry: DirectoryCacheEntry) => (
    entry.result.state === 'unreachable' ? unreachableTtlMs : ttlMs
  );

  const prune = () => {
    const at = now();
    for (const [directory, entry] of cache) {
      if (at - entry.checkedAt > entryTtlFor(entry)) cache.delete(directory);
    }
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  const check = async (directory: string, { force = false }: { force?: boolean } = {}): Promise<DirectoryProbeResult> => {
    const cached = cache.get(directory);
    if (!force && cached && now() - cached.checkedAt <= entryTtlFor(cached)) return cached.result;
    if (!force) {
      const pending = inFlight.get(directory);
      if (pending) return pending;
    }
    const task = probe(directory)
      .catch((error) => ({
        state: 'unreachable' as const,
        detail: error instanceof Error ? error.message : String(error),
      }))
      .then((result) => {
        if (result.state === 'reachable' || (result.state === 'unreachable' && unreachableTtlMs > 0)) {
          cache.set(directory, { result, checkedAt: now() });
        } else {
          cache.delete(directory);
        }
        prune();
        return result;
      })
      .finally(() => {
        if (inFlight.get(directory) === task) inFlight.delete(directory);
      });
    if (!force) inFlight.set(directory, task);
    return task;
  };

  return {
    check,
    clear: () => cache.clear(),
    size: () => cache.size,
  };
};

export type DirectoryReachabilityRuntime = ReturnType<typeof createDirectoryReachabilityRuntime>;

export const directoryReachability = createDirectoryReachabilityRuntime();

export const assertDirectoryReachable = async (directory: string) => {
  const result = await directoryReachability.check(directory);
  if (result.state === 'unreachable') {
    throw Object.assign(new Error(result.detail || 'Directory is unreachable'), {
      code: 'DIRECTORY_UNREACHABLE',
      reason: 'unreachable',
    });
  }
  return result;
};
