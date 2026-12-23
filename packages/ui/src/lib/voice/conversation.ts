import { create } from 'zustand';

import type { DictationStartOptions } from '@/lib/dictation/dictation-client';
import { DictationStreamSender } from '@/lib/dictation/dictation-stream-sender';
import { dictationClient } from '@/lib/dictation/dictation-client';
import { int16ToBase64, type DictationAudioSource, type DictationLevelListener } from '@/lib/dictation/use-dictation-audio-source';
import { claimReplyForAutoRead } from '@/lib/messages/autoReadClaims';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { Part } from '@/lib/pi/model';
import { captureRuntimeInstance, getRuntimeKey, subscribeRuntimeEndpointWillChange } from '@/lib/runtime-switch';
import { useConfigStore } from '@/stores/useConfigStore';
import { useSelectionStore } from '@/sync/selection-store';
import { abortCurrentOperation } from '@/sync/session-actions';
import { useSessionUIStore, type NewSessionDraftState } from '@/sync/session-ui-store';
import { stopActiveReading, stopReadingUnderKey } from './activeReading';
import { conversationAudio, decodePcm, type ConversationAudioHandle } from './conversationAudio';
import { ConversationSpeech, type SpokenUpdate } from './conversationSpeech';
import {
    MAX_PENDING_TURNS,
    conversationVocabulary,
    createPendingTurnQueue,
    resemblesPlayback,
    speechTurns,
} from './speechTurns';

const VOICE_INSTRUCTION = 'The user is speaking in hands-free voice conversation mode. Keep replies concise and natural for spoken playback. Avoid raw code blocks unless asked. If a decision is needed, ask one short question and wait.';
const STORAGE_KEY = 'pialo.conversation';
const ECHO_TAIL_MS = 550;
const MAX_BACKLOG_FRAMES = 128;
const MAX_COLD_START_FRAMES = 512;
const MAX_READING_QUEUE = 32;
const PCM_CHUNK_SAMPLES = 16000;

export type Phase = 'starting' | 'listening' | 'speaking' | 'transcribing' | 'working' | 'reading' | 'paused' | 'failed' | 'finishing' | 'draftFailed';

export interface ConversationTarget {
    sessionId: string | null;
    directory: string | null;
}

export interface TakeRecordingResult {
    chunks: readonly string[];
    stream?: MediaStream;
}

export interface ConversationWorkerLike {
    postMessage: (data: Int16Array | 'finish') => void;
    terminate: () => void;
    onmessage: ((event: MessageEvent<unknown>) => void) | null;
    onerror: ((event: ErrorEvent) => void) | null;
}

export interface ConversationSenderLike {
    getDictationId: () => string | null;
    getFinalSeq: () => number;
    enqueueSegment: (audio: string) => void;
    restartStream: () => Promise<void>;
    resetStreamForReplay: () => void;
    finish: (finalSeq: number) => Promise<{ text: string }>;
    cancel: () => void;
    clearAll: () => void;
}

export interface ConversationDependencies {
    createWorker: () => ConversationWorkerLike;
    createAudio: () => ConversationAudioHandle;
    createSender: (getOptions: () => DictationStartOptions) => ConversationSenderLike;
    getStartOptions: () => DictationStartOptions;
    sendMessage: (params: {
        text: string;
        provider: string;
        model: string;
        variant?: string | null;
        busy: boolean;
        target: ConversationTarget;
        runtimeKey: string;
        draftSnapshot?: NewSessionDraftState;
        isCurrentRuntime: () => boolean;
        onSessionMinted: (id: string, directory: string | null) => void;
        onMessageMinted: (id: string) => void;
    }) => Promise<void>;
    abortOperation: (sessionId: string) => Promise<void>;
    claimReply: (key: string) => Promise<boolean>;
    isCurrentRuntime: () => boolean;
    getRuntimeKey: () => string;
    subscribeRuntimeChange: (cb: () => void) => () => void;
    subscribeConnectionStatus: (cb: (connected: boolean) => void) => () => void;
}

export const useConversationOwner = create<{ owner: Conversation | null }>(() => ({ owner: null }));

