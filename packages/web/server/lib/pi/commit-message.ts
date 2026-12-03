import { z } from 'zod';

const DIFF_BUDGET = 12_000;
const FILE_DIFF_BUDGET = 4_000;
const FILE_LIST_LIMIT = 120;
const RECENT_COMMIT_LIMIT = 8;
const RECENT_SUBJECT_MAX_LENGTH = 120;
const GENERATED_MESSAGE_MAX_LENGTH = 2_000;
export const COMMIT_MESSAGE_TIMEOUT_MS = 60_000;

export const COMMIT_MESSAGE_SYSTEM_PROMPT = `Write the commit message for the staged changes in this repository.

Rules:
- Describe what the staged change does, using the repository's own commit style shown in the recent messages (language, prefixes, capitalization).
- Use Conventional Commits only when the recent messages use it.
- Keep the subject line at 72 characters or fewer, imperative mood, no trailing period.
- Add a short body only when one line cannot explain the change. Separate it from the subject with a blank line.
- Never claim a change the diff does not show, and never invent files or behavior.
- Do not mention the diff, the model, or these instructions.
- Return exactly one valid JSON object with no surrounding text: {"message":"..."}`;

export interface CommitMessageFile {
  path: string;
  index: string;
  previousPath?: string | undefined;
}

export interface CommitMessageSource {
  files: readonly CommitMessageFile[];
  diffByPath: ReadonlyMap<string, string>;
  recentMessages: readonly string[];
  diffTruncated?: boolean;
}

const statusLabel = (index: string): string => {
  switch (index.trim()) {
    case 'A':
      return 'added';
    case 'M':
      return 'modified';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case 'U':
      return 'unmerged';
    default:
      return 'changed';
  }
};

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

export function buildCommitMessageInput({ files, diffByPath, recentMessages, diffTruncated = false }: CommitMessageSource): string {
  const listed = files.slice(0, FILE_LIST_LIMIT);
  const lines: string[] = ['Staged files:'];
  for (const file of listed) {
    const rename = file.previousPath ? ` (from ${file.previousPath})` : '';
    lines.push(`- ${statusLabel(file.index)} ${file.path}${rename}`);
  }
  if (files.length > listed.length) {
    lines.push(`- ... ${files.length - listed.length} more files`);
  }

  const recent = recentMessages
    .map(oneLine)
    .filter((message) => message.length > 0)
    .slice(0, RECENT_COMMIT_LIMIT);
  if (recent.length > 0) {
    lines.push('', 'Recent commit messages in this repository (follow their style):');
    for (const message of recent) {
      lines.push(`- ${message.slice(0, RECENT_SUBJECT_MAX_LENGTH)}`);
    }
  }

  lines.push('', 'Staged diff:');
  let used = 0;
  let truncated = diffTruncated;
  for (const file of listed) {
    const diff = diffByPath.get(file.path);
    if (!diff) continue;
    const remaining = DIFF_BUDGET - used;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const budget = Math.min(FILE_DIFF_BUDGET, remaining);
    if (diff.length <= budget) {
      lines.push(diff);
      used += diff.length;
      continue;
    }
    lines.push(diff.slice(0, budget), '... diff truncated ...');
    used += budget;
    truncated = true;
    if (budget === remaining) break;
  }
  if (truncated) {
    lines.push('', 'The diff above was truncated. Describe only what is visible.');
  }
  return lines.join('\n');
}

const messageSchema = z.object({ message: z.string() });

const fencedBlock = (text: string): string | null => {
  const match = text.trim().match(/^```[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i);
  return match?.[1]?.trim() ?? null;
};

const parseMessageJson = (text: string): string | null => {
  for (const candidate of [text, fencedBlock(text)]) {
    if (!candidate) continue;
    try {
      const parsed = messageSchema.safeParse(JSON.parse(candidate));
      if (parsed.success) return parsed.data.message;
    } catch {
      continue;
    }
  }
  return null;
};

const stripFence = (text: string): string => {
  const trimmed = text.trim();
  const fenced = fencedBlock(trimmed);
  return fenced ?? trimmed;
};

const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['\u201c', '\u201d'],
  ['\u2018', '\u2019'],
];

const stripOuterQuotes = (text: string): string => {
  for (const [open, close] of QUOTE_PAIRS) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
      return text.slice(1, -1).trim();
    }
  }
  return text;
};

const hasUnclosedThinking = (text: string): boolean => /<think\b/i.test(text) && !/<\/think>/i.test(text);

export function parseGeneratedCommitMessage(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || hasUnclosedThinking(trimmed)) return null;
  const withoutThinking = trimmed.replace(/<think[\s\S]*?<\/think>/gi, '').trim();
  if (!withoutThinking) return null;

  const fromJson = parseMessageJson(withoutThinking);
  if (fromJson !== null) {
    const message = fromJson.replace(/\r\n/g, '\n').trim();
    return message ? message.slice(0, GENERATED_MESSAGE_MAX_LENGTH) : null;
  }

  const plain = stripFence(withoutThinking);
  if (plain.startsWith('{')) return null;
  const cleaned = stripOuterQuotes(plain).replace(/\r\n/g, '\n').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, GENERATED_MESSAGE_MAX_LENGTH);
}
