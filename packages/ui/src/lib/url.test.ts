import { afterEach, describe, expect, test } from 'bun:test';

import { getUrlScheme, isAppLinkUrl, isLoopbackHttpUrl, isMailtoUrl, extractLoopbackUrls, openConfirmedAppLinkUrl, openExternalUrl } from '@/lib/url';

describe('confirmed desktop app links', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  afterEach(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  test('passes the complete editor URL to the native bridge', async () => {
    const opened: string[] = [];
    const browserOpened: string[] = [];
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      __PIALO_DESKTOP__: { openExternal: async (url: string) => { opened.push(url); } },
      open: (url: string) => { browserOpened.push(url); },
    } });
    const url = 'vscode://file/C:/Project/src/PlayerData.luau:42:3';
    expect(await openConfirmedAppLinkUrl(url)).toBe(true);
    expect(opened).toEqual([url]);
    expect(browserOpened).toEqual([]);
    expect(await openConfirmedAppLinkUrl('javascript:alert(1)')).toBe(false);
    expect(opened).toEqual([url]);
  });

  test('does not open a browser window when the native app handler fails', async () => {
    const browserOpened: string[] = [];
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      __PIALO_DESKTOP__: { openExternal: async () => { throw new Error('No protocol handler'); } },
      open: (url: string) => { browserOpened.push(url); },
    } });
    expect(await openConfirmedAppLinkUrl('cursor://file/Project/a.ts:12')).toBe(false);
    expect(browserOpened).toEqual([]);
    expect(await openExternalUrl('https://example.test/')).toBe(true);
    expect(browserOpened).toEqual(['https://example.test/']);
  });

  test('keeps browser app-link handling when there is no desktop bridge', async () => {
    const browserOpened: string[] = [];
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      open: (url: string) => { browserOpened.push(url); },
    } });
    expect(await openConfirmedAppLinkUrl('vscode://file/Project/a.ts:12')).toBe(true);
    expect(browserOpened).toEqual(['vscode://file/Project/a.ts:12']);
  });
});

describe('isMailtoUrl', () => {
  test('accepts mail links and rejects unsafe mailto inputs or other schemes', () => {
    expect(isMailtoUrl('mailto:user@example.test')).toBe(true);
    expect(isMailtoUrl('MAILTO:user@example.test?subject=Hello&body=Line%0A2')).toBe(true);
    expect(isMailtoUrl('mailto:')).toBe(true);
    expect(isMailtoUrl('mailto://evil.example/user@example.test')).toBe(false);
    expect(isMailtoUrl('mailto:user@example.test?attach=/etc/passwd')).toBe(false);
    expect(isMailtoUrl('mailto:user@example.test?subject=hi%0aBcc:x')).toBe(false);
    expect(isMailtoUrl('tel:+123')).toBe(false);
    expect(isMailtoUrl('obsidian://open')).toBe(false);
    expect(isMailtoUrl('https://example.test')).toBe(false);
    expect(isMailtoUrl('not a url')).toBe(false);
  });

  test('opens mail links through the standard external channel', async () => {
    const browserOpened: string[] = [];
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      open: (url: string) => { browserOpened.push(url); },
    } });
    try {
      expect(await openExternalUrl('mailto:user@example.test')).toBe(true);
      expect(await openExternalUrl('tel:+123')).toBe(false);
      expect(await openExternalUrl('obsidian://open?vault=Notes')).toBe(false);
      expect(browserOpened).toEqual(['mailto:user@example.test']);
    } finally {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });
});

describe('getUrlScheme', () => {
  test('extracts the lowercased scheme', () => {
    expect(getUrlScheme('Obsidian://open?vault=X')).toBe('obsidian');
    expect(getUrlScheme('https://example.test')).toBe('https');
  });

  test('returns null for unparseable values', () => {
    expect(getUrlScheme('')).toBeNull();
    expect(getUrlScheme('not a url')).toBeNull();
  });
});

