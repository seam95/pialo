import { describe, expect, test } from 'bun:test';

import { detectTableDelimiter } from './tableDelimiter';

describe('table delimiter detection', () => {
  test('recognizes comma, semicolon, tab and pipe tables', () => {
    expect(detectTableDelimiter('name,age\nAda,36\nGrace,85')).toBe(',');
    expect(detectTableDelimiter('name;age\nAda;36\nGrace;85')).toBe(';');
    expect(detectTableDelimiter('name\tage\nAda\t36\nGrace\t85')).toBe('\t');
    expect(detectTableDelimiter('name|age\nAda|36\nGrace|85')).toBe('|');
  });

  test('ignores delimiters inside quoted fields and prefers the consistent separator', () => {
    expect(detectTableDelimiter('name;note\nAda;"uses, commas"\nGrace;"also, commas"')).toBe(';');
    expect(detectTableDelimiter('name,note\nAda,"x;y;z"\nGrace,"p;q;r"')).toBe(',');
  });

  test('returns null for a single column or a sample without a stable separator', () => {
    expect(detectTableDelimiter('just one column\nand another line')).toBeNull();
    expect(detectTableDelimiter('a,b\nc;d\ne|f')).toBeNull();
    expect(detectTableDelimiter('')).toBeNull();
  });
});
