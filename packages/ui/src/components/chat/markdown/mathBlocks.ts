export type BracketMathBlock = { start: number; end: number };

const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const OPEN_BRACKET_LINE = /^ {0,3}\\\[/;
const CLOSE_BRACKET_LINE = /\\\][ \t]*$/;
const BLANK_LINES = /(?:\r?\n)[ \t]*(?:\r?\n)+/g;
const BLOCKQUOTE_PREFIX = /^ {0,3}>[ \t]?/;
const LIST_MARKER_PREFIX = /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]+|$)/;

function stripContainerPrefixes(line: string, listContentIndent: number | null) {
  let rest = line;
  while (BLOCKQUOTE_PREFIX.test(rest)) {
    rest = rest.replace(BLOCKQUOTE_PREFIX, '');
  }
  const listMatch = LIST_MARKER_PREFIX.exec(rest);
  if (listMatch) {
    return {
      content: rest.slice(listMatch[0].length),
      nextListIndent: listMatch[0].length,
    };
  }
  if (listContentIndent !== null) {
    if (/^[ \t]*$/.test(rest)) {
      return { content: rest, nextListIndent: listContentIndent };
    }
    const leadingSpaces = /^ */.exec(rest)?.[0].length ?? 0;
    if (leadingSpaces >= listContentIndent) {
      return {
        content: rest.slice(listContentIndent),
        nextListIndent: listContentIndent,
      };
    }
  }
  return { content: rest, nextListIndent: null };
}

export function bracketMathBlocks(text: string): BracketMathBlock[] {
  if (!text.includes('\\[')) return [];
  const blocks: BracketMathBlock[] = [];
  let fence: { char: string; length: number } | null = null;
  let listContentIndent: number | null = null;
  let openStart: number | null = null;
  let lineStart = 0;

  while (lineStart < text.length) {
    const newlineIdx = text.indexOf('\n', lineStart);
    const lineEnd = newlineIdx === -1 ? text.length : newlineIdx + 1;
    const rawLine = newlineIdx === -1 ? text.slice(lineStart) : text.slice(lineStart, newlineIdx);
    const lineContent = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const stripped = stripContainerPrefixes(lineContent, listContentIndent);
    listContentIndent = stripped.nextListIndent;

    if (fence) {
      const closeFence = CLOSE_FENCE.exec(stripped.content);
      if (closeFence && closeFence[1][0] === fence.char && closeFence[1].length >= fence.length) {
        fence = null;
      }
      lineStart = lineEnd;
      continue;
    }

    const openFence = OPEN_FENCE.exec(stripped.content);
    if (openFence && !(openFence[1][0] === '`' && openFence[2].includes('`'))) {
      fence = { char: openFence[1][0], length: openFence[1].length };
      openStart = null;
      lineStart = lineEnd;
      continue;
    }

    if (openStart === null) {
      const openMatch = OPEN_BRACKET_LINE.exec(lineContent);
      if (openMatch) {
        const bracketIdx = lineStart + openMatch[0].length - 2;
        const remainder = lineContent.slice(openMatch[0].length);
        if (CLOSE_BRACKET_LINE.test(remainder)) {
          blocks.push({ start: bracketIdx, end: lineEnd });
        } else {
          openStart = bracketIdx;
        }
      }
    } else if (CLOSE_BRACKET_LINE.test(lineContent)) {
      blocks.push({ start: openStart, end: lineEnd });
      openStart = null;
    }

    lineStart = lineEnd;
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
