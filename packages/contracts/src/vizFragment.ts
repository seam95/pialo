type VisualizationFragmentValidation = { ok: true } | { ok: false; reason: string };

const DOCUMENT_TAGS: ReadonlySet<string> = new Set(['doctype', 'html', 'head', 'body', 'meta', 'base']);
const RAW_TEXT_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'textarea']);
const FOREIGN_TAGS: ReadonlySet<string> = new Set(['svg', 'math']);
const TAG_NAME = /^[A-Za-z][A-Za-z0-9:-]*/;

interface TagOpen {
  name: string;
  closing: boolean;
  end: number;
}

const skipQuoted = (html: string, from: number): number => {
  const quote = html[from];
  if (quote !== '"' && quote !== "'") return from;
  const close = html.indexOf(quote, from + 1);
  return close < 0 ? html.length : close + 1;
};

const readTag = (html: string, lower: string, open: number): TagOpen | null => {
  if (html.startsWith('<!--', open)) return null;
  let cursor = open + 1;
  if (html.charAt(cursor) === '!') {
    if (!lower.startsWith('<!doctype', open)) {
      const end = html.indexOf('>', cursor);
      return end < 0 ? null : { name: 'declaration', closing: false, end: end + 1 };
    }
    const end = html.indexOf('>', cursor);
    return { name: 'doctype', closing: false, end: end < 0 ? html.length : end + 1 };
  }
  const closing = html.charAt(cursor) === '/';
  if (closing) cursor += 1;
  const name = TAG_NAME.exec(lower.slice(cursor, cursor + 64))?.[0];
  if (!name) return null;
  cursor += name.length;
  while (cursor < html.length) {
    const char = html.charAt(cursor);
    if (char === '>') return { name, closing, end: cursor + 1 };
    if (char === '"' || char === "'") {
      cursor = skipQuoted(html, cursor);
      continue;
    }
    cursor += 1;
  }
  return { name, closing, end: html.length };
};

const skipComment = (html: string, open: number): number => {
  const after = open + 4;
  if (html.charAt(after) === '>') return after + 1;
  if (html.charAt(after) === '-' && html.charAt(after + 1) === '>') return after + 2;
  const ends: number[] = [];
  const normal = html.indexOf('-->', after);
  if (normal >= 0) ends.push(normal + 3);
  const bang = html.indexOf('--!>', after);
  if (bang >= 0) ends.push(bang + 4);
  return ends.length === 0 ? html.length : Math.min(...ends);
};

const findRawTextEnd = (lower: string, from: number, name: string): number => {
  const needle = `</${name}`;
  let cursor = from;
  while (cursor < lower.length) {
    const found = lower.indexOf(needle, cursor);
    if (found < 0) return lower.length;
    const after = lower.charAt(found + needle.length);
    if (after === '' || after === '>' || after === '/' || after === ' ' || after === '\t' || after === '\n' || after === '\f' || after === '\r') {
      const end = lower.indexOf('>', found);
      return end < 0 ? lower.length : end + 1;
    }
    cursor = found + needle.length;
  }
  return lower.length;
};

const skipTemplate = (html: string, lower: string, from: number, foreign: boolean): number => {
  let depth = 1;
  let foreignDepth = foreign ? 1 : 0;
  let cursor = from;
  while (cursor < lower.length) {
    const open = lower.indexOf('<', cursor);
    if (open < 0) return -1;
    if (html.startsWith('<!--', open)) {
      cursor = skipComment(html, open);
      continue;
    }
    const tag = readTag(html, lower, open);
    if (!tag) {
      cursor = open + 1;
      continue;
    }
    if (tag.name === 'template') {
      depth += tag.closing ? -1 : 1;
      if (depth === 0) return tag.end;
    } else if (FOREIGN_TAGS.has(tag.name)) {
      if (tag.closing || html[tag.end - 2] !== '/') foreignDepth = Math.max(0, foreignDepth + (tag.closing ? -1 : 1));
    } else if (foreignDepth === 0 && !tag.closing && RAW_TEXT_TAGS.has(tag.name)) {
      cursor = findRawTextEnd(lower, tag.end, tag.name);
      continue;
    }
    cursor = tag.end;
  }
  return -1;
};

export const validateVisualizationFragment = (
  html: string,
  onScript?: (open: number, start: number, end: number) => void,
): VisualizationFragmentValidation => {
  const lower = html.replace(/[A-Z]+/g, (part) => part.toLowerCase());
  let cursor = 0;
  let foreignDepth = 0;
  while (cursor < lower.length) {
    const open = lower.indexOf('<', cursor);
    if (open < 0) break;
    if (html.startsWith('<!--', open)) {
      cursor = skipComment(html, open);
      continue;
    }
    const tag = readTag(html, lower, open);
    if (!tag) {
      cursor = open + 1;
      continue;
    }
    if (DOCUMENT_TAGS.has(tag.name)) {
      return { ok: false, reason: `The fragment must not contain a document-level ${tag.name} tag` };
    }
    if (FOREIGN_TAGS.has(tag.name) && (tag.closing || html[tag.end - 2] !== '/')) {
      foreignDepth = Math.max(0, foreignDepth + (tag.closing ? -1 : 1));
    }
    if (foreignDepth === 0 && !tag.closing && RAW_TEXT_TAGS.has(tag.name)) {
      cursor = findRawTextEnd(lower, tag.end, tag.name);
      if (tag.name === 'script') onScript?.(open, tag.end, cursor);
      continue;
    }
    if (!tag.closing && tag.name === 'template') {
      const end = skipTemplate(html, lower, tag.end, foreignDepth > 0);
      if (end < 0) return { ok: false, reason: 'The fragment must close its template element' };
      cursor = end;
      continue;
    }
    cursor = tag.end;
  }
  return { ok: true };
};
