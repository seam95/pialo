import { buildTTSRequestBody } from '@/hooks/useServerTTS';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { useConfigStore } from '@/stores/useConfigStore';
import { finishReading, startReading } from './activeReading';
import { browserVoiceService } from './browserVoiceService';
import { languageVoiceRequest } from './languageVoices';
import { sanitizeForTTS } from './summarize';

export interface ConversationAudioHandle {
    start: () => Promise<void>;
    speak: (key: string, text: string, onSentence: (sentence: string) => void) => Promise<void>;
    prepare: (key: string, text: string) => void;
    interrupt: () => void;
    close: () => void;
}

export const decodePcm = (encoded: string): Int16Array => {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return new Int16Array(bytes.buffer);
};

const getAudioContextCtor = (): typeof AudioContext | null => {
    if (typeof window === 'undefined') return null;
    // SAFETY: Safari exposes webkitAudioContext as a prefixed alias of AudioContext.
    const win = window as typeof window & { webkitAudioContext?: typeof AudioContext };
    return win.AudioContext || win.webkitAudioContext || null;
};

async function synthesize(text: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const config = useConfigStore.getState();
    const { voiceProvider, speechRate: speed } = config;
    const custom = voiceProvider === 'openai-compatible';
    const [path, body] = voiceProvider === 'local'
        ? [
            '/api/dictation/tts/speak',
            {
                text,
                model: config.localTtsModelId,
                speakerId: config.localTtsVoiceId,
                speed,
                language: 'auto',
                ...languageVoiceRequest('local', 'auto'),
            },
        ]
        : voiceProvider === 'say'
            ? [
                '/api/tts/say/speak',
                {
                    text,
                    voice: config.sayVoice,
                    rate: Math.round(100 + (speed - 0.5) * 200),
                    language: 'auto',
                    ...languageVoiceRequest('say', 'auto'),
                },
            ]
            : [
                '/api/tts/speak',
                buildTTSRequestBody(
                    text,
                    custom
                        ? {
                            speed,
                            voice: config.openaiCompatibleVoice,
                            baseURL: config.openaiCompatibleUrl,
                            model: config.openaiCompatibleTtsModel,
                            endpointPath: config.openaiCompatibleTtsEndpointPath,
                        }
                        : { speed, voice: config.openaiVoice },
                    config,
                ),
            ];
    const response = await runtimeFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
    });
    if (!response.ok) {
        throw new Error(`Speech: ${response.status}`);
    }
    return response.arrayBuffer();
}

const segmentSentences = (text: string): string[] => {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        return Array.from(
            new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text),
            (entry) => entry.segment.trim(),
        ).filter(Boolean);
    }
    return (text.match(/[^.!?…。！？]+[.!?…。！？]*\s*/g) ?? [text])
        .map((piece) => piece.trim())
        .filter(Boolean);
};

const cleanText = (text: string): string => {
    const config = useConfigStore.getState();
    return sanitizeForTTS(
        text.replace(/```[\s\S]*?(?:```|$)/g, ''),
        config.voiceProvider === 'local' ? config.localTtsModelId : undefined,
    );
};

