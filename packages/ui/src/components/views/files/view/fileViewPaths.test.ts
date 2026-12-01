import { describe, expect, test } from 'bun:test';

import {
  expandedFoldersOnScreen,
  getAncestorPaths,
  getDisplayPath,
  getParentDirectoryPath,
  isPathWithinRoot,
  normalizePath,
} from './fileViewPaths';

describe('file view paths', () => {
  test('treats filesystem roots as prefixes without doubling the separator', () => {
    expect(isPathWithinRoot('/etc/hosts', '/')).toBe(true);
    expect(isPathWithinRoot('/', '/')).toBe(true);
    expect(isPathWithinRoot('/etc/hosts', '/etc')).toBe(true);
    expect(isPathWithinRoot('/etcetera/hosts', '/etc')).toBe(false);

    expect(isPathWithinRoot('C:/Users/me/file.txt', 'C:/')).toBe(true);
    expect(isPathWithinRoot('D:/Users/me/file.txt', 'C:/')).toBe(false);
  });

  test('lists ancestors under a root or drive root', () => {
    expect(getAncestorPaths('/etc/nginx/sites/default.conf', '/')).toEqual(['/etc', '/etc/nginx', '/etc/nginx/sites']);
    expect(getAncestorPaths('C:/Users/me/file.txt', 'C:/')).toEqual(['C:/Users', 'C:/Users/me']);
  });

  test('shows a path relative to its root and keeps paths outside unchanged', () => {
    expect(getDisplayPath('/', '/etc/hosts')).toBe('etc/hosts');
    expect(getDisplayPath('/repo', '/repo/src/a.ts')).toBe('src/a.ts');
    expect(getDisplayPath('/repo', '/other/a.ts')).toBe('/other/a.ts');
  });

  test('walks parents and preserves roots', () => {
    expect(getParentDirectoryPath('/')).toBe('/');
    expect(getParentDirectoryPath('C:/')).toBe('C:/');
    expect(getParentDirectoryPath('/etc/hosts')).toBe('/etc');
    expect(getParentDirectoryPath('C:/Users/me')).toBe('C:/Users');
    expect(normalizePath('C:\\\\Users\\\\me\\\\')).toBe('C:/Users/me');
  });
});

test('only folders whose whole ancestor chain is expanded are on screen', () => {
  const expanded = ['/repo/src', '/repo/docs', '/repo/src/ui', '/repo/src/ui/buttons', '/repo/vendor/lib'];
  expect(expandedFoldersOnScreen('/repo', expanded)).toEqual([
    '/repo/src',
    '/repo/docs',
    '/repo/src/ui',
    '/repo/src/ui/buttons',
  ]);
});

test('a root and a path outside it are never listed as expanded folders', () => {
  expect(expandedFoldersOnScreen('/repo', ['/repo', '/elsewhere/src'])).toEqual([]);
});
