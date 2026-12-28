const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const CONTROL_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const isWordChar = (character: string | undefined): boolean => character !== undefined && /[A-Za-z0-9_$]/.test(character);

const isWordAt = (code: string, index: number, word: string): boolean => {
  if (!code.startsWith(word, index)) return false;
  return !isWordChar(code[index - 1]) && !isWordChar(code[index + word.length]);
};

const isQuote = (character: string | undefined): boolean => character === '"' || character === "'" || character === '`';

const skipString = (code: string, index: number): number => {
  const quote = code[index];
  let cursor = index + 1;
  while (cursor < code.length) {
    if (code[cursor] === '\\') { cursor += 2; continue; }
    if (code[cursor] === quote) return cursor + 1;
    cursor += 1;
  }
  return cursor;
};

const lineEnd = (code: string, index: number): number => {
  const end = code.indexOf('\n', index);
  return end === -1 ? code.length : end + 1;
};

const blockEnd = (code: string, index: number): number => {
  const end = code.indexOf('*/', index + 2);
  return end === -1 ? code.length : end + 2;
};

const skipRegex = (code: string, index: number): number => {
  let cursor = index + 1;
  let characterClass = false;
  while (cursor < code.length) {
    const character = code[cursor];
    if (character === '\n') return cursor;
    if (character === '\\') { cursor += 2; continue; }
    if (characterClass) characterClass = character !== ']';
    else if (character === '[') characterClass = true;
    else if (character === '/') {
      cursor += 1;
      while (isWordChar(code[cursor])) cursor += 1;
      return cursor;
    }
    cursor += 1;
  }
  return cursor;
};

const wordBefore = (code: string, index: number): string => {
  let start = index;
  while (start > 0 && isWordChar(code[start - 1])) start -= 1;
  return code.slice(start, index + 1);
};

const spaceBefore = (code: string, index: number): number => {
  let cursor = index;
  while (cursor >= 0 && /\s/.test(code.charAt(cursor))) cursor -= 1;
  return cursor;
};

const startsRegex = (code: string, index: number): boolean => {
  const before = spaceBefore(code, index - 1);
  const previous = code[before];
  if (previous === undefined) return true;
  if (previous === ']' || isQuote(previous)) return false;
  if (isWordChar(previous)) return REGEX_KEYWORDS.has(wordBefore(code, before));
  if (previous !== ')') return true;
  let depth = 0;
  for (let cursor = before; cursor >= 0; cursor -= 1) {
    if (code[cursor] === ')') depth += 1;
    else if (code[cursor] === '(') {
      depth -= 1;
      if (depth > 0) continue;
      const keywordAt = spaceBefore(code, cursor - 1);
      return keywordAt >= 0 && isWordChar(code[keywordAt]) && CONTROL_KEYWORDS.has(wordBefore(code, keywordAt));
    }
  }
  return false;
};

const skipExpression = (code: string, index: number): number => {
  let cursor = index;
  let depth = 0;
  while (cursor < code.length) {
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    const character = code[cursor];
    if (character === '{') depth += 1;
    else if (character === '}') {
      if (depth === 0) return cursor + 1;
      depth -= 1;
    }
    cursor += 1;
  }
  return cursor;
};

const scanTemplate = (code: string, index: number, onExpression: (start: number, end: number) => void): number => {
  let cursor = index + 1;
  while (cursor < code.length) {
    if (code[cursor] === '\\') { cursor += 2; continue; }
    if (code[cursor] === '`') return cursor + 1;
    if (code[cursor] === '$' && code[cursor + 1] === '{') {
      const start = cursor + 2;
      const end = skipExpression(code, start);
      onExpression(start, end - 1);
      cursor = end;
      continue;
    }
    cursor += 1;
  }
  return cursor;
};

const skipTemplateString = (code: string, index: number): number => scanTemplate(code, index, () => undefined);

const skipLiteral = (code: string, index: number): number | null => {
  const character = code[index];
  if (character === '`') return skipTemplateString(code, index);
  if (isQuote(character)) return skipString(code, index);
  if (character === '/') {
    if (code[index + 1] === '/') return lineEnd(code, index);
    if (code[index + 1] === '*') return blockEnd(code, index);
    if (startsRegex(code, index)) return skipRegex(code, index);
  }
  return null;
};

