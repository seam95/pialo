
const PREVIEW_ORIGIN = 'https://preview.invalid';
const MAX_INLINE_RESOURCE_BYTES = 5 * 1024 * 1024;
const MAX_INLINE_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_INLINE_HTML_CHARS = 24 * 1024 * 1024;
const SKIPPED_RESOURCE = /^(?:data:|blob:|about:|javascript:|mailto:|tel:|#)/i;
const ABSOLUTE_URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const INLINE_RESOURCE_SELECTOR = 'img[src], script[src], link[rel~="stylesheet"][href], link[rel~="icon"][href], source[src], audio[src], video[src], video[poster]';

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

interface ParsedPageUrl {
  resolved: URL;
  isAbsolute: boolean;
}

const parsePageUrl = (pageUrl: string): ParsedPageUrl => {
  const isAbsolute = ABSOLUTE_URL_SCHEME.test(pageUrl);
  return {
    resolved: isAbsolute ? new URL(pageUrl) : new URL(pageUrl, PREVIEW_ORIGIN),
    isAbsolute,
  };
};

const toFetchTarget = (resolved: URL, isAbsolute: boolean): string => {
  const copy = new URL(resolved.toString());
  copy.searchParams.set('inline', '1');
  if (isAbsolute) return copy.toString();
  return `${copy.pathname}${copy.search}${copy.hash}`;
};

const previewBaseHref = (resolvedPage: URL) => {
  const directory = resolvedPage.pathname.slice(0, resolvedPage.pathname.lastIndexOf('/') + 1);
  return `${PREVIEW_ORIGIN}${directory}`;
};

const injectBase = (html: string, baseHref: string) => {
  const tag = `<base href="${baseHref.replace(/"/g, '&quot;')}">`;
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (head) => `${head}${tag}`);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, (root) => `${root}<head>${tag}</head>`);
  return `${tag}${html}`;
};

const FRAGMENT_NAVIGATION_SCRIPT = `<script>(function(){document.addEventListener('click',function(event){var anchor=event.target&&event.target.closest?event.target.closest('a[href^="#"]'):null;if(!anchor)return;var id=anchor.getAttribute('href').slice(1);event.preventDefault();try{id=decodeURIComponent(id);}catch(error){}var target=document.getElementById(id);if(target)target.scrollIntoView({block:'nearest'});});})();</script>`;

const grantPathPrefixOf = (pathname: string) => {
  const match = pathname.match(/^(\/api\/fs\/preview\/[^/]+\/)/);
  return match ? match[1] : '/';
};

const readBoundedBytes = async (
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> => {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    signal.throwIfAborted();
    if (buffer.byteLength > maxBytes) return null;
    return new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
};

const collectSubresourceRefsFromTags = (html: string): Array<{ attr: 'src' | 'href' | 'poster'; value: string }> => {
  const refs: Array<{ attr: 'src' | 'href' | 'poster'; value: string }> = [];
  const seen = new Set<string>();
  const tagPattern = /<(img|script|link|source|audio|video)\b([^>]*)>/gi;
  const attrPattern = /\b(src|href|poster|rel)\s*=\s*(["'])([^"']*)\2/gi;
  for (const tagMatch of html.matchAll(tagPattern)) {
    const tag = tagMatch[1]?.toLowerCase() ?? '';
    const attrsText = tagMatch[2] ?? '';
    const attrs = new Map<string, string>();
    for (const attrMatch of attrsText.matchAll(attrPattern)) {
      const name = attrMatch[1]?.toLowerCase() ?? '';
      if (name) attrs.set(name, attrMatch[3] ?? '');
    }
    if (tag === 'link') {
      const relTokens = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const href = attrs.get('href') ?? '';
      if ((!relTokens.includes('stylesheet') && !relTokens.includes('icon')) || !href || SKIPPED_RESOURCE.test(href)) continue;
      const key = `href\0${href}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ attr: 'href', value: href });
      }
      continue;
    }
    const candidateAttrs: Array<'src' | 'poster'> = tag === 'video' ? ['src', 'poster'] : ['src'];
    for (const currentAttr of candidateAttrs) {
      const value = attrs.get(currentAttr) ?? '';
      if (!value || SKIPPED_RESOURCE.test(value)) continue;
      const key = `${currentAttr}\0${value}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ attr: currentAttr, value });
      }
    }
  }
  return refs;
};

