import type {
  BackgroundCommandLogIssue,
  BackgroundCommandOutputOptions,
  BackgroundCommandOutputPage,
  WireBackgroundCommand,
} from '@pialo/contracts';

import {
  byteLength,
  describeIssue,
  formatNumber,
  mergeLineEntries,
  selectHeadEntries,
  selectTailEntries,
  sliceUtf8Prefix,
  statusHeader,
  type LogLineEntry,
} from './background-command-log-format.js';

export type { LogLineEntry };

export const LEGACY_TAIL_BYTES = 4_096;
export const LEGACY_TAIL_LINES = 40;
export const MODEL_PREVIEW_BYTES = 16_384;
export const MODEL_PREVIEW_LINES = 200;
export const MODEL_HEAD_BYTES = 4_096;
export const MODEL_HEAD_LINES = 40;
export const MODEL_TAIL_BYTES = 12_288;
export const MODEL_TAIL_LINES = 160;
export const DIALOG_MAX_BYTES = 65_536;
export const DIALOG_MAX_LINES = 2_000;
export const HEAD_BUFFER_BYTES = 8_192;
export const HEAD_BUFFER_LINES = 40;
export const TAIL_BUFFER_BYTES = 65_536;
export const MAX_LINE_BYTES = 65_536;
const MAX_ESCAPE_SEQUENCE_LENGTH = 256;

export interface LogLineSliceRequest {
  fromLine?: number;
  beforeLine?: number;
  limit: number;
  maxBytes: number;
  allowPartialSingleLine?: boolean;
}

export interface LogLineSliceResult {
  lines: LogLineEntry[];
  truncatedLine?: boolean;
}

export interface BackgroundCommandLogFileState {
  path: string | undefined;
  committedLines: number;
  committedBytes: number;
  issue: BackgroundCommandLogIssue | undefined;
  expired: boolean;
}

export interface BackgroundCommandLogFile {
  write: (data: Buffer, lineCount: number) => void;
  flush: (timeoutMs?: number) => Promise<void>;
  finish: (timeoutMs?: number) => Promise<void>;
  dispose: () => Promise<void>;
  state: () => BackgroundCommandLogFileState;
  readLines: (request: LogLineSliceRequest) => Promise<LogLineSliceResult>;
}

export interface BackgroundCommandLogStorePort {
  openFile: (sessionId: string, commandId: string) => BackgroundCommandLogFile | null;
}

export interface BackgroundCommandLogOptions {
  sessionId: string;
  commandId: string;
  store?: BackgroundCommandLogStorePort | undefined;
  onChanged?: (() => void) | undefined;
}

export interface ModelLogPreview {
  text: string;
  output: string;
  page: BackgroundCommandOutputPage;
  fullLogPath?: string;
}

export interface LinePageReadResult {
  output: string;
  page: BackgroundCommandOutputPage;
}

export class InvalidLogReadParamsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidLogReadParamsError';
  }
}

function isPositiveSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

function isNonNegativeSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

interface EffectiveIssue {
  issue?: BackgroundCommandLogIssue;
  retainedEndLine?: number;
}

export class BackgroundCommandLog {
  private readonly sessionId: string;
  private readonly commandId: string;
  private readonly store: BackgroundCommandLogStorePort | undefined;
  private readonly onChanged: (() => void) | undefined;

  private file: BackgroundCommandLogFile | undefined;
  private fileOpenAttempted = false;
  private headLines: LogLineEntry[] = [];
  private headBytes = 0;
  private headFrozen = false;

  private tailLines: LogLineEntry[] = [];
  private tailOffset = 0;
  private tailBytes = 0;
  private evictedFromTail = false;

  private openLine = '';
  private openLineBytes = 0;
  private pendingCr = false;
  private pendingEscape = '';

  private committedLines = 0;
  private committedBytes = 0;
  private lastLineHasNewline = true;
  private revisionCounter = 0;
  private finished = false;
  private pipeTimedOut = false;

  constructor(options: BackgroundCommandLogOptions) {
    this.sessionId = options.sessionId;
    this.commandId = options.commandId;
    this.store = options.store;
    this.onChanged = options.onChanged;
  }

  revision(): number {
    return this.revisionCounter;
  }

  totalLines(): number {
    return this.committedLines + (this.openLine.length > 0 ? 1 : 0);
  }

