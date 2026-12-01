import { describe, expect, test } from 'bun:test';

import {
    finishFieldDictation,
    readPendingFieldDictation,
    registerFieldDictation,
} from './fieldDictation';

describe('field dictation ownership', () => {
    test('delivers a transcript to the field that owns it', () => {
        const received: string[] = [];
        const release = registerFieldDictation('comment-1', { insert: (text) => received.push(text) });

        expect(finishFieldDictation('comment-1', '  spoken words  ')).toBe(true);
        expect(received).toEqual(['spoken words']);
        release();
    });

    test('holds a transcript for a field that is not mounted yet', () => {
        expect(finishFieldDictation('comment-2', 'spoken words')).toBe(false);
        expect(readPendingFieldDictation('comment-2')).toBe('spoken words');

        const received: string[] = [];
        const release = registerFieldDictation('comment-2', { insert: (text) => received.push(text) });
        expect(received).toEqual(['spoken words']);
        expect(readPendingFieldDictation('comment-2')).toBeNull();
        release();
    });

    test('a released field no longer receives transcripts', () => {
        const received: string[] = [];
        const release = registerFieldDictation('comment-3', { insert: (text) => received.push(text) });
        release();

        expect(finishFieldDictation('comment-3', 'later words')).toBe(false);
        expect(received).toEqual([]);
        expect(readPendingFieldDictation('comment-3')).toBe('later words');
    });

    test('empty transcripts are dropped instead of buffered', () => {
        expect(finishFieldDictation('comment-4', '   ')).toBe(false);
        expect(readPendingFieldDictation('comment-4')).toBeNull();
    });
});
