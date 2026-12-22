import { describe, expect, test } from 'bun:test';
import { classifyLinkIcon } from './linkIcon';

describe('classifyLinkIcon', () => {
  test('maps GitHub hosts to the local github mark without leaking a publicHost', () => {
    for (const href of ['https://github.com/org/repo', 'https://www.github.com/org', 'https://gist.github.com/abc']) {
      expect(classifyLinkIcon(href)).toEqual({ name: 'github' });
    }
  });

  test('keeps numeric IPs, userinfo URLs, single-label hosts, trailing dots, and private names local', () => {
    for (const href of [
      'http://1.2.3.4/path',
      'http://10.0.0.5:8080/dashboard',
      'http://127.0.0.1:3000/',
      'http://[::1]:3000/',
      'http://[2001:db8::1]/',
      'https://user:pass@example.org/private',
      'http://intranet/',
      'https://host.internal./docs',
      'https://wiki.corp.example.org/',
      'https://api.internal/',
      'https://portal.intranet/',
      'https://app.private/',
      'https://localhost/app',
      'https://printer.local/',
      'https://router.lan/',
      'https://box.localdomain/',
      'https://nas.home/',
      'https://hidden.onion/',
      'https://bad.invalid/',
      'https://foo.test/',
      'https://foo.example/',
      'https://foo.alt/',
      'https://1.0.0.127.in-addr.arpa/',
      'https://laptop.tail1234.ts.net/',
    ]) {
      expect(classifyLinkIcon(href)).toEqual({ name: 'global' });
    }
    for (const href of [
      'https://bad_host.example.org/',
      'https://-leading.example.org/',
      'https://trailing-.example.org/',
      'https://host.123/',
      `https://${'a'.repeat(64)}.example.org/`,
    ]) {
      expect(classifyLinkIcon(href)?.publicHost).toBeUndefined();
    }
  });

  test('returns publicHost only for public HTTP(S) domains', () => {
    expect(classifyLinkIcon('https://example.org/docs')).toEqual({ name: 'global', publicHost: 'example.org' });
    expect(classifyLinkIcon('http://Sub.Docs.Example.ORG/a')).toEqual({ name: 'global', publicHost: 'sub.docs.example.org' });
    expect(classifyLinkIcon('mailto:a@example.org')).toBeNull();
    expect(classifyLinkIcon('javascript:alert(1)')).toBeNull();
    expect(classifyLinkIcon('not a url')).toBeNull();
  });
});
