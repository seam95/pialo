import { describe, expect, test } from 'bun:test';
import { answerChunkCuts } from './answerChunks';

describe('answerChunkCuts', () => {
    test('cuts long prose at blank-line boundaries while skipping fences and bracket math', () => {
        const para = (label: string) => `${label} ${'word '.repeat(260).trim()}\n\n`;
        const codeFence = `\`\`\`md\n${'x'.repeat(2100)}\n\nStill inside fence\n\`\`\`\n\n`;
        const mathBlock = `\\[\n${'a + '.repeat(550)}b\n\nstill math\n\\]\n\n`;
        const tail = `Final paragraph ${'end '.repeat(300).trim()}`;
        const text = `${para('Intro')}${codeFence}${mathBlock}${tail}`;

        const cuts = answerChunkCuts(text);
        expect(cuts.length).toBeGreaterThan(0);
        for (const cut of cuts) {
            expect(text.slice(cut).startsWith('Still inside fence')).toBe(false);
            expect(text.slice(cut).startsWith('still math')).toBe(false);
            expect(text.slice(cut - 2, cut)).toBe('\n\n');
        }
    });

    test('leaves short answers and answers with document-wide reference definitions uncut', () => {
        expect(answerChunkCuts('short')).toEqual([]);
        const withDef = `${'word '.repeat(800)}\n\n[ref]: https://example.com\n\n${'tail '.repeat(400)}`;
        expect(answerChunkCuts(withDef)).toEqual([]);
    });
});
