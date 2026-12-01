import type { HighlightToken } from 'streamdown';

export const CODE_LINE_CLASS = 'block before:content-[counter(line)] before:[counter-increment:line]';

const cache = new WeakMap<HighlightToken[][], { __html: string }>();

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

const kebabCase = (property: string): string => property.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

const styleAttribute = (token: HighlightToken): string => {
  const style = new Map<string, string>(Object.entries(token.htmlStyle ?? {}));
  if (token.color) style.set('color', token.color);
  if (token.bgColor) style.set('backgroundColor', token.bgColor);
  const declarations = [...style]
    .filter(([, value]) => value.length > 0)
    .map(([property, value]) => `${kebabCase(property)}: ${value};`);
  return declarations.length === 0 ? '' : ` style="${escapeHtml(declarations.join(' '))}"`;
};

const attributeList = (token: HighlightToken): string => Object.entries(token.htmlAttrs ?? {})
  .filter(([, value]) => typeof value === 'string')
  .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
  .join('');

export const codeLineInnerHtml = (tokens: HighlightToken[]): string => {
  const empty = tokens.length === 0 || (tokens.length === 1 && tokens[0].content === '');
  if (empty) return '\n';
  return tokens
    .map((token) => `<span${styleAttribute(token)}${attributeList(token)}>${escapeHtml(token.content)}</span>`)
    .join('');
};

export const codeLineHtml = (tokens: HighlightToken[]): string => (
  `<span class="${CODE_LINE_CLASS}">${codeLineInnerHtml(tokens)}</span>`
);

export const codeBlockHtml = (lines: HighlightToken[][]): { __html: string } => {
  const cached = cache.get(lines);
  if (cached) return cached;
  const value = { __html: lines.map(codeLineHtml).join('') };
  cache.set(lines, value);
  return value;
};
