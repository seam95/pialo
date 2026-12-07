import { describe, expect, test } from 'bun:test';
import { loadMeansNavigation, MAX_SNAPSHOT_REBUILDS } from './visualizationFrameModel';

describe('visualization frame loads', () => {
    test('the first load of a frame is its own document', () => {
        expect(loadMeansNavigation(0)).toBe(false);
        expect(loadMeansNavigation(1)).toBe(false);
    });

    test('a load after the document is loaded means the frame navigated away', () => {
        expect(loadMeansNavigation(2)).toBe(true);
        expect(loadMeansNavigation(5)).toBe(true);
    });

    test('a snapshot is rebuilt a bounded number of times', () => {
        expect(MAX_SNAPSHOT_REBUILDS).toBeGreaterThan(0);
        expect(MAX_SNAPSHOT_REBUILDS).toBeLessThanOrEqual(3);
    });
});
