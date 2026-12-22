import { describe, expect, test } from 'bun:test';

import { bracketMathBlocks, collapseBlankLinesInBracketMath } from './mathBlocks';

describe('bracketMathBlocks', () => {
  test('detects display bracket math outside fenced code blocks', () => {
    const markdown = 'Before\n\\[\nx + y\n\nz\n\\]\nAfter\n';
    expect(bracketMathBlocks(markdown)).toEqual([{ start: 7, end: 22 }]);
    expect(collapseBlankLinesInBracketMath(markdown)).toBe('Before\n\\[\nx + y\nz\n\\]\nAfter\n');
  });

  test('ignores bracket math inside top-level, list-nested, and blockquote-nested fences', () => {
    const markdown = [
      '- list item',
      '',
      '  ```tex',
      '  \\[',
      '  a + b',
      '  \\]',
      '  ```',
      '',
      '> quote',
      '> ~~~',
      '> \\[',
      '> c + d',
      '> \\]',
      '> ~~~',
      '',
      '\\[\nreal + math\n\\]',
    ].join('\n');

    const blocks = bracketMathBlocks(markdown);
    expect(blocks).toHaveLength(1);
    expect(markdown.slice(blocks[0].start, blocks[0].end)).toBe('\\[\nreal + math\n\\]');
  });

  test('returns empty immediately when text has no bracket math delimiter', () => {
    expect(bracketMathBlocks('plain paragraph\nwith no math\n```ts\nconst a = 1;\n```')).toEqual([]);
  });
});
