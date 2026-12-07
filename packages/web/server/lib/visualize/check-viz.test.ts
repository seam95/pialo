import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'built-in-skills', 'visualize', 'scripts', 'check-viz.mjs');

let root = '';

const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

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

  test('a fragment over one megabyte is refused', () => {
    const result = run('--check', write('huge.html', `<div>${'x'.repeat(1_000_000)}</div>`));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('1000000');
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
});

describe('check-viz --export', () => {
  test('writes one standalone document with the bridge, the fragment and its images', () => {
    const image = path.join(root, 'shot.png');
    fs.writeFileSync(image, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ));
    const source = write('export.html', `${fragment.replace('<h1>', `<img src="${image}" alt="shot"><h1>`)}`);
    const out = path.join(root, 'out.html');
    const result = run('--export', source, out);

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
    expect(html).toContain('data-pialo-tailwind');
  });

  test('an invalid fragment is not exported', () => {
    const source = write('bad.html', '<html><body>x</body></html>');
    const out = path.join(root, 'bad-out.html');
    const result = run('--export', source, out);

    expect(result.status).toBe(1);
    expect(fs.existsSync(out)).toBe(false);
  });
});
