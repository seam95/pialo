import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = path.join(REPO_ROOT, 'tools/oxlint/pialo/index.ts');

const CASES = [
  {
    rule: 'no-module-mocks-in-tests',
    file: 'packages/ui/src/lib/thing.test.ts',
    source: "import { mock } from 'bun:test';\nmock.module('./thing', () => ({}));\n",
  },
  {
    rule: 'no-real-waits-in-tests',
    file: 'packages/ui/src/lib/thing.test.ts',
    source: "export const wait = async () => new Promise((resolve) => setTimeout(resolve, 0));\n",
  },
  {
    rule: 'no-source-text-in-tests',
    file: 'packages/ui/src/lib/thing.test.ts',
    source: "import { readFileSync } from 'node:fs';\nexport const source = readFileSync(new URL('./thing.ts', import.meta.url), 'utf8');\n",
  },
  {
    rule: 'no-comments',
    file: 'packages/ui/src/lib/thing.ts',
    source: '// plain remark\nexport const value = 1;\n',
  },
  {
    rule: 'no-cross-runtime-imports',
    file: 'packages/ui/src/components/Panel.tsx',
    source: "import { createWebAPIs } from '../../../web/src/api';\nexport const value = createWebAPIs;\n",
  },
  {
    rule: 'no-effects-in-components',
    file: 'packages/ui/src/components/Panel.tsx',
    source: "import { useEffect } from 'react';\nexport function Panel() { useEffect(() => {}, []); return null; }\n",
  },
  {
    rule: 'no-raw-fetch',
    file: 'packages/ui/src/lib/thing.ts',
    source: "export const load = () => fetch('/api/x');\n",
  },
  {
    rule: 'no-timers',
    file: 'packages/ui/src/lib/thing.ts',
    source: 'export const later = () => setTimeout(() => {}, 0);\n',
  },
  {
    rule: 'pi-client-boundaries',
    file: 'packages/ui/src/components/Panel.ts',
    source: "import { PiWsClient } from '@/lib/pi/ws-client';\nexport const Client = PiWsClient;\n",
  },
  {
    rule: 'no-valueof-type-escape',
    file: 'packages/ui/src/lib/thing.ts',
    source: 'export const escape = (input: unknown) => Object.prototype.valueOf.call(input);\n',
  },
  {
    rule: 'contracts-boundaries',
    file: 'packages/contracts/src/boundary.ts',
    source: "import fs from 'node:fs';\nexport const value = fs;\n",
  },
  {
    rule: 'single-pi-settings-factory',
    file: 'packages/web/server/lib/thing.ts',
    source: 'declare const SettingsManager: { create: (input: unknown) => unknown };\nexport const make = () => SettingsManager.create({});\n',
  },
  {
    rule: 'no-opendir',
    file: 'packages/web/server/lib/dir.ts',
    source: "import fs from 'node:fs';\nexport const open = () => fs.opendir('/tmp');\n",
  },
  {
    rule: 'origin-check-awaited',
    file: 'packages/web/server/lib/origin.ts',
    source: 'declare const isRequestOriginAllowed: (req: object) => Promise<boolean>;\nexport const allowed = (req: object) => isRequestOriginAllowed(req) ? true : false;\n',
  },
  {
    rule: 'origin-check-awaited',
    file: 'packages/web/server/lib/origin-seq.js',
    source: 'export const allowed = async (req, isRequestOriginAllowed) => await (isRequestOriginAllowed(req), true);\n',
  },
  {
    rule: 'no-short-enum-select',
    file: 'packages/ui/src/components/sections/Panel.tsx',
    source: [
      "import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';",
      "import { SettingsFieldRow } from '@/components/sections/shared/SettingsSection';",
      'export const Panel = () => (',
      '  <SettingsFieldRow label="Mode">',
      '    <Select value="a"><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>',
      '      <SelectItem value="a">A</SelectItem><SelectItem value="b">B</SelectItem>',
      '    </SelectContent></Select>',
      '  </SettingsFieldRow>',
      ');',
    ].join('\n'),
  },
  {
    rule: 'no-short-enum-select',
    file: 'packages/ui/src/components/session/Panel.tsx',
    source: [
      "import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';",
      "import { SettingsStackedField } from '@/components/sections/shared/SettingsSection';",
      'const label = (value: string) => value;',
      'export const Panel = () => (',
      '  <SettingsStackedField label="Mode">',
      '    <Select value="a"><SelectTrigger><SelectValue>{(value) => label(String(value))}</SelectValue></SelectTrigger>',
      '      <SelectContent><SelectItem value="a">A</SelectItem><SelectItem value="b">B</SelectItem></SelectContent>',
      '    </Select>',
      '  </SettingsStackedField>',
      ');',
    ].join('\n'),
  },
  {
    rule: 'no-hardcoded-ui-color',
    file: 'packages/ui/src/components/session/Panel.tsx',
    source: "export const Panel = () => <div className=\"bg-blue-500\" style={{ color: '#fff' }} />;\n",
  },
  {
    rule: 'no-control-size-override',
    file: 'packages/ui/src/components/session/Panel.tsx',
    source: "import { Button } from '@/components/ui/button';\nexport const Panel = () => <Button size=\"icon\" className=\"h-7 w-7\">x</Button>;\n",
  },
];