describe('isAppLinkUrl', () => {
  test('accepts custom application schemes', () => {
    expect(isAppLinkUrl('obsidian://open?vault=Notebook&file=a%20b')).toBe(true);
    expect(isAppLinkUrl('vscode://file/path/to/file.ts')).toBe(true);
    expect(isAppLinkUrl('linear://issue/ABC-1')).toBe(true);
    expect(isAppLinkUrl('notion://note/xyz')).toBe(true);
    expect(isAppLinkUrl('slack://channel?id=C123')).toBe(true);
  });

  test('rejects browser and communication schemes', () => {
    expect(isAppLinkUrl('https://example.test')).toBe(false);
    expect(isAppLinkUrl('http://example.test')).toBe(false);
    expect(isAppLinkUrl('mailto:user@example.test')).toBe(false);
    expect(isAppLinkUrl('tel:+1234567890')).toBe(false);
    expect(isAppLinkUrl('sms:+1234567890')).toBe(false);
    expect(isAppLinkUrl('webcal://example.test/cal.ics')).toBe(false);
  });

  test('rejects dangerous and internal schemes', () => {
    expect(isAppLinkUrl('javascript:alert(1)')).toBe(false);
    expect(isAppLinkUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isAppLinkUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isAppLinkUrl('blob:https://example.test/uuid')).toBe(false);
    expect(isAppLinkUrl('about:blank')).toBe(false);
    expect(isAppLinkUrl('file:///etc/passwd')).toBe(false);
    expect(isAppLinkUrl('ws://localhost:8080')).toBe(false);
    expect(isAppLinkUrl('ftp://files.example.test')).toBe(false);
    expect(isAppLinkUrl('intent://scan/#Intent;scheme=zxing;end')).toBe(false);
    expect(isAppLinkUrl('chrome://settings')).toBe(false);
    expect(isAppLinkUrl('devtools://devtools/bundled/inspector.html')).toBe(false);
    expect(isAppLinkUrl('ms-msdt:/id%20PCWDiagnostic')).toBe(false);
    expect(isAppLinkUrl('search-ms:query=report')).toBe(false);
    expect(isAppLinkUrl('shell:AppsFolder')).toBe(false);
    expect(isAppLinkUrl('smb://files.example.test/share')).toBe(false);
    expect(isAppLinkUrl('ssh://host.example.test')).toBe(false);
  });

  test('rejects Pialo and Capacitor self-deep-links', () => {
    expect(isAppLinkUrl('pialo://connect?host=x')).toBe(false);
    expect(isAppLinkUrl('pialo-ui://app/index.html')).toBe(false);
    expect(isAppLinkUrl('capacitor://localhost/index.html')).toBe(false);
  });

  test('rejects malformed input', () => {
    expect(isAppLinkUrl('')).toBe(false);
    expect(isAppLinkUrl('random text')).toBe(false);
  });
});


describe('isLoopbackHttpUrl', () => {
  test('recognizes IPv4 and localhost loopback hosts', () => {
    expect(isLoopbackHttpUrl('http://localhost:5173/')).toBe(true);
    expect(isLoopbackHttpUrl('http://127.0.0.1:5173/')).toBe(true);
    expect(isLoopbackHttpUrl('https://0.0.0.0:3000')).toBe(true);
    expect(isLoopbackHttpUrl('https://example.test')).toBe(false);
  });

  test('recognizes bracketed IPv6 loopback from WHATWG URL.hostname', () => {
    // new URL('http://[::1]:5173/').hostname === '[::1]'
    expect(isLoopbackHttpUrl('http://[::1]:5173/')).toBe(true);
    expect(isLoopbackHttpUrl('https://[::1]:4123/preview')).toBe(true);
  });
});

describe('extractLoopbackUrls', () => {
  test('keeps bracketed IPv6 loopback URLs after membership filtering', () => {
    expect(extractLoopbackUrls('open http://[::1]:5173/ and http://localhost:5173/')).toEqual([
      'http://[::1]:5173/',
      'http://localhost:5173/',
    ]);
  });
});
