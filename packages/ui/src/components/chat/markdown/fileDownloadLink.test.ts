import { afterEach, describe, expect, test } from 'bun:test';

import { parseFileDownloadLink, startDesktopFileDownload } from './fileDownloadLink';

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

const setRuntimeWindow = (apis: { runtime: { isDesktop: boolean }; files: { downloadFile: (path: string, options?: unknown) => Promise<void> } }) => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { __PIALO_RUNTIME_APIS__: apis },
  });
};

describe('file download links', () => {
  test('recognizes only raw file links that ask for a download and preserves workspace options', () => {
    expect(parseFileDownloadLink('/api/fs/raw?path=%2Frepo%2Ffile.txt&download=true')).toEqual({ path: '/repo/file.txt' });
    expect(parseFileDownloadLink('/api/fs/raw?path=%2Ftmp%2Fext.txt&download=true&allowOutsideWorkspace=true&outsideFileGrant=grant-9&directory=%2Frepo')).toEqual({
      path: '/tmp/ext.txt',
      options: { allowOutsideWorkspace: true, outsideFileGrant: 'grant-9', directory: '/repo' },
    });
    expect(parseFileDownloadLink('https://localhost/api/fs/raw?download=true&path=C%3A%2Frepo%2Ffile.txt')).toBeNull();
    expect(parseFileDownloadLink('https://evil.example/api/fs/raw?download=true&path=%2Fetc%2Fpasswd')).toBeNull();
    expect(parseFileDownloadLink('//evil.example/api/fs/raw?download=true&path=%2Fetc%2Fpasswd')).toBeNull();
    expect(parseFileDownloadLink('/api/fs/raw?path=%2Frepo%2Ffile.txt')).toBeNull();
    expect(parseFileDownloadLink('/api/fs/raw?download=true')).toBeNull();
    expect(parseFileDownloadLink('/api/fs/read?path=%2Frepo%2Ffile.txt&download=true')).toBeNull();
    expect(parseFileDownloadLink('not a link')).toBeNull();
  });

  test('downloads through the desktop runtime API with grant and directory options', () => {
    const downloaded: Array<{ path: string; options?: unknown }> = [];
    setRuntimeWindow({
      runtime: { isDesktop: true },
      files: { downloadFile: async (path: string, options?: unknown) => { downloaded.push({ path, options }); } },
    });

    expect(startDesktopFileDownload('/api/fs/raw?path=%2Ftmp%2Fa.txt&download=true&allowOutsideWorkspace=true&outsideFileGrant=g1&directory=%2Frepo')).toBe(true);
    expect(downloaded).toEqual([{ path: '/tmp/a.txt', options: { allowOutsideWorkspace: true, outsideFileGrant: 'g1', directory: '/repo' } }]);
  });

  test('leaves the link alone in a browser or without a files API', async () => {
    setRuntimeWindow({ runtime: { isDesktop: false }, files: { downloadFile: async () => {} } });
    expect(startDesktopFileDownload('/api/fs/raw?path=%2Frepo%2Ffile.txt&download=true')).toBe(false);

    setRuntimeWindow({ runtime: { isDesktop: true }, files: { downloadFile: async () => {} } });
    expect(startDesktopFileDownload('/api/fs/raw?download=true')).toBe(false);
  });
});