const directory = mkdtempSync(path.join(tmpdir(), 'pialo-lint-rules-'));

const configPath = (rule) => {
  const file = path.join(directory, `${rule}.json`);
  writeFileSync(file, JSON.stringify({
    categories: { correctness: 'off' },
    jsPlugins: [{ name: 'pialo', specifier: PLUGIN }],
    rules: { [`pialo/${rule}`]: 'error' },
  }));
  return file;
};

const lint = (rule, file, source) => {
  const sourcePath = path.join(directory, file);
  mkdirSync(path.dirname(sourcePath), { recursive: true });
  writeFileSync(sourcePath, source);
  const result = spawnSync('bunx', ['oxlint', '--no-ignore', '-c', configPath(rule), sourcePath], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  return `${result.stdout}${result.stderr}`;
};

before(() => mkdirSync(directory, { recursive: true }));
after(() => rmSync(directory, { recursive: true, force: true }));

test('every Pialo rule rejects the code it owns', () => {
  for (const entry of CASES) {
    const output = lint(entry.rule, entry.file, entry.source);
    assert.match(output, new RegExp(entry.rule), `${entry.rule} did not report:\n${output}`);
  }
});

test('a clean file passes the rules that would flag ordinary code', () => {
  for (const rule of ['no-comments', 'no-timers', 'no-raw-fetch', 'no-valueof-type-escape', 'no-short-enum-select', 'no-hardcoded-ui-color', 'no-control-size-override']) {
    const output = lint(rule, 'packages/ui/src/lib/clean.ts', 'export const value = 1;\n');
    assert.doesNotMatch(output, new RegExp(rule), `${rule} reported a clean file:\n${output}`);
  }
});

test('a Select keeps its place for a list built from data, for six or more options, and outside Settings', () => {
  const selectModule = "import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';";
  const settingsImport = "import { SettingsFieldRow } from '@/components/sections/shared/SettingsSection';";
  const wrap = (content, withSettings = true) => [
    selectModule,
    ...(withSettings ? [settingsImport] : []),
    'const options: string[] = [];',
    'export const Panel = () => (',
    '  <SettingsFieldRow label="Model">',
    '    <Select value="a"><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>',
    content,
    '    </SelectContent></Select>',
    '  </SettingsFieldRow>',
    ');',
  ].join('\n');
  const builtFromData = wrap('{options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}');
  const sixOptions = wrap(['a', 'b', 'c', 'd', 'e', 'f'].map((value) => `<SelectItem value="${value}">${value}</SelectItem>`).join(''));
  const outsideSettings = wrap('<SelectItem value="a">A</SelectItem><SelectItem value="b">B</SelectItem>', false).replace('<SettingsFieldRow label="Model">', '<div>').replace('</SettingsFieldRow>', '</div>');
  for (const source of [builtFromData, sixOptions, outsideSettings]) {
    const output = lint('no-short-enum-select', 'packages/ui/src/components/sections/Panel.tsx', source);
    assert.doesNotMatch(output, /no-short-enum-select/, `no-short-enum-select reported an allowed Select:\n${output}`);
  }
});

test('origin checks that are awaited, returned or chained pass', () => {
  const source = [
    'declare const isRequestOriginAllowed: (req: object) => Promise<boolean>;',
    'export const awaited = async (req: object) => { if (!await isRequestOriginAllowed(req)) return false; return true; };',
    'export const returned = (req: object) => isRequestOriginAllowed(req);',
    'export const chained = (req: object) => isRequestOriginAllowed(req).then((value) => value);',
    'export const alsoChained = (req: object) => isRequestOriginAllowed(req).then((value) => Boolean(value));',
    'export const conditional = async (req: object) => (await isRequestOriginAllowed(req)) ? 1 : 0;',
  ].join('\n');
  const output = lint('origin-check-awaited', 'packages/web/server/lib/clean-origin.ts', source);
  assert.doesNotMatch(output, /origin-check-awaited/, `origin-check-awaited reported allowed code:\n${output}`);
});

test('directory listing through readdir passes the opendir rule', () => {
  const source = "import fs from 'node:fs';\nexport const list = () => fs.readdir('/tmp');\n";
  const output = lint('no-opendir', 'packages/electron/readdir.mjs', source);
  assert.doesNotMatch(output, /no-opendir/, `no-opendir reported readdir:\n${output}`);
});
