
const PREVIEW_ORIGIN = 'https://preview.invalid';
const RESOURCE_ATTRIBUTE = /(\s(?:src|href)\s*=\s*)(["'])([^"']+)\2/gi;
const SKIPPED_RESOURCE = /^(?:data:|blob:|about:|javascript:|mailto:|tel:|#)/i;

export interface InlineDocumentOptions {
  pageUrl: string;
  fetchResource: (url: string, signal: AbortSignal) => Promise<Response>;
  signal: AbortSignal;
}

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
};

const withInlineQuery = (url: string) => {
  const target = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : new URL(url, 'http://pialo.local').toString());
  target.searchParams.set('inline', '1');
  return target.toString();
};

const previewBaseHref = (pageUrl: string) => {
  const target = new URL(pageUrl);
  const directory = target.pathname.slice(0, target.pathname.lastIndexOf('/') + 1);
  return `${PREVIEW_ORIGIN}${directory}`;
};

const injectBase = (html: string, baseHref: string) => {
  const tag = `<base href="${baseHref.replace(/"/g, '&quot;')}">`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (head) => `${head}${tag}`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (root) => `${root}<head>${tag}</head>`);
  return `${tag}${html}`;
};

const FRAGMENT_NAVIGATION_SCRIPT = `<script>(function(){document.addEventListener('click',function(event){var anchor=event.target&&event.target.closest?event.target.closest('a[href^="#"]'):null;if(!anchor)return;var id=anchor.getAttribute('href').slice(1);event.preventDefault();try{id=decodeURIComponent(id);}catch(error){}var target=document.getElementById(id);if(target)target.scrollIntoView({block:'nearest'});});})();</script>`;

const grantRootOf = (pageUrl: string) => {
  const target = new URL(pageUrl);
  const match = target.pathname.match(/^(\/api\/fs\/preview\/[^/]+\/)/);
  return match ? `${target.origin}${match[1]}` : `${target.origin}/`;
};

export const inlineRelayHtmlDocument = async ({ pageUrl, fetchResource, signal }: InlineDocumentOptions): Promise<string> => {
  const grantRoot = grantRootOf(pageUrl);
  const inlinePageUrl = withInlineQuery(pageUrl);
  const response = await fetchResource(inlinePageUrl, signal);
  if (!response.ok) throw new Error(`Preview request failed (${response.status})`);
  const html = await response.text();
  signal.throwIfAborted();

  const replacements = new Map<string, string>();
  const matches = [...html.matchAll(RESOURCE_ATTRIBUTE)];
  await Promise.all(matches.map(async (match) => {
    const value = match[3] ?? '';
    if (!value || SKIPPED_RESOURCE.test(value)) return;
    let resolved: URL;
    try {
      resolved = new URL(value, pageUrl);
    } catch {
      return;
    }
    if (resolved.origin !== new URL(pageUrl).origin) return;
    if (!resolved.pathname.startsWith(new URL(grantRoot).pathname)) {
      replacements.set(value, `${PREVIEW_ORIGIN}${resolved.pathname}${resolved.search}`);
      return;
    }
    try {
      const resource = await fetchResource(withInlineQuery(resolved.toString()), signal);
      signal.throwIfAborted();
      if (!resource.ok) return;
      const bytes = new Uint8Array(await resource.arrayBuffer());
      signal.throwIfAborted();
      const mime = resource.headers.get('content-type') || 'application/octet-stream';
      replacements.set(value, `data:${mime};base64,${bytesToBase64(bytes)}`);
    } catch {
      if (signal.aborted) throw new Error('Preview inline was cancelled');
    }
  }));

  const replaced = html.replace(RESOURCE_ATTRIBUTE, (whole, prefix: string, quote: string, value: string) => (
    replacements.has(value)
      ? `${prefix}${quote}${replacements.get(value)}${quote}`
      : whole
  ));

  const withBase = injectBase(replaced, previewBaseHref(pageUrl));
  return /<\/body>/i.test(withBase)
    ? withBase.replace(/<\/body>/i, `${FRAGMENT_NAVIGATION_SCRIPT}</body>`)
    : `${withBase}${FRAGMENT_NAVIGATION_SCRIPT}`;
};
