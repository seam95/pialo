import { describe, expect, it } from 'vitest';

import { isVariableName, overlayEnvironment } from './variables.js';

describe('overlayEnvironment', () => {
  it('puts PATH-like entries in front of the inherited list without duplicates', () => {
    const base = { PATH: '/usr/bin:/bin', HOME: '/home/u' };
    expect(overlayEnvironment(base, { PATH: '/tools/bin:/usr/bin', GOPATH: '/go', HOME: '/other' }, ':')).toEqual({
      PATH: '/tools/bin:/usr/bin:/bin',
      GOPATH: '/go',
      HOME: '/other',
    });
    expect(base.PATH).toBe('/usr/bin:/bin');
  });

  it('keeps the inherited spelling of PATH', () => {
    expect(overlayEnvironment({ Path: 'C:\\Windows' }, { PATH: 'C:\\Tools' }, ';')).toEqual({ Path: 'C:\\Tools;C:\\Windows' });
  });
});

describe('isVariableName', () => {
  it('accepts environment identifiers and refuses the rest', () => {
    expect(isVariableName('API_KEY')).toBe(true);
    expect(isVariableName('_x1')).toBe(true);
    expect(isVariableName('1X')).toBe(false);
    expect(isVariableName('A-B')).toBe(false);
    expect(isVariableName('__proto__')).toBe(false);
  });
});
