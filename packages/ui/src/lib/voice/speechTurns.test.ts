import { describe, expect, test } from 'bun:test';

import {
    MAX_PENDING_TURNS,
    VAD_FRAME_SAMPLES,
    conversationVocabulary,
    createPendingTurnQueue,
    resemblesPlayback,
    speechTurns,
} from './speechTurns';

test('short replies receive bounded words from the spoken sentence without punctuation or negations', () => {
    expect(conversationVocabulary('Не повторюй Framework. Останнє слово — полуни́ця, полуниця!')).toBe('полуниця слово останнє framework повторюй');
    expect(conversationVocabulary('ні так не 12345 abc123 усі')).toBe('');
    expect(conversationVocabulary('alpha bravo charlie delta elephant foxtrot guitar hotel india juliet kitten lemon mango').split(' ')).toHaveLength(12);
});

function recording() {
    let starts = 0;
    const turns: Int16Array[] = [];
    const accept = speechTurns(
        () => { starts += 1; },
        (turn) => { turns.push(turn); },
    );
    const feed = (count: number, speech: boolean, hold = false) => {
        const samples = new Int16Array(VAD_FRAME_SAMPLES).fill(speech ? 1 : 0);
        for (let i = 0; i < count; i += 1) {
            accept(samples, speech ? 0.9 : 0.01, hold);
        }
    };
    return { feed, turns, starts: () => starts };
}

describe('conversation turns', () => {
    test('streams more than five minutes as one utterance and drains the last samples once on finish', () => {
        let received = 0;
        let finals = 0;
        const accept = speechTurns(() => {}, (pcm, final) => {
            expect(pcm.length).toBeLessThanOrEqual(938 * VAD_FRAME_SAMPLES);
            if (pcm.length > 0) {
                expect(pcm[0]).toBe(received / VAD_FRAME_SAMPLES);
                received += pcm.length;
                expect(pcm[pcm.length - 1]).toBe(received / VAD_FRAME_SAMPLES - 1);
            }
            if (final) finals += 1;
        });
        for (let i = 0; i < 10000; i += 1) {
            accept(new Int16Array(VAD_FRAME_SAMPLES).fill(i), 1);
        }
        expect(finals).toBe(0);
        accept.finish();
        accept.finish();
        expect(finals).toBe(1);
        expect(received).toBe(10000 * VAD_FRAME_SAMPLES);
    });

    test('keeps 2s lead audio on the first turn and shortens to 14 frames afterward', () => {
        const turns: Int16Array[] = [];
        const accept = speechTurns(() => {}, (samples) => { turns.push(samples); });
        accept(new Int16Array(VAD_FRAME_SAMPLES).fill(42), 0.31);
        for (let i = 0; i < 24; i += 1) accept(new Int16Array(VAD_FRAME_SAMPLES), 0.2);
        for (let i = 0; i < 6; i += 1) accept(new Int16Array(VAD_FRAME_SAMPLES).fill(800), 0.9);
        for (let i = 0; i < 94; i += 1) accept(new Int16Array(VAD_FRAME_SAMPLES), 0);
        expect(turns[0]?.[0]).toBe(42);

        accept(new Int16Array(VAD_FRAME_SAMPLES).fill(99), 0.2);
        for (let i = 0; i < 14; i += 1) accept(new Int16Array(VAD_FRAME_SAMPLES), 0.1);
        for (let i = 0; i < 3; i += 1) accept(new Int16Array(VAD_FRAME_SAMPLES).fill(700), 0.9);
        for (let i = 0; i < 94; i += 1) accept(new Int16Array(VAD_FRAME_SAMPLES), 0);
        expect(turns[1]?.includes(99)).toBe(false);
    });

    test('ignores isolated clicks, keeps word onset, and waits through a short pause', () => {
        const { feed, turns, starts } = recording();
        feed(2, true);
        feed(80, false);
        expect(starts()).toBe(0);
        feed(25, true);
        feed(93, false);
        feed(12, true);
        expect(turns).toHaveLength(0);
        feed(93, false);
        expect(turns).toHaveLength(0);
        feed(1, false);
        expect(starts()).toBe(1);
        expect(turns).toHaveLength(1);
        expect(turns[0]?.filter(Boolean)).toHaveLength(37 * VAD_FRAME_SAMPLES);
        feed(10, true);
        feed(93, false);
        expect(turns).toHaveLength(1);
        feed(1, false);
        expect(turns).toHaveLength(2);
    });

    test('keeps the dictation before the switch in a single turn', () => {
        const { feed, turns } = recording();
        feed(17, true, true);
        feed(100, false, true);
        feed(9, true);
        feed(94, false);
        expect(turns).toHaveLength(1);
        expect(turns[0]?.filter(Boolean)).toHaveLength(26 * VAD_FRAME_SAMPLES);
    });

    test('discards punctuation and speaker bleed but accepts an interruption', () => {
        const reply = 'Відкрий файл і перевір зміни.';
        expect(resemblesPlayback('…', '')).toBe(true);
        expect(resemblesPlayback('І перевір зміни!', reply)).toBe(true);
        expect(resemblesPlayback('Зачекай, перевір інший файл', reply)).toBe(false);
    });
});

describe('pending turn queue', () => {
    test('reports limit reached at 4 pending turns', () => {
        const queue = createPendingTurnQueue<Int16Array>();
        expect(MAX_PENDING_TURNS).toBe(4);
        expect(queue.enqueue({ audio: new Int16Array([1]), echo: '' })).toEqual({ pending: 1, reachedLimit: false });
        expect(queue.enqueue({ audio: new Int16Array([2]), echo: '' })).toEqual({ pending: 2, reachedLimit: false });
        expect(queue.enqueue({ audio: new Int16Array([3]), echo: '' })).toEqual({ pending: 3, reachedLimit: false });
        expect(queue.enqueue({ audio: new Int16Array([4]), echo: '' })).toEqual({ pending: 4, reachedLimit: true });
        expect(queue.hasReachedLimit()).toBe(true);
    });

    test('preserves audio intact on failure for retry or explicit discard', () => {
        const queue = createPendingTurnQueue<Int16Array>();
        const firstAudio = new Int16Array([10, 20, 30]);
        const secondAudio = new Int16Array([40, 50]);
        queue.enqueue({ audio: firstAudio, echo: 'echo one' });
        queue.enqueue({ audio: secondAudio, echo: 'echo two' });

        const failed = queue.markFailed('Network error');
        expect(failed?.error).toBe('Network error');
        expect(failed?.audio).toBe(firstAudio);
        expect(Array.from(queue.failedEntry()?.audio ?? [])).toEqual([10, 20, 30]);
        expect(queue.size()).toBe(2);

        const retried = queue.retry();
        expect(retried?.error).toBeNull();
        expect(retried?.audio).toBe(firstAudio);
        expect(retried?.echo).toBe('echo one');
        expect(queue.failedEntry()).toBeUndefined();

        queue.markFailed('Still failing');
        const discarded = queue.discard();
        expect(discarded?.audio).toBe(firstAudio);
        expect(queue.size()).toBe(1);
        expect(queue.peek()?.audio).toBe(secondAudio);

        const completed = queue.complete();
        expect(completed?.audio).toBe(secondAudio);
        expect(queue.size()).toBe(0);
    });
});
