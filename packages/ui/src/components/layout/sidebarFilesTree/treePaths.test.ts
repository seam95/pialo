import { describe, expect, test } from 'bun:test';

import { getParentPath, isPathUnderRoot, normalizePath, partitionFileTreeChanges } from './treePaths';

describe('treePaths Windows drive root preservation', () => {
  test('preserves trailing slash on Windows drive roots while trimming subdirectories', () => {
    expect(normalizePath('C:/')).toBe('C:/');
    expect(normalizePath('C:\\')).toBe('C:/');
    expect(normalizePath('C:\\\\')).toBe('C:/');
    expect(normalizePath('c:\\work\\')).toBe('c:/work');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('/repo/')).toBe('/repo');
  });

  test('resolves parent paths cleanly up to Windows drive roots', () => {
    expect(getParentPath('C:/Users/me')).toBe('C:/Users');
    expect(getParentPath('C:/Users')).toBe('C:/');
    expect(getParentPath('C:/')).toBe('C:/');
    expect(getParentPath('C:\\')).toBe('C:/');
    expect(isPathUnderRoot('C:/', 'C:/Users')).toBe(true);
    expect(isPathUnderRoot('C:\\', 'C:\\Users')).toBe(true);
  });

  test('partitions file tree changes accurately under a Windows drive root', () => {
    const plan = partitionFileTreeChanges({
      root: 'C:/',
      expandedPaths: ['C:\\src'],
      loadedDirs: new Set(['C:/', 'C:/src', 'C:/collapsed']),
      directories: ['C:\\src\\', 'C:\\collapsed\\'],
    });
    expect([...plan.toLoad]).toEqual(['C:/src']);
    expect([...plan.toForget]).toEqual(['C:/collapsed']);
  });
});
