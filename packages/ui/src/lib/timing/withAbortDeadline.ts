export type DeadlineOutcome<T> =
  | { status: 'completed'; value: T }
  | { status: 'timed-out'; value: T }
  | { status: 'failed'; value: T }
  | { status: 'aborted' };

export type DeadlineOptions = {
  timeoutMs: number;
  signal?: AbortSignal;
};

export function withAbortDeadline<T>(
  work: Promise<T>,
  fallback: T,
  { timeoutMs, signal }: DeadlineOptions,
): Promise<DeadlineOutcome<T>> {
  if (signal?.aborted) return Promise.resolve({ status: 'aborted' });
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (outcome: DeadlineOutcome<T>) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const onAbort = () => finish({ status: 'aborted' });
    if (Number.isFinite(timeoutMs) && timeoutMs >= 0) {
      timer = setTimeout(() => finish({ status: 'timed-out', value: fallback }), timeoutMs);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => finish({ status: 'completed', value }),
      () => finish({ status: 'failed', value: fallback }),
    );
  });
}