const skipTrivia = (code: string, index: number): number => {
  let cursor = index;
  while (cursor < code.length) {
    const character = code[cursor];
    if (/\s/.test(character ?? '')) { cursor += 1; continue; }
    if (character === '/' && code[cursor + 1] === '/') { cursor = lineEnd(code, cursor); continue; }
    if (character === '/' && code[cursor + 1] === '*') { cursor = blockEnd(code, cursor); continue; }
    break;
  }
  return cursor;
};

const readQuoted = (code: string, index: number): { value: string; next: number } | null => {
  const quote = code[index];
  if (!isQuote(quote)) return null;
  let cursor = index + 1;
  let value = '';
  while (cursor < code.length) {
    if (code[cursor] === '\\') { value += code.slice(cursor, cursor + 2); cursor += 2; continue; }
    if (code[cursor] === quote) return { value, next: cursor + 1 };
    value += code[cursor];
    cursor += 1;
  }
  return null;
};

type RecordImport = (src: string, start: number) => void;

const clauseEnd = (code: string, from: number, endsAtLine: boolean, record: RecordImport): number => {
  let cursor = from;
  let depth = 0;
  while (cursor < code.length) {
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    const character = code[cursor];
    if (character === '{') depth += 1;
    else if (character === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (character === ';') return cursor + 1;
      if (character === '\n' && endsAtLine && !isWordAt(code, skipTrivia(code, cursor + 1), 'from')) return cursor;
      if (isWordAt(code, cursor, 'from')) {
        const quoted = readQuoted(code, skipTrivia(code, cursor + 4));
        if (quoted !== null) record(quoted.value, quoted.next - quoted.value.length - 1);
        return quoted === null ? cursor + 4 : quoted.next;
      }
    }
    if (isWordAt(code, cursor, 'import')) return cursor;
    cursor += 1;
  }
  return cursor;
};

const collectSpecifiersFromCode = (code: string, record: RecordImport): void => {
  let cursor = 0;
  while (cursor < code.length) {
    if (code[cursor] === '`') {
      cursor = scanTemplate(code, cursor, (start, end) => {
        collectSpecifiersFromCode(code.slice(start, end), (src, offset) => record(src, start + offset));
      });
      continue;
    }
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    const keyword = isWordAt(code, cursor, 'import') ? 'import' : isWordAt(code, cursor, 'export') ? 'export' : null;
    if (keyword === null) { cursor += 1; continue; }
    let next = skipTrivia(code, cursor + keyword.length);
    if (keyword === 'import' && code[next] === '.') { cursor = next + 1; continue; }
    if (keyword === 'import' && code[next] === '(') {
      next = skipTrivia(code, next + 1);
      const quoted = readQuoted(code, next);
      if (quoted !== null) record(quoted.value, quoted.next - quoted.value.length - 1);
      cursor = quoted === null ? next + 1 : quoted.next;
      continue;
    }
    const direct = readQuoted(code, next);
    if (direct !== null) {
      record(direct.value, direct.next - direct.value.length - 1);
      cursor = direct.next;
      continue;
    }
    cursor = clauseEnd(code, next, keyword === 'export', record);
  }
};

export function vizCodeImports(code: string) {
  const imports: { src: string; start: number }[] = [];
  collectSpecifiersFromCode(code, (src, start) => { imports.push({ src, start }); });
  return imports;
}

export function executableVizCode(code: string): string {
  let result = '';
  let start = 0;
  let cursor = 0;
  while (cursor < code.length) {
    if (code[cursor] === '`') {
      result += code.slice(start, cursor) + ' ';
      cursor = scanTemplate(code, cursor, (from, to) => {
        result += executableVizCode(code.slice(from, to)) + ' ';
      });
      start = cursor;
      continue;
    }
    const next = skipLiteral(code, cursor);
    if (next === null) { cursor += 1; continue; }
    result += code.slice(start, cursor) + ' ';
    cursor = next;
    start = next;
  }
  return result + code.slice(start);
}
