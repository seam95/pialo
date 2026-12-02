import { CODE_FONT_OPTION_MAP, UI_FONT_OPTION_MAP, type FontFaceSource, type MonoFontOption, type UiFontOption } from '@/lib/fontOptions';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { createTimedAbortController, withAbortDeadline } from '@/lib/timing/withAbortDeadline';

const loadedFaces = new Set<string>();
const pendingFaces = new Map<string, Promise<void>>();
const loadedFaceRules = new Map<string, { family: string; weight: string; url: string }>();

interface FaceFile {
  weight: string;
  url: string;
}

const jsdelivrFile = (packageName: string, fileName: string) => {
  const encoded = encodeURIComponent(packageName).replace('%40', '@').replace('%2F', '/');
  return `https://cdn.jsdelivr.net/npm/${encoded}/files/${fileName}`;
};

const faceFiles = (source: FontFaceSource): FaceFile[] => {
  if ('weightRange' in source) {
    const [min, max] = source.weightRange;
    return [{ weight: `${min} ${max}`, url: jsdelivrFile(source.packageName, `${source.filePrefix}-latin-wght-normal.woff2`) }];
  }
  if ('urls' in source) {
    return source.weights.map((weight) => ({ weight: String(weight), url: source.urls[weight] }));
  }
  return source.weights.map((weight) => ({
    weight: String(weight),
    url: jsdelivrFile(source.packageName, `${source.filePrefix}-latin-${weight}-normal.woff2`),
  }));
};

const loadFace = (family: string, file: FaceFile) => {
  const key = `${family}:${file.weight}`;
  if (loadedFaces.has(key)) {
    return Promise.resolve();
  }

  const pending = pendingFaces.get(key);
  if (pending) {
    return pending;
  }

  if (typeof document === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) {
    return Promise.resolve();
  }

  const face = new FontFace(family, `url(${file.url}) format('woff2')`, {
    style: 'normal',
    weight: file.weight,
    display: 'swap',
  });

  document.fonts.add(face);
  const promise = face.load()
    .then(() => {
      loadedFaces.add(key);
      loadedFaceRules.set(key, { family, weight: file.weight, url: file.url });
    })
    .catch((error) => {
      document.fonts.delete(face);
      console.warn(`Failed to load font: ${family} ${file.weight}`, error);
    })
    .finally(() => {
      pendingFaces.delete(key);
    });

  pendingFaces.set(key, promise);
  return promise;
};

const loadSource = (source: FontFaceSource | undefined) => {
  if (!source) {
    return Promise.resolve();
  }

  return Promise.all(faceFiles(source).map((file) => loadFace(source.family, file))).then(() => undefined);
};

export const loadUiFont = (font: UiFontOption) => loadSource(UI_FONT_OPTION_MAP[font]?.source);

export const loadMonoFont = (font: MonoFontOption) => loadSource(CODE_FONT_OPTION_MAP[font]?.source);

export const MESSAGE_IMAGE_EXPORT_FONT_TIMEOUT_MS = 4000;

function fontFamiliesIn(root: Element): Set<string> {
  const families = new Set<string>();
  for (const element of [root, ...root.querySelectorAll('*')]) {
    const stack = element.ownerDocument.defaultView?.getComputedStyle(element).fontFamily ?? '';
    for (const family of stack.split(',')) {
      const name = family.trim().replace(/^['"]|['"]$/g, '');
      if (name) families.add(name);
    }
  }
  return families;
}

interface CollectedFaceRule {
  cssText: string;
  baseUrl: string;
}

const inlinedFontUrlCache = new Map<string, string>();

const mimeTypeForFontUrl = (url: string, contentType: string | null): string => {
  const headerMime = contentType?.split(';')[0]?.trim();
  if (headerMime && headerMime !== 'application/octet-stream') {
    return headerMime;
  }
  const cleanUrl = url.split('?')[0]?.split('#')[0]?.toLowerCase() ?? '';
  if (cleanUrl.endsWith('.woff2')) return 'font/woff2';
  if (cleanUrl.endsWith('.woff')) return 'font/woff';
  if (cleanUrl.endsWith('.ttf')) return 'font/ttf';
  if (cleanUrl.endsWith('.otf')) return 'font/otf';
  return 'application/octet-stream';
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
};

async function inlineFontAssetUrl(rawUrl: string, baseUrl: string, signal?: AbortSignal): Promise<string | null> {
  if (/^data:/i.test(rawUrl)) return null;
  let resolved: string;
  try {
    resolved = new URL(rawUrl, baseUrl).href;
  } catch {
    return null;
  }
  const cached = inlinedFontUrlCache.get(resolved);
  if (cached) return cached;
  try {
    const response = await runtimeFetch(resolved, { signal });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) return null;
    const mime = mimeTypeForFontUrl(resolved, response.headers.get('content-type'));
    const dataUri = `data:${mime};base64,${bytesToBase64(new Uint8Array(buffer))}`;
    inlinedFontUrlCache.set(resolved, dataUri);
    return dataUri;
  } catch {
    return null;
  }
}

async function inlineRuleFontUrls(rule: CollectedFaceRule, signal?: AbortSignal): Promise<string> {
  const matches = Array.from(rule.cssText.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g));
  if (matches.length === 0) return rule.cssText;
  const replacements = new Map<string, string>();
  await Promise.all(matches.map(async (match) => {
    const rawUrl = match[2]?.trim();
    if (!rawUrl || replacements.has(rawUrl)) return;
    const dataUri = await inlineFontAssetUrl(rawUrl, rule.baseUrl, signal);
    if (dataUri) replacements.set(rawUrl, dataUri);
  }));
  if (replacements.size === 0) return rule.cssText;
  return rule.cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (full, _quote, rawUrl: string) => {
    const dataUri = replacements.get(rawUrl.trim());
    return dataUri ? `url("${dataUri}")` : full;
  });
}

