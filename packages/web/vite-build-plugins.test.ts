import { describe, expect, test } from 'vitest';
import { transformWithEsbuild } from 'vite';

import { escapeRegexLiterals, escapeRemainingWide } from './vite-one-byte-chunks';
import { dictionaryLocale, localeSliceId, sliceLocale } from './vite-locale-slices';
import { chunkHasModule, evaluateStartupClosureBudget, preloadScript, staticImportClosure } from './vite-preload-app-graph';
import { vizAssetContentType, vizAssetRequestOf } from './vite-viz-assets-path';
import { serveVizAsset } from './vite-viz-assets-serve';
import { standaloneAssets } from './vite.viz-assets.config';

const evaluate = (expression: string) => new Function(`return ${expression}`)();
const WIDE = /[Ā-\u{10FFFF}]/u;

describe('escapeRemainingWide', () => {
  const sameRegExp = (literal: string) => {
    const escaped = escapeRemainingWide(literal);
    expect(WIDE.test(escaped)).toBe(false);
    return [evaluate(literal), evaluate(escaped)];
  };

  test('a regular expression keeps its meaning', () => {
    const [before, after] = sameRegExp(String.raw`/^[.,;:!?…)\]}»”’"'%]+/`);
    for (const input of ['…rest', '”x', 'plain', ']end']) expect(after.test(input)).toBe(before.test(input));
  });

  test('an escaped character loses only its own backslash', () => {
    const [before, after] = sameRegExp(String.raw`/a\…b/`);
    expect(after.test('a…b')).toBe(true);
    expect(after.source).not.toContain('\\\\');
    expect(before.test('a…b')).toBe(true);
    const [, doubled] = sameRegExp(String.raw`/a\\…/`);
    expect(doubled.test('a\\…')).toBe(true);
  });

  test('an astral character becomes its surrogate pair, with and without the u flag', () => {
    const [, plain] = sameRegExp('/😀+/');
    const [, unicode] = sameRegExp('/[😀]/u');
    expect(plain.test('😀😀')).toBe(true);
    expect(unicode.test('😀')).toBe(true);
  });
});

describe('escapeRegexLiterals after esbuild ASCII', () => {
  const reprint = async (code: string) => escapeRegexLiterals((await transformWithEsbuild(code, 'chunk.js', {
    loader: 'js', charset: 'ascii', minifyWhitespace: true, legalComments: 'none',
  })).code);

  test('a chunk whose only wide characters are in strings and regexes becomes ASCII and behaves the same', async () => {
    const out = await reprint('export const a = "…"; export const r = /[…→]/u; export const t = `x→${a}`;');
    expect(out).not.toBeNull();
    expect(/[\u0080-\u{10FFFF}]/u.test(out ?? '')).toBe(false);
    const module = await import(`data:text/javascript,${encodeURIComponent(out ?? '')}`);
    expect(module.a).toBe('…');
    expect(module.r.test('→')).toBe(true);
    expect(module.t).toBe('x→…');
  });

  test('a tagged template keeps its raw text: the chunk is left as it was', async () => {
    expect(await reprint('export const s = String.raw`…`;')).toBeNull();
  });
});

describe('locale slices', () => {
  const feature = `export const routingI18n = {
  en: { 'a': 'Auto' },
  uk: { 'a': 'Авто' },
  'zh-CN': { 'a': '自动' },
};`;
  const featureId = '/repo/packages/ui/src/lib/i18n/messages/routing.i18n.ts';

  test('a locale dictionary gets only its own locale', () => {
    expect(sliceLocale(feature, `${featureId}?i18n-locale=uk`)).toContain("export const routingI18n = {uk: { 'a': 'Авто' }}");
  });

  test('a quoted locale key is matched', () => {
    const sliced = sliceLocale(feature, `${featureId}?i18n-locale=zh-CN`);
    expect(sliced).toContain('自动');
    expect(sliced).not.toContain('Авто');
  });

  test('a module of another shape and one without the query are left whole', () => {
    expect(sliceLocale('export const a = { en: {} };\nexport const b = 1;', `${featureId}?i18n-locale=uk`)).toBeNull();
    expect(sliceLocale('export const a = { ...base, uk: {} };', `${featureId}?i18n-locale=uk`)).toBeNull();
    expect(sliceLocale(feature, featureId)).toBeNull();
  });

  test('only imports of a feature file from a locale dictionary are redirected', () => {
    expect(dictionaryLocale('/x/i18n/messages/pt-BR.settings.ts')).toBe('pt-BR');
    expect(dictionaryLocale('/x/i18n/messages/uk.ts')).toBe('uk');
    expect(dictionaryLocale('/x/components/Panel.tsx')).toBeNull();
    expect(localeSliceId(featureId, 'uk')).toBe(`${featureId}?i18n-locale=uk`);
    expect(localeSliceId('/x/i18n/messages/en.ts', 'uk')).toBeNull();
  });
});

