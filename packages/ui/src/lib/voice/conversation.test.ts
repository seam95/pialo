import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { int16ToBase64, type DictationAudioSource } from '@/lib/dictation/use-dictation-audio-source';
import { useConfigStore } from '@/stores/useConfigStore';
import {
    Conversation,
    type ConversationDependencies,
    type ConversationSenderLike,
    type ConversationWorkerLike,
    type Phase,
} from './conversation';
import type { ConversationAudioHandle } from './conversationAudio';
import { VAD_FRAME_SAMPLES } from './speechTurns';

class FakeWorker implements ConversationWorkerLike {
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    onerror: ((event: ErrorEvent) => void) | null = null;
    posted: Array<Int16Array | 'finish'> = [];
    terminated = false;

    postMessage(data: Int16Array | 'finish') {
        this.posted.push(data);
        if (data === 'finish') {
            this.onmessage?.(new MessageEvent('message', { data: 'finished' }));
        }
    }

    terminate() {
        this.terminated = true;
    }

    emitFrame(samples: Int16Array, probability: number) {
        this.onmessage?.(new MessageEvent('message', { data: { frame: samples, probability } }));
    }
}

class FakeSender implements ConversationSenderLike {
    segments: string[] = [];
    cancelled = false;
    cleared = false;
    replayed = false;
    finishCalls = 0;

    constructor(private readonly resolveFinish: (sender: FakeSender) => Promise<{ text: string }>) {}

    getDictationId() { return 'dic_test'; }
    getFinalSeq() { return this.segments.length - 1; }
    enqueueSegment(audio: string) { this.segments.push(audio); }
    async restartStream() {}
    resetStreamForReplay() { this.replayed = true; }
    async finish() {
        this.finishCalls += 1;
        return this.resolveFinish(this);
    }
    cancel() { this.cancelled = true; }
    clearAll() { this.cleared = true; }
}

const flush = async () => {
    for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
    }
};