  totalBytes(): number {
    return this.committedBytes + this.openLineBytes;
  }

  markPipeTimedOut(): void {
    this.pipeTimedOut = true;
  }

  isLegacyTruncated(): boolean {
    return this.pipeTimedOut || this.totalBytes() > LEGACY_TAIL_BYTES || this.totalLines() > LEGACY_TAIL_LINES;
  }

  private hasActiveTailLine(): boolean {
    return this.openLine.length > 0;
  }

  private currentEntries(): LogLineEntry[] {
    const active = this.tailOffset === 0 ? this.tailLines : this.tailLines.slice(this.tailOffset);
    if (!this.hasActiveTailLine()) return active;
    return [
      ...active,
      {
        lineNumber: this.committedLines + 1,
        text: this.openLine,
        bytes: this.openLineBytes,
      },
    ];
  }

  private tailStartLine(): number {
    const first = this.tailLines[this.tailOffset];
    if (first) return first.lineNumber;
    if (this.hasActiveTailLine()) return this.committedLines + 1;
    return this.totalLines() + 1;
  }

  private activeFileState(): BackgroundCommandLogFileState | undefined {
    return this.file?.state();
  }

  private effectiveIssue(): EffectiveIssue {
    const fileState = this.activeFileState();
    if (fileState?.expired) {
      return { issue: 'expired' };
    }
    if (fileState?.issue) {
      return {
        issue: fileState.issue,
        retainedEndLine: fileState.committedLines,
      };
    }
    if (this.evictedFromTail && !fileState?.path) {
      return { issue: 'memory_limit' };
    }
    if (this.pipeTimedOut) {
      return { issue: 'pipe_timeout' };
    }
    return {};
  }

  private shouldOpenFileForStreaming(): boolean {
    return !this.file && !this.fileOpenAttempted && this.store !== undefined;
  }

  private ensureFile(): BackgroundCommandLogFile | undefined {
    if (this.file) return this.file;
    if (this.fileOpenAttempted || !this.store) return undefined;
    this.fileOpenAttempted = true;
    const opened = this.store.openFile(this.sessionId, this.commandId);
    if (!opened) return undefined;
    this.file = opened;
    const existing = this.tailOffset === 0 ? this.tailLines : this.tailLines.slice(this.tailOffset);
    if (existing.length > 0 && !this.evictedFromTail) {
      const lastIndex = existing.length - 1;
      const payload = existing
        .map((entry, index) => (index === lastIndex && !this.lastLineHasNewline ? entry.text : `${entry.text}\n`))
        .join('');
      opened.write(Buffer.from(payload, 'utf8'), existing.length);
    }
    return opened;
  }

  private compactTail(): void {
    if (this.tailOffset > 1024 && this.tailOffset * 2 >= this.tailLines.length) {
      this.tailLines = this.tailLines.slice(this.tailOffset);
      this.tailOffset = 0;
    }
  }

  private recordHeadLine(entry: LogLineEntry): void {
    if (this.headFrozen) return;
    const cost = entry.bytes + (this.headLines.length > 0 ? 1 : 0);
    if (this.headLines.length < HEAD_BUFFER_LINES && this.headBytes + cost <= HEAD_BUFFER_BYTES) {
      this.headLines.push(entry);
      this.headBytes += cost;
      return;
    }
    if (this.headLines.length === 0) {
      const clipped = sliceUtf8Prefix(entry.text, HEAD_BUFFER_BYTES);
      const clippedBytes = byteLength(clipped);
      this.headLines.push({ lineNumber: entry.lineNumber, text: clipped, bytes: clippedBytes });
      this.headBytes = clippedBytes;
    }
    this.headFrozen = true;
  }

  private evictTailIfNeeded(): void {
    while (this.tailBytes > TAIL_BUFFER_BYTES && this.tailLines.length - this.tailOffset > 1) {
      if (this.shouldOpenFileForStreaming()) {
        this.ensureFile();
      }
      const dropped = this.tailLines[this.tailOffset];
      if (!dropped) break;
      this.tailOffset += 1;
      this.tailBytes -= dropped.bytes + 1;
      if (!this.file) this.evictedFromTail = true;
    }
    this.compactTail();
  }

