export type BracketMathBlock = { start: number; end: number };

const CLOSING_LINE = /\\\][ \t]*(?:\r?\n|$)/g;
const BLANK_LINES = /(?:\r?\n)[ \t]*(?:\r?\n)+/g;

function startsALine(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return /^ {0,3}$/.test(text.slice(lineStart, index));
}

function closingLineEnd(text: string, from: number): number | null {
  CLOSING_LINE.lastIndex = from;
  const match = CLOSING_LINE.exec(text);
  return match ? match.index + match[0].length : null;
}

export function bracketMathBlocks(text: string): BracketMathBlock[] {
  const blocks: BracketMathBlock[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const open = text.indexOf('\\[', searchFrom);
    if (open === -1) break;
    if (!startsALine(text, open)) {
      searchFrom = open + 2;
      continue;
    }
    const end = closingLineEnd(text, open + 2);
    if (end === null) break;
    blocks.push({ start: open, end });
    searchFrom = end;
  }
  return blocks;
}

export function collapseBlankLinesInBracketMath(text: string): string {
  const blocks = bracketMathBlocks(text);
  if (blocks.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const block of blocks) {
    result += text.slice(cursor, block.start);
    result += text.slice(block.start, block.end).replace(BLANK_LINES, '\n');
    cursor = block.end;
  }
  return result + text.slice(cursor);
}
