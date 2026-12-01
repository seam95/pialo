export interface DelayOptions {
    signal?: AbortSignal;
}

const abortReason = (signal: AbortSignal): Error => {
    const reason = signal.reason;
    return reason instanceof Error ? reason : new DOMException('Aborted', 'AbortError');
};

export function delay(ms: number, options: DelayOptions = {}): Promise<void> {
    const { signal } = options;
    if (signal?.aborted) {
        return Promise.reject(abortReason(signal));
    }
    return new Promise<void>((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(abortReason(signal!));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
