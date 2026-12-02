import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAutoOpenableExternalUrl, parseExternalUrl } from './external-url-policy.mjs';

test('opens web, safe mail links, and confirmed app links externally', () => {
  for (const url of [
    'https://example.test/path',
    'http://localhost:3901/',
    'mailto:user@example.test?subject=Hello',
    'mailto:',
    'vscode://file/Users/person/Project/package.json:7',
    'cursor://file/C:/Project/src/a%20b.ts:12',
    'obsidian://open?vault=Notebook&file=a%20b',
  ]) {
    assert.equal(parseExternalUrl(url).toString(), url);
  }
  assert.equal(parseExternalUrl('HTTPS://example.test/Path').protocol, 'https:');
  assert.equal(parseExternalUrl('MAILTO:user@example.test').protocol, 'mailto:');
});

test('auto-open policy allows only explicit http and https URLs', () => {
  assert.equal(parseAutoOpenableExternalUrl('https://example.test/path')?.toString(), 'https://example.test/path');
  assert.equal(parseAutoOpenableExternalUrl('  http://localhost:3901/app  ')?.toString(), 'http://localhost:3901/app');
  for (const url of [
    'mailto:user@example.test',
    'obsidian://open?vault=Notes',
    'vscode://file/tmp/a.ts',
    'smb://files.example.test/share',
    'file:///etc/passwd',
    'ms-msdt:/id%20PCWDiagnostic',
    'search-ms:query=report',
    'ssh://host.example.test',
    'https://example.test/a\\b',
    'https://example.test/\n',
    'http:',
  ]) {
    assert.equal(parseAutoOpenableExternalUrl(url), null, url);
  }
});

test('rejects unsafe mailto parameters and blocked schemes at the native boundary', () => {
  for (const url of [
    'mailto://evil.example/user@example.test',
    'mailto:user@example.test?attach=/etc/passwd',
    'mailto:user@example.test?subject=hi%0aBcc:evil@example.test',
    'mailto:user@example.test?subject=bad\nline',
    'javascript:alert(1)', 'data:text/html,test', 'vbscript:msgbox(1)',
    'blob:https://example.test/id', 'filesystem:https://example.test/file', 'about:blank',
    'chrome://settings', 'chrome-extension://id/page', 'devtools://page',
    'moz-extension://id/page', 'ms-browser-extension://id/page', 'file:///etc/passwd',
    'smb://files.example.test/share', 'ssh://host.example.test',
    'ws://localhost', 'wss://example.test', 'ftp://example.test', 'ftps://example.test',
    'intent://scan/', 'ms-msdt:/id%20PCWDiagnostic', 'search-ms:query=report', 'shell:AppsFolder',
    'pialo://connect?host=x', 'pialo-ui://app/index.html', 'capacitor://localhost',
    'tel:+123', 'sms:+123', 'callto:+123', 'cid:id',
    'xmpp:user@example.test', 'irc://example.test', 'news:group', 'nntp://example.test',
    'feed:https://example.test', 'webcal://example.test/calendar', '', 'not a url', 'a://file',
  ]) {
    assert.throws(() => parseExternalUrl(url), undefined, url);
  }
});