export function conversationAudio(): ConversationAudioHandle {
    let disposed = false;
    let context: AudioContext | undefined;
    let source: AudioBufferSourceNode | undefined;
    let reading: AbortController | undefined;
    let prepared: { key: string; sentence: string; controller: AbortController; bytes: Promise<ArrayBuffer> } | undefined;

    const getContext = (): AudioContext => {
        if (!context) {
            const Ctor = getAudioContextCtor();
            if (!Ctor) {
                throw new Error('AudioContext unavailable');
            }
            context = new Ctor();
        }
        return context;
    };

    const prepare = (key: string, text: string) => {
        if (disposed || prepared?.key === key || useConfigStore.getState().voiceProvider !== 'local') return;
        const first = segmentSentences(cleanText(text.slice(0, 1500)))[0];
        if (!first || !/[.!?…。！？]$/u.test(first)) return;
        prepared?.controller.abort();
        const controller = new AbortController();
        const bytes = synthesize(first, controller.signal);
        void bytes.catch(() => {});
        prepared = { key, sentence: first, controller, bytes };
    };

    const interrupt = () => {
        reading?.abort();
        reading = undefined;
        prepared?.controller.abort();
        prepared = undefined;
        if (source) {
            try {
                source.onended = null;
                source.stop();
            } catch {
                // Already stopped.
            }
            source = undefined;
        }
        browserVoiceService.cancelSpeech();
    };

    const start = async () => {
        try {
            const ctx = getContext();
            if (ctx.state === 'suspended') {
                await ctx.resume();
            }
            const buffer = ctx.createBuffer(1, 1, 22050);
            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(ctx.destination);
            node.start(0);
        } catch {
            // Best-effort unlock.
        }
    };

    const playBytes = async (arrayBuffer: ArrayBuffer, signal: AbortSignal): Promise<void> => {
        const ctx = getContext();
        if (ctx.state === 'suspended') {
            await ctx.resume();
        }
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
        if (signal.aborted) return;
        await new Promise<void>((resolve) => {
            const node = ctx.createBufferSource();
            node.buffer = audioBuffer;
            node.connect(ctx.destination);
            source = node;
            const onAbort = () => {
                try {
                    node.onended = null;
                    node.stop();
                } catch {
                    // Already stopped.
                }
                if (source === node) source = undefined;
                resolve();
            };
            signal.addEventListener('abort', onAbort, { once: true });
            node.onended = () => {
                signal.removeEventListener('abort', onAbort);
                if (source === node) source = undefined;
                resolve();
            };
            node.start(0);
        });
    };

    const speak = async (key: string, text: string, onSentence: (sentence: string) => void): Promise<void> => {
        const clean = cleanText(text);
        if (!clean || disposed) return;
        const parts = segmentSentences(clean);
        if (parts.length === 0) return;

        interrupt();
        const controller = new AbortController();
        reading = controller;
        const { signal } = controller;
        const token = startReading(key, () => {
            if (reading === controller) interrupt();
        });

        try {
            const config = useConfigStore.getState();
            if (config.voiceProvider === 'browser') {
                onSentence(clean);
                await new Promise<void>((resolve, reject) => {
                    signal.addEventListener('abort', () => resolve(), { once: true });
                    void browserVoiceService.speakText(clean, navigator.language || 'en-US', resolve, {
                        rate: config.speechRate,
                        pitch: 1,
                        volume: 1,
                        voiceName: config.browserVoice || undefined,
                        beforePlayback: async () => signal.throwIfAborted(),
                        onError: () => reject(new Error('Speech failed')),
                    }).catch(reject);
                });
                return;
            }

            const firstPrepared = prepared;
            const reuse = firstPrepared?.key === key && firstPrepared.sentence === parts[0];
            if (reuse) {
                prepared = undefined;
            } else {
                firstPrepared?.controller.abort();
                prepared = undefined;
            }
            let next = reuse && firstPrepared ? firstPrepared.bytes : synthesize(parts[0] ?? '', signal);
            for (const [index, sentence] of parts.entries()) {
                const bytes = await next;
                if (signal.aborted) return;
                onSentence(sentence);
                const playingNow = playBytes(bytes, signal);
                const upcoming = parts[index + 1];
                if (upcoming !== undefined) {
                    next = synthesize(upcoming, signal);
                    void next.catch(() => {});
                }
                await playingNow;
                if (signal.aborted) return;
            }
        } finally {
            if (reading === controller) reading = undefined;
            finishReading(token);
        }
    };

    return {
        start,
        speak,
        prepare,
        interrupt,
        close() {
            disposed = true;
            interrupt();
            void context?.close().catch(() => undefined);
            context = undefined;
        },
    };
}
