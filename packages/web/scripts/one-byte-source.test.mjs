import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { adjustMappings, rewriteDirectory, toOneByteSource } from './one-byte-source.mjs';

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const decodeVlq = (segment) => {
  const values = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = BASE64.indexOf(char);
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
      continue;
    }
    values.push(value & 1 ? -(value >> 1) : value >> 1);
    value = 0;
    shift = 0;
  }
  return values;
};

test('a file without wide characters is returned unchanged', () => {
  const code = 'const value = 1;\n';
  assert.deepEqual(toOneByteSource(code), { code, replacements: [] });
});

test('strings, comments, plain templates and regexes are escaped', () => {
  const code = [
    'const s = "中文";',
    '// 注释',
    'const t = `模板`;',
    'const r = /中+/gu;',
    '',
  ].join('\n');
  const result = toOneByteSource(code);
  assert.ok(result, 'expected a rewrite');
  assert.equal(result.code, [
    'const s = "\\u4e2d\\u6587";',
    '// \\u6ce8\\u91ca',
    'const t = `\\u6a21\\u677f`;',
    'const r = /\\u4e2d+/gu;',
    '',
  ].join('\n'));
  assert.equal(/[^\x00-\xff]/.test(result.code), false);
});

test('a wide identifier is escaped and still parses', () => {
  const result = toOneByteSource('const 中文 = 1;\nconsole.log(中文);\n');
  assert.ok(result);
  assert.equal(result.code, 'const \\u4e2d\\u6587 = 1;\nconsole.log(\\u4e2d\\u6587);\n');
});

test('a tagged template keeps its raw text and the file is left unchanged', () => {
  assert.equal(toOneByteSource('const text = tag`中文`;\n'), null);
});

