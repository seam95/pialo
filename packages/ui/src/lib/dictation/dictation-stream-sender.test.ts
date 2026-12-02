import { describe, expect, test } from 'bun:test';

import type { DictationStartOptions } from './dictation-client';
import { DictationStreamSender, type DictationStreamClient } from './dictation-stream-sender';

interface StartCall {
    dictationId: string;
    resume: { ackSeq: number } | null;
}

const createClient = () => {
    const chunks: { dictationId: string; seq: number }[] = [];
    const starts: StartCall[] = [];
    const acknowledged = new Map<string, number>();
    let connected = true;
    const client = {
        get isConnected() {
            return connected;
        },
        getAcknowledgedSeq: (dictationId: string) => acknowledged.get(dictationId) ?? null,
        startDictationStream: async (dictationId: string, _format: string, _options: DictationStartOptions, resume: { ackSeq: number } | null) => {
            starts.push({ dictationId, resume });
            if (!acknowledged.has(dictationId)) {
                acknowledged.set(dictationId, -1);
            }
        },
        sendDictationStreamChunk: (dictationId: string, seq: number) => {
            chunks.push({ dictationId, seq });
            return true;
        },
        finishDictationStream: async () => ({ text: 'done' }),
        cancelDictationStream: () => {},
    };
    return {
        client,
        chunks,
        starts,
        acknowledged,
        disconnect: () => { connected = false; },
        connect: () => { connected = true; },
    };
};

const createSender = (client: DictationStreamClient, ids = ['dic_1', 'dic_2']) => {
    let index = 0;
    return new DictationStreamSender({
        client,
        getStartOptions: () => ({}),
        createDictationId: () => ids[index++] ?? `dic_${index}`,
    });
};

describe('DictationStreamSender reconnect', () => {
    test('resumes from the acknowledged segment instead of resending everything', async () => {
        const harness = createClient();
        const sender = createSender(harness.client);
        await sender.restartStream();
        sender.enqueueSegment('first');
        sender.enqueueSegment('second');
        expect(harness.chunks.map((chunk) => chunk.seq)).toEqual([0, 1]);

        harness.acknowledged.set('dic_1', 0);
        harness.disconnect();
        harness.connect();
        await sender.restartStream();

        expect(harness.starts).toEqual([
            { dictationId: 'dic_1', resume: null },
            { dictationId: 'dic_1', resume: { ackSeq: 0 } },
        ]);
        expect(harness.chunks.map((chunk) => chunk.seq)).toEqual([0, 1, 1]);
    });

    test('resends every segment when the server started a fresh stream', async () => {
        const harness = createClient();
        const sender = createSender(harness.client);
        await sender.restartStream();
        sender.enqueueSegment('first');
        sender.enqueueSegment('second');
        harness.acknowledged.set('dic_1', 0);

        harness.acknowledged.delete('dic_1');
        await sender.restartStream();

        expect(harness.chunks.map((chunk) => chunk.seq)).toEqual([0, 1, 0, 1]);
    });

    test('a second start while the first is in flight joins it instead of starting twice', async () => {
        let releaseStart: () => void = () => {};
        const gate = new Promise<void>((resolve) => { releaseStart = resolve; });
        const starts: string[] = [];
        const chunks: number[] = [];
        let acknowledged: number | null = null;
        const client = {
            get isConnected() { return true; },
            getAcknowledgedSeq: () => acknowledged,
            startDictationStream: async (dictationId: string) => {
                starts.push(dictationId);
                await gate;
                acknowledged = -1;
            },
            sendDictationStreamChunk: (_dictationId: string, seq: number) => { chunks.push(seq); return true; },
            finishDictationStream: async () => ({ text: 'done' }),
            cancelDictationStream: () => {},
        };
        const sender = createSender(client);

        const recording = sender.restartStream();
        const reconnected = sender.restartStream();
        releaseStart();
        await Promise.all([recording, reconnected]);
        sender.enqueueSegment('first');

        expect(starts).toEqual(['dic_1']);
        expect(chunks).toEqual([0]);
    });

    test('a retry after a failure starts a new stream and replays the audio', async () => {
        const harness = createClient();
        const sender = createSender(harness.client);
        await sender.restartStream();
        sender.enqueueSegment('first');
        harness.acknowledged.set('dic_1', 0);

        sender.resetStreamForReplay();
        await sender.restartStream();

        expect(harness.starts).toEqual([
            { dictationId: 'dic_1', resume: null },
            { dictationId: 'dic_2', resume: null },
        ]);
        expect(harness.chunks.map((chunk) => [chunk.dictationId, chunk.seq])).toEqual([
            ['dic_1', 0],
            ['dic_2', 0],
        ]);
    });

    test('preserves dictationId across transient disconnected start failures and resumes on reconnect', async () => {
        const base = createClient();
        let failStart = false;
        const client: DictationStreamClient = {
            ...base.client,
            get isConnected() {
                return base.client.isConnected;
            },
            startDictationStream: async (dictationId, format, options, resume) => {
                if (failStart) {
                    throw new Error('offline');
                }
                return base.client.startDictationStream(dictationId, format, options, resume ?? null);
            },
        };
        const sender = createSender(client);
        await sender.restartStream();
        sender.enqueueSegment('first');
        base.acknowledged.set('dic_1', 0);
        sender.enqueueSegment('second');

        base.disconnect();
        failStart = true;
        await expect(sender.restartStream()).rejects.toThrow('offline');

        failStart = false;
        base.connect();
        await sender.restartStream();

        expect(base.starts).toEqual([
            { dictationId: 'dic_1', resume: null },
            { dictationId: 'dic_1', resume: { ackSeq: 0 } },
        ]);
        expect(base.chunks.map((chunk) => [chunk.dictationId, chunk.seq])).toEqual([
            ['dic_1', 0],
            ['dic_1', 1],
            ['dic_1', 1],
        ]);
    });

    test('finish restarts stream when socket was disconnected before finalizing', async () => {
        const harness = createClient();
        let finished = false;
        const client: DictationStreamClient = {
            ...harness.client,
            get isConnected() {
                return harness.client.isConnected;
            },
            finishDictationStream: async (dictationId, finalSeq) => {
                finished = true;
                expect(dictationId).toBe('dic_1');
                expect(finalSeq).toBe(1);
                return { text: 'resumed' };
            },
        };
        const sender = createSender(client);
        await sender.restartStream();
        sender.enqueueSegment('first');
        harness.acknowledged.set('dic_1', 0);

        harness.disconnect();
        sender.enqueueSegment('second');
        harness.connect();
        const result = await sender.finish(1);

        expect(finished).toBe(true);
        expect(result.text).toBe('resumed');
        expect(harness.starts).toEqual([
            { dictationId: 'dic_1', resume: null },
            { dictationId: 'dic_1', resume: { ackSeq: 0 } },
        ]);
    });
});
