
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

const FRAGMENT_NAVIGATION_SCRIPT_BODY = "(function(){document.addEventListener('click',function(event){var anchor=event.target&&event.target.closest?event.target.closest('a[href^=\"#\"]'):null;if(!anchor)return;var id=anchor.getAttribute('href').slice(1);event.preventDefault();try{id=decodeURIComponent(id);}catch(error){}var target=document.getElementById(id);if(target)target.scrollIntoView({block:'nearest'});});})();";
const FRAGMENT_NAVIGATION_SCRIPT = `<script>${FRAGMENT_NAVIGATION_SCRIPT_BODY}</script>`;

const sanitizeContentType = (headerValue: string | null): string => {
  const mime = (headerValue ?? '').split(';')[0]?.trim() ?? '';
  return mime || 'application/octet-stream';
};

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
  const attrPattern = /\b(src|href|poster|rel)\s*=\s*(?:(["'])([^"']*)\2|([^\s"'=<>`]+))/gi;
  for (const tagMatch of html.matchAll(tagPattern)) {
    const tag = tagMatch[1]?.toLowerCase() ?? '';
    const attrsText = tagMatch[2] ?? '';
    const attrs = new Map<string, string>();
    for (const attrMatch of attrsText.matchAll(attrPattern)) {
      const name = attrMatch[1]?.toLowerCase() ?? '';
      if (name) attrs.set(name, attrMatch[3] ?? attrMatch[4] ?? '');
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

type ReplacementMaps = {
  src: Map<string, string>;
  href: Map<string, string>;
  poster: Map<string, string>;
};

const replaceSubresourceTagAttributes = (html: string, replacementsByAttr: ReplacementMaps): string => {
  if (replacementsByAttr.src.size === 0 && replacementsByAttr.href.size === 0 && replacementsByAttr.poster.size === 0) {
    return html;
  }
  const tagPattern = /<(img|script|link|source|audio|video)\b([^>]*)>/gi;
  const relPattern = /\brel\s*=\s*(?:(["'])([^"']*)\1|([^\s"'=<>`]+))/i;
  const attrPattern = /\b(src|href|poster)\s*=\s*(?:(["'])([^"']*)\2|([^\s"'=<>`]+))/gi;
  return html.replace(tagPattern, (whole, rawTag: string, attrsText: string) => {
    const tag = rawTag.toLowerCase();
    let allowHref = false;
    if (tag === 'link') {
      const relMatch = attrsText.match(relPattern);
      const relTokens = (relMatch?.[2] ?? relMatch?.[3] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      allowHref = relTokens.includes('stylesheet') || relTokens.includes('icon');
    }
    const updatedAttrs = attrsText.replace(attrPattern, (attrWhole, rawAttr: string, quote: string | undefined, quotedVal: string | undefined, unquotedVal: string | undefined) => {
      const attr = rawAttr.toLowerCase() as 'src' | 'href' | 'poster';
      if (attr === 'href' && !allowHref) return attrWhole;
      if (attr === 'poster' && tag !== 'video') return attrWhole;
      const value = quotedVal ?? unquotedVal ?? '';
      const replacement = replacementsByAttr[attr].get(value);
      if (replacement === undefined) return attrWhole;
      const usedQuote = quote ?? '"';
      return `${rawAttr}=${usedQuote}${replacement}${usedQuote}`;
    });
    return `<${rawTag}${updatedAttrs}>`;
  });
};

const serializeDoctype = (doctype: DocumentType | null): string => {
  if (!doctype) return '';
  const pub = doctype.publicId ? ` PUBLIC "${doctype.publicId}"` : '';
  const sys = doctype.systemId ? `${doctype.publicId ? '' : ' SYSTEM'} "${doctype.systemId}"` : '';
  return `<!DOCTYPE ${doctype.name}${pub}${sys}>\n`;
};

export const inlineRelayHtmlDocument = async ({ pageUrl, fetchResource, signal }: InlineDocumentOptions): Promise<string> => {
  const { resolved: resolvedPage, isAbsolute } = parsePageUrl(pageUrl);
  const grantPrefix = grantPathPrefixOf(resolvedPage.pathname);
  const inlinePageTarget = toFetchTarget(resolvedPage, isAbsolute);
  const response = await fetchResource(inlinePageTarget, signal);
  if (!response.ok) throw new Error(`Preview request failed (${response.status})`);
  const htmlBytes = await readBoundedBytes(response, MAX_INLINE_HTML_CHARS, signal);
  signal.throwIfAborted();
  if (!htmlBytes) throw new Error('Preview document exceeds maximum inline size');
  const html = new TextDecoder().decode(htmlBytes);

  const parsedDoc = typeof DOMParser === 'function'
    ? new DOMParser().parseFromString(html, 'text/html')
    : null;

  const domTargets: Array<{ element: Element; attr: 'src' | 'href' | 'poster'; value: string }> = [];
  const refs: Array<{ attr: 'src' | 'href' | 'poster'; value: string }> = [];
  if (parsedDoc) {
    const seen = new Set<string>();
    for (const element of parsedDoc.querySelectorAll(INLINE_RESOURCE_SELECTOR)) {
      const tag = element.tagName.toLowerCase();
      const candidateAttrs: Array<'src' | 'href' | 'poster'> = tag === 'link'
        ? ['href']
        : tag === 'video'
          ? ['src', 'poster']
          : ['src'];
      for (const currentAttr of candidateAttrs) {
        const value = element.getAttribute(currentAttr);
        if (!value || SKIPPED_RESOURCE.test(value)) continue;
        domTargets.push({ element, attr: currentAttr, value });
        const key = `${currentAttr}\0${value}`;
        if (!seen.has(key)) {
          seen.add(key);
          refs.push({ attr: currentAttr, value });
        }
      }
    }
  } else {
    refs.push(...collectSubresourceRefsFromTags(html));
  }

  const replacementsByAttr: ReplacementMaps = {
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
      const mime = sanitizeContentType(resource.headers.get('content-type'));
      replacementsByAttr[attr].set(value, `data:${mime};base64,${bytesToBase64(bytes)}`);
    } catch {
      if (signal.aborted) throw new Error('Preview inline was cancelled');
    }
  }

  let result: string;
  if (parsedDoc) {
    for (const target of domTargets) {
      const replacement = replacementsByAttr[target.attr].get(target.value);
      if (replacement !== undefined) target.element.setAttribute(target.attr, replacement);
    }
    const head = parsedDoc.head ?? parsedDoc.createElement('head');
    if (!parsedDoc.head) parsedDoc.documentElement.prepend(head);
    const base = parsedDoc.createElement('base');
    base.setAttribute('href', previewBaseHref(resolvedPage));
    head.prepend(base);
    const navScript = parsedDoc.createElement('script');
    navScript.textContent = FRAGMENT_NAVIGATION_SCRIPT_BODY;
    (parsedDoc.body ?? parsedDoc.documentElement).append(navScript);
    result = `${serializeDoctype(parsedDoc.doctype)}${parsedDoc.documentElement.outerHTML}`;
  } else {
    const replaced = replaceSubresourceTagAttributes(html, replacementsByAttr);
    const withBase = injectBase(replaced, previewBaseHref(resolvedPage));
    result = /<\/body>/i.test(withBase)
      ? withBase.replace(/<\/body>/i, `${FRAGMENT_NAVIGATION_SCRIPT}</body>`)
      : `${withBase}${FRAGMENT_NAVIGATION_SCRIPT}`;
  }

  if (result.length > MAX_INLINE_HTML_CHARS) {
    throw new Error('Preview document exceeds maximum inline size');
  }
  return result;
};
