import { describe, expect, test } from 'bun:test';
import { shouldFoldRows } from './listFold';

describe('shouldFoldRows', () => {
  test('folds only when at least two rows would be hidden', () => {
    expect(shouldFoldRows(5, 5)).toBe(false);
    expect(shouldFoldRows(6, 5)).toBe(false);
    expect(shouldFoldRows(7, 5)).toBe(true);
    expect(shouldFoldRows(10, 3)).toBe(true);
  });
});
