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
});