export function prefersConversation(): boolean {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
        return false;
    }
}

export function rememberConversation(enabled: boolean): void {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, String(enabled));
        }
    } catch {
        return;
    }
}

function readSelection(sessionId: string | null) {
    const config = useConfigStore.getState();
    const pick = sessionId ? useSelectionStore.getState().getSessionModelPick(sessionId) : null;
    return {
        provider: pick?.providerId ?? config.currentProviderId,
        model: pick?.modelId ?? config.currentModelId,
        variant: config.currentVariant,
    };
}

function defaultStartOptions(): DictationStartOptions {
    const state = useConfigStore.getState();
    const language = state.sttLanguage?.trim();
    if (state.sttProvider === 'openai-compatible') {
        const options: DictationStartOptions = {
            provider: 'openai-compatible',
            openaiCompatible: {
                baseUrl: state.sttServerUrl,
                model: state.sttModel,
                endpointPath: state.sttEndpointPath || undefined,
            },
        };
        if (language) options.language = language;
        return options;
    }
    const options: DictationStartOptions = {
        provider: 'local',
        localModel: state.sttLocalModel,
    };
    if (language) options.language = language;
    return options;
}

function createDefaultDependencies(): ConversationDependencies {
    return {
        createWorker: () => new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' }),
        createAudio: () => conversationAudio(),
        createSender: (getStartOptions) => new DictationStreamSender({ client: dictationClient, getStartOptions }),
        getStartOptions: defaultStartOptions,
        sendMessage: async (params) => {
            const { sessionId, directory } = params.target;
            await useSessionUIStore.getState().sendMessage(
                params.text,
                params.provider,
                params.model,
                undefined,
                [{ synthetic: true, text: VOICE_INSTRUCTION }],
                params.variant,
                'normal',
                {
                    userInitiated: true,
                    queuedGoal: null,
                    delivery: params.busy ? 'steer' : undefined,
                    target: sessionId && directory
                        ? { runtimeKey: params.runtimeKey, sessionId, directory }
                        : undefined,
                    sessionId: sessionId ?? undefined,
                    directory: directory ?? undefined,
                    draftSnapshot: params.draftSnapshot,
                    progress: {
                        sessionMinted: params.onSessionMinted,
                        messageMinted: params.onMessageMinted,
                    },
                },
            );
        },
        abortOperation: async (sessionId) => {
            await abortCurrentOperation(sessionId);
        },
        claimReply: (key) => claimReplyForAutoRead(key),
        isCurrentRuntime: captureRuntimeInstance(),
        getRuntimeKey,
        subscribeRuntimeChange: (cb) => subscribeRuntimeEndpointWillChange(cb),
        subscribeConnectionStatus: (cb) => dictationClient.subscribeConnectionStatus(cb),
    };
}

function readWorkerFrame(data: unknown): { frame: Int16Array; probability: number } | null {
    if (typeof data !== 'object' || data === null) return null;
    if (!('frame' in data) || !('probability' in data)) return null;
    const { frame, probability } = data;
    if (!(frame instanceof Int16Array) || typeof probability !== 'number') return null;
    return { frame, probability };
}

export class Conversation {
    startedAt = Date.now();
    private readonly deps: ConversationDependencies;
    private readonly runtimeKey: string;
    private readonly subscriptions: Array<() => void> = [];
    private readonly levels = new Set<DictationLevelListener>();
    private readonly senders = new Set<ConversationSenderLike>();
    private readonly turnQueue = createPendingTurnQueue<ConversationSenderLike>({ maxPending: MAX_PENDING_TURNS });
    private readonly speech = new ConversationSpeech();
    private readonly readings: SpokenUpdate[] = [];
    private audio?: ConversationAudioHandle;
    private worker?: ConversationWorkerLike;
    private workerReady = false;
    private recording?: ConversationSenderLike;
    private backlog = 0;
    private warmupBacklog = 0;
    private finishing = false;
    private phase: Phase = 'starting';
    private generation = 0;
    private replyGeneration = 0;
    private reading?: SpokenUpdate;
    private requestKey?: string;
    private announcing = false;
    private interrupted = false;
    private lastSpoken = '';
    private vocabulary = '';
    private echoUntil = 0;
    private prompt?: string;
    private readonly draft?: NewSessionDraftState;
    private ended = false;
    private busy = false;
    private blocked = false;
    private capturing = false;
    private echo = '';
    private selection: ReturnType<typeof readSelection>;
    saveDraft?: (text: string) => void;