  private commitLine(text: string, trailingNewline: boolean): void {
    const lineBytes = byteLength(text);
    const totalLineBytes = lineBytes + (trailingNewline ? 1 : 0);
    const lineNumber = this.committedLines + 1;
    const entry: LogLineEntry = { lineNumber, text, bytes: lineBytes };

    this.committedLines = lineNumber;
    this.committedBytes += totalLineBytes;
    this.lastLineHasNewline = trailingNewline;
    this.openLine = '';
    this.openLineBytes = 0;

    if (!this.file && this.tailBytes + totalLineBytes > TAIL_BUFFER_BYTES && this.shouldOpenFileForStreaming()) {
      this.ensureFile();
    }

    this.recordHeadLine(entry);
    this.tailLines.push(entry);
    this.tailBytes += totalLineBytes;
    if (this.file) {
      this.file.write(Buffer.from(trailingNewline ? `${text}\n` : text, 'utf8'), 1);
    }
    this.evictTailIfNeeded();
  }

  private appendTextRun(run: string): void {
    if (run.length === 0) return;
    let remaining = run;
    while (remaining.length > 0) {
      const remainingBytes = byteLength(remaining);
      if (this.openLineBytes + remainingBytes <= MAX_LINE_BYTES) {
        this.openLine += remaining;
        this.openLineBytes += remainingBytes;
        return;
      }
      const room = MAX_LINE_BYTES - this.openLineBytes;
      if (room <= 0) {
        this.commitLine(this.openLine, true);
        continue;
      }
      const chunk = sliceUtf8Prefix(remaining, room);
      if (chunk.length === 0) {
        this.commitLine(this.openLine, true);
        continue;
      }
      this.openLine += chunk;
      this.openLineBytes += byteLength(chunk);
      remaining = remaining.slice(chunk.length);
      this.commitLine(this.openLine, true);
    }
  }

  private appendLiteral(raw: string): void {
    let start = 0;
    for (let index = 0; index < raw.length; index += 1) {
      const char = raw[index];
      if (this.pendingCr) {
        this.pendingCr = false;
        if (char === '\n') {
          this.commitLine(this.openLine, true);
          start = index + 1;
          continue;
        }
        if (char === '\r') {
          this.pendingCr = true;
          start = index + 1;
          continue;
        }
        this.openLine = '';
        this.openLineBytes = 0;
        start = index;
      }
      if (char === '\r') {
        if (index > start) this.appendTextRun(raw.slice(start, index));
        this.pendingCr = true;
        start = index + 1;
      } else if (char === '\n') {
        if (index > start) this.appendTextRun(raw.slice(start, index));
        this.commitLine(this.openLine, true);
        start = index + 1;
      }
    }
    if (start < raw.length) {
      this.appendTextRun(raw.slice(start));
    }
  }

  private flushPendingEscape(): void {
    if (this.pendingEscape.length === 0) return;
    const raw = this.pendingEscape;
    this.pendingEscape = '';
    this.appendLiteral(raw);
  }