function collectFontFaceRules(
  rules: CSSRuleList,
  families: ReadonlySet<string>,
  into: CollectedFaceRule[],
  seen: Set<string>,
  baseUrl: string,
): void {
  for (const rule of Array.from(rules)) {
    if (typeof CSSFontFaceRule !== 'undefined' && rule instanceof CSSFontFaceRule) {
      const family = rule.style.getPropertyValue('font-family').trim().replace(/^['"]|['"]$/g, '');
      if (!families.has(family) || seen.has(rule.cssText)) continue;
      seen.add(rule.cssText);
      into.push({ cssText: rule.cssText, baseUrl });
      continue;
    }
    if (typeof CSSGroupingRule === 'undefined' || !(rule instanceof CSSGroupingRule)) continue;
    try {
      collectFontFaceRules(rule.cssRules, families, into, seen, baseUrl);
    } catch {
      continue;
    }
  }
}

function collectActiveWebFontRuleEntries(root: Element): CollectedFaceRule[] {
  if (typeof document === 'undefined') return [];
  const docBase = document.baseURI || 'http://localhost/';
  const families = fontFamiliesIn(root);
  const rules: CollectedFaceRule[] = [];
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let cssRules: CSSRuleList;
    try {
      cssRules = sheet.cssRules;
    } catch {
      continue;
    }
    collectFontFaceRules(cssRules, families, rules, seen, sheet.href || docBase);
  }
  for (const rule of rules) {
    const family = /font-family:\s*['"]?([^;'"]+)/i.exec(rule.cssText)?.[1]?.trim();
    const weight = /font-weight:\s*([^;]+)/i.exec(rule.cssText)?.[1]?.trim();
    if (family) covered.add(`${family}:${weight ?? '400'}`);
  }
  for (const face of loadedFaceRules.values()) {
    if (!families.has(face.family) || covered.has(`${face.family}:${face.weight}`)) continue;
    const css = `@font-face { font-family: "${face.family}"; src: url("${face.url}") format("woff2"); font-weight: ${face.weight}; font-style: normal; }`;
    if (seen.has(css)) continue;
    seen.add(css);
    rules.push({ cssText: css, baseUrl: docBase });
  }
  return rules;
}

export function inlineActiveWebFontRules(root: Element): string {
  return collectActiveWebFontRuleEntries(root).map((rule) => rule.cssText).join('\n');
}

async function waitForWebFonts(timeoutMs: number, signal?: AbortSignal): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const ready = Promise.all(Array.from(document.fonts, (face) => face.load().catch(() => undefined)))
    .then(() => document.fonts.ready)
    .catch(() => undefined);
  const subDeadlineMs = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.min(timeoutMs, Math.max(250, Math.floor(timeoutMs / 2)))
    : 0;
  if (subDeadlineMs <= 0) {
    await ready;
    return;
  }
  await withAbortDeadline(ready, undefined, { timeoutMs: subDeadlineMs, signal });
}

export async function prepareExportFontCss(
  root: Element,
  { timeoutMs = MESSAGE_IMAGE_EXPORT_FONT_TIMEOUT_MS, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const fetchTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.max(50, Math.floor(timeoutMs * 0.7))
    : null;
  const timedFetch = createTimedAbortController(fetchTimeoutMs, signal);
  try {
    const outcome = await withAbortDeadline(
      waitForWebFonts(timeoutMs, timedFetch.signal).then(async () => {
        const entries = collectActiveWebFontRuleEntries(root);
        const inlined = await Promise.all(entries.map((entry) => inlineRuleFontUrls(entry, timedFetch.signal)));
        return inlined.join('\n');
      }),
      '',
      { timeoutMs, signal },
    );
    return outcome.status === 'aborted' ? '' : outcome.value;
  } finally {
    timedFetch.dispose();
  }
}