    constructor(
        readonly target: ConversationTarget,
        private readonly mic: DictationAudioSource,
        private readonly update: (phase: Phase | null) => void,
        deps?: Partial<ConversationDependencies>,
    ) {
        const defaults = createDefaultDependencies();
        this.deps = { ...defaults, ...deps };
        this.runtimeKey = this.deps.getRuntimeKey();
        this.selection = readSelection(target.sessionId);
        if (!target.sessionId) {
            this.draft = useSessionUIStore.getState().newSessionDraft;
        }
    }

    canSwitch(): boolean {
        return !this.ended && !this.finishing && !this.capturing && this.turnQueue.size() === 0 && this.phase !== 'starting';
    }

    canResume(): boolean {
        return !this.ended && !this.finishing && !this.blocked && !this.requestKey;
    }

    private sameDraft(next: NewSessionDraftState): boolean {
        return next.open
            && this.draft?.draftId === next.draftId
            && this.draft.target === next.target
            && this.draft.directoryOverride === next.directoryOverride
            && this.draft.selectedProjectId === next.selectedProjectId;
    }

    private set(phase: Phase) {
        if (this.ended) return;
        this.phase = phase;
        this.update(phase);
    }

    subscribeLevel = (listener: DictationLevelListener) => {
        this.levels.add(listener);
        return () => {
            this.levels.delete(listener);
        };
    };

    private release() {
        this.generation += 1;
        this.replyGeneration += 1;
        this.readings.length = 0;
        this.reading = undefined;
        if (this.requestKey) {
            stopReadingUnderKey(this.requestKey);
        }
        this.announcing = false;
        this.worker?.terminate();
        this.worker = undefined;
        this.workerReady = false;
        this.audio?.close();
        this.audio = undefined;
        void this.mic.stop();
        for (const sender of this.senders) {
            sender.clearAll();
        }
        this.senders.clear();
        this.turnQueue.clear();
        this.backlog = 0;
        this.warmupBacklog = 0;
        this.recording = undefined;
        this.lastSpoken = '';
        this.echo = '';
        this.vocabulary = '';
        this.capturing = false;
        this.prompt = undefined;
    }

    stopAgent() {
        if (!this.ended && this.busy && this.target.sessionId) {
            void this.deps.abortOperation(this.target.sessionId);
        }
    }

    switchToDictation() {
        rememberConversation(false);
        this.end();
    }

    private stopCapture() {
        this.finishing = true;
        this.interrupt();
        this.audio?.close();
        this.audio = undefined;
        void this.mic.stop();
        if (this.recording) {
            this.recording.cancel();
            this.recording.clearAll();
            this.senders.delete(this.recording);
            this.recording = undefined;
        }
        this.capturing = false;
        this.worker?.terminate();
        this.worker = undefined;
        this.workerReady = false;
        this.warmupBacklog = 0;
    }

    finish = () => {
        if (this.ended || this.finishing) return;
        if (!this.worker) {
            this.end();
            return;
        }
        this.finishing = true;
        this.set('finishing');
        this.interrupt();
        this.audio?.close();
        this.audio = undefined;
        void this.mic.stop();
        this.worker.postMessage('finish');
    };

    retryDraft = () => {
        if (this.ended || this.phase !== 'draftFailed') return;
        const entry = this.turnQueue.retry();
        if (!entry) {
            this.end();
            return;
        }
        entry.audio.resetStreamForReplay();
        this.set('finishing');
        void this.transcribe();
    };

    discardDraft = () => {
        if (this.ended || this.phase !== 'draftFailed') return;
        const removed = this.turnQueue.discard();
        if (removed) {
            removed.audio.clearAll();
            this.senders.delete(removed.audio);
        }
        if (this.turnQueue.size() > 0) {
            this.set('finishing');
            void this.transcribe();
            return;
        }
        this.end();
    };