  append(text: string): void {
    if (this.finished || text.length === 0) return;
    const beforeBytes = this.totalBytes();
    const beforeLines = this.totalLines();
    const beforeOpen = this.openLine;
    let index = 0;

    while (index < text.length) {
      if (this.pendingEscape.length > 0) {
        const char = text[index] ?? '';
        index += 1;
        this.pendingEscape += char;
        const kind = this.pendingEscape[1];
        if (this.pendingEscape.length === 2) {
          if (kind !== '[' && kind !== ']') {
            const flushed = this.pendingEscape;
            this.pendingEscape = '';
            const rest = flushed.slice(1);
            this.appendTextRun('\x1b');
            if (rest === '\x1b') this.pendingEscape = '\x1b';
            else if (rest === '\r') this.pendingCr = true;
            else if (rest === '\n') this.commitLine(this.openLine, true);
            else this.appendTextRun(rest);
          }
          continue;
        }
        if (kind === '[') {
          const code = char.charCodeAt(0);
          if (code >= 0x40 && code <= 0x7e) {
            this.pendingEscape = '';
          } else if (char === '\n' || char === '\r') {
            this.flushPendingEscape();
          } else if (this.pendingEscape.length >= MAX_ESCAPE_SEQUENCE_LENGTH) {
            this.flushPendingEscape();
          }
          continue;
        }
        if (kind === ']') {
          if (char === '\x07' || this.pendingEscape.endsWith('\x1b\\')) {
            this.pendingEscape = '';
          } else if (this.pendingEscape.length >= MAX_ESCAPE_SEQUENCE_LENGTH) {
            this.flushPendingEscape();
          }
          continue;
        }
        this.flushPendingEscape();
        continue;
      }

      const char = text[index] ?? '';
      if (this.pendingCr) {
        this.pendingCr = false;
        if (char === '\n') {
          index += 1;
          this.commitLine(this.openLine, true);
          continue;
        }
        if (char === '\r') {
          index += 1;
          this.pendingCr = true;
          continue;
        }
        this.openLine = '';
        this.openLineBytes = 0;
        if (char === '\x1b') {
          index += 1;
          this.pendingEscape = '\x1b';
          continue;
        }
      }

      if (char === '\x1b') {
        index += 1;
        this.pendingEscape = '\x1b';
        continue;
      }
      if (char === '\r') {
        index += 1;
        this.pendingCr = true;
        continue;
      }
      if (char === '\n') {
        index += 1;
        this.commitLine(this.openLine, true);
        continue;
      }

      let end = index + 1;
      while (end < text.length) {
        const next = text.charCodeAt(end);
        if (next === 0x1b || next === 0x0d || next === 0x0a) break;
        end += 1;
      }
      this.appendTextRun(text.slice(index, end));
      index = end;
    }

    if (
      this.totalBytes() !== beforeBytes
      || this.totalLines() !== beforeLines
      || this.openLine !== beforeOpen
    ) {
      this.revisionCounter += 1;
      this.onChanged?.();
    }
  }

  needsAsyncFinish(): boolean {
    if (this.file !== undefined) return true;
    if (this.store === undefined) return false;
    return this.totalBytes() > MODEL_PREVIEW_BYTES || this.totalLines() > MODEL_PREVIEW_LINES;
  }

  finishSync(): void {
    if (this.finished) return;
    this.finished = true;
    this.pendingCr = false;
    if (this.pendingEscape.length > 0) {
      const kind = this.pendingEscape[1];
      if (kind !== '[' && kind !== ']') {
        this.flushPendingEscape();
      } else {
        this.pendingEscape = '';
      }
    }
    if (this.openLine.length > 0) {
      this.commitLine(this.openLine, false);
      this.revisionCounter += 1;
    }
    this.onChanged?.();
  }

  async finish(flushTimeoutMs = 1_000): Promise<void> {
    if (this.finished) {
      if (this.file) {
        await this.file.finish(flushTimeoutMs);
      }
      return;
    }
    this.finished = true;
    this.pendingCr = false;
    if (this.pendingEscape.length > 0) {
      const kind = this.pendingEscape[1];
      if (kind !== '[' && kind !== ']') {
        this.flushPendingEscape();
      } else {
        this.pendingEscape = '';
      }
    }
    if (this.openLine.length > 0) {
      this.commitLine(this.openLine, false);
      this.revisionCounter += 1;
    }
    if (this.shouldOpenFileForStreaming() && (this.totalBytes() > MODEL_PREVIEW_BYTES || this.totalLines() > MODEL_PREVIEW_LINES)) {
      this.ensureFile();
    }
    if (this.file) {
      await this.file.finish(flushTimeoutMs);
    }
    this.onChanged?.();
  }

  async ensurePersistedIfTruncated(flushTimeoutMs = 500): Promise<string | undefined> {
    const truncated = this.totalBytes() > MODEL_PREVIEW_BYTES || this.totalLines() > MODEL_PREVIEW_LINES;
    if (truncated && this.shouldOpenFileForStreaming()) {
      this.ensureFile();
    }
    if (!this.file) return undefined;
    await this.file.flush(flushTimeoutMs);
    const state = this.file.state();
    if (!state.path || state.expired || state.committedBytes === 0) return undefined;
    return state.path;
  }

  async dispose(): Promise<void> {
    if (this.file) {
      await this.file.dispose();
    }
  }

  legacyPreview(): string {
    return selectTailEntries(this.currentEntries(), LEGACY_TAIL_LINES, LEGACY_TAIL_BYTES)
      .map((entry) => entry.text)
      .join('\n');
  }