const collectSubresourceRefs = (html: string): Array<{ attr: 'src' | 'href' | 'poster'; value: string }> => {
  if (typeof DOMParser !== 'function') return collectSubresourceRefsFromTags(html);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const refs: Array<{ attr: 'src' | 'href' | 'poster'; value: string }> = [];
  const seen = new Set<string>();
  for (const element of doc.querySelectorAll(INLINE_RESOURCE_SELECTOR)) {
    const tag = element.tagName.toLowerCase();
    const attr: 'src' | 'href' | 'poster' = tag === 'link' ? 'href' : (tag === 'video' && element.hasAttribute('poster') && !element.hasAttribute('src') ? 'poster' : 'src');
    const candidateAttrs: Array<'src' | 'href' | 'poster'> = tag === 'video'
      ? ['src', 'poster']
      : [attr];
    for (const currentAttr of candidateAttrs) {
      const value = element.getAttribute(currentAttr);
      if (!value || SKIPPED_RESOURCE.test(value)) continue;
      const key = `${currentAttr}\0${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({ attr: currentAttr, value });
    }
  }
  return refs;
};

const replaceAttributeValues = (
  html: string,
  attr: 'src' | 'href' | 'poster',
  replacements: Map<string, string>,
): string => {
  if (replacements.size === 0) return html;
  const pattern = new RegExp(`(\\s${attr}\\s*=\\s*)(["'])([^"']+)\\2`, 'gi');
  return html.replace(pattern, (whole, prefix: string, quote: string, value: string) => (
    replacements.has(value) ? `${prefix}${quote}${replacements.get(value)}${quote}` : whole
  ));
};

export const inlineRelayHtmlDocument = async ({ pageUrl, fetchResource, signal }: InlineDocumentOptions): Promise<string> => {
  const { resolved: resolvedPage, isAbsolute } = parsePageUrl(pageUrl);
  const grantPrefix = grantPathPrefixOf(resolvedPage.pathname);
  const inlinePageTarget = toFetchTarget(resolvedPage, isAbsolute);
  const response = await fetchResource(inlinePageTarget, signal);
  if (!response.ok) throw new Error(`Preview request failed (${response.status})`);
  const html = await response.text();
  signal.throwIfAborted();

  const refs = collectSubresourceRefs(html);
  const replacementsByAttr = {
    src: new Map<string, string>(),
    href: new Map<string, string>(),
    poster: new Map<string, string>(),
  };
  let totalInlinedBytes = 0;

  for (const { attr, value } of refs) {
    let resolved: URL;
    try {
      resolved = new URL(value, resolvedPage);
    } catch {
      continue;
    }
    if (resolved.origin !== resolvedPage.origin) continue;
    if (!resolved.pathname.startsWith(grantPrefix)) {
      replacementsByAttr[attr].set(value, `${PREVIEW_ORIGIN}${resolved.pathname}${resolved.search}`);
      continue;
    }
    const remainingBudget = MAX_INLINE_TOTAL_BYTES - totalInlinedBytes;
    if (remainingBudget <= 0) continue;
    try {
      const resource = await fetchResource(toFetchTarget(resolved, isAbsolute), signal);
      signal.throwIfAborted();
      if (!resource.ok) continue;
      const bytes = await readBoundedBytes(resource, Math.min(MAX_INLINE_RESOURCE_BYTES, remainingBudget), signal);
      signal.throwIfAborted();
      if (!bytes) continue;
      totalInlinedBytes += bytes.byteLength;
      const mime = resource.headers.get('content-type') || 'application/octet-stream';
      replacementsByAttr[attr].set(value, `data:${mime};base64,${bytesToBase64(bytes)}`);
    } catch {
      if (signal.aborted) throw new Error('Preview inline was cancelled');
    }
  }

  let replaced = replaceAttributeValues(html, 'src', replacementsByAttr.src);
  replaced = replaceAttributeValues(replaced, 'href', replacementsByAttr.href);
  replaced = replaceAttributeValues(replaced, 'poster', replacementsByAttr.poster);

  const withBase = injectBase(replaced, previewBaseHref(resolvedPage));
  const result = /<\/body>/i.test(withBase)
    ? withBase.replace(/<\/body>/i, `${FRAGMENT_NAVIGATION_SCRIPT}</body>`)
    : `${withBase}${FRAGMENT_NAVIGATION_SCRIPT}`;
  if (result.length > MAX_INLINE_HTML_CHARS) {
    throw new Error('Preview document exceeds maximum inline size');
  }
  return result;
};
