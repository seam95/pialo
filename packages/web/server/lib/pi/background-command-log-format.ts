import type { BackgroundCommandLogIssue, WireBackgroundCommand } from '@pialo/contracts';

export interface LogLineEntry {
  lineNumber: number;
  text: string;
  bytes: number;
}

export function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

export function sliceUtf8Prefix(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return '';
  if (byteLength(text) <= maxBytes) return text;
  let bytes = 0;
  let index = 0;
  while (index < text.length) {
    const code = text.codePointAt(index);
    if (code === undefined) break;
    const width = code > 0xffff ? 2 : 1;
    const utf8Width = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    if (bytes + utf8Width > maxBytes) break;
    bytes += utf8Width;
    index += width;
  }
  return text.slice(0, index);
}

export function sliceUtf8Suffix(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return '';
  if (byteLength(text) <= maxBytes) return text;
  let bytes = 0;
  let index = text.length;
  while (index > 0) {
    let start = index - 1;
    const codeUnit = text.charCodeAt(start);
    if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff && start > 0) {
      const prev = text.charCodeAt(start - 1);
      if (prev >= 0xd800 && prev <= 0xdbff) start -= 1;
    }
    const code = text.codePointAt(start);
    if (code === undefined) break;
    const utf8Width = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    if (bytes + utf8Width > maxBytes) break;
    bytes += utf8Width;
    index = start;
  }
  return text.slice(index);
}

export function selectTailEntries(entries: readonly LogLineEntry[], maxLines: number, maxBytes: number): LogLineEntry[] {
  if (entries.length === 0 || maxLines <= 0 || maxBytes <= 0) return [];
  const selected: LogLineEntry[] = [];
  let usedBytes = 0;
  for (let index = entries.length - 1; index >= 0 && selected.length < maxLines; index -= 1) {
    const entry = entries[index];
    if (!entry) break;
    const cost = entry.bytes + (selected.length > 0 ? 1 : 0);
    if (usedBytes + cost > maxBytes) {
      if (selected.length === 0) {
        const clipped = sliceUtf8Suffix(entry.text, maxBytes);
        selected.push({ lineNumber: entry.lineNumber, text: clipped, bytes: byteLength(clipped) });
      }
      break;
    }
    selected.push(entry);
    usedBytes += cost;
  }
  selected.reverse();
  return selected;
}

export function selectHeadEntries(entries: readonly LogLineEntry[], maxLines: number, maxBytes: number): LogLineEntry[] {
  if (entries.length === 0 || maxLines <= 0 || maxBytes <= 0) return [];
  const selected: LogLineEntry[] = [];
  let usedBytes = 0;
  for (let index = 0; index < entries.length && selected.length < maxLines; index += 1) {
    const entry = entries[index];
    if (!entry) break;
    const cost = entry.bytes + (selected.length > 0 ? 1 : 0);
    if (usedBytes + cost > maxBytes) {
      if (selected.length === 0) {
        const clipped = sliceUtf8Prefix(entry.text, maxBytes);
        selected.push({ lineNumber: entry.lineNumber, text: clipped, bytes: byteLength(clipped) });
      }
      break;
    }
    selected.push(entry);
    usedBytes += cost;
  }
  return selected;
}

export function mergeLineEntries(head: readonly LogLineEntry[], tail: readonly LogLineEntry[]): LogLineEntry[] {
  const byLine = new Map<number, LogLineEntry>();
  for (const entry of head) byLine.set(entry.lineNumber, entry);
  for (const entry of tail) byLine.set(entry.lineNumber, entry);
  return [...byLine.values()].sort((left, right) => left.lineNumber - right.lineNumber);
}

export function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

function missingRangeClause(retainedEndLine: number | undefined, tailStartLine: number, verb: string): string {
  const savedEnd = retainedEndLine ?? 0;
  const start = savedEnd + 1;
  const end = tailStartLine - 1;
  if (end >= start) {
    return `lines between ${formatNumber(start)} and ${formatNumber(end)} ${verb}`;
  }
  return `output after line ${formatNumber(savedEnd)} was not saved to disk`;
}

export function describeIssue(
  issue: BackgroundCommandLogIssue | undefined,
  retainedEndLine: number | undefined,
  tailStartLine: number,
  totalLines: number,
): string | undefined {
  switch (issue) {
    case 'memory_limit':
      return `Full log unavailable: output exceeded the 64 KiB in-memory buffer. Retained lines start at ${formatNumber(tailStartLine)} of ${formatNumber(totalLines)}. Do not assume earlier output had no errors or re-run the command solely to recover logs.`;
    case 'command_limit':
      return `Disk log reached the 64 MiB per-command limit at line ${formatNumber(retainedEndLine ?? 0)}; ${missingRangeClause(retainedEndLine, tailStartLine, 'were not saved')}. Do not assume missing output had no errors or re-run the command solely to recover logs.`;
    case 'session_limit':
      return `Disk log reached the 256 MiB per-session limit at line ${formatNumber(retainedEndLine ?? 0)}; ${missingRangeClause(retainedEndLine, tailStartLine, 'were not saved')}. Do not assume missing output had no errors or re-run the command solely to recover logs.`;
    case 'write_failed':
      return `Disk log stopped at line ${formatNumber(retainedEndLine ?? 0)} because writing the temporary log file failed; ${missingRangeClause(retainedEndLine, tailStartLine, 'may be missing')}. Do not assume missing output had no errors or re-run the command solely to recover logs.`;
    case 'expired':
      return 'Temporary log file expired after 24 hours; only the retained head and tail remain in memory. Do not assume missing output had no errors or re-run the command solely to recover logs.';
    case 'pipe_timeout':
      return 'Output collection timed out while draining pipes; trailing bytes may be missing.';
    default:
      return undefined;
  }
}

export function statusHeader(command: WireBackgroundCommand, totalLines: number, totalBytes: number): string {
  const counts = `${formatNumber(totalLines)} ${totalLines === 1 ? 'line' : 'lines'}, ${formatNumber(totalBytes)} ${totalBytes === 1 ? 'byte' : 'bytes'}`;
  switch (command.status) {
    case 'running':
      return totalLines === 0
        ? `Background command ${command.id} is running (no output yet).`
        : `Background command ${command.id} is running. ${counts}.`;
    case 'stopped':
      return totalLines === 0
        ? `Background command ${command.id} stopped (no output).`
        : `Background command ${command.id} stopped. ${counts}.`;
    case 'exited': {
      const code = command.exitCode === undefined ? '' : ` with exit code ${command.exitCode}`;
      return totalLines === 0
        ? `Background command ${command.id} exited${code} (no output).`
        : `Background command ${command.id} exited${code}. ${counts}.`;
    }
    case 'failed': {
      const code = command.exitCode === undefined ? '' : ` with exit code ${command.exitCode}`;
      return totalLines === 0
        ? `Background command ${command.id} failed${code} (no output).`
        : `Background command ${command.id} failed${code}. ${counts}.`;
    }
  }
}