  buildModelPreview(command: WireBackgroundCommand, fullLogPath?: string): ModelLogPreview {
    const entries = this.currentEntries();
    const totalLines = this.totalLines();
    const totalBytes = this.totalBytes();
    const tailStart = this.tailStartLine();
    const { issue, retainedEndLine } = this.effectiveIssue();
    const truncated = totalBytes > MODEL_PREVIEW_BYTES || totalLines > MODEL_PREVIEW_LINES;
    const header = statusHeader(command, totalLines, totalBytes);

    if (totalLines === 0) {
      const page: BackgroundCommandOutputPage = {
        startLine: 0,
        endLine: 0,
        totalLines: 0,
        totalBytes: 0,
        hasMoreBefore: false,
        hasMoreAfter: false,
        truncated: false,
        unchanged: false,
      };
      if (issue) page.issue = issue;
      if (retainedEndLine !== undefined) page.retainedEndLine = retainedEndLine;
      const issueLine = describeIssue(issue, retainedEndLine, tailStart, totalLines);
      return {
        text: issueLine ? `${header}\n${issueLine}` : header,
        output: '',
        page,
      };
    }

    if (!truncated) {
      const output = entries.map((entry) => entry.text).join('\n');
      const startLine = entries[0]?.lineNumber ?? 1;
      const endLine = entries[entries.length - 1]?.lineNumber ?? totalLines;
      const hasMoreBefore = startLine > 1;
      const page: BackgroundCommandOutputPage = {
        startLine,
        endLine,
        totalLines,
        totalBytes,
        hasMoreBefore,
        hasMoreAfter: false,
        truncated: hasMoreBefore,
        unchanged: false,
      };
      if (issue) page.issue = issue;
      if (retainedEndLine !== undefined) page.retainedEndLine = retainedEndLine;
      const lines = [header];
      if (hasMoreBefore) {
        lines.push(`Showing lines ${formatNumber(startLine)}-${formatNumber(endLine)} of ${formatNumber(totalLines)}.`);
      }
      const issueLine = describeIssue(issue, retainedEndLine, tailStart, totalLines);
      if (issueLine) lines.push(issueLine);
      lines.push('', '[command output]', output);
      const result: ModelLogPreview = {
        text: lines.join('\n'),
        output,
        page,
      };
      if (fullLogPath) result.fullLogPath = fullLogPath;
      return result;
    }

    if (command.status === 'running') {
      const tail = selectTailEntries(entries, MODEL_PREVIEW_LINES, MODEL_PREVIEW_BYTES);
      const output = tail.map((entry) => entry.text).join('\n');
      const startLine = tail[0]?.lineNumber ?? totalLines;
      const endLine = tail[tail.length - 1]?.lineNumber ?? totalLines;
      const page: BackgroundCommandOutputPage = {
        startLine,
        endLine,
        totalLines,
        totalBytes,
        hasMoreBefore: startLine > 1,
        hasMoreAfter: false,
        truncated: true,
        unchanged: false,
      };
      if (issue) page.issue = issue;
      if (retainedEndLine !== undefined) page.retainedEndLine = retainedEndLine;
      const lines = [
        header,
        `Showing latest lines ${formatNumber(startLine)}-${formatNumber(endLine)} of ${formatNumber(totalLines)}.`,
      ];
      if (fullLogPath) {
        lines.push(`Full log: ${fullLogPath} (use read with offset/limit or grep to inspect)`);
      }
      const issueLine = describeIssue(issue, retainedEndLine, tailStart, totalLines);
      if (issueLine) lines.push(issueLine);
      lines.push('', '[command output]', output);
      const result: ModelLogPreview = {
        text: lines.join('\n'),
        output,
        page,
      };
      if (fullLogPath) result.fullLogPath = fullLogPath;
      return result;
    }

    const head = selectHeadEntries(this.headLines, MODEL_HEAD_LINES, MODEL_HEAD_BYTES);
    const tail = selectTailEntries(entries, MODEL_TAIL_LINES, MODEL_TAIL_BYTES);
    const headEndLine = head[head.length - 1]?.lineNumber ?? 0;
    const tailFirstLine = tail[0]?.lineNumber ?? totalLines + 1;

    let output: string;
    let rangeSummary: string;
    let startLine: number;
    let endLine: number;

    if (head.length > 0 && tailFirstLine > headEndLine + 1) {
      const omitted = tailFirstLine - headEndLine - 1;
      output = `${head.map((entry) => entry.text).join('\n')}\n... [${formatNumber(omitted)} ${omitted === 1 ? 'line' : 'lines'} omitted] ...\n${tail.map((entry) => entry.text).join('\n')}`;
      rangeSummary = `Showing lines 1-${formatNumber(headEndLine)} and ${formatNumber(tailFirstLine)}-${formatNumber(tail[tail.length - 1]?.lineNumber ?? totalLines)} (${formatNumber(omitted)} ${omitted === 1 ? 'line' : 'lines'} omitted).`;
      startLine = tailFirstLine;
      endLine = tail[tail.length - 1]?.lineNumber ?? totalLines;
    } else {
      const merged = mergeLineEntries(head, tail);
      output = merged.map((entry) => entry.text).join('\n');
      startLine = merged[0]?.lineNumber ?? 1;
      endLine = merged[merged.length - 1]?.lineNumber ?? totalLines;
      const omitted = startLine > 1 ? ` (${formatNumber(startLine - 1)} earlier ${startLine - 1 === 1 ? 'line' : 'lines'} omitted)` : '';
      rangeSummary = `Showing lines ${formatNumber(startLine)}-${formatNumber(endLine)} of ${formatNumber(totalLines)}${omitted}.`;
    }

    const page: BackgroundCommandOutputPage = {
      startLine,
      endLine,
      totalLines,
      totalBytes,
      hasMoreBefore: startLine > 1 || (head.length > 0 && tailFirstLine > headEndLine + 1),
      hasMoreAfter: false,
      truncated: true,
      unchanged: false,
    };
    if (issue) page.issue = issue;
    if (retainedEndLine !== undefined) page.retainedEndLine = retainedEndLine;

    const lines = [header, rangeSummary];
    if (fullLogPath) {
      lines.push(`Full log: ${fullLogPath} (use read with offset/limit or grep to inspect)`);
    }
    const issueLine = describeIssue(issue, retainedEndLine, tailStart, totalLines);
    if (issueLine) lines.push(issueLine);
    lines.push('', '[command output]', output);
    const result: ModelLogPreview = {
      text: lines.join('\n'),
      output,
      page,
    };
    if (fullLogPath) result.fullLogPath = fullLogPath;
    return result;
  }

