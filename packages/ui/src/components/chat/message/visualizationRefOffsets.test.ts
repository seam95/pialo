import { describe, expect, test } from 'bun:test';
import type { Part, TextPart } from '@/lib/pi/model';
import { visualizationRefOffsets, visualizationRefsBefore } from './visualizationRefOffsets';

const textPart = (id: string, text: string): TextPart => ({
  type: 'text',
  id,
  text,
  sessionID: 'session',
  messageID: 'message',
  time: { start: 1, end: 2 },
});

const fence = (language: string, path: string): string => [
  `\`\`\`${language}`,
  JSON.stringify({ path }),
  '```',
].join('\n');

describe('visualization ref offsets', () => {
  test('counts a fence whose language differs only in casing', () => {
    const first = textPart('first', fence('Pialo-Visualize', '/tmp/one.html'));
    const second = textPart('second', fence('pialo-visualize', '/tmp/two.html'));
    const parts: Part[] = [first, second];

    expect([...visualizationRefOffsets(parts).entries()]).toEqual([['first', 0], ['second', 1]]);
    expect(visualizationRefsBefore(first, first.text.length)).toBe(1);
    expect(visualizationRefsBefore(second, second.text.indexOf('```'))).toBe(0);
  });
});
