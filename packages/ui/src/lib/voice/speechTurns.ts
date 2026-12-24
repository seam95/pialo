export const VAD_FRAME_SAMPLES = 512;
export const MAX_PENDING_TURNS = 4;

const END_OF_TURN_FRAMES = Math.ceil(3000 / 32);
const STREAM_START_FRAMES = Math.ceil(30000 / 32);
const STREAM_CHUNK_FRAMES = Math.ceil(1000 / 32);
const INITIAL_LEAD_FRAMES = Math.ceil(2000 / 32);
const SUBSEQUENT_LEAD_FRAMES = 14;
const TRAILING_SILENCE_KEEP_FRAMES = 6;

export function conversationVocabulary(sentence: string): string {
    const terms = sentence
        .slice(-600)
        .replaceAll('\u0301', '')
        .normalize('NFC')
        .toLowerCase()
        .match(/[\p{L}\p{N}_]+/gu) ?? [];
    return [...new Set(terms.reverse().filter((term) => /^[а-щьюяєіїґa-z]{5,24}$/u.test(term)))]
        .slice(0, 12)
        .join(' ');
}

export function speechTurns(
    onStart: () => void,
    onTurn: (samples: Int16Array, final: boolean) => void,
) {
    let frames: Int16Array[] = [];
    let speech = 0;
    let silence = 0;
    let speaking = false;
    let leadFrames = INITIAL_LEAD_FRAMES;
    let streaming = false;

    function flush(final = true) {
        if (!speaking) return;
        const keepCount = frames.length - (final ? Math.max(0, silence - TRAILING_SILENCE_KEEP_FRAMES) : 0);
        const pcm = new Int16Array(Math.max(0, keepCount) * VAD_FRAME_SAMPLES);
        for (let i = 0; i < pcm.length / VAD_FRAME_SAMPLES; i += 1) {
            const frame = frames[i];
            if (frame) pcm.set(frame, i * VAD_FRAME_SAMPLES);
        }
        frames = [];
        streaming = !final;
        if (final) {
            leadFrames = SUBSEQUENT_LEAD_FRAMES;
            speaking = false;
            silence = 0;
            speech = 0;
        }
        onTurn(pcm, final);
    }

    function accept(frame: Int16Array, probability: number, hold = false) {
        frames.push(frame);
        if (!speaking && frames.length > leadFrames) frames.shift();
        if (probability >= (speaking ? 0.38 : 0.65)) {
            silence = 0;
            speech += 1;
            if (!speaking && speech >= 3) {
                speaking = true;
                onStart();
            }
        } else if (speaking) {
            silence += 1;
        } else {
            speech = 0;
        }
        if (!speaking) return;
        if (!hold && silence >= END_OF_TURN_FRAMES) flush(true);
        else if (frames.length >= (streaming ? STREAM_CHUNK_FRAMES : STREAM_START_FRAMES) && silence === 0) flush(false);
    }

    return Object.assign(accept, { finish: () => flush(true) });
}

const tokenizeWords = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function resemblesPlayback(transcript: string, spoken: string): boolean {
    const input = tokenizeWords(transcript);
    const output = tokenizeWords(spoken);
    if (input.length === 0) return true;
    if (output.length === 0) return false;
    return output.some((_, start) => {
        let matches = 0;
        for (let i = 0; i < input.length; i += 1) {
            if (input[i] === output[start + i]) matches += 1;
        }
        return matches >= Math.ceil(input.length * 0.8);
    });
}

export interface PendingTurnEntry<TAudio> {
    audio: TAudio;
    echo: string;
    error: string | null;
}

export interface PendingTurnQueue<TAudio> {
    enqueue: (item: { audio: TAudio; echo: string }) => { pending: number; reachedLimit: boolean };
    peek: () => PendingTurnEntry<TAudio> | undefined;
    markFailed: (reason: string) => PendingTurnEntry<TAudio> | undefined;
    retry: () => PendingTurnEntry<TAudio> | undefined;
    discard: () => PendingTurnEntry<TAudio> | undefined;
    complete: () => PendingTurnEntry<TAudio> | undefined;
    clear: () => void;
    size: () => number;
    failedEntry: () => PendingTurnEntry<TAudio> | undefined;
    hasReachedLimit: () => boolean;
}

export function createPendingTurnQueue<TAudio>(options?: { maxPending?: number }): PendingTurnQueue<TAudio> {
    const maxPending = options?.maxPending ?? MAX_PENDING_TURNS;
    const entries: PendingTurnEntry<TAudio>[] = [];

    return {
        enqueue(item) {
            entries.push({ audio: item.audio, echo: item.echo, error: null });
            const pending = entries.length;
            return { pending, reachedLimit: pending >= maxPending };
        },
        peek() {
            return entries[0];
        },
        markFailed(reason) {
            const head = entries[0];
            if (!head) return undefined;
            head.error = reason;
            return head;
        },
        retry() {
            const head = entries[0];
            if (!head) return undefined;
            head.error = null;
            return head;
        },
        discard() {
            return entries.shift();
        },
        complete() {
            return entries.shift();
        },
        clear() {
            entries.length = 0;
        },
        size() {
            return entries.length;
        },
        failedEntry() {
            const head = entries[0];
            return head && head.error !== null ? head : undefined;
        },
        hasReachedLimit() {
            return entries.length >= maxPending;
        },
    };
}