  async readLines(options?: BackgroundCommandOutputOptions): Promise<LinePageReadResult> {
    const hasPaginationOption = options !== undefined && (
      options.beforeLine !== undefined
      || options.fromLine !== undefined
      || options.limit !== undefined
      || options.maxBytes !== undefined
      || options.ifTotalBytesChanged !== undefined
    );

    if (options?.beforeLine !== undefined && options.fromLine !== undefined) {
      throw new InvalidLogReadParamsError('beforeLine and fromLine cannot be used together.');
    }
    if (options?.beforeLine !== undefined && !isPositiveSafeInt(options.beforeLine)) {
      throw new InvalidLogReadParamsError('beforeLine must be a positive safe integer.');
    }
    if (options?.fromLine !== undefined && !isPositiveSafeInt(options.fromLine)) {
      throw new InvalidLogReadParamsError('fromLine must be a positive safe integer.');
    }
    if (options?.limit !== undefined && (!isPositiveSafeInt(options.limit) || options.limit > DIALOG_MAX_LINES)) {
      throw new InvalidLogReadParamsError(`limit must be an integer between 1 and ${DIALOG_MAX_LINES}.`);
    }
    if (options?.maxBytes !== undefined && (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 256 || options.maxBytes > DIALOG_MAX_BYTES)) {
      throw new InvalidLogReadParamsError(`maxBytes must be an integer between 256 and ${DIALOG_MAX_BYTES}.`);
    }
    if (options?.ifTotalBytesChanged !== undefined && !isNonNegativeSafeInt(options.ifTotalBytesChanged)) {
      throw new InvalidLogReadParamsError('ifTotalBytesChanged must be a non-negative safe integer.');
    }

    const totalLines = this.totalLines();
    const totalBytes = this.totalBytes();
    const fileState = this.activeFileState();
    const limit = options?.limit ?? (hasPaginationOption ? MODEL_PREVIEW_LINES : LEGACY_TAIL_LINES);
    const maxBytes = options?.maxBytes ?? (hasPaginationOption ? MODEL_PREVIEW_BYTES : LEGACY_TAIL_BYTES);

    const finishPage = (
      entries: LogLineEntry[],
      startLine: number,
      endLine: number,
      truncated: boolean,
      unchanged: boolean,
    ): LinePageReadResult => {
      const currentFileState = this.activeFileState();
      const currentIssue = this.effectiveIssue();
      const hasFilePrefix = currentFileState !== undefined && !currentFileState.expired && currentFileState.committedLines > 0;
      const minRetainedLine = hasFilePrefix ? 1 : this.tailStartLine();
      const page: BackgroundCommandOutputPage = {
        startLine,
        endLine,
        totalLines,
        totalBytes,
        hasMoreBefore: totalLines > 0 && startLine > minRetainedLine,
        hasMoreAfter: totalLines > 0 && endLine < totalLines,
        truncated,
        unchanged,
      };
      if (currentIssue.issue) page.issue = currentIssue.issue;
      if (currentIssue.retainedEndLine !== undefined) page.retainedEndLine = currentIssue.retainedEndLine;
      return {
        output: unchanged ? '' : entries.map((entry) => entry.text).join('\n'),
        page,
      };
    };

    if (
      options?.ifTotalBytesChanged !== undefined
      && options.ifTotalBytesChanged === totalBytes
      && (this.finished || this.openLine.length === 0)
    ) {
      return finishPage([], totalLines === 0 ? 0 : totalLines + 1, totalLines, this.isLegacyTruncated(), true);
    }

    if (totalLines === 0) {
      return finishPage([], 0, 0, this.pipeTimedOut, false);
    }

    if (options?.fromLine !== undefined && options.fromLine > totalLines + 1) {
      throw new InvalidLogReadParamsError(`fromLine ${options.fromLine} is beyond the end of log (${totalLines} lines).`);
    }

    if (options?.beforeLine === 1 || options?.fromLine === totalLines + 1) {
      const boundary = options.beforeLine ?? options.fromLine ?? 1;
      return finishPage([], boundary, boundary - 1, this.totalLines() > 0, false);
    }

    const memoryEntries = this.currentEntries();
    const memoryStartLine = memoryEntries[0]?.lineNumber ?? totalLines + 1;
    const hasReadableFile = this.file !== undefined && fileState !== undefined && !fileState.expired && fileState.committedLines > 0;
    const fileLines = hasReadableFile ? fileState.committedLines : 0;

    if (options?.fromLine !== undefined) {
      let targetStart = options.fromLine;
      if (hasReadableFile && targetStart > fileLines && targetStart < memoryStartLine) {
        targetStart = memoryStartLine;
      } else if (!hasReadableFile && targetStart < memoryStartLine) {
        targetStart = memoryStartLine;
      }

      if (targetStart >= memoryStartLine) {
        const startIndex = memoryEntries.findIndex((entry) => entry.lineNumber >= targetStart);
        const sliced = selectHeadEntries(startIndex === -1 ? [] : memoryEntries.slice(startIndex), limit, maxBytes);
        const first = sliced[0]?.lineNumber ?? targetStart;
        const last = sliced[sliced.length - 1]?.lineNumber ?? first - 1;
        return finishPage(sliced, first, last, first > 1 || last < totalLines, false);
      }

      if (this.file && hasReadableFile) {
        const fromFile = await this.file.readLines({ fromLine: targetStart, limit, maxBytes });
        const collected = [...fromFile.lines];
        const lastFileLine = collected[collected.length - 1]?.lineNumber ?? targetStart - 1;
        if (collected.length < limit && lastFileLine >= fileLines && fileLines + 1 >= memoryStartLine) {
          let usedBytes = collected.reduce((sum, entry, index) => sum + entry.bytes + (index > 0 ? 1 : 0), 0);
          for (const entry of memoryEntries) {
            if (entry.lineNumber <= lastFileLine || collected.length >= limit) continue;
            const cost = entry.bytes + (collected.length > 0 ? 1 : 0);
            if (usedBytes + cost > maxBytes) break;
            collected.push(entry);
            usedBytes += cost;
          }
        }
        const first = collected[0]?.lineNumber ?? targetStart;
        const last = collected[collected.length - 1]?.lineNumber ?? first - 1;
        return finishPage(collected, first, last, first > 1 || last < totalLines || Boolean(fromFile.truncatedLine), false);
      }
    }

    if (options?.beforeLine !== undefined) {
      let targetEnd = Math.min(options.beforeLine - 1, totalLines);
      if (hasReadableFile && targetEnd > fileLines && targetEnd < memoryStartLine) {
        targetEnd = fileLines;
      }

      if (targetEnd >= memoryStartLine) {
        const eligible = memoryEntries.filter((entry) => entry.lineNumber <= targetEnd);
        const fromMemory = selectTailEntries(eligible, limit, maxBytes);
        let collected = fromMemory;
        const earliestMem = fromMemory[0]?.lineNumber ?? targetEnd + 1;
        const usedBytes = fromMemory.reduce((sum, entry, index) => sum + entry.bytes + (index > 0 ? 1 : 0), 0);
        if (
          this.file
          && hasReadableFile
          && earliestMem === memoryStartLine
          && memoryStartLine > 1
          && memoryStartLine <= fileLines + 1
          && fromMemory.length < limit
          && usedBytes < maxBytes
        ) {
          const remainingLines = limit - fromMemory.length;
          const remainingBytes = maxBytes - usedBytes - (fromMemory.length > 0 ? 1 : 0);
          if (remainingBytes > 0) {
            const prefix = await this.file.readLines({
              beforeLine: memoryStartLine,
              limit: remainingLines,
              maxBytes: remainingBytes,
              allowPartialSingleLine: false,
            });
            collected = [...prefix.lines, ...fromMemory];
          }
        }
        const first = collected[0]?.lineNumber ?? targetEnd + 1;
        const last = collected[collected.length - 1]?.lineNumber ?? targetEnd;
        const lineClipped = fromMemory.length === 1 && (fromMemory[0]?.bytes ?? 0) === maxBytes && eligible.some((entry) => entry.lineNumber === fromMemory[0]?.lineNumber && entry.bytes > maxBytes);
        return finishPage(collected, first, last, first > 1 || last < totalLines || lineClipped, false);
      }

      if (this.file && hasReadableFile && targetEnd >= 1) {
        const fromFile = await this.file.readLines({ beforeLine: targetEnd + 1, limit, maxBytes });
        const first = fromFile.lines[0]?.lineNumber ?? 1;
        const last = fromFile.lines[fromFile.lines.length - 1]?.lineNumber ?? 0;
        return finishPage(fromFile.lines, first, last, first > 1 || last < totalLines || Boolean(fromFile.truncatedLine), false);
      }

      return finishPage([], targetEnd + 1, targetEnd, totalLines > 0, false);
    }

    const tail = selectTailEntries(memoryEntries, limit, maxBytes);
    let collected = tail;
    const earliestTail = tail[0]?.lineNumber ?? totalLines + 1;
    const usedTailBytes = tail.reduce((sum, entry, index) => sum + entry.bytes + (index > 0 ? 1 : 0), 0);
    if (
      this.file
      && hasReadableFile
      && earliestTail === memoryStartLine
      && memoryStartLine > 1
      && memoryStartLine <= fileLines + 1
      && tail.length < limit
      && usedTailBytes < maxBytes
    ) {
      const remainingLines = limit - tail.length;
      const remainingBytes = maxBytes - usedTailBytes - (tail.length > 0 ? 1 : 0);
      if (remainingBytes > 0) {
        const prefix = await this.file.readLines({
          beforeLine: memoryStartLine,
          limit: remainingLines,
          maxBytes: remainingBytes,
          allowPartialSingleLine: false,
        });
        collected = [...prefix.lines, ...tail];
      }
    }
    const first = collected[0]?.lineNumber ?? totalLines;
    const last = collected[collected.length - 1]?.lineNumber ?? totalLines;
    const tailLineClipped = tail.length === 1 && (tail[0]?.bytes ?? 0) === maxBytes && memoryEntries.some((entry) => entry.lineNumber === tail[0]?.lineNumber && entry.bytes > maxBytes);
    return finishPage(collected, first, last, first > 1 || last < totalLines || this.pipeTimedOut || tailLineClipped, false);
  }
}
