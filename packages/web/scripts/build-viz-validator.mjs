import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const contractsRoot = path.join(webRoot, '..', 'contracts');
const contractsSource = path.join(contractsRoot, 'src');
const require = createRequire(import.meta.url);
const compiler = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');
const MODULES = ['vizChartShared', 'vizChartData', 'vizChartFields', 'vizChartBindings', 'vizCharts', 'vizFragment', 'vizScriptCode', 'vizScripts'];
const defaultOutput = path.join(
  webRoot,
  'build',
  'server',
  'built-in-skills',
  'visualize',
  'scripts',
  'chart-validator.generated.mjs',
);

const stripModuleSyntax = (source) => source
  .replace(/^import\b.*;\s*$/gm, '')
  .replace(/^export\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?\s*$/gm, '')
  .replace(/^export\s+(?=(?:const|let|var|function|class)\b)/gm, '');

const compile = (modules, outputDirectory) => {
  const files = modules.map((name) => path.join(contractsSource, `${name}.ts`));
  const result = spawnSync(process.execPath, [
    compiler,
    '--ignoreConfig',
    '--outDir', outputDirectory,
    '--rootDir', contractsSource,
    '--module', 'nodenext',
    '--moduleResolution', 'nodenext',
    '--target', 'es2022',
    '--skipLibCheck',
    '--declaration', 'false',
    '--sourceMap', 'false',
    ...files,
  ], { cwd: contractsRoot, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Chart validator compilation failed: ${(result.stderr || result.stdout).trim()}`);
  }
};

export async function buildVizValidator(output = defaultOutput) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-chart-validator-'));
  try {
    compile(MODULES, temporary);
    const parts = [];
    for (const name of MODULES) {
      const emitted = await fs.readFile(path.join(temporary, `${name}.js`), 'utf8');
      parts.push(stripModuleSyntax(emitted));
    }
    const combined = parts.join('\n');
    if (/^\s*(?:import|export)\b[^'\n]*\bfrom\b/m.test(combined)
      || /\bimport\s*\(/.test(combined)
      || /\brequire\s*\(/.test(combined)) {
      throw new Error('Chart validator still contains module syntax after stripping imports');
    }
    parts.push('export { validateChartConfig, expandChartRows, prepareVizScripts, embedVizScripts, needsVizScriptOrigin };');
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, parts.join('\n'), 'utf8');
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
  console.log(`Chart validator ready: ${output}`);
  return output;
}

export const isDirectRun = (entry, moduleUrl) => (
  entry !== undefined && moduleUrl === pathToFileURL(path.resolve(entry)).href
);

if (isDirectRun(process.argv[1], import.meta.url)) {
  await buildVizValidator(process.argv[2]);
}
