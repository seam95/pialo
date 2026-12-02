import { describe, expect, test } from 'bun:test';

import { mapIndexLineToWorktree, readUnifiedHunks } from './stagedLineJump';

const patchOf = (...lines: string[]) => ['diff --git a/file.txt b/file.txt', '--- a/file.txt', '+++ b/file.txt', ...lines, ''].join('\n');

describe('readUnifiedHunks', () => {
    test('reads every hunk header with explicit and omitted counts', () => {
        const patch = patchOf('@@ -3,4 +3,6 @@', '@@ -20 +22 @@');
        expect(readUnifiedHunks(patch)).toEqual([
            { oldStart: 3, oldCount: 4, newStart: 3, newCount: 6 },
            { oldStart: 20, oldCount: 1, newStart: 22, newCount: 1 },
        ]);
    });

    test('ignores lines that only look like headers', () => {
        expect(readUnifiedHunks(patchOf('some @@ -1 +1 @@ text', '@@ nonsense @@'))).toEqual([]);
    });
});

describe('mapIndexLineToWorktree', () => {
    test('a file with no unstaged changes keeps its line numbers', () => {
        expect(mapIndexLineToWorktree(42, '')).toBe(42);
        expect(mapIndexLineToWorktree(42, patchOf(''))).toBe(42);
    });

    test('lines after an insertion move down by the inserted count', () => {
        const patch = patchOf('@@ -5,0 +6,2 @@', '+one', '+two');
        expect(mapIndexLineToWorktree(5, patch)).toBe(5);
        expect(mapIndexLineToWorktree(6, patch)).toBe(8);
        expect(mapIndexLineToWorktree(100, patch)).toBe(102);
    });

    test('lines after a deletion move up by the removed count', () => {
        const patch = patchOf('@@ -10,3 +10,1 @@', '-a', '-b', '-c', '+a');
        expect(mapIndexLineToWorktree(9, patch)).toBe(9);
        expect(mapIndexLineToWorktree(14, patch)).toBe(12);
    });

    test('a line inside a replaced block maps into the replacement', () => {
        const patch = patchOf('@@ -10,3 +10,4 @@', '-old one', '-old two', '-old three', '+new one', '+new two', '+new three', '+new four');
        expect(mapIndexLineToWorktree(10, patch)).toBe(10);
        expect(mapIndexLineToWorktree(12, patch)).toBe(12);
    });

    test('a line inside a removed-only block maps to the deletion point', () => {
        const patch = patchOf('@@ -10,3 +9,0 @@', '-gone one', '-gone two', '-gone three');
        expect(mapIndexLineToWorktree(11, patch)).toBe(9);
        expect(mapIndexLineToWorktree(20, patch)).toBe(17);
    });

    test('several hunks accumulate their shifts', () => {
        const patch = patchOf(
            '@@ -3,0 +4,2 @@', '+a', '+b',
            '@@ -10,2 +12,1 @@', '-x', '-y', '+x',
        );
        expect(mapIndexLineToWorktree(2, patch)).toBe(2);
        expect(mapIndexLineToWorktree(5, patch)).toBe(7);
        expect(mapIndexLineToWorktree(20, patch)).toBe(21);
    });

    test('a line number before the first line of the file is clamped', () => {
        expect(mapIndexLineToWorktree(0, '')).toBe(1);
        expect(mapIndexLineToWorktree(0, patchOf('@@ -1,2 +1,0 @@', '-a', '-b'))).toBe(1);
    });

    test('maps lines inside a hunk with unstaged edits near context lines and shrinking replacements', () => {
        const contextPatch = patchOf(
            '@@ -10,5 +10,6 @@',
            ' line 10',
            '+inserted 11a',
            '+inserted 11b',
            ' line 11',
            '-removed 12',
            ' line 13',
        );
        expect(mapIndexLineToWorktree(10, contextPatch)).toBe(10);
        expect(mapIndexLineToWorktree(11, contextPatch)).toBe(13);
        expect(mapIndexLineToWorktree(13, contextPatch)).toBe(14);

        const shrinkPatch = patchOf('@@ -10,3 +10,1 @@', '-old1', '-old2', '-old3', '+only');
        expect(mapIndexLineToWorktree(12, shrinkPatch)).toBe(10);
    });
});
