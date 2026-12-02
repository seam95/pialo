import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const WIDE = /[^\x00-\xff]/;
const WIDE_GLOBAL = /[^\x00-\xff]/g;
const SCRIPT_FILE = /\.[cm]?js$/;
const IDENTIFIER_START = /[A-Za-z_$]/;
const IDENTIFIER_PART = /[A-Za-z0-9_$]/;
const REGEX_AFTER_KEYWORD = new Set([
  'return', 'typeof', 'case', 'void', 'delete', 'in', 'of', 'instanceof', 'new',
  'yield', 'await', 'throw', 'else', 'do', 'if', 'while', 'for', 'switch', 'try',
  'catch', 'finally', 'var', 'let', 'const', 'function', 'class', 'extends',
]);

const escapeChar = (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
const escapeWide = (text) => text.replace(/(\\*)([^\x00-\xff])/gu, (_match, slashes, char) => {
  const escaped = Array.from({ length: char.length }, (_, index) => escapeChar(char[index])).join('');
  return `${slashes.length % 2 === 1 ? slashes.slice(1) : slashes}${escaped}`;
});
const hasWide = (text) => WIDE.test(text);

const mergeRanges = (ranges) => {
  const sorted = [...ranges].sort((left, right) => left[0] - right[0]);
  const merged = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
};

const scanRanges = (code) => {
  const ranges = [];
  const addWide = (start, end) => {
    if (end > start && hasWide(code.slice(start, end))) ranges.push([start, end]);
  };

  const scanString = (start) => {
    const quote = code[start];
    let index = start + 1;
    while (index < code.length) {
      const char = code[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === quote) return index + 1;
      if (char === '\n') return index;
      index += 1;
    }
    return index;
  };

  const scanRegex = (start) => {
    let index = start + 1;
    let inClass = false;
    while (index < code.length) {
      const char = code[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === '[') inClass = true;
      else if (char === ']') inClass = false;
      else if (char === '/' && !inClass) {
        index += 1;
        break;
      } else if (char === '\n') break;
      index += 1;
    }
    while (index < code.length && /[a-z]/i.test(code[index])) index += 1;
    return index;
  };

  const scanIdentifier = (start) => {
    let index = start + 1;
    while (index < code.length) {
      const char = code[index];
      if (IDENTIFIER_PART.test(char) || char.charCodeAt(0) > 127) index += 1;
      else break;
    }
    return index;
  };

  const scanNumber = (start) => {
    let index = start + 1;
    while (index < code.length) {
      const char = code[index];
      if (/[0-9a-zA-Z_.]/.test(char)) index += 1;
      else if ((char === '+' || char === '-') && /[eE]/.test(code[index - 1])) index += 1;
      else break;
    }
    return index;
  };

  const scanExpression = (start, stopAtBrace) => {
    let index = start;
    let depth = 0;
    let last = 'operator';
    let afterDot = false;
    while (index < code.length) {
      const char = code[index];
      if (/\s/.test(char)) {
        index += 1;
        continue;
      }
      if (char === '/' && code[index + 1] === '/') {
        const lineEnd = code.slice(index).search(/[\n\r\u2028\u2029]/);
        const end = lineEnd === -1 ? code.length : index + lineEnd;
        addWide(index, end);
        index = end;
        continue;
      }
      if (char === '/' && code[index + 1] === '*') {
        const close = code.indexOf('*/', index + 2);
        const end = close === -1 ? code.length : close + 2;
        addWide(index, end);
        index = end;
        continue;
      }
      if (char === '"' || char === "'") {
        const end = scanString(index);
        addWide(index + 1, end - 1);
        index = end;
        last = 'value';
        continue;
      }
      if (char === '`') {
        const tagged = last === 'identifier' || last === 'value';
        index = scanTemplate(index, tagged);
        last = 'value';
        continue;
      }
      if (char === '/' && last !== 'value' && last !== 'identifier') {
        const end = scanRegex(index);
        addWide(index, end);
        index = end;
        last = 'value';
        continue;
      }
      if (char === '{') {
        depth += 1;
        index += 1;
        last = 'operator';
        continue;
      }
      if (char === '}') {
        if (stopAtBrace && depth === 0) return index;
        depth -= 1;
        index += 1;
        last = 'value';
        continue;
      }
      if (char === ')' || char === ']') {
        index += 1;
        last = 'value';
        continue;
      }
      if (IDENTIFIER_START.test(char) || char.charCodeAt(0) > 127) {
        const end = scanIdentifier(index);
        const word = code.slice(index, end);
        addWide(index, end);
        index = end;
        last = REGEX_AFTER_KEYWORD.has(word) && !afterDot ? 'operator' : 'identifier';
        afterDot = false;
        continue;
      }
      if (/[0-9]/.test(char)) {
        index = scanNumber(index);
        last = 'value';
        continue;
      }
      if ((char === '+' && code[index + 1] === '+') || (char === '-' && code[index + 1] === '-')) {
        index += 2;
        last = 'value';
        continue;
      }
      afterDot = char === '.';
      index += 1;
      last = 'operator';
    }
    return index;
  };

  function scanTemplate(start, tagged) {
    let index = start + 1;
    let textStart = index;
    while (index < code.length) {
      const char = code[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === '`') {
        if (!tagged) addWide(textStart, index);
        return index + 1;
      }
      if (char === '$' && code[index + 1] === '{') {
        if (!tagged) addWide(textStart, index);
        index = scanExpression(index + 2, true) + 1;
        textStart = index;
        continue;
      }
      index += 1;
    }
    return index;
  }

  scanExpression(0, false);
  return mergeRanges(ranges);
};

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const decodeVlq = (segment) => {
  const values = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = BASE64.indexOf(char);
    if (digit === -1) return [];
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

const encodeVlq = (values) => values.map((value) => {
  let remaining = value < 0 ? ((-value) << 1) | 1 : value << 1;
  let encoded = '';
  do {
    let digit = remaining & 31;
    remaining >>>= 5;
    if (remaining > 0) digit |= 32;
    encoded += BASE64[digit];
  } while (remaining > 0);
  return encoded;
}).join('');

export const adjustMappings = (mappings, replacements, code) => {
  if (replacements.length === 0) return mappings;
  const lineStarts = [0];
  for (let index = 0; index < code.length; index += 1) {
    if (code[index] === '\n') lineStarts.push(index + 1);
  }
  const lineOf = (position) => {
    let line = lineStarts.length - 1;
    while (line > 0 && lineStarts[line] > position) line -= 1;
    return line;
  };
  const byLine = new Map();
  for (const replacement of replacements) {
    const originalLines = code.slice(replacement.start, replacement.end).split('\n');
    const replacementLines = replacement.replacement.split('\n');
    const startLine = lineOf(replacement.start);
    const count = Math.max(originalLines.length, replacementLines.length);
    for (let index = 0; index < count; index += 1) {
      const delta = (replacementLines[index]?.length ?? 0) - (originalLines[index]?.length ?? 0);
      if (delta === 0) continue;
      const line = startLine + index;
      const column = index === 0 ? replacement.start - lineStarts[startLine] : 0;
      const entries = byLine.get(line) ?? [];
      entries.push({ column, delta });
      byLine.set(line, entries);
    }
  }
  return mappings.split(';').map((segmentLine, index) => {
    const entries = byLine.get(index);
    if (!entries) return segmentLine;
    entries.sort((left, right) => left.column - right.column);
    let previousColumn = 0;
    let previousAdjusted = 0;
    return segmentLine.split(',').map((segment) => {
      const values = decodeVlq(segment);
      if (values.length === 0) return segment;
      previousColumn += values[0];
      let shift = 0;
      for (const entry of entries) {
        if (entry.column < previousColumn) shift += entry.delta;
        else break;
      }
      const adjusted = previousColumn + shift;
      const rebuilt = [adjusted - previousAdjusted, ...values.slice(1)];
      previousAdjusted = adjusted;
      return encodeVlq(rebuilt);
    }).join(',');
  }).join(';');
};

const parses = (code) => {
  if (!('Bun' in globalThis)) return true;
  try {
    new globalThis.Bun.Transpiler({ loader: 'js' }).transformSync(code);
    return true;
  } catch {
    return false;
  }
};

export const toOneByteSource = (code) => {
  if (!hasWide(code)) return { code, replacements: [] };
  const ranges = scanRanges(code);
  if (ranges.length === 0) return null;
  const replacements = [];
  let result = '';
  let from = 0;
  for (const [start, end] of ranges) {
    const replacement = escapeWide(code.slice(start, end));
    result += code.slice(from, start) + replacement;
    replacements.push({ start, end, replacement });
    from = end;
  }
  result += code.slice(from);
  if (hasWide(result)) return null;
  if (result.length > code.length * 2) return null;
  if (!parses(result)) return null;
  return { code: result, replacements };
};

const listScripts = (directory) => {
  const files = [];
  const walkDirectory = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walkDirectory(full);
      else if (SCRIPT_FILE.test(entry.name)) files.push(full);
    }
  };
  walkDirectory(directory);
  return files;
};