describe('vizAssetRequestOf', () => {
  test('the query string is dropped before the path is matched', () => {
    expect(vizAssetRequestOf('/1.1.2/charts.js?v=2&cache=1')).toEqual({ version: '1.1.2', asset: 'charts.js' });
  });

  test('a css asset is served as text/css and every other asset as javascript', () => {
    expect(vizAssetContentType('shell.css')).toBe('text/css; charset=utf-8');
    expect(vizAssetContentType('charts.js')).toBe('text/javascript; charset=utf-8');
  });

  test('a request is answered with its file, its type and a build on first use', async () => {
    const headers = new Map<string, string>();
    const bodies: (string | Buffer)[] = [];
    let builds = 0;
    const dependencies = {
      outputDirectory: '/assets',
      ensureBuilt: async () => { builds += 1; },
      read: (file: string): Buffer => Buffer.from(`// ${file}`),
      logError: () => undefined,
    };
    const response = {
      statusCode: 200,
      setHeader: (name: string, value: string): void => { headers.set(name, value); },
      end: (body: string | Buffer): void => { bodies.push(body); },
    };

    await serveVizAsset('/1.1.2/charts.js?v=2', response, dependencies);
    expect(builds).toBe(1);
    expect(response.statusCode).toBe(200);
    expect(headers.get('Content-Type')).toBe('text/javascript; charset=utf-8');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(String(bodies[0])).toContain('charts.js');

    await serveVizAsset('/1.1.2/shell.css', response, dependencies);
    expect(headers.get('Content-Type')).toBe('text/css; charset=utf-8');

    const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
    dependencies.read = () => { throw missing; };
    await serveVizAsset('/1.1.2/shell.css', response, dependencies);
    expect(response.statusCode).toBe(404);

    await serveVizAsset('/latest/charts.js', response, dependencies);
    expect(response.statusCode).toBe(400);
  });

  test('a version that is not x.y.z, a file that is not a js or css asset, or a traversal is refused', () => {
    expect(vizAssetRequestOf('/latest/charts.js')).toBeNull();
    expect(vizAssetRequestOf('/1.1.2/charts.map')).toBeNull();
    expect(vizAssetRequestOf('/1.1.2/../charts.js')).toBeNull();
    expect(vizAssetRequestOf('/1.1.2/charts.js/extra')).toBeNull();
    expect(vizAssetRequestOf('/1.1.2/%E0%A4%A')).toBeNull();
    expect(vizAssetRequestOf('/1.1.2/%2e%2e/charts.js')).toBeNull();
  });
});

describe('preloadAppGraph', () => {
  const chunk = (imports: string[], dynamicImports: string[] = []) => ({ type: 'chunk' as const, imports, dynamicImports });

  test('the closure follows static imports once and stops at dynamic ones', () => {
    const bundle = {
      'app.js': chunk(['a.js', 'b.js'], ['lazy.js']),
      'a.js': chunk(['b.js']),
      'b.js': chunk(['a.js']),
      'lazy.js': chunk([]),
      'style.css': { type: 'asset' as const },
    };
    expect(staticImportClosure(bundle, 'app.js')).toEqual(['app.js', 'a.js', 'b.js']);
  });

  test('links are added only on a listed protocol', () => {
    const run = (protocol: string) => {
      const added: Array<{ rel: string; href: string }> = [];
      const document = { createElement: () => ({}), head: { appendChild: (link: { rel: string; href: string }) => added.push(link) } };
      new Function('location', 'document', preloadScript(['/assets/app.js'], ['pialo-ui:']))({ protocol }, document);
      return added.map((link) => `${link.rel} ${link.href}`);
    };
    expect(run('pialo-ui:')).toEqual(['modulepreload /assets/app.js']);
    expect(run('https:')).toEqual([]);
  });

  test('a Windows path finds the module Rollup keys with forward slashes', () => {
    const modules = { 'D:/a/pialo/packages/ui/src/main.tsx': {} };
    expect(chunkHasModule(modules, 'D:\\a\\pialo\\packages\\ui\\src\\main.tsx')).toBe(true);
    expect(chunkHasModule(modules, 'D:\\a\\pialo\\packages\\ui\\src\\other.tsx')).toBe(false);
    expect(chunkHasModule({ '/repo/packages/ui/src/main.tsx': {} }, '/repo/packages/ui/src/main.tsx')).toBe(true);
  });

  test('startup closure budget flags forbidden chunks and byte overflows', () => {
    const bundle = {
      'assets/main.js': { type: 'chunk' as const, imports: [], code: 'a'.repeat(100) },
      'assets/vendor-streamdown-abc.js': { type: 'chunk' as const, imports: [], code: 'b'.repeat(50) },
    };
    const result = evaluateStartupClosureBudget(
      bundle,
      ['assets/main.js', 'assets/vendor-streamdown-abc.js', 'assets/main.js'],
      { forbiddenChunkPatterns: [/^assets\/vendor-streamdown-/], maxTotalBytes: 120 },
    );
    expect(result.totalBytes).toBe(150);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain('vendor-streamdown-abc.js');
    expect(result.errors[1]).toContain('150 bytes');
  });
});

describe('viz asset chunks', () => {
  interface TestChunk {
    type: string;
    fileName: string;
    imports: string[];
    dynamicImports: string[];
    code: string;
    exports: string[];
  }

  test('the standalone bridge chunk must not export anything', () => {
    const bridge = (exportsList: string[]): TestChunk => ({
      type: 'chunk',
      fileName: '1.1.2/standalone-host-bridge.js',
      imports: [],
      dynamicImports: [],
      code: 'globalThis.pialo = Object.freeze({});',
      exports: exportsList,
    });
    const hook = standaloneAssets().generateBundle;
    // SAFETY: the factory always returns generateBundle as a function hook.
    const run = hook as (options: Record<string, never>, bundle: Record<string, TestChunk>) => void;

    expect(() => run({}, { bridge: bridge(['pialo']) })).toThrow(/standalone-host-bridge/);
    expect(() => run({}, { bridge: bridge([]) })).not.toThrow();
  });
});