describe('Conversation', () => {
    let win: Window;
    let descriptors: Map<string, PropertyDescriptor | undefined>;
    let initialConfig: ReturnType<typeof useConfigStore.getState>;
    const globals = ['window', 'document', 'localStorage', 'MessageEvent', 'MediaStream'];

    beforeEach(() => {
        win = new Window({ url: 'http://localhost' });
        descriptors = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        Object.assign(globalThis, {
            window: win,
            document: win.document,
            localStorage: win.localStorage,
            MessageEvent: win.MessageEvent,
            MediaStream: win.MediaStream,
        });
        initialConfig = useConfigStore.getState();
        useConfigStore.setState({ currentProviderId: 'openai', currentModelId: 'gpt-4o' });
    });

    afterEach(() => {
        useConfigStore.setState(initialConfig);
        win.close();
        for (const [name, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    function setup(options: {
        finish?: (sender: FakeSender) => Promise<{ text: string }>;
        isCurrent?: () => boolean;
    } = {}) {
        const phases: Array<Phase | null> = [];
        const sent: string[] = [];
        const workers: FakeWorker[] = [];
        const senders: FakeSender[] = [];
        let aborts = 0;
        let interrupts = 0;
        const savedDrafts: string[] = [];
        let startedStream: MediaStream | undefined;

        const audio: ConversationAudioHandle = {
            start: async () => {},
            speak: async (_key, text, onSentence) => { onSentence(text); },
            prepare: () => {},
            interrupt: () => { interrupts += 1; },
            close: () => {},
        };
        const mic: DictationAudioSource = {
            start: async (stream) => { startedStream = stream; return true; },
            detachStream: () => undefined,
            stop: async () => {},
            subscribeLevel: () => () => {},
        };
        const deps: ConversationDependencies = {
            createWorker: () => {
                const worker = new FakeWorker();
                workers.push(worker);
                return worker;
            },
            createAudio: () => audio,
            createSender: () => {
                const sender = new FakeSender(options.finish ?? (async () => ({ text: 'Hello agent' })));
                senders.push(sender);
                return sender;
            },
            getStartOptions: () => ({ provider: 'local', localModel: 'parakeet-ultra-int8' }),
            sendMessage: async (params) => { sent.push(params.text); },
            abortOperation: async () => { aborts += 1; },
            claimReply: async () => true,
            isCurrentRuntime: options.isCurrent ?? (() => true),
            getRuntimeKey: () => 'local',
            subscribeRuntimeChange: () => () => {},
            subscribeConnectionStatus: () => () => {},
        };
        const conversation = new Conversation({ sessionId: 'ses_1', directory: '/repo' }, mic, (p) => phases.push(p), deps);
        conversation.saveDraft = (text) => { savedDrafts.push(text); };

        const emitUtterance = (worker: FakeWorker) => {
            for (let i = 0; i < 3; i += 1) worker.emitFrame(new Int16Array(VAD_FRAME_SAMPLES).fill(100), 0.9);
            for (let i = 0; i < 94; i += 1) worker.emitFrame(new Int16Array(VAD_FRAME_SAMPLES), 0.01);
        };

        return {
            conversation,
            phases,
            sent,
            workers,
            senders,
            savedDrafts,
            aborts: () => aborts,
            interrupts: () => interrupts,
            startedStream: () => startedStream,
            emitUtterance,
        };
    }

    test('takes over existing dictation chunks and interrupts playback without aborting the agent', async () => {
        const ctx = setup();
        const existingChunk = int16ToBase64(new Int16Array(VAD_FRAME_SAMPLES).fill(7));
        const fakeStream = new MediaStream();

        ctx.conversation.start(() => ({ chunks: [existingChunk], stream: fakeStream }));
        await flush();

        expect(ctx.startedStream()).toBe(fakeStream);
        expect(ctx.workers[0]?.posted[0]).toBeInstanceOf(Int16Array);

        ctx.conversation.activity(true, false);
        ctx.emitUtterance(ctx.workers[0]!);
        await flush();

        expect(ctx.interrupts()).toBeGreaterThan(0);
        expect(ctx.aborts()).toBe(0);
        expect(ctx.sent).toEqual(['Hello agent']);
        ctx.conversation.end();
    });

    test('drains trailing audio into the original draft on finish without sending or aborting', async () => {
        const ctx = setup({ finish: async () => ({ text: 'Draft tail text' }) });
        ctx.conversation.start();
        await flush();

        for (let i = 0; i < 3; i += 1) {
            ctx.workers[0]?.emitFrame(new Int16Array(VAD_FRAME_SAMPLES).fill(50), 0.95);
        }
        ctx.conversation.finish();
        await flush();

        expect(ctx.sent).toEqual([]);
        expect(ctx.aborts()).toBe(0);
        expect(ctx.savedDrafts).toEqual(['Draft tail text']);
        expect(ctx.phases.at(-1)).toBeNull();
    });

    test('retains failed recording audio for retry or explicit discard', async () => {
        let shouldFail = true;
        const ctx = setup({
            finish: async () => {
                if (shouldFail) throw new Error('Network offline');
                return { text: 'Recovered draft' };
            },
        });
        ctx.conversation.start();
        await flush();

        ctx.emitUtterance(ctx.workers[0]!);
        await flush();

        expect(ctx.phases).toContain('draftFailed');
        const retainedSender = ctx.senders[0];
        expect(retainedSender?.cleared).toBe(false);
        expect(retainedSender?.segments.length).toBeGreaterThan(0);

        shouldFail = false;
        ctx.conversation.retryDraft();
        await flush();

        expect(retainedSender?.replayed).toBe(true);
        expect(ctx.savedDrafts).toEqual(['Recovered draft']);
        expect(ctx.phases.at(-1)).toBeNull();
    });

    test('releases the microphone on blocking requests and announces without auto-resuming', async () => {
        const ctx = setup();
        ctx.conversation.start();
        await flush();

        const announced: string[] = [];
        ctx.conversation.request('perm:1', (key) => announced.push(key));
        await flush();

        expect(announced).toEqual(['perm:1']);
        expect(ctx.phases.at(-1)).toBe('paused');
        expect(ctx.conversation.canResume()).toBe(false);
        ctx.conversation.end();
    });

    test('stops accepting late transcripts after pause invalidates the generation', async () => {
        let resolveFinish: ((value: { text: string }) => void) | undefined;
        const ctx = setup({
            finish: () => new Promise((resolve) => { resolveFinish = resolve; }),
        });
        ctx.conversation.start();
        await flush();

        ctx.emitUtterance(ctx.workers[0]!);
        ctx.conversation.pause();
        resolveFinish?.({ text: 'Late stale transcript' });
        await flush();

        expect(ctx.sent).toEqual([]);
        expect(ctx.savedDrafts).toEqual([]);
        ctx.conversation.end();
    });

    test('stops capturing when pending turns reach 4', async () => {
        const resolvers: Array<(value: { text: string }) => void> = [];
        const ctx = setup({
            finish: () => new Promise((resolve) => { resolvers.push(resolve); }),
        });
        ctx.conversation.start();
        await flush();

        for (let i = 0; i < 4; i += 1) {
            ctx.emitUtterance(ctx.workers[0]!);
        }
        expect(ctx.phases).toContain('finishing');
        ctx.conversation.end();
    });

    test('stops worker without re-enqueueing trailing audio on draftFailed and cancels active capture', async () => {
        let rejectFirst: ((error: Error) => void) | undefined;
        const ctx = setup({
            finish: async (sender) => {
                if (sender === ctx.senders[0]) {
                    return new Promise((_, reject) => { rejectFirst = reject; });
                }
                return { text: 'unused' };
            },
        });
        ctx.conversation.start();
        await flush();

        ctx.emitUtterance(ctx.workers[0]!);
        for (let i = 0; i < 940; i += 1) {
            ctx.workers[0]?.emitFrame(new Int16Array(VAD_FRAME_SAMPLES).fill(80), 0.95);
        }
        expect(ctx.senders).toHaveLength(2);
        rejectFirst?.(new Error('offline'));
        await flush();

        expect(ctx.phases).toContain('draftFailed');
        expect(ctx.workers[0]?.terminated).toBe(true);
        expect(ctx.senders[0]?.cleared).toBe(false);
        expect(ctx.senders[1]?.cancelled).toBe(true);
        expect(ctx.senders[1]?.cleared).toBe(true);
        ctx.conversation.end();
    });

    test('keeps cold-start warmup frames separate from steady-state MAX_BACKLOG_FRAMES', async () => {
        const ctx = setup();
        const chunk = int16ToBase64(new Int16Array(VAD_FRAME_SAMPLES).fill(5));
        const chunks = Array.from({ length: 140 }, () => chunk);

        ctx.conversation.start(() => ({ chunks }));
        await flush();

        for (let i = 0; i < 50; i += 1) {
            ctx.conversation.accept(new Int16Array(VAD_FRAME_SAMPLES).fill(5));
        }
        ctx.workers[0]?.onmessage?.(new MessageEvent('message', { data: 'ready' }));
        ctx.conversation.accept(new Int16Array(VAD_FRAME_SAMPLES).fill(5));
        expect(ctx.phases).not.toContain('failed');
        expect(ctx.workers[0]?.posted.length).toBe(191);

        for (let i = 0; i < 128; i += 1) {
            ctx.conversation.accept(new Int16Array(VAD_FRAME_SAMPLES).fill(5));
        }
        expect(ctx.phases).toContain('failed');
        ctx.conversation.end();
    });
});
