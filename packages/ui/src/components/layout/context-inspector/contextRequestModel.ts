import { z } from 'zod';
import type {
  ContextRequestItem,
  ContextRequestItemCategory,
  SessionContextRequestSnapshot,
  WireJson,
} from '@pialo/contracts';

export type RequestItemFilter = 'all' | ContextRequestItemCategory;

export type RequestItemSort = 'order' | 'size';

type RequestItemFilterOptions = {
  filter: RequestItemFilter;
  diffOnly: boolean;
  sort: RequestItemSort;
  query?: string;
};

export type RequestInspectTarget = {
  entryId?: string;
  stepId?: string;
  toolCallId?: string;
  toolName?: string;
  category?: ContextRequestItemCategory;
  latestCacheMiss?: boolean;
};

type RequestItemPreview = {
  primary: string;
  secondary?: string;
  result?: string;
};

const PREFIX_KINDS: ReadonlySet<ContextRequestItem['kind']> = new Set([
  'system_prompt',
  'prompt_sections',
  'instruction_files',
  'tool_definitions',
]);

export function isRequestPrefixItem(item: ContextRequestItem): boolean {
  return item.id.startsWith('prefix:') || PREFIX_KINDS.has(item.kind);
}

const TOOL_ARG_PREVIEW_KEYS = [
  'command',
  'path',
  'filePath',
  'file',
  'pattern',
  'query',
  'url',
  'name',
  'title',
  'task',
] as const;

const PREVIEW_CHAR_LIMIT = 96;
const jsonRecordSchema = z.record(z.string(), z.json());
const nonEmptyStringSchema = z.string().trim().min(1);

const firstLineOf = (text: string | undefined): string | undefined => {
  if (!text) return undefined;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line.length > 0) {
      return line.length > PREVIEW_CHAR_LIMIT ? `${line.slice(0, PREVIEW_CHAR_LIMIT - 1)}…` : line;
    }
  }
  return undefined;
};

const toolArgsSummary = (args: WireJson | undefined): string | undefined => {
  const parsed = jsonRecordSchema.safeParse(args);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  for (const key of TOOL_ARG_PREVIEW_KEYS) {
    const candidate = nonEmptyStringSchema.safeParse(record[key]);
    if (candidate.success) return firstLineOf(candidate.data);
  }
  for (const value of Object.values(record)) {
    const candidate = nonEmptyStringSchema.safeParse(value);
    if (candidate.success) return firstLineOf(candidate.data);
  }
  return undefined;
};

export function summarizeRequestItemPreview(item: ContextRequestItem): RequestItemPreview {
  if (item.category === 'tool_result') {
    const preview: RequestItemPreview = { primary: item.toolName || item.title || item.kind };
    const secondary = toolArgsSummary(item.toolArgs);
    const result = firstLineOf(item.toolResult);
    if (secondary !== undefined) preview.secondary = secondary;
    if (result !== undefined) preview.result = result;
    return preview;
  }
  if (item.category === 'tool_def') {
    const preview: RequestItemPreview = { primary: item.title || item.toolName || item.kind };
    const secondary = firstLineOf(item.content);
    if (secondary !== undefined) preview.secondary = secondary;
    return preview;
  }
  if (item.category === 'assistant') {
    const preview: RequestItemPreview = { primary: item.title || item.kind };
    const secondary = firstLineOf(item.content) ?? firstLineOf(item.thinking);
    if (secondary !== undefined) preview.secondary = secondary;
    return preview;
  }
  const primary = item.title || item.kind;
  const preview: RequestItemPreview = { primary };
  const line = firstLineOf(item.content);
  const normalizedPrimary = primary.endsWith('…') ? primary.slice(0, -1) : primary;
  if (
    line !== undefined
    && line !== primary
    && !line.startsWith(normalizedPrimary)
    && !primary.startsWith(line)
  ) {
    preview.secondary = line;
  }
  return preview;
}

const matchesRequestQuery = (item: ContextRequestItem, query: string): boolean => {
  if (item.title.toLowerCase().includes(query)) return true;
  if (item.kind.toLowerCase().includes(query)) return true;
  if (item.toolName !== undefined && item.toolName.toLowerCase().includes(query)) return true;
  if (item.content !== undefined && item.content.toLowerCase().includes(query)) return true;
  if (item.thinking !== undefined && item.thinking.toLowerCase().includes(query)) return true;
  if (item.toolResult !== undefined && item.toolResult.toLowerCase().includes(query)) return true;
  if (item.toolArgs !== undefined) {
    const serialized = JSON.stringify(item.toolArgs);
    if (serialized !== undefined && serialized.toLowerCase().includes(query)) return true;
  }
  return false;
};

export function filterAndSortRequestItems(
  items: readonly ContextRequestItem[],
  options: RequestItemFilterOptions,
): ContextRequestItem[] {
  const normalizedQuery = options.query?.trim().toLowerCase() ?? '';
  const filtered = items.filter((item) => {
    if (options.filter !== 'all' && item.category !== options.filter) return false;
    if (options.diffOnly && !item.isNew) return false;
    if (normalizedQuery.length > 0 && !matchesRequestQuery(item, normalizedQuery)) return false;
    return true;
  });
  if (options.sort === 'size') {
    return [...filtered].sort((left, right) => right.tokens - left.tokens || left.id.localeCompare(right.id));
  }
  return filtered;
}

export function resolveRequestTargetFocus(
  snapshot: SessionContextRequestSnapshot,
  target: RequestInspectTarget | null,
): string | null {
  if (target === null) return null;
  if (target.toolCallId !== undefined) {
    const match = snapshot.items.find((item) => item.toolCallId === target.toolCallId);
    if (match !== undefined) return match.id;
  }
  if (target.entryId !== undefined) {
    const match = snapshot.items.find((item) => item.entryId === target.entryId);
    if (match !== undefined) return match.id;
  }
  if (target.toolName !== undefined) {
    for (let index = snapshot.items.length - 1; index >= 0; index -= 1) {
      const item = snapshot.items[index];
      if (item?.category === 'tool_result' && item.toolName === target.toolName) return item.id;
    }
  }
  if (target.latestCacheMiss === true) {
    for (let index = snapshot.steps.length - 1; index >= 0; index -= 1) {
      const step = snapshot.steps[index];
      if (step?.flag !== 'cache_miss') continue;
      const match = snapshot.items.find((item) => item.entryId === step.id);
      if (match !== undefined) return match.id;
    }
  }
  return null;
}
