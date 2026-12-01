export const EXEC_JOB_MAX_ENTRIES = 64;
export const EXEC_JOB_MAX_RESULT_BYTES = 16 * 1024 * 1024;
export const EXEC_JOB_TTL_MS = 30 * 60 * 1000;

export interface ExecJobResultLike {
  stdout?: string | undefined;
  stderr?: string | undefined;
  error?: string | undefined;
  command?: string | undefined;
}

export interface ExecJobLike {
  results: ExecJobResultLike[];
  updatedAt: number;
}

export interface ExecJobStoreOptions {
  maxEntries?: number;
  maxResultBytes?: number;
  ttlMs?: number;
  now?: () => number;
}

const textLength = (value: string | undefined) => value?.length ?? 0;

const jobBytes = (job: ExecJobLike) => {
  let total = 0;
  for (const result of job.results) {
    total += textLength(result.stdout) + textLength(result.stderr) + textLength(result.error) + textLength(result.command);
  }
  return total;
};

export const createExecJobStore = <Job extends ExecJobLike>({
  maxEntries = EXEC_JOB_MAX_ENTRIES,
  maxResultBytes = EXEC_JOB_MAX_RESULT_BYTES,
  ttlMs = EXEC_JOB_TTL_MS,
  now = Date.now,
}: ExecJobStoreOptions = {}) => {
  const jobs = new Map<string, { job: Job; bytes: number }>();

  const prune = () => {
    const at = now();
    for (const [jobId, entry] of jobs) {
      if (at - entry.job.updatedAt > ttlMs) {
        jobs.delete(jobId);
      }
    }
    let totalBytes = 0;
    for (const entry of jobs.values()) totalBytes += entry.bytes;
    while (jobs.size > maxEntries || (totalBytes > maxResultBytes && jobs.size > 1)) {
      const oldest = jobs.entries().next().value;
      if (!oldest) break;
      totalBytes -= oldest[1].bytes;
      jobs.delete(oldest[0]);
    }
  };

  const touch = (jobId: string, entry: { job: Job; bytes: number }) => {
    jobs.delete(jobId);
    jobs.set(jobId, entry);
  };

  const timer = setInterval(prune, Math.max(60_000, Math.floor(ttlMs / 2)));
  timer.unref?.();

  return {
    set: (jobId: string, job: Job) => {
      prune();
      touch(jobId, { job, bytes: jobBytes(job) });
      prune();
    },
    get: (jobId: string) => {
      prune();
      const entry = jobs.get(jobId);
      if (!entry) return null;
      touch(jobId, entry);
      return entry.job;
    },
    prune,
    size: () => jobs.size,
    dispose: () => clearInterval(timer),
  };
};
