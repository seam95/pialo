import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, '..', '..', 'built-in-skills', 'visualize');
const script = path.join(skillRoot, 'scripts', 'check-viz.mjs');
const CHARTS = ['line', 'area', 'bar', 'pie', 'histogram', 'waterfall', 'heatmap', 'scatter', 'funnel', 'box-plot', 'sparkline', 'ranking', 'sankey'];
const WIDGETS = ['flamechart', 'waterfall', 'stacktrace', 'calendar'];
const SHARED_CHART_GUIDES = ['instructions', 'cartesian-inputs', 'controls', 'annotations', 'composition'];
const PUBLIC_URL = /https?:\/\//i;
const HTML_BLOCK = /```html\n([\s\S]*?)```/g;

let root = '';
let sequence = 0;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-viz-docs-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const read = (file: string): string => fs.readFileSync(path.join(skillRoot, file), 'utf8');

const htmlBlocks = (markdown: string): string[] => [...markdown.matchAll(HTML_BLOCK)].map((match) => match[1] ?? '');

const check = (markdown: string, name: string, expectedType?: string): string[] => {
  const failures: string[] = [];
  const blocks = htmlBlocks(markdown);
  if (blocks.length === 0) failures.push(`${name}: no \`\`\`html example`);
  if (expectedType !== undefined && !blocks.some((block) => new RegExp(`"type"\\s*:\\s*"${expectedType}"`).test(block))) {
    failures.push(`${name}: no example with "type": "${expectedType}"`);
  }
  for (const block of blocks) {
    sequence += 1;
    const file = path.join(root, `${sequence}.html`);
    fs.writeFileSync(file, block, 'utf8');
    const result = spawnSync(process.execPath, [script, '--check', file], { encoding: 'utf8' });
    if (result.status !== 0) failures.push(`${name}: ${result.stderr.trim()}`);
  }
  if (PUBLIC_URL.test(markdown)) failures.push(`${name}: contains a public URL`);
  return failures;
};

describe('visualize skill guides', () => {
  test('every standard chart family has a guide with a valid canonical example', () => {
    const failures: string[] = [];
    for (const name of CHARTS) {
      const file = `charts/${name}.md`;
      if (!fs.existsSync(path.join(skillRoot, file))) {
        failures.push(`${file}: missing`);
        continue;
      }
      failures.push(...check(read(file), file, name));
    }
    expect(failures).toEqual([]);
  });

  test('the shared chart guides exist and keep their examples valid', () => {
    const failures: string[] = [];
    for (const name of SHARED_CHART_GUIDES) {
      const file = `charts/${name}.md`;
      if (!fs.existsSync(path.join(skillRoot, file))) {
        failures.push(`${file}: missing`);
        continue;
      }
      failures.push(...check(read(file), file));
    }
    expect(failures).toEqual([]);
  });

  test('the interaction references are linked and their examples pass validation', () => {
    const skill = read('SKILL.md');
    for (const file of ['interactive.md', 'technical-illustrations.md', 'motion.md']) {
      expect(skill).toContain(file);
      expect(check(read(file), file)).toEqual([]);
    }
  });

  test('every developer widget has a guide with a valid canonical example', () => {
    const failures: string[] = [];
    for (const name of WIDGETS) {
      const file = `widgets/${name}.md`;
      if (!fs.existsSync(path.join(skillRoot, file))) {
        failures.push(`${file}: missing`);
        continue;
      }
      failures.push(...check(read(file), file));
    }
    expect(failures).toEqual([]);
  });

  test('SKILL.md indexes every guide and documents the check command', () => {
    const skill = read('SKILL.md');
    for (const name of CHARTS) expect(skill).toContain(`charts/${name}.md`);
    for (const name of WIDGETS) expect(skill).toContain(`widgets/${name}.md`);
    for (const name of SHARED_CHART_GUIDES) expect(skill).toContain(`charts/${name}.md`);
    expect(skill).toContain('--check');
    expect(skill).toContain('--chart-state');
    expect(check(skill, 'SKILL.md')).toEqual([]);
  });
});
