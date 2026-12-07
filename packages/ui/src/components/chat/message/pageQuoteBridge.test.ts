import { describe, expect, test } from 'bun:test';
import {
    clearOtherPageSelections,
    registerPageFrame,
    revealPageAnchor,
    setPageMarks,
    type PageFrameHandle,
    type PageQuoteMark,
} from './pageQuoteBridge';

const anchor = { text: 'quote', prefix: '', suffix: '', start: 0 };
const mark: PageQuoteMark = { id: 'mark-1', anchor, focused: false };

const frame = (partId: string) => {
    const calls: string[] = [];
    const handle: PageFrameHandle = {
        partId,
        reveal: (received) => calls.push(`reveal:${received.text}`),
        setMarks: (marks) => calls.push(`marks:${marks.length}`),
        clearSelection: () => calls.push('clear'),
    };
    return { handle, calls };
};

describe('page quote bridge', () => {
    test('a registered frame receives reveals and marks by its part id', () => {
        const first = frame('part-a');
        const unregister = registerPageFrame(first.handle);
        try {
            expect(revealPageAnchor('part-a', anchor)).toBe(true);
            setPageMarks('part-a', [mark]);
            expect(first.calls).toEqual(['reveal:quote', 'marks:1']);
        } finally {
            unregister();
        }
        expect(revealPageAnchor('part-a', anchor)).toBe(false);
    });

    test('the last frame registered for a part id wins, and the older unregister keeps it', () => {
        const older = frame('part-b');
        const newer = frame('part-b');
        const unregisterOlder = registerPageFrame(older.handle);
        const unregisterNewer = registerPageFrame(newer.handle);
        try {
            unregisterOlder();
            expect(revealPageAnchor('part-b', anchor)).toBe(true);
            expect(older.calls).toEqual([]);
            expect(newer.calls).toEqual(['reveal:quote']);
        } finally {
            unregisterNewer();
        }
        expect(revealPageAnchor('part-b', anchor)).toBe(false);
    });

    test('clearing other selections keeps the active frame only when asked', () => {
        const active = frame('part-c');
        const other = frame('part-d');
        const unregisterActive = registerPageFrame(active.handle);
        const unregisterOther = registerPageFrame(other.handle);
        try {
            clearOtherPageSelections('part-c', true);
            expect(active.calls).toEqual([]);
            expect(other.calls).toEqual(['clear']);

            clearOtherPageSelections('part-c', false);
            expect(active.calls).toEqual(['clear']);
        } finally {
            unregisterActive();
            unregisterOther();
        }
    });
});
