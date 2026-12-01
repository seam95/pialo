import { describe, expect, test } from 'bun:test';

import type { RelayTunnelWebSocket } from '@/lib/relay/tunnel-client';
import { DictationClient } from './dictation-client';

const FORMAT = 'audio/pcm;rate=16000;bits=16';

interface ServerFrame {
    type: string;
    dictationId?: string;
    ackSeq?: number;
    text?: string;
}

interface ClientFrame {
    type?: string;
    dictationId?: string;
    resume?: { ackSeq: number } | null;
}

const createSocket = () => {
    const sent: ClientFrame[] = [];
    const socket: RelayTunnelWebSocket = {
        readyState: 1,
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        send: (data) => {
            sent.push(JSON.parse(String(data)));
        },
        close: () => {},
    };
    const receive = (message: ServerFrame) => {
        socket.onmessage?.({ data: JSON.stringify(message) });
    };
    return { socket, sent, receive };
};

const createClient = () => {
    const harness = createSocket();
    const client = new DictationClient({
        resolveSocketUrl: () => 'ws://dictation.test/api/dictation/ws',
        openSocket: () => harness.socket,
        refreshAuthToken: async () => {},
    });
    return { client, ...harness };
};

const waitForStart = async (sent: ClientFrame[]) => {
    while (sent.length === 0) {
        await Promise.resolve();
    }
};

const connect = async (
    client: DictationClient,
    socket: RelayTunnelWebSocket,
    receive: (frame: ServerFrame) => void,
) => {
    const connecting = client.ensureConnected();
    while (!socket.onmessage) {
        await Promise.resolve();
    }
    receive({ type: 'ready' });
    await connecting;
};

describe('DictationClient acknowledgement tracking', () => {
    test('records the acknowledged segment so a restart can resume there', async () => {
        const { client, socket, sent, receive } = createClient();
        await connect(client, socket, receive);

        const starting = client.startDictationStream('d1', FORMAT, {});
        await waitForStart(sent);
        expect(sent[0]).toMatchObject({ type: 'start', dictationId: 'd1', resume: null });
        receive({ type: 'ack', dictationId: 'd1', ackSeq: 4 });
        await starting;

        expect(client.getAcknowledgedSeq('d1')).toBe(4);
        expect(client.getAcknowledgedSeq('other')).toBeNull();
    });

    test('a resumed start carries the position the server already has', async () => {
        const { client, socket, sent, receive } = createClient();
        await connect(client, socket, receive);

        const starting = client.startDictationStream('d1', FORMAT, {}, { ackSeq: 4 });
        await waitForStart(sent);
        expect(sent[0]).toMatchObject({ type: 'start', dictationId: 'd1', resume: { ackSeq: 4 } });
        receive({ type: 'ack', dictationId: 'd1', ackSeq: 4 });
        await starting;
    });

    test('a finished or cancelled stream forgets its acknowledged position', async () => {
        const { client, socket, receive } = createClient();
        await connect(client, socket, receive);

        const finishing = client.finishDictationStream('d1', 2);
        receive({ type: 'final', dictationId: 'd1', text: 'done' });
        await finishing;
        expect(client.getAcknowledgedSeq('d1')).toBeNull();

        client.cancelDictationStream('d1');
        expect(client.getAcknowledgedSeq('d1')).toBeNull();
    });
});
