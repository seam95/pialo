export const VISUALIZATION_FENCE_LANGUAGE = "pialo-visualize";
export const VISUALIZATION_MAX_BYTES = 1_000_000;
export const VISUALIZATION_MAX_TITLE_LENGTH = 120;
export const VIZ_ASSETS_VERSION = "1.0.0";

export type VisualizationMode = "regular" | "wide";

export interface VisualizationRef {
  path: string;
  title?: string;
  mode?: VisualizationMode;
}

export interface ExtractedVisualizationRef extends VisualizationRef {
  refIndex: number;
  startOffset: number;
  endOffset: number;
  raw: string;
}

export type VisualizationResolveResponse =
  | {
      status: "ready";
      html: string;
      title: string;
      mode: VisualizationMode;
      sourcePath: string;
      snapshotId: string;
      offlineOnly: boolean;
      vizAssetsVersion: string;
      hiddenImages?: Array<{ src: string; reason: string }>;
    }
  | { status: "missing" | "invalid" | "disabled"; reason: string };

interface FenceOpen {
  marker: "`" | "~";
  length: number;
  info: string;
}

interface LineSpan {
  start: number;
  end: number;
}

const THEMATIC_BREAK = /^([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^([-*+]|\d{1,9}[.)])(\s*)/;

export function parseVisualizationRefBlock(raw: string): VisualizationRef | null {
  const text = raw.trim();
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;

  const record = parsed;
  if (typeof record.path !== "string") return null;
  const path = record.path.trim();
  if (!isAbsoluteFilePath(path)) return null;

  const ref: VisualizationRef = { path };

  if (record.title !== undefined) {
    if (typeof record.title !== "string") return null;
    const title = record.title.trim();
    if (title.length > VISUALIZATION_MAX_TITLE_LENGTH) return null;
    if (title) ref.title = title;
  }

  if (record.mode !== undefined) {
    if (record.mode !== "regular" && record.mode !== "wide") return null;
    ref.mode = record.mode;
  }

  return ref;
}

export function extractVisualizationRefs(markdown: string, startRefIndex = 0): ExtractedVisualizationRef[] {
  const refs: ExtractedVisualizationRef[] = [];
  const lines = splitLines(markdown);
  let refIndex = startRefIndex;
  let listContentIndent: number | null = null;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line) break;
    const text = lineText(markdown, line);
    if (isBlank(text)) {
      index += 1;
      continue;
    }

    const indent = indentWidth(text);
    const content = text.slice(indent);
    if (content.startsWith(">")) {
      index += 1;
      continue;
    }

    const fence = indent <= 3 ? readFenceOpen(content) : null;
    if (fence) {
      const closeIndex = findFenceClose(lines, markdown, index + 1, fence);
      const closeLine = lines[closeIndex];
      const endOffset = closeLine ? closeLine.end : markdown.length;
      const nestedInList = listContentIndent !== null && indent >= listContentIndent;
      if (!nestedInList && isVisualizationFence(fence)) {
        const bodyEnd = closeLine ? Math.max(line.end, closeLine.start - 1) : markdown.length;
        const body = markdown.slice(line.end + 1, bodyEnd);
        const ref = parseVisualizationRefBlock(body);
        if (ref) {
          refs.push({
            ...ref,
            refIndex,
            startOffset: line.start,
            endOffset,
            raw: markdown.slice(line.start, endOffset),
          });
          refIndex += 1;
        }
      }
      if (closeIndex === lines.length) break;
      index = closeIndex + 1;
      continue;
    }

    const marker = indent <= 3 ? readListMarker(content) : null;
    if (marker !== null) {
      listContentIndent = indent + marker;
      index += 1;
      continue;
    }
    if (listContentIndent !== null && indent < listContentIndent) listContentIndent = null;
    index += 1;
  }

  return refs;
}

export function extractVisualizationRefsFromBlocks(blocks: readonly string[]): ExtractedVisualizationRef[] {
  const refs: ExtractedVisualizationRef[] = [];
  for (const block of blocks) {
    for (const ref of extractVisualizationRefs(block, refs.length)) refs.push(ref);
  }
  return refs;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbsoluteFilePath(value: string): boolean {
  if (!value || value.includes("\u0000")) return false;
  if (value.startsWith("/")) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return value.startsWith("\\\\");
}

function splitLines(source: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  while (start <= source.length) {
    const newline = source.indexOf("\n", start);
    const end = newline === -1 ? source.length : newline;
    spans.push({ start, end });
    if (newline === -1) break;
    start = newline + 1;
  }
  return spans;
}

function lineText(source: string, span: LineSpan): string {
  const text = source.slice(span.start, span.end);
  return text.endsWith("\r") ? text.slice(0, -1) : text;
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

function indentWidth(text: string): number {
  let width = 0;
  while (text[width] === " ") width += 1;
  return width;
}

function readFenceOpen(content: string): FenceOpen | null {
  const marker = content[0];
  if (marker !== "`" && marker !== "~") return null;
  let length = 0;
  while (content[length] === marker) length += 1;
  if (length < 3) return null;
  const info = content.slice(length).trim();
  if (marker === "`" && info.includes("`")) return null;
  return { marker, length, info };
}

function readFenceClose(content: string, fence: FenceOpen): boolean {
  const indent = indentWidth(content);
  if (indent > 3) return false;
  const body = content.slice(indent);
  let length = 0;
  while (body[length] === fence.marker) length += 1;
  if (length < fence.length) return false;
  return body.slice(length).trim() === "";
}

function findFenceClose(lines: LineSpan[], markdown: string, from: number, fence: FenceOpen): number {
  for (let index = from; index < lines.length; index += 1) {
    const line = lines[index];
    if (line && readFenceClose(lineText(markdown, line), fence)) return index;
  }
  return lines.length;
}

function isVisualizationFence(fence: FenceOpen): boolean {
  if (!fence.info) return false;
  const [language = "", ...meta] = fence.info.split(/\s+/);
  if (language.toLowerCase() !== VISUALIZATION_FENCE_LANGUAGE) return false;
  return !meta.some((word) => word.toLowerCase() === "literal");
}

function readListMarker(content: string): number | null {
  if (THEMATIC_BREAK.test(content)) return null;
  const match = LIST_ITEM.exec(content);
  if (!match) return null;
  const [, marker = "", spacing = ""] = match;
  if (content.slice(marker.length + spacing.length) === "" && spacing.length === 0) return marker.length + 1;
  return marker.length + (spacing.length > 4 ? 1 : Math.max(spacing.length, 1));
}
