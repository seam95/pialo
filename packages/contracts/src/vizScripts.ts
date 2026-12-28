import { validateVisualizationFragment } from './vizFragment.js';
import { executableVizCode, vizCodeImports } from './vizScriptCode.js';

export const VIZ_CDN_ORIGINS = [
  'https://esm.sh',
  'https://cdn.jsdelivr.net',
  'https://cdnjs.cloudflare.com',
  'https://unpkg.com',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://fonts.bunny.net',
] as const;

const LIBRARIES = [
  {
    src: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.9/dist/chart.umd.js',
    integrity: 'sha384-4W8gMhOYqk0FPg9sAMkb3g/P2fXtzbUyDUUgMlA1EEig8z/U/13EYUjErc1H382b',
    file: /\/chart\.js(?:@|\/|$)|\/chart(?:\.umd)?(?:\.min)?\.js(?:[?#]|$)/i,
    usage: /\bnew\s+(?:(?:window|globalThis)\.)?Chart\s*\(/,
    binding: /\b(?:const|let|var|function|class|import)\s+Chart\b/,
  },
  {
    src: 'https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js',
    integrity: 'sha384-CjloA8y00+1SDAUkjs099PVfnY2KmDC2BZnws9kh8D/lX1s46w6EPhpXdqMfjK6i',
    file: /\/d3(?:@|\/|$|(?:\.v\d+)?(?:\.min)?\.js(?:[?#]|$))/i,
    usage: /(?:^|[^.\w$])(?:(?:window|globalThis)\s*\.\s*)?d3\s*\./,
    binding: /\b(?:const|let|var|function|class|import|import\s+\*\s+as)\s+d3\b/,
  },
];

interface ScriptSource {
  src: string;
  integrity: string;
  inlineImport: boolean;
  start: number;
  end: number;
}

type PreparedScripts = { ok: true; html: string; scripts: ScriptSource[] };

const SCRIPT_ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

const scriptOrigin = (src: string) => VIZ_CDN_ORIGINS.find((origin) => src.startsWith(`${origin}/`));

export function prepareVizScripts(html: string, offlineOnly: boolean): PreparedScripts | { ok: false; reason: string } {
  if (!/<script(?=[\s/>])/i.test(html)) return { ok: true, html, scripts: [] };
  const explicit: ScriptSource[] = [];
  const used = new Set<string>();
  const declared = new Set<string>();
  let rejected = false;
  const validation = validateVisualizationFragment(html, (open, start, end) => {
    const tag = html.slice(open + 7, start - 1);
    const attrs = new Map<string, string>();
    let offset = 0;
    let length = 0;
    for (const match of tag.matchAll(SCRIPT_ATTRIBUTE)) {
      const key = match[1]?.toLowerCase();
      if (!key || attrs.has(key)) continue;
      attrs.set(key, match[2] ?? match[3] ?? match[4] ?? '');
      if (key === 'src') {
        offset = open + 7 + match.index;
        length = match[0].length;
      }
    }
    const type = (attrs.get('type') ?? '').trim().toLowerCase();
    const src = attrs.get('src');
    if (src !== undefined) {
      const url = src.trim().replace(/^https:\/\/[^/]+/i, (origin) => origin.toLowerCase()).replace(/&amp;/gi, '&');
      if (attrs.get('crossorigin')?.toLowerCase() === 'use-credentials' || attrs.has('referrerpolicy') && attrs.get('referrerpolicy') !== 'no-referrer') {
        rejected = true;
        return;
      }
      if (!scriptOrigin(url) || /[\s\\<>"']/.test(url)) { rejected = true; return; }
      explicit.push({ src: url, integrity: attrs.get('integrity') ?? '', inlineImport: false, start: offset, end: offset + length });
      return;
    }
    if (type && type !== 'module' && !/^(?:text|application)\/(?:java|ecma)script$/.test(type)) return;
    const code = html.slice(start, end).replace(/<\/script[\s/>][^<]*$/i, '');
    if (/\b(?:import|export)\b/.test(code)) {
      for (const item of vizCodeImports(code)) {
        if (!/^(?:https?:)?\/\//i.test(item.src)) continue;
        if (!scriptOrigin(item.src) || /[\s\\<>"']/.test(item.src)) { rejected = true; return; }
        const from = start + item.start;
        explicit.push({ src: item.src, integrity: '', inlineImport: true, start: from, end: from + item.src.length });
      }
    }
    if (!/\b(?:Chart|d3)\b/.test(code)) return;
    const executable = executableVizCode(code);
    for (const lib of LIBRARIES) {
      if (lib.binding.test(executable)) {
        if (type !== 'module') declared.add(lib.src);
      } else if (!declared.has(lib.src) && lib.usage.test(executable)) used.add(lib.src);
    }
  });
  if (!validation.ok) return validation;
  if (rejected) return { ok: false, reason: 'Use an HTTPS script from an approved visualization CDN.' };
  const inferred = LIBRARIES.filter((lib) => used.has(lib.src) && !explicit.some(({ src, inlineImport }) => !inlineImport && lib.file.test(src)));
  if (offlineOnly && (explicit.length || inferred.length)) {
    return { ok: false, reason: 'External scripts are unavailable in offline mode. Use a bundled module or inline the code.' };
  }
  let markup = '';
  const scripts: ScriptSource[] = [];
  const appendSource = (src: string, integrity: string, inlineImport: boolean): void => {
    if (!inlineImport) markup += 'crossorigin="anonymous" referrerpolicy="no-referrer" src="';
    const start = markup.length;
    markup += inlineImport ? src : src.replaceAll('&', '&amp;');
    scripts.push({ src, integrity, inlineImport, start, end: markup.length });
    if (!inlineImport) markup += '"';
  };
  for (const lib of inferred) {
    markup += `<script integrity="${lib.integrity}" `;
    appendSource(lib.src, lib.integrity, false);
    markup += '></script>';
  }
  let cursor = 0;
  for (const script of explicit) {
    markup += html.slice(cursor, script.start);
    appendSource(script.src, script.integrity, script.inlineImport);
    cursor = script.end;
  }
  return { ok: true, html: markup + html.slice(cursor), scripts };
}

export function needsVizScriptOrigin(code: string): boolean {
  if (!/\b(?:import|export)\b/.test(code)) return false;
  return vizCodeImports(code).length > 0 || /\bimport\s*[.(]/.test(executableVizCode(code));
}

export function embedVizScripts(plan: PreparedScripts, dataUrls: readonly (string | null)[]) {
  const origins = new Set<string>();
  let html = '';
  let cursor = 0;
  for (const [index, script] of plan.scripts.entries()) {
    const dataUrl = dataUrls[index];
    if (!dataUrl) {
      const origin = scriptOrigin(script.src);
      if (origin) origins.add(origin);
      continue;
    }
    html += plan.html.slice(cursor, script.start) + dataUrl;
    cursor = script.end;
  }
  return { html: html + plan.html.slice(cursor), origins: [...origins] };
}