const rewriteFile = (file) => {
  const code = readFileSync(file, 'utf8');
  const result = toOneByteSource(code);
  if (result === null) {
    console.warn(`[one-byte-source] left ${path.relative(process.cwd(), file)} unchanged`);
    return { rewritten: false, changed: false };
  }
  if (result.replacements.length === 0) return { rewritten: true, changed: false };
  writeFileSync(file, result.code);
  const mapPath = `${file}.map`;
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    map.mappings = adjustMappings(map.mappings, result.replacements, code);
    writeFileSync(mapPath, JSON.stringify(map));
  }
  return { rewritten: true, changed: true };
};

export const rewriteDirectory = (directory) => {
  const target = path.resolve(directory);
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    console.error(`[one-byte-source] not a directory: ${directory}`);
    return 1;
  }
  let changed = 0;
  let skipped = 0;
  for (const file of listScripts(target)) {
    const outcome = rewriteFile(file);
    if (!outcome.rewritten) skipped += 1;
    else if (outcome.changed) changed += 1;
  }
  console.log(`[one-byte-source] ${changed} file(s) rewritten, ${skipped} left unchanged in ${path.relative(process.cwd(), target) || target}`);
  return 0;
};

if (import.meta.main) {
  const directory = process.argv[2];
  if (!directory) {
    console.error('usage: bun scripts/one-byte-source.mjs <directory>');
    process.exit(2);
  }
  process.exit(rewriteDirectory(directory));
}
