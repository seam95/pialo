import { describe, expect, test } from 'bun:test';

import { getParentPath, getRelativePath, isPathUnderRoot, normalizePath } from './treePaths';

describe('file tree listing paths at a filesystem root', () => {
  test('accepts descendants of / and C:/ as expanded directories', () => {
    expect(isPathUnderRoot('/', '/etc')).toBe(true);
    expect(isPathUnderRoot('/', '/etc/nginx')).toBe(true);
    expect(isPathUnderRoot('/', '/')).toBe(false);
    expect(isPathUnderRoot('/repo', '/repo/src')).toBe(true);
    expect(isPathUnderRoot('/repo', '/repository')).toBe(false);
    expect(isPathUnderRoot('C:/', 'C:/Users')).toBe(true);
    expect(isPathUnderRoot('C:/Users', 'C:/Users/me')).toBe(true);
    expect(isPathUnderRoot('C:/Users', 'D:/Users')).toBe(false);
  });

  test('walks parents up to the root without losing the separator', () => {
    expect(getParentPath('/etc/nginx')).toBe('/etc');
    expect(getParentPath('/etc')).toBe('/');
    expect(getParentPath('/')).toBe('/');
    expect(getParentPath('C:/Users/me')).toBe('C:/Users');
  });

  test('keeps a relative label for descendants and the full path outside', () => {
    expect(getRelativePath('/', '/etc/hosts')).toBe('etc/hosts');
    expect(getRelativePath('/repo', '/repo/src/a.ts')).toBe('src/a.ts');
    expect(getRelativePath('/repo', '/other/a.ts')).toBe('/other/a.ts');
    expect(normalizePath('/')).toBe('/');
  });
});
