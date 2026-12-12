import { describe, expect, test } from 'bun:test';

import { buildPromptDotIndexes, nearestPromptDotIndex } from './promptNavigatorDots';

describe('prompt navigator dots', () => {
    test('gives every prompt its own dot below the cap', () => {
        expect(buildPromptDotIndexes(0)).toEqual([]);
        expect(buildPromptDotIndexes(1)).toEqual([0]);
        expect(buildPromptDotIndexes(3)).toEqual([0, 1, 2]);
    });

    test('keeps a twelve-dot reference always pointing at one of them', () => {
        const dots = buildPromptDotIndexes(30);

        expect(dots).toHaveLength(12);
        expect(dots[0]).toBe(0);
        expect(dots[dots.length - 1]).toBe(29);
        expect([...dots].sort((a, b) => a - b)).toEqual(dots);
        expect(nearestPromptDotIndex(dots, 0)).toBe(0);
        expect(nearestPromptDotIndex(dots, 29)).toBe(29);
        expect(nearestPromptDotIndex(dots, 15)).toBe(16);
        expect(nearestPromptDotIndex(dots, 13)).toBe(13);
    });

    test('falls back to the first dot when there is none', () => {
        expect(nearestPromptDotIndex([], 4)).toBe(0);
    });
});
