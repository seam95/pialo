import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseExternalUrl } from './external-url-policy.mjs';

test('opens only web and mail links externally', () => {
  for (const url of [
    'https://example.test/path',
    'http://localhost:3901/',
    'mailto:user@example.test?subject=Hello',
  ]) {
    assert.equal(parseExternalUrl(url).toString(), url);
  }
  assert.equal(parseExternalUrl('HTTPS://example.test/Path').protocol, 'https:');
  assert.equal(parseExternalUrl('MAILTO:user@example.test').protocol, 'mailto:');
});

test('rejects custom, messaging and dangerous schemes at the native boundary', () => {
  for (const url of [
    'vscode://file/Users/person/Project/package.json:7',
    'cursor://file/C:/Project/src/a%20b.ts:12',
    'obsidian://open?vault=Notebook&file=a%20b',
    'customapp://open/item',
    'javascript:alert(1)', 'data:text/html,test', 'vbscript:msgbox(1)',
    'blob:https://example.test/id', 'filesystem:https://example.test/file', 'about:blank',
    'chrome://settings', 'chrome-extension://id/page', 'devtools://page',
    'moz-extension://id/page', 'ms-browser-extension://id/page', 'file:///etc/passwd',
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
