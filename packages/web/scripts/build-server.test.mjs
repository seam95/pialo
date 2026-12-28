import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test, expect } from 'vitest';
import { buildServer } from './build-server.mjs';

test('emits server and CLI with declarations, inline source maps and runtime siblings only', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tr-server-build-'));
  const packageRoot = path.join(directory, 'node_modules', '@pialo', 'web');
  const output = path.join(packageRoot, 'build');
  try {
    await buildServer(output);
    for (const file of [
      'server/index.js', 'server/index.d.ts', 'server/index.js.map', 'bin/cli.js',
      'server/lib/settings/settings-registry.json',
    ]) {
      expect((await fs.stat(path.join(output, file))).isFile(), file).toBe(true);
    }
    const files = await fs.readdir(output, { recursive: true });
    if (process.platform !== 'win32') {
      expect((await fs.stat(path.join(output, 'bin/cli.js'))).mode & 0o111).not.toBe(0);
    }
    expect(files.filter((file) => /\.(?:test|spec|test-support|fixture)\./.test(file))).toEqual([]);
    expect(files.some((file) => file.includes('test-support'))).toBe(false);
    for (const file of ['server/built-in-skills/visualize/SKILL.md', 'server/built-in-skills/visualize/scripts/check-viz.mjs']) {
      expect((await fs.stat(path.join(output, file))).isFile(), file).toBe(true);
    }
    expect(files.some((file) => file.includes('built-in-skills/') && /\.(?:test|spec)\./.test(file))).toBe(false);
    const validatorPath = path.join(output, 'server/built-in-skills/visualize/scripts/chart-validator.generated.mjs');
    expect((await fs.stat(validatorPath)).isFile()).toBe(true);
    const validator = await import(pathToFileURL(validatorPath).href);
    expect(validator.validateChartConfig({}).ok).toBe(false);
    const plan = validator.prepareVizScripts('<script>d3.select("svg")</script>', false);
    expect(plan.scripts).toHaveLength(1);
    expect(validator.embedVizScripts(plan, [null]).origins).toEqual(['https://cdn.jsdelivr.net']);
    const map = JSON.parse(await fs.readFile(path.join(output, 'server/index.js.map'), 'utf8'));
    expect(map.sourcesContent).toHaveLength(map.sources.length);
    expect(map.sourcesContent[0].length).toBeGreaterThan(0);
    expect(map.sources[0]).toMatch(/server\/index.js$/);
    await fs.copyFile(new URL('../package.json', import.meta.url), path.join(packageRoot, 'package.json'));
    await fs.symlink(
      fileURLToPath(new URL('../node_modules', import.meta.url)),
      path.join(packageRoot, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import fs0 from 'node:fs';
      import path0 from 'node:path';
      await import(${JSON.stringify(pathToFileURL(path.join(output, 'server/index.js')).href)});
      const {getWebPackagePaths} = await import(${JSON.stringify(pathToFileURL(path.join(output, 'server/lib/web-package-paths.js')).href)});
      const {resolveBuiltInSkillDirs} = await import(${JSON.stringify(pathToFileURL(path.join(output, 'server/lib/pi/skills-governance.js')).href)});
      console.log('BUILT_IN=' + JSON.stringify({ list: Array.isArray(resolveBuiltInSkillDirs()), dirs: resolveBuiltInSkillDirs() }));
      try { getWebPackagePaths(new URL(${JSON.stringify(pathToFileURL(path.join(directory, 'missing', 'file.js')).href)})); }
      catch (error) { console.log(error.stack); process.exit(0); }
      process.exit(1);
    `], { encoding: 'utf8', env: process.env });
    expect(result.status, result.stderr).toBe(0);
    const builtIn = JSON.parse(result.stdout.split('\n').find((line) => line.startsWith('BUILT_IN=')).slice('BUILT_IN='.length));
    expect(builtIn.list).toBe(true);
    const exists = await Promise.all(builtIn.dirs.map((dir) => fs.access(dir).then(() => true, () => false)));
    expect(exists.every(Boolean)).toBe(true);
    const trace = result.stdout.replaceAll('\\', '/');
    expect(trace).toMatch(/server\/lib\/web-package-paths\.ts:\d+:/);
    expect(trace).not.toContain('build/server/lib/web-package-paths.js:');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 60_000);
