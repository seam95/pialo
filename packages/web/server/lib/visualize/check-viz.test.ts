import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { VIZ_ASSETS_VERSION } from '@pialo/contracts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'built-in-skills', 'visualize', 'scripts', 'check-viz.mjs');

let root = '';

const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

interface ChartFixture {
  type: string;
  x: string;
  y: string;
  height?: number;
  valueFormat?: { style: string };
  data: { columns: string[]; rows: (string | number | null)[][] };
}

const chartFragment = (config: ChartFixture): string => (
  `<div><viz-chart><script type="application/json" data-viz-chart>${JSON.stringify(config)}</script></viz-chart></div>`
);

const lineConfig: ChartFixture = {
  type: 'line',
  x: 'month',
  y: 'p50',
  data: { columns: ['month', 'p50'], rows: [['Jan', 1], ['Feb', null]] },
};

const writeAssets = (directory: string): string => {
  fs.mkdirSync(path.join(directory, VIZ_ASSETS_VERSION), { recursive: true });
  const files = new Map([
    ['shell.css', '.export-shell{display:block}'],
    ['shell-runtime.js', 'globalThis.__exportShell = true;'],
    ['tailwind-browser.js', 'globalThis.__exportTailwind = true; const closing = "</script>";'],
    ['standalone-host-bridge.js', 'globalThis.pialo = Object.freeze({ standalone: true });'],
    ['charts.js', 'export const chart = "charts";'],
    ['widgets-waterfall.js', 'export const waterfall = "waterfall";'],
  ]);
  for (const [name, content] of files) fs.writeFileSync(path.join(directory, VIZ_ASSETS_VERSION, name), content);
  return directory;
};

const assetsDirectory = (): string => writeAssets(path.join(root, 'assets'));

const runWithAssets = (...args: string[]) => spawnSync(process.execPath, [script, ...args], {
  encoding: 'utf8',
  env: { ...process.env, PIALO_VIZ_ASSETS_DIR: assetsDirectory(), PIALO_DIST_DIR: '' },
});

const assetsWithoutBridge = (): string => {
  const directory = path.join(root, 'assets-no-bridge', VIZ_ASSETS_VERSION);
  fs.mkdirSync(directory, { recursive: true });
  const files: [string, string][] = [
    ['shell.css', '.export-shell{display:block}'],
    ['shell-runtime.js', 'globalThis.__exportShell = true;'],
    ['tailwind-browser.js', 'globalThis.__exportTailwind = true;'],
  ];
  for (const [name, content] of files) fs.writeFileSync(path.join(directory, name), content);
  return path.join(root, 'assets-no-bridge');
};

const write = (name: string, content: string): string => {
  const file = path.join(root, name);
  fs.writeFileSync(file, content, 'utf8');
  return file;
};