test('a comment marker inside a string or a regex is not treated as a comment', () => {
  const code = 'const u = "http://例子.com";\nconst r = /a\\/\\/中/;\n';
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.match(result.code, /"http:\/\/\\u4f8b\\u5b50\.com"/);
  assert.match(result.code, /\/a\\\/\\\/\\u4e2d\//);
});

test('a wide character in template expression code is escaped beside the text', () => {
  const code = 'const t = `前缀${"值"}`;\n';
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.equal(result.code, 'const t = `\\u524d\\u7f00${"\\u503c"}`;\n');
});

test('a rewrite past a segment column shifts that segment', () => {
  const code = 'const ab中文 = 1;';
  const result = toOneByteSource(code);
  assert.ok(result);
  // Segment 0 maps column 0, segment 1 maps column 8 (the rewrite start).
  const mappings = 'AAAA,QAAA';
  const adjusted = adjustMappings(mappings, result.replacements, code);
  const segments = adjusted.split(',');
  assert.equal(decodeVlq(segments[0])[0], 0);
  const delta = result.replacements[0].replacement.length - (result.replacements[0].end - result.replacements[0].start);
  assert.equal(decodeVlq(segments[1])[0], 8 + delta);
});

test('a directory rewrite updates scripts and their source maps', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tr-one-byte-'));
  try {
    const file = path.join(root, 'sample.js');
    const code = 'const label = "中文";\n';
    writeFileSync(file, code);
    writeFileSync(`${file}.map`, JSON.stringify({
      version: 3,
      sources: ['sample.ts'],
      mappings: 'AAAA',
      names: [],
    }));
    assert.equal(rewriteDirectory(root), 0);
    assert.equal(readFileSync(file, 'utf8'), 'const label = "\\u4e2d\\u6587";\n');
    const map = JSON.parse(readFileSync(`${file}.map`, 'utf8'));
    assert.equal(map.version, 3);
    assert.deepEqual(map.sources, ['sample.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a division after an identifier is not read as a regex', () => {
  const code = 'const a = b / c; const s = "中";\n';
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.equal(result.code, 'const a = b / c; const s = "\\u4e2d";\n');
});

test('an odd number of backslashes before a wide character keeps the value', () => {
  const result = toOneByteSource('const s = "\\中";\n');
  assert.ok(result);
  assert.equal(result.code, 'const s = "\\u4e2d";\n');
});

test('a keyword property name after a dot is still a tagged template', () => {
  assert.equal(toOneByteSource('const text = obj.in`中文`;\n'), null);
});

test('a line comment ends at a Unicode line terminator, and the file is left alone', () => {
  // Escaping the U+2028 would keep it inside the comment and swallow the next
  // line, so the file keeps its wide character and is not rewritten.
  assert.equal(toOneByteSource('// 注释\u2028const s = "中";\n'), null);
});

test('preserves sourceMappingURL pragma intact and bails if pragma contains wide chars', () => {
  const asciiPragma = 'const s = "中文";\n//# sourceMappingURL=sample.js.map\n';
  const result = toOneByteSource(asciiPragma);
  assert.ok(result);
  assert.ok(result.code.endsWith('//# sourceMappingURL=sample.js.map\n'));

  const widePragma = 'const s = "中文";\n//# sourceMappingURL=中文.js.map\n';
  assert.equal(toOneByteSource(widePragma), null);
});

test('escapes regex literals after default, control-header close paren, and block close brace', () => {
  const code = [
    'let a = null;',
    'switch (x) { default: a = /中/; break; }',
    'if (cond) /文/.test(x);',
    '{ helper(); } /字/.test(y);',
    '',
  ].join('\n');
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.equal(/[^\x00-\xff]/.test(result.code), false);
  assert.match(result.code, /\/\\u4e2d\//);
  assert.match(result.code, /\/\\u6587\//);
  assert.match(result.code, /\/\\u5b57\//);
});

test('removes odd-backslash LineContinuation with U+2028 or U+2029 without breaking strings or templates', () => {
  const code = 'var out = ["a\\\u2028b", `c\\\u2029d`];';
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.equal(/[^\x00-\xff]/.test(result.code), false);
  const sandbox = {};
  vm.runInNewContext(result.code, sandbox);
  assert.deepEqual([...sandbox.out], ['ab', 'cd']);
});

test('escapes astral identifiers with \\u{...} syntax accepted by Node V8', () => {
  const result = toOneByteSource('const 𠮷 = "中文";\n');
  assert.ok(result);
  assert.match(result.code, /\\u\{20bb7\}/);
  assert.doesNotThrow(() => new vm.Script(result.code));
});

test('handles CRLF line continuations inside strings and templates', () => {
  const code = 'export const a = "前\\\r\n中"; export const b = `右\\\r\n后`;\n';
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.equal(/[^\x00-\xff]/.test(result.code), false);
  assert.match(result.code, /\\u524d/);
  assert.match(result.code, /\\u4e2d/);
  assert.match(result.code, /\\u53f3/);
  assert.match(result.code, /\\u540e/);
});

test('keeps optional chaining and nullish coalescing distinct from ternary colons', () => {
  const code = 'const v = obj?.prop ?? { label: "中" }; const w = obj?.in`文`; const x = c ?.1 : .2; const s = "字";\n';
  assert.equal(toOneByteSource(code), null);

  const okCode = 'const v = obj?.prop ?? { label: "中" }; const r = c ?? /文/;\n';
  const result = toOneByteSource(okCode);
  assert.ok(result);
  assert.equal(/[^\x00-\xff]/.test(result.code), false);
  assert.match(result.code, /"\\u4e2d"/);
  assert.match(result.code, /\/\\u6587\//);
});

test('treats division after function and class expressions as division instead of regex', () => {
  const code = [
    'const a = function() { return "中"; } / 2;',
    'const b = async function named(p = { k: 1 }) { /reg/.test(p); } / 2;',
    'const c = class extends Base { m() {} } / 2;',
    'const tail = "文";',
  ].join('\n');
  const result = toOneByteSource(code);
  assert.ok(result);
  assert.equal(/[^\x00-\xff]/.test(result.code), false);
  assert.match(result.code, /"\\u4e2d"/);
  assert.match(result.code, /"\\u6587"/);
});

test('validates ESM module syntax under Node and rejects broken exports', () => {
  const validEsm = 'export const msg = "中文";\n';
  const okResult = toOneByteSource(validEsm);
  assert.ok(okResult);
  assert.equal(okResult.code, 'export const msg = "\\u4e2d\\u6587";\n');

  const brokenEsm = 'export const msg = "中文"; const broken = ;\n';
  assert.equal(toOneByteSource(brokenEsm), null);
});

test('loads and rewrites ESM modules cleanly when executed under Bun', () => {
  const scriptPath = fileURLToPath(new URL('./one-byte-source.mjs', import.meta.url));
  const check = spawnSync(
    'bun',
    [
      '-e',
      [
        `import { toOneByteSource } from ${JSON.stringify(scriptPath)};`,
        'const ok = toOneByteSource("export const s = \\"中文\\";\\n");',
        'if (!ok || ok.code !== "export const s = \\"\\\\u4e2d\\\\u6587\\";\\n") process.exit(1);',
        'if (toOneByteSource("export const broken = ; const s = \\"中文\\";\\n") !== null) process.exit(2);',
      ].join(' '),
    ],
    { encoding: 'utf8' },
  );
  if (check.error?.code === 'ENOENT') return;
  assert.equal(check.status, 0, check.stderr || check.stdout);
});