    end = () => {
        if (this.ended) return;
        this.ended = true;
        this.release();
        for (const dispose of this.subscriptions) {
            dispose();
        }
        this.subscriptions.length = 0;
        if (useConversationOwner.getState().owner === this) {
            useConversationOwner.setState({ owner: null });
        }
        this.update(null);
    };

    pause = (failed = false) => {
        if (this.finishing) return;
        this.release();
        this.set(failed ? 'failed' : 'paused');
    };

    start(takeRecording?: (reuseStream: boolean) => TakeRecordingResult, paused = false) {
        useConversationOwner.getState().owner?.end();
        useConversationOwner.setState({ owner: this });
        const onVisibility = () => {
            if (typeof document !== 'undefined' && document.hidden) {
                this.pause();
            }
        };
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onVisibility);
            this.subscriptions.push(() => document.removeEventListener('visibilitychange', onVisibility));
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('pagehide', this.end);
            this.subscriptions.push(() => window.removeEventListener('pagehide', this.end));
        }
        this.subscriptions.push(
            this.deps.subscribeRuntimeChange(this.end),
            useSessionUIStore.subscribe((state) => {
                if (!this.target.sessionId && !this.sameDraft(state.newSessionDraft)) {
                    this.end();
                }
                if (this.target.sessionId && state.currentSessionId === this.target.sessionId && state.currentSessionDirectory) {
                    this.target.directory = state.currentSessionDirectory;
                }
            }),
            useConfigStore.subscribe((state, previous) => {
                if (this.target.sessionId !== useSessionUIStore.getState().currentSessionId) return;
                if (
                    state.currentProviderId !== previous.currentProviderId
                    || state.currentModelId !== previous.currentModelId
                    || state.currentVariant !== previous.currentVariant
                ) {
                    this.selection = readSelection(this.target.sessionId);
                }
            }),
        );
        if (paused) {
            this.set('paused');
        } else {
            this.resume(takeRecording);
        }
    }

    resume(takeRecording?: (reuseStream: boolean) => TakeRecordingResult) {
        if (!this.canResume() || !this.deps.isCurrentRuntime() || this.worker) return;
        this.startedAt = Date.now();
        this.interrupted = false;
        this.set('starting');
        stopActiveReading();
        const epoch = this.generation;
        const valid = () => !this.ended && this.deps.isCurrentRuntime() && epoch === this.generation;
        let finishCapture = this.end;
        const fail = () => {
            if (!valid()) return;
            if (this.finishing) finishCapture();
            else this.pause(true);
        };

        try {
            const worker = this.deps.createWorker();
            this.worker = worker;
            const audio = this.deps.createAudio();
            this.audio = audio;
            const { chunks, stream } = takeRecording?.(true) ?? { chunks: [] };
            const started = Promise.all([audio.start(), this.mic.start(stream)]);
            let live = false;
            let received = false;
            const listen = () => {
                if (valid() && live && received && this.phase === 'starting') {
                    this.set(this.busy ? 'working' : 'listening');
                }
            };
            void started.then(([, active]) => {
                if (!active) {
                    fail();
                    return;
                }
                live = true;
                listen();
            }).catch(fail);

            let remaining = 0;
            const detect = speechTurns(
                () => {
                    this.echo = this.phase === 'reading' || performance.now() < this.echoUntil ? this.lastSpoken : '';
                    this.capturing = true;
                    this.interrupted = true;
                    this.prompt = undefined;
                    this.interrupt();
                    if (!this.finishing) this.set('speaking');
                },
                (pcm, final) => this.enqueue(pcm, final),
            );
            finishCapture = () => {
                worker.terminate();
                this.worker = undefined;
                this.workerReady = false;
                detect.finish();
                if (this.turnQueue.size() === 0) {
                    this.end();
                }
            };
            worker.onerror = fail;
            worker.onmessage = ({ data }) => {
                if (!valid()) return;
                if (data === 'finished') {
                    finishCapture();
                    return;
                }
                if (data === 'error') {
                    fail();
                    return;
                }
                if (data === 'consumed') {
                    if (this.warmupBacklog > 0) this.warmupBacklog -= 1;
                    else if (this.backlog > 0) this.backlog -= 1;
                    return;
                }
                if (data === 'ready') {
                    this.workerReady = true;
                    return;
                }
                const parsed = readWorkerFrame(data);
                if (!parsed) {
                    fail();
                    return;
                }
                this.workerReady = true;
                if (!received) {
                    received = true;
                    listen();
                }
                remaining -= parsed.frame.length;
                detect(parsed.frame, parsed.probability, remaining > 0);
            };
            for (const chunk of chunks) {
                const frame = decodePcm(chunk);
                remaining += frame.length;
                this.warmupBacklog += 1;
                worker.postMessage(frame);
            }
        } catch {
            fail();
        }
    }

    accept(frame: Int16Array) {
        if (!this.worker || this.finishing) return;
        if (!this.workerReady) {
            if (this.warmupBacklog >= MAX_COLD_START_FRAMES) {
                this.pause(true);
                return;
            }
            this.warmupBacklog += 1;
        } else {
            if (this.backlog >= MAX_BACKLOG_FRAMES) {
                this.pause(true);
                return;
            }
            this.backlog += 1;
        }
        let peak = 0;
        for (const value of frame) {
            peak = Math.max(peak, Math.abs(value));
        }
        for (const listener of this.levels) {
            listener(peak / 32768);
        }
        this.worker.postMessage(frame);
    }

    private enqueue(samples: Int16Array, final: boolean) {
        if (!this.recording) {
            const options = this.deps.getStartOptions();
            if (options.provider === 'local' && this.vocabulary) {
                options.localVocabulary = this.vocabulary;
            }
            const sender = this.deps.createSender(() => options);
            this.recording = sender;
            this.senders.add(sender);
            void sender.restartStream().catch(() => {});
        }
        const sender = this.recording;
        for (let i = 0; i < samples.length; i += PCM_CHUNK_SAMPLES) {
            sender.enqueueSegment(int16ToBase64(samples.subarray(i, i + PCM_CHUNK_SAMPLES)));
        }
        if (!final) return;
        this.recording = undefined;
        this.capturing = false;
        const { pending, reachedLimit } = this.turnQueue.enqueue({ audio: sender, echo: this.echo });
        if (!this.finishing) {
            this.set('transcribing');
        }
        if (pending === 1) {
            void this.transcribe();
        }
        if (reachedLimit) {
            this.finish();
        }
    }

    private async transcribe() {
        const epoch = this.generation;
        const valid = () => epoch === this.generation && !this.ended && this.deps.isCurrentRuntime();
        while (valid() && this.turnQueue.size() > 0) {
            const entry = this.turnQueue.peek();
            if (!entry) break;
            const { audio: sender, echo } = entry;
            try {
                const { text } = await sender.finish(sender.getFinalSeq());
                if (!valid()) return;
                const trimmed = text.trim();
                if (this.finishing && !trimmed) {
                    throw new Error('Empty voice transcript');
                }
                if (!resemblesPlayback(trimmed, echo)) {
                    if (this.finishing) {
                        if (!this.saveDraft) {
                            throw new Error('Voice draft unavailable');
                        }
                        this.saveDraft(trimmed);
                    } else {
                        await this.send(trimmed, valid);
                    }
                } else if (!this.capturing && this.turnQueue.size() === 1) {
                    this.interrupted = false;
                }
            } catch (error) {
                if (!valid()) return;
                sender.cancel();
                this.turnQueue.markFailed(error instanceof Error ? error.message : 'Transcription failed');
                this.stopCapture();
                this.set('draftFailed');
                return;
            }
            if (!valid()) return;
            sender.clearAll();
            this.senders.delete(sender);
            this.turnQueue.complete();
        }
        if (!valid()) return;
        if (this.finishing && !this.worker) {
            this.end();
        } else if (!this.capturing && this.phase === 'transcribing') {
            this.set(this.busy || this.prompt ? 'working' : 'listening');
        }
    }

    private async send(text: string, valid: () => boolean) {
        const { sessionId } = this.target;
        const ui = useSessionUIStore.getState();
        if (!sessionId && !this.sameDraft(ui.newSessionDraft)) {
            this.end();
            return;
        }
        if (!sessionId || sessionId === ui.currentSessionId) {
            this.selection = readSelection(sessionId);
        }
        const { provider, model, variant } = this.selection;
        if (!provider || !model) {
            throw new Error('No model');
        }
        await this.deps.sendMessage({
            text,
            provider,
            model,
            variant,
            busy: this.busy,
            target: { ...this.target },
            runtimeKey: this.runtimeKey,
            draftSnapshot: sessionId ? undefined : ui.newSessionDraft,
            isCurrentRuntime: valid,
            onSessionMinted: (id, mintedDirectory) => {
                this.target.sessionId = id;
                if (mintedDirectory) {
                    this.target.directory = mintedDirectory;
                }
            },
            onMessageMinted: (id) => {
                if (valid() && !this.capturing && this.turnQueue.size() === 1) {
                    this.prompt = id;
                    this.interrupted = false;
                }
            },
        });
    }

    interrupt() {
        this.replyGeneration += 1;
        this.readings.length = 0;
        this.reading = undefined;
        this.audio?.interrupt();
        this.echoUntil = performance.now() + ECHO_TAIL_MS;
    }

    activity(busy: boolean, blocked: boolean) {
        this.busy = busy;
        this.blocked = blocked;
        if (blocked && this.worker) {
            this.pause();
        } else if (this.phase === 'working' || this.phase === 'listening') {
            this.set(busy ? 'working' : 'listening');
        }
    }

    request(key: string | undefined, play: (readingKey: string) => void) {
        if (this.ended || this.requestKey === key) return;
        const announce = Boolean(this.worker || this.announcing);
        if (this.requestKey) {
            stopReadingUnderKey(this.requestKey);
        }
        if (key && this.worker) {
            this.pause();
        }
        this.requestKey = key;
        this.announcing = Boolean(key && announce);
        if (key && announce) {
            play(key);
        }
    }

    prepare(id: string, text: string) {
        if (this.prompt && !this.capturing) {
            this.audio?.prepare(id, text);
        }
    }

    observe(history: readonly LatestReplyRecord[], chat: boolean) {
        const { changed, updates } = this.speech.observe(history, chat, this.prompt);
        if (changed) {
            this.vocabulary = '';
        }
        for (const update of updates) {
            this.say(update);
        }
        this.nextReading();
    }

    stream(record: LatestReplyRecord, parts: readonly Part[]) {
        for (const update of this.speech.stream(record, parts)) {
            this.say(update);
        }
    }

    say(update: SpokenUpdate) {
        if (!this.audio || this.interrupted || this.capturing || this.turnQueue.size() > 1) return;
        if (update.final) {
            this.prompt = undefined;
        }
        if (this.readings.length >= MAX_READING_QUEUE) {
            this.readings.shift();
        }
        this.readings.push(update);
        this.nextReading();
    }

    private nextReading() {
        if (!this.audio || this.reading || this.readings.length === 0) return;
        const item = this.readings.shift();
        if (!item) return;
        this.reading = item;
        const version = this.replyGeneration;
        const current = () => version === this.replyGeneration && this.reading === item;
        const audio = this.audio;
        void this.deps.claimReply(item.key)
            .catch(() => true)
            .then(async (claimed) => {
                if (!claimed || !current()) return;
                return audio.speak(item.message, item.text, (sentence) => {
                    if (!current()) return;
                    this.lastSpoken = sentence;
                    this.vocabulary = conversationVocabulary(sentence);
                    this.set('reading');
                });
            })
            .then(() => {
                if (!current()) return;
                this.reading = undefined;
                this.echoUntil = performance.now() + ECHO_TAIL_MS;
                if (this.readings.length > 0) {
                    this.nextReading();
                } else {
                    this.set(this.busy ? 'working' : 'listening');
                }
            })
            .catch(() => {
                if (current()) this.pause(true);
            });
    }
}
