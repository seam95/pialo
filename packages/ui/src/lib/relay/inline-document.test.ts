import { describe, expect, test } from 'bun:test';

import { inlineRelayHtmlDocument } from './inline-document';

const PAGE_URL = 'https://server.test/api/fs/preview/grant-1/site/index.html';

const bytesResponse = (body: string, type: string) => new Response(body, { headers: { 'content-type': type } });

const createFetcher = (responses: ReadonlyMap<string, Response> | Record<string, Response>, seen: string[] = []) => async (url: string, _signal: AbortSignal) => {
  seen.push(url);
  if (responses instanceof Map) return responses.get(url) ?? bytesResponse('missing', 'text/plain');
  return (responses as Record<string, Response>)[url] ?? bytesResponse('missing', 'text/plain');
};

describe('inline relay html preview', () => {
  test('inlines local resources, adds a preview base and keeps fragment links', async () => {
    const page = '<html><head><link rel="stylesheet" href="style.css"></head><body><h1 id="top">Hi</h1><img src="pic.png"><a href="#top">jump</a></body></html>';
    const responses = {
      [`${PAGE_URL}?inline=1`]: bytesResponse(page, 'text/html'),
      'https://server.test/api/fs/preview/grant-1/site/style.css?inline=1': bytesResponse('h1{color:red}', 'text/css'),
      'https://server.test/api/fs/preview/grant-1/site/pic.png?inline=1': bytesResponse('png', 'image/png'),
    };
    const seen: string[] = [];

    const html = await inlineRelayHtmlDocument({
      pageUrl: PAGE_URL,
      fetchResource: createFetcher(responses, seen),
      signal: new AbortController().signal,
    });

    expect(html).toContain('<base href="https://preview.invalid/api/fs/preview/grant-1/site/">');
    expect(html).toContain('data:text/css;base64,');
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('href="#top"');
    expect(html).toContain('scrollIntoView');
    expect(seen).toContain('https://server.test/api/fs/preview/grant-1/site/style.css?inline=1');
  });

  test('rewrites a same-origin resource outside the grant to the preview origin', async () => {
    const page = '<html><body><img src="/outside/secret.png"></body></html>';
    const responses = { [`${PAGE_URL}?inline=1`]: bytesResponse(page, 'text/html') };

    const html = await inlineRelayHtmlDocument({
      pageUrl: PAGE_URL,
      fetchResource: createFetcher(responses),
      signal: new AbortController().signal,
    });

    expect(html).toContain('src="https://preview.invalid/outside/secret.png"');
  });

  test('rejects when the request is aborted before or during inlining', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(inlineRelayHtmlDocument({
      pageUrl: PAGE_URL,
      fetchResource: async () => bytesResponse('<html></html>', 'text/html'),
      signal: controller.signal,
    })).rejects.toThrow();
  });

  test('supports relative page URLs, skips anchor hrefs and <header>, and leaves oversized resources un-inlined', async () => {
    const page = '<header>Banner</header><a href="other.html">Next</a><img src="ok.png"><img src="huge.bin">';
    const seen: string[] = [];
    const responses = new Map<string, Response>([
      ['/api/fs/preview/grant-1/site/index.html?inline=1', bytesResponse(page, 'text/html')],
      ['/api/fs/preview/grant-1/site/ok.png?inline=1', bytesResponse('ok', 'image/png')],
      ['/api/fs/preview/grant-1/site/huge.bin?inline=1', new Response('x', {
        headers: { 'content-type': 'application/octet-stream', 'content-length': String(10 * 1024 * 1024) },
      })],
    ]);

    const html = await inlineRelayHtmlDocument({
      pageUrl: '/api/fs/preview/grant-1/site/index.html',
      fetchResource: createFetcher(responses, seen),
      signal: new AbortController().signal,
    });

    expect(html.startsWith('<base href="https://preview.invalid/api/fs/preview/grant-1/site/">')).toBe(true);
    expect(html).toContain('<header>Banner</header>');
    expect(html).toContain('<a href="other.html">Next</a>');
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('src="huge.bin"');
    expect(seen).not.toContain('/api/fs/preview/grant-1/site/other.html?inline=1');
  });

  test('never rewrites <a href> matching an inlined stylesheet, strips content-type params, and rejects oversized main HTML', async () => {
    const page = '<html><head><link rel="stylesheet" href="app.css"></head><body><a href="app.css">Download</a></body></html>';
    const responses = new Map<string, Response>([
      ['/api/fs/preview/grant-1/site/index.html?inline=1', bytesResponse(page, 'text/html')],
      ['/api/fs/preview/grant-1/site/app.css?inline=1', bytesResponse('body{}', 'text/css; charset="utf-8"')],
    ]);

    const html = await inlineRelayHtmlDocument({
      pageUrl: '/api/fs/preview/grant-1/site/index.html',
      fetchResource: createFetcher(responses),
      signal: new AbortController().signal,
    });

    expect(html).toContain('href="data:text/css;base64,');
    expect(html).not.toContain('charset="utf-8"');
    expect(html).toContain('<a href="app.css">Download</a>');

    const oversized = new Map<string, Response>([
      ['/api/fs/preview/grant-1/site/index.html?inline=1', new Response('x', {
        headers: { 'content-type': 'text/html', 'content-length': String(30 * 1024 * 1024) },
      })],
    ]);
    await expect(inlineRelayHtmlDocument({
      pageUrl: '/api/fs/preview/grant-1/site/index.html',
      fetchResource: createFetcher(oversized),
      signal: new AbortController().signal,
    })).rejects.toThrow('maximum inline size');
  });
});
