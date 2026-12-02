import { PerformanceObserver, performance } from 'node:perf_hooks';
import v8 from 'node:v8';
import vm from 'node:vm';

const DEFAULT_QUIET_MS = 3_000;
const DEFAULT_MIN_INTERVAL_MS = 30_000;
const DEFAULT_MIN_SLACK_BYTES = 16 * 1024 * 1024;

export const takeGc = () => {
  v8.setFlagsFromString('--expose-gc');
  let gc = null;
  try {
    gc = vm.runInNewContext('gc');
  } catch {
    gc = null;
  } finally {
    v8.setFlagsFromString('--no-expose-gc');
  }
  if (gc) gc({ flavor: 'last-resort' });
};

const observeGc = (onGc) => {
  const observer = new PerformanceObserver((list) => onGc(list.getEntries()));
  observer.observe({ entryTypes: ['gc'] });
  return {
    takeRecords: () => observer.takeRecords(),
    disconnect: () => observer.disconnect(),
  };
};

export const createIdleHeapTrim = (options = {}) => {
  const {
    quietMs = DEFAULT_QUIET_MS,
    minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
    minSlackBytes = DEFAULT_MIN_SLACK_BYTES,
    now = () => performance.now(),
    schedule = (callback, delayMs) => {
      const handle = setTimeout(callback, delayMs);
      handle.unref?.();
      return handle;
    },
    cancel = (handle) => clearTimeout(handle),
    collect = takeGc,
    memoryUsage = () => process.memoryUsage(),
    observe = observeGc,
  } = options;

  let lastGcAt = now();
  let lastTrimAt = Number.NEGATIVE_INFINITY;
  let unreturnedBytes = 0;
  let timer = null;
  let stopped = false;
  let trims = 0;

  const slackBytes = () => {
    const { heapTotal, heapUsed } = memoryUsage();
    const raw = heapTotal - heapUsed;
    if (raw < unreturnedBytes) unreturnedBytes = raw;
    return raw - unreturnedBytes;
  };

  const arm = (delayMs) => {
    if (stopped) return;
    if (timer !== null) cancel(timer);
    timer = schedule(check, delayMs);
  };

  const check = () => {
    timer = null;
    if (stopped) return;
    if (observer.takeRecords().length > 0) {
      lastGcAt = now();
      arm(quietMs);
      return;
    }
    const quietFor = now() - lastGcAt;
    if (quietFor < quietMs) {
      arm(quietMs - quietFor);
      return;
    }
    if (slackBytes() <= minSlackBytes) return;
    const sinceTrim = now() - lastTrimAt;
    if (sinceTrim < minIntervalMs) {
      arm(minIntervalMs - sinceTrim);
      return;
    }
    lastTrimAt = now();
    collect();
    trims += 1;
    const { heapTotal, heapUsed } = memoryUsage();
    unreturnedBytes = Math.max(0, heapTotal - heapUsed);
    arm(minIntervalMs);
  };

  const observer = observe(() => {
    lastGcAt = now();
    arm(quietMs);
  });

  return {
    start: () => arm(quietMs),
    stop: () => {
      stopped = true;
      if (timer !== null) {
        cancel(timer);
        timer = null;
      }
      observer.disconnect();
    },
    trims: () => trims,
  };
};

let activeTrim = null;

export const startIdleHeapTrim = () => {
  activeTrim ??= createIdleHeapTrim();
  activeTrim.start();
  return () => {
    activeTrim?.stop();
    activeTrim = null;
  };
};
