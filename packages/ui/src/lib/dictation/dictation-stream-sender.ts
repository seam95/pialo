
import type { DictationClient, DictationStartOptions } from './dictation-client';

const MAX_CHUNKS_PER_FLUSH_TURN = 128;

const PCM_DICTATION_FORMAT = 'audio/pcm;rate=16000;bits=16';

const waitForNextFlushTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const createDictationIdDefault = (): string => {
    const rand = Math.random().toString(36).slice(2, 10);
    return `dic_${Date.now().toString(16)}${rand}`;
};

export interface DictationFinishResult {
    dictationId: string;
    text: string;
}

export type DictationStreamClient = Pick<
    DictationClient,
    | 'isConnected'
    | 'getAcknowledgedSeq'
    | 'startDictationStream'
    | 'sendDictationStreamChunk'
    | 'finishDictationStream'
    | 'cancelDictationStream'
>;

export class DictationStreamSender {
    private readonly client: DictationStreamClient;
    private readonly format: string;
    private readonly createDictationId: () => string;
    private getStartOptions: () => DictationStartOptions;

    private dictationId: string | null = null;
    private sendSeq = 0;
    private segments: string[] = [];
    private streamReady = false;
    private flushTimer: ReturnType<typeof setTimeout> | null = null;
    private drainWaiters: Array<() => void> = [];

    private startGeneration = 0;
    private startPromise: Promise<void> | null = null;

    constructor(params: {
        client: DictationStreamClient;
        getStartOptions: () => DictationStartOptions;
        format?: string;
        createDictationId?: () => string;
    }) {
        this.client = params.client;
        this.format = params.format ?? PCM_DICTATION_FORMAT;
        this.getStartOptions = params.getStartOptions;
        this.createDictationId = params.createDictationId ?? createDictationIdDefault;
    }

    getDictationId(): string | null {
        return this.dictationId;
    }

    getFinalSeq(): number {
        return this.segments.length - 1;
    }

    hasSegments(): boolean {
        return this.segments.length > 0;
    }

    recordedSegments(): readonly string[] {
        return this.segments.slice();
    }

    clearAll(): void {
        this.clearScheduledFlush();
        this.dictationId = null;
        this.sendSeq = 0;
        this.segments = [];
        this.streamReady = false;
        this.startPromise = null;
        this.startGeneration += 1;
    }

    resetStreamForReplay(): void {
        this.clearScheduledFlush();
        this.dictationId = null;
        this.sendSeq = 0;
        this.streamReady = false;
        this.startPromise = null;
        this.startGeneration += 1;
    }

    enqueueSegment(base64Pcm: string): void {
        this.segments.push(base64Pcm);

        if (!this.client.isConnected) {
            this.streamReady = false;
            return;
        }

        if (!this.dictationId) {
            if (!this.startPromise) {
                void this.restartStream().catch(() => {
                    // Start failures surface through finish(); segments are retained.
                });
            }
            return;
        }

        this.flush();
    }

    flush(): number {
        const dictationId = this.dictationId;
        if (!this.client.isConnected) {
            this.streamReady = false;
            return 0;
        }
        if (!dictationId || !this.streamReady) {
            return 0;
        }

        let sent = 0;
        while (this.sendSeq < this.segments.length && sent < MAX_CHUNKS_PER_FLUSH_TURN) {
            const seq = this.sendSeq;
            const audio = this.segments[seq];
            if (!this.client.sendDictationStreamChunk(dictationId, seq, audio)) {
                break;
            }
            this.sendSeq = seq + 1;
            sent += 1;
        }
        if (this.hasPendingSegments()) {
            this.scheduleFlush();
        } else {
            this.resolveDrainWaiters();
        }
        return sent;
    }

    async restartStream(): Promise<void> {
        const pending = this.startPromise;
        if (pending) {
            await pending.catch(() => undefined);
            if (this.streamReady && this.dictationId) {
                return;
            }
        }
        this.startGeneration += 1;
        const generation = this.startGeneration;

        const dictationId = this.dictationId ?? this.createDictationId();
        const acknowledged = this.client.getAcknowledgedSeq(dictationId);
        this.dictationId = dictationId;
        this.streamReady = false;

        const start = (async () => {
            await this.client.startDictationStream(
                dictationId,
                this.format,
                this.getStartOptions(),
                acknowledged === null ? null : { ackSeq: acknowledged },
            );
            if (this.startGeneration !== generation) {
                return;
            }
            if (this.dictationId !== dictationId) {
                return;
            }
            const resumedAt = this.client.getAcknowledgedSeq(dictationId);
            this.sendSeq = resumedAt === null ? 0 : Math.max(0, resumedAt + 1);
            this.streamReady = true;
            this.flush();
        })()
            .catch((error) => {
                if (this.startGeneration === generation && this.dictationId === dictationId) {
                    this.streamReady = false;
                    if (this.client.isConnected && this.client.getAcknowledgedSeq(dictationId) === null) {
                        this.dictationId = null;
                    }
                }
                throw error;
            })
            .finally(() => {
                if (this.startPromise === start) {
                    this.startPromise = null;
                }
            });

        this.startPromise = start;
        await start;
    }

    async finish(finalSeq: number): Promise<DictationFinishResult> {
        if (!this.dictationId || !this.streamReady || !this.client.isConnected) {
            await this.restartStream();
        }
        if (this.startPromise) {
            await this.startPromise;
        }

        const dictationId = this.dictationId;
        if (!dictationId || !this.streamReady) {
            throw new Error('Failed to start dictation stream');
        }

        this.flush();
        await this.waitForFlushDrain();
        const result = await this.client.finishDictationStream(dictationId, finalSeq);
        return { dictationId, text: result.text };
    }

    cancel(): void {
        const dictationId = this.dictationId;
        if (this.client.isConnected && dictationId) {
            this.client.cancelDictationStream(dictationId);
        }
        this.resetStreamForReplay();
    }

    private hasPendingSegments(): boolean {
        return this.sendSeq < this.segments.length;
    }

    private scheduleFlush(): void {
        if (this.flushTimer) {
            return;
        }
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flush();
        }, 0);
    }

    private clearScheduledFlush(): void {
        if (!this.flushTimer) {
            return;
        }
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
    }

    private async waitForFlushDrain(): Promise<void> {
        while (this.hasPendingSegments()) {
            if (!this.client.isConnected || !this.dictationId || !this.streamReady) {
                throw new Error('Failed to flush dictation stream');
            }
            await new Promise<void>((resolve) => {
                this.drainWaiters.push(resolve);
            });
            await waitForNextFlushTurn();
        }
    }

    private resolveDrainWaiters(): void {
        const waiters = this.drainWaiters;
        this.drainWaiters = [];
        for (const resolve of waiters) {
            resolve();
        }
    }
}
