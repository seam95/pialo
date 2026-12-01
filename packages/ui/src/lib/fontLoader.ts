import { CODE_FONT_OPTION_MAP, UI_FONT_OPTION_MAP, type FontFaceSource, type MonoFontOption, type UiFontOption } from '@/lib/fontOptions';
import { withAbortDeadline } from '@/lib/timing/withAbortDeadline';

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

function collectFontFaceRules(rules: CSSRuleList, families: ReadonlySet<string>, into: string[], seen: Set<string>): void {
  for (const rule of Array.from(rules)) {
    if (typeof CSSFontFaceRule !== 'undefined' && rule instanceof CSSFontFaceRule) {
      const family = rule.style.getPropertyValue('font-family').trim().replace(/^['"]|['"]$/g, '');
      if (!families.has(family) || seen.has(rule.cssText)) continue;
      seen.add(rule.cssText);
      into.push(rule.cssText);
      continue;
    }
    if (typeof CSSGroupingRule === 'undefined' || !(rule instanceof CSSGroupingRule)) continue;
    try {
      collectFontFaceRules(rule.cssRules, families, into, seen);
    } catch {
      continue;
    }
  }
}

export function inlineActiveWebFontRules(root: Element): string {
  if (typeof document === 'undefined') return '';
  const families = fontFamiliesIn(root);
  const rules: string[] = [];
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let cssRules: CSSRuleList;
    try {
      cssRules = sheet.cssRules;
    } catch {
      continue;
    }
    collectFontFaceRules(cssRules, families, rules, seen);
  }
  for (const rule of rules) {
    const family = /font-family:\s*['"]?([^;'"]+)/i.exec(rule)?.[1]?.trim();
    const weight = /font-weight:\s*([^;]+)/i.exec(rule)?.[1]?.trim();
    if (family) covered.add(`${family}:${weight ?? '400'}`);
  }
  for (const face of loadedFaceRules.values()) {
    if (!families.has(face.family) || covered.has(`${face.family}:${face.weight}`)) continue;
    const css = `@font-face { font-family: "${face.family}"; src: url("${face.url}") format("woff2"); font-weight: ${face.weight}; font-style: normal; }`;
    if (seen.has(css)) continue;
    seen.add(css);
    rules.push(css);
  }
  return rules.join('\n');
}

async function waitForWebFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  await Promise.all(Array.from(document.fonts, (face) => face.load().catch(() => undefined)));
  await document.fonts.ready;
}

export async function prepareExportFontCss(
  root: Element,
  { timeoutMs = MESSAGE_IMAGE_EXPORT_FONT_TIMEOUT_MS, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const outcome = await withAbortDeadline(
    waitForWebFonts().then(() => inlineActiveWebFontRules(root)),
    '',
    { timeoutMs, signal },
  );
  return outcome.status === 'aborted' ? '' : outcome.value;
}