const fragment = [
  '<div class="card" data-tooltip="latency">',
  '  <h1>Latency</h1>',
  '  <script type="module">',
  '    const samples = [1, 2, 3];',
  '    document.title = String(samples.length);',
  '  </script>',
  '</div>',
].join('\n');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-check-viz-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('check-viz --check', () => {
  test('the same check passes when the model runs it with node', () => {
    const result = spawnSync('node', [script, '--check', write('node-ok.html', fragment)], { encoding: 'utf8' });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
  });

  test('a body-only fragment passes', () => {
    const result = run('--check', write('ok.html', fragment));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  test('a document wrapper is refused', () => {
    const result = run('--check', write('page.html', '<!doctype html><html><body><div>x</div></body></html>'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('doctype');
  });

  test('a short comment cannot hide a document wrapper', () => {
    const cases: [string, string][] = [
      ['bang-empty.html', '<!--><body>x</body>'],
      ['dash-empty.html', '<!---><html></html>'],
      ['bang-close.html', '<!-- x --!><head></head>'],
    ];
    for (const [name, html] of cases) {
      const result = run('--check', write(name, html));
      expect(result.stderr).toContain('document-level');
      expect(result.status).toBe(1);
    }
  });

  test('a tag that starts with the script name does not turn a commented script live', () => {
    const html = [
      '<scripting></scripting>',
      '<!-- <script>this is ( not javascript</script> -->',
      '<script>void import("@pialo/viz/charts");</script>',
    ].join('\n');
    const result = run('--check', write('scripting.html', html));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  test('a chart element is found in any letter case, and only as that exact tag', () => {
    const payload = '<script type="application/json">{"type":"line"}</script>';
    const upper = run('--check', write('upper-chart.html', `<div><VIZ-CHART>${payload}</VIZ-CHART></div>`));
    expect(upper.status).toBe(1);
    expect(upper.stderr).toContain('chart payload');

    const other = run('--check', write('other-tag.html', `<div><viz-chartography>${payload}</viz-chartography></div>`));
    expect(other.stderr).toBe('');
    expect(other.status).toBe(0);
  });

  test('a file url image is read from its path, and a folder named like an image is refused', () => {
    const shots = path.join(root, 'shots');
    fs.mkdirSync(path.join(shots, 'folder.png'), { recursive: true });
    fs.writeFileSync(path.join(shots, 'ok image.png'), PNG);

    const accepted = run('--check', write('image-url.html', `<div><img src="${pathToFileURL(path.join(shots, 'ok image.png')).href}"></div>`));
    expect(accepted.stderr).toBe('');
    expect(accepted.status).toBe(0);

    const folder = run('--check', write('image-folder.html', `<div><img src="${path.join(shots, 'folder.png')}"></div>`));
    expect(folder.status).toBe(1);
    expect(folder.stderr).toContain('not a file');
  });

  test('constructing Tweak without importing its module is refused', () => {
    const body = 'const panel = new Tweak({ container, onChange: apply });';
    const missing = run('--check', write('tweak-missing.html', `<div><script type="module">${body}</script></div>`));
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('@pialo/viz/tweak');

    const imported = run('--check', write('tweak-imported.html', `<div><script type="module">import { Tweak } from '@pialo/viz/tweak';\n${body}</script></div>`));
    expect(imported.stderr).toBe('');
    expect(imported.status).toBe(0);
  });

  test('a visualization module with the wrong case is refused instead of dropped', () => {
    const result = run('--check', write('case.html', '<div><script type="module">import "@pialo/viz/Charts";</script></div>'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('@pialo/viz/Charts');
  });

  test('Tweak must be imported by the script block that constructs it', () => {
    const twoBlocks = [
      '<div>',
      "  <script type=\"module\">import { Tweak } from '@pialo/viz/tweak';</script>",
      '  <script type="module">const panel = new Tweak({ container, onChange: apply });</script>',
      '</div>',
    ].join('\n');
    const result = run('--check', write('tweak-split.html', twoBlocks));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('@pialo/viz/tweak');
  });

  test('a side-effect tweak import does not bind the Tweak name', () => {
    const block = [
      '<div>',
      "  <script type=\"module\">import '@pialo/viz/tweak'; const panel = new Tweak({ container, onChange: apply });</script>",
      '</div>',
    ].join('\n');
    const result = run('--check', write('tweak-side-effect.html', block));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('@pialo/viz/tweak');
  });

  test('a document tag inside a nested template is template content, as the server reads it', () => {
    const html = '<template><template><head></head></template><body></body></template><div>page</div>';
    const result = run('--check', write('nested-template.html', html));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  test('meta and base count as document tags', () => {
    const meta = run('--check', write('meta.html', '<div><meta http-equiv="refresh" content="0"></div>'));
    expect(meta.status).toBe(1);
    expect(meta.stderr).toContain('document-level <meta>');

    const base = run('--check', write('base.html', '<div><base href="https://example.test"></div>'));
    expect(base.status).toBe(1);
    expect(base.stderr).toContain('document-level <base>');
  });

  test('a tag whose name only starts with script is not a script block', () => {
    const html = '<div><script-demo>demo</script-demo><!-- </script> --></div>';
    const result = run('--check', write('script-demo.html', html));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  test('a fragment over one megabyte is refused', () => {
    const result = run('--check', write('huge.html', `<div>${'x'.repeat(1_000_000)}</div>`));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('1000000');
  });

  test('checks script origins and rejects explicit and inferred CDN dependencies offline', () => {
    const allowed = write('allowed.html', '<script src="https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js"></script>');
    expect(run('--check', allowed).status).toBe(0);
    expect(run('--check', allowed, '--offline-only').stderr).toContain('offline');
    for (const src of ['https://cdn.jsdelivr.net.example.org/a.js', 'http://esm.sh/a.js', 'https://unpkg.com@evil.example/a.js', '//esm.sh/vue', 'https://esm.sh:444/foo']) {
      expect(run('--check', write('bad.html', `<script src="${src}"></script>`)).status).toBe(1);
    }
    const implicit = write('implicit.html', '<script>d3.select("svg"); new Chart(canvas, config)</script>');
    const locked = spawnSync(process.execPath, [script, '--check', implicit], {
      encoding: 'utf8', env: { ...process.env, PIALO_VISUALIZE_OFFLINE_ONLY: '1' },
    });
    expect(locked.status).toBe(1);
    expect(locked.stderr).toContain('offline');
    expect(run('--check', implicit, '--offline-only').status).toBe(1);
    const remote = write('module.html', '<script type="module">import * as d3 from "https://esm.sh/d3@7"; d3.select("svg")</script>');
    expect(run('--check', remote).status).toBe(0);
    expect(run('--check', remote, '--offline-only').status).toBe(1);
  });

  test('a script block that does not parse is refused', () => {
    const result = run('--check', write('broken.html', '<div><script type="module">const = ;</script></div>'));
    expect(result.status).toBe(1);
    expect(result.stderr.toLowerCase()).toContain('script');
  });

  test('a static fetch call is refused', () => {
    const result = run('--check', write('fetch.html', '<div><script>fetch("/api/data")</script></div>'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('fetch');
  });

  test('a symbolic link source is refused', () => {
    const target = write('target.html', fragment);
    const link = path.join(root, 'link.html');
    fs.symlinkSync(target, link);
    const result = run('--check', link);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('symbolic link');
  });

  test('a missing file is refused with the path', () => {
    const file = path.join(root, 'missing.html');
    const result = run('--check', file);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(file);
  });

  test('a valid chart payload passes and is counted', () => {
    const result = run('--check', write('chart.html', chartFragment(lineConfig)));
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('chart payloads: 1');
  });

  test('a duplicate column, a tuple mismatch and an unknown binding are refused', () => {
    const duplicate = run('--check', write('duplicate.html', chartFragment({
      ...lineConfig,
      data: { columns: ['month', 'month'], rows: [['Jan', 1]] },
    })));
    expect(duplicate.status).toBe(1);
    expect(duplicate.stderr).toContain('duplicate');

    const width = run('--check', write('width.html', chartFragment({
      ...lineConfig,
      data: { columns: ['month', 'p50'], rows: [['Jan', 1], ['Feb']] },
    })));
    expect(width.status).toBe(1);
    expect(width.stderr).toContain('data.rows[1]');

    const binding = run('--check', write('binding.html', chartFragment({ ...lineConfig, y: 'missing' })));
    expect(binding.status).toBe(1);
    expect(binding.stderr).toContain('missing');
  });

  test('an unknown visualization module is refused', () => {
    const result = run('--check', write('unknown.html', '<div><script type="module">import "@pialo/viz/unknown";</script></div>'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('@pialo/viz/unknown');
  });

  test('--chart-state validates an external state config', () => {
    const state = write('state.json', JSON.stringify({ ...lineConfig, height: 320 }));
    const result = run('--check', write('state-fragment.html', chartFragment(lineConfig)), '--chart-state', state);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('chart payloads: 2');
  });

  test('a JSON script inside viz-chart is validated even without data-viz-chart', () => {
    const fragmentWithTypo = '<viz-chart><script type="application/json" data-viz-charts>{"type":"line","x":"x","y":"y","data":{"columns":["x","x"],"rows":[["a",1]]}}</script></viz-chart>';
    const result = run('--check', write('typo.html', fragmentWithTypo));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('duplicate');
  });

  test('--chart-state refuses an oversized state file', () => {
    const state = path.join(root, 'oversized-state.json');
    fs.writeFileSync(state, 'x'.repeat(1_000_001));
    const result = run('--check', write('oversized-fragment.html', chartFragment(lineConfig)), '--chart-state', state);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('chart state file');
  });

  test('--chart-state refuses an invalid format', () => {
    const state = write('bad-state.json', JSON.stringify({
      ...lineConfig,
      valueFormat: { style: 'currency' },
    }));
    const result = run('--check', write('bad-state-fragment.html', chartFragment(lineConfig)), '--chart-state', state);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('currency');
  });
});

describe('check-viz --export', () => {
  test('embeds an inferred library and warns about the one that still needs a connection', () => {
    const mock = write('cdn.mjs', `globalThis.fetch = async (url, options) => {
      if (options.credentials !== 'omit' || options.redirect !== 'error' || options.referrerPolicy !== 'no-referrer') throw Error('unsafe request');
      if (url.includes('unpkg.com')) throw Error('offline');
      return new Response('window.d3 = {}', {headers: {'Content-Type': 'text/javascript'}});
    };`);
    const source = write('cdn.html', '<script src="https://unpkg.com/three"></script><script>d3.select("svg")</script>');
    const out = path.join(root, 'exported.html');
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(mock).href, script, '--export', source, out], {
      encoding: 'utf8', env: { ...process.env, PIALO_VIZ_ASSETS_DIR: assetsDirectory() },
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('internet connection');
    const html = fs.readFileSync(out, 'utf8');
    expect(html).toContain('src="data:text/javascript;base64,' + Buffer.from('window.d3 = {}').toString('base64'));
    expect(html).toContain('src="https://unpkg.com/three"');
    expect(html).toContain('data: https://unpkg.com;');
    expect(html).not.toContain('https://cdn.jsdelivr.net');
    expect(runWithAssets('--export', source, out, '--offline-only').status).toBe(1);
  });
  test('writes one standalone document with the bridge, the fragment and its images', () => {
    const image = path.join(root, 'shot.png');
    fs.writeFileSync(image, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ));
    const source = write('export.html', `${fragment.replace('<h1>', `<img src="${image}" alt="shot"><h1>`)}`);
    const out = path.join(root, 'out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const html = fs.readFileSync(out, 'utf8');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('standalone-host-bridge');
    expect(html).toContain('Latency');
    expect(html).toContain('const samples = [1, 2, 3];');
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).toContain('type="text/tailwindcss"');
    expect(html).toContain('--color-foreground:var(--foreground)');
    expect(html).toContain('--color-viz-series-1:var(--viz-series-1)');
    expect(html).toContain('data-pialo-tailwind');
    expect(html).toContain('.export-shell');
    expect(html).toContain('__exportTailwind');
    expect(html).toContain('const closing = "<\\/script>"');
    expect(html).toContain("worker-src blob:");
    expect(html).toContain("connect-src blob: data:");
  });

  test('an invalid chart payload is not exported', () => {
    const source = write('bad-chart.html', chartFragment({ ...lineConfig, y: 'missing' }));
    const out = path.join(root, 'bad-chart-out.html');
    const result = runWithAssets('--export', source, out);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing');
    expect(fs.existsSync(out)).toBe(false);
  });

  test('a missing host bridge fails instead of falling back', () => {
    const source = write('plain.html', '<div>plain</div>');
    const out = path.join(root, 'plain-out.html');
    const distDir = path.join(root, 'dist');
    writeAssets(path.join(distDir, 'viz-assets'));
    const result = spawnSync(process.execPath, [script, '--export', source, out], {
      encoding: 'utf8',
      env: { ...process.env, PIALO_VIZ_ASSETS_DIR: assetsWithoutBridge(), PIALO_DIST_DIR: distDir },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('PIALO_VIZ_ASSETS_DIR');
    expect(fs.existsSync(out)).toBe(false);
  });

  test('the export inlines exactly the modules the fragment imports', () => {
    const source = write('modules.html', [
      '<div>',
      '  <script type="module">',
      "    export const layout = 'compact'",
      "    import '@pialo/viz/charts';",
      "    const apostrophe = /\\'/g;",
      "    import '@pialo/viz/widgets/waterfall';",
      "    const unused = '@pialo/viz/widgets/calendar';",
      '  </script>',
      '</div>',
    ].join('\n'));
    const out = path.join(root, 'modules-out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const html = fs.readFileSync(out, 'utf8');
    expect(html).toContain('data:text/javascript;base64,');
    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    const imports = JSON.parse(importmap).imports;
    expect(Object.keys(imports)).toEqual(['@pialo/viz/charts', '@pialo/viz/widgets/waterfall']);
    expect(atob(imports['@pialo/viz/charts'].split(',')[1])).toContain('"charts"');
    expect(html).not.toContain('widgets-calendar');
  });

  test('a division after a string does not swallow the import on its line', () => {
    const source = write('division.html', [
      '<div>',
      '  <script type="module">',
      "    import '@pialo/viz/charts';",
      '    const quoted = "12" / 3; import \'@pialo/viz/widgets/waterfall\';',
      '  </script>',
      '</div>',
    ].join('\n'));
    const out = path.join(root, 'division-out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const html = fs.readFileSync(out, 'utf8');
    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    expect(Object.keys(JSON.parse(importmap).imports)).toEqual(['@pialo/viz/charts', '@pialo/viz/widgets/waterfall']);
  });

  test('a fragment with a chart element but no import exports the charts module', () => {
    const source = write('chart-no-import.html', chartFragment(lineConfig));
    const out = path.join(root, 'chart-no-import-out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const html = fs.readFileSync(out, 'utf8');
    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    expect(Object.keys(JSON.parse(importmap).imports)).toEqual(['@pialo/viz/charts']);
    expect(html).toContain('<script type="module">import "@pialo/viz/charts";</script>');
    expect(html.indexOf('import "@pialo/viz/charts";</script>')).toBeGreaterThan(html.indexOf('data-pialo-bridge'));
  });

  test('a dynamic import inside a template expression is exported', () => {
    const source = write('template.html', [
      '<div>',
      '  <script type="module">',
      "    const ready = `${await import('@pialo/viz/charts').then(() => 'ok')}`;",
      '  </script>',
      '</div>',
    ].join('\n'));
    const out = path.join(root, 'template-out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const html = fs.readFileSync(out, 'utf8');
    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    expect(Object.keys(JSON.parse(importmap).imports)).toEqual(['@pialo/viz/charts']);
  });

  test('the packaged layout finds the assets five levels above the script', () => {
    const packageRoot = path.join(root, 'node_modules', '@pialo', 'web');
    const scripts = path.join(packageRoot, 'build', 'server', 'built-in-skills', 'visualize', 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    fs.copyFileSync(script, path.join(scripts, 'check-viz.mjs'));
    writeAssets(path.join(packageRoot, 'dist', 'viz-assets'));
    const out = path.join(root, 'packaged-out.html');
    const source = write('packaged.html', '<div><script type="module">import "@pialo/viz/charts";</script></div>');
    const result = spawnSync(process.execPath, [path.join(scripts, 'check-viz.mjs'), '--export', source, out], {
      encoding: 'utf8',
      env: { ...process.env, PIALO_VIZ_ASSETS_DIR: '', PIALO_DIST_DIR: '' },
    });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(fs.readFileSync(out, 'utf8')).toContain('"@pialo/viz/charts"');
  });

  test('a file url keeps working with an upper-case scheme', () => {
    const image = path.join(root, 'upper.png');
    fs.writeFileSync(image, PNG);
    const source = write('upper.html', `<div><img src="FILE://${image}" alt="shot"></div>`);
    const out = path.join(root, 'upper-out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(fs.readFileSync(out, 'utf8')).toContain('src="data:image/png;base64,');
  });

  test('a file url image is inlined into the export', () => {
    fs.writeFileSync(path.join(root, 'shot.png'), PNG);
    const source = write('image-export.html', `<div><img src="${pathToFileURL(path.join(root, 'shot.png')).href}"></div>`);
    const out = path.join(root, 'image-out.html');
    const result = runWithAssets('--export', source, out);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(fs.readFileSync(out, 'utf8')).toContain(`src="data:image/png;base64,${PNG.toString('base64')}"`);
  });

  test('an invalid fragment is not exported', () => {
    const source = write('bad.html', '<html><body>x</body></html>');
    const out = path.join(root, 'bad-out.html');
    const result = run('--export', source, out);

    expect(result.status).toBe(1);
    expect(fs.existsSync(out)).toBe(false);
  });
});
