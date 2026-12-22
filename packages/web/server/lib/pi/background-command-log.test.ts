import { describe, expect, test } from 'vitest';
import type { WireBackgroundCommand } from '@pialo/contracts';

import {
  BackgroundCommandLog,
  InvalidLogReadParamsError,
  MAX_LINE_BYTES,
  TAIL_BUFFER_BYTES,
} from './background-command-log.js';
import { describeIssue } from './background-command-log-format.js';

const commandOf = (status: WireBackgroundCommand['status'], exitCode?: number): WireBackgroundCommand => {
  const command: WireBackgroundCommand = {
    id: 'bg-11111111-1111-4111-8111-111111111111',
    command: 'fixture',
    status,
    startedAt: 1,
    truncated: false,
  };
  if (exitCode !== undefined) command.exitCode = exitCode;
  return command;
};

describe('BackgroundCommandLog', () => {
  test('counts empty string, trailing newlines, blank lines, and CRLF split across chunks accurately', async () => {
    const empty = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-1' });
    await empty.finish();
    expect(empty.totalLines()).toBe(0);
    expect(empty.totalBytes()).toBe(0);
    expect(empty.legacyPreview()).toBe('');

    const single = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-2' });
    single.append('a\n');
    await single.finish();
    expect(single.totalLines()).toBe(1);
    expect(single.legacyPreview()).toBe('a');

    const blank = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-3' });
    blank.append('a\n\n');
    await blank.finish();
    expect(blank.totalLines()).toBe(2);
    expect(blank.legacyPreview()).toBe('a\n');

    const crlf = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-4' });
    crlf.append('alpha\r');
    crlf.append('\nbeta\r\n');
    await crlf.finish();
    expect(crlf.totalLines()).toBe(2);
    expect(crlf.legacyPreview()).toBe('alpha\nbeta');
    expect(crlf.totalBytes()).toBe(Buffer.byteLength('alpha\nbeta\n', 'utf8'));
  });

  test('keeps all 40 lines regardless of trailing newline and trims line 1 at 41 lines', async () => {
    const forty = Array.from({ length: 40 }, (_, index) => `line-${index + 1}`).join('\n');
    const logWithNl = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-40' });
    logWithNl.append(`${forty}\n`);
    await logWithNl.finish();
    expect(logWithNl.totalLines()).toBe(40);
    expect(logWithNl.isLegacyTruncated()).toBe(false);
    expect(logWithNl.legacyPreview().split('\n')[0]).toBe('line-1');
    expect(logWithNl.legacyPreview().split('\n')[39]).toBe('line-40');

    const log41 = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-41' });
    log41.append(`${forty}\nline-41\n`);
    await log41.finish();
    expect(log41.totalLines()).toBe(41);
    expect(log41.isLegacyTruncated()).toBe(true);
    const previewLines = log41.legacyPreview().split('\n');
    expect(previewLines).toHaveLength(40);
    expect(previewLines[0]).toBe('line-2');
    expect(previewLines[39]).toBe('line-41');
  });

  test('strips ANSI CSI/OSC sequences split across chunks and resolves CR progress overwrites', async () => {
    const log = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-ansi' });
    log.append('\x1b[3');
    log.append('1mERROR\x1b[0m \x1b]0;title\x07line\n');
    log.append('step 10%\rstep 50%\rstep 100%\n');
    log.append('ok\r\x1b[K');
    await log.finish();

    expect(log.totalLines()).toBe(2);
    expect(log.legacyPreview()).toBe('ERROR line\nstep 100%');
  });

  test('wraps ultra-long unterminated lines at 64 KiB on UTF-8 code-point boundaries', async () => {
    const log = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-long' });
    const text = '汉'.repeat(25_000);
    log.append(text);
    await log.finish();

    expect(log.totalLines()).toBe(2);
    expect(log.legacyPreview()).not.toContain('\uFFFD');
    const firstPage = await log.readLines({ fromLine: 1, limit: 1, maxBytes: 51_200 });
    expect(Buffer.byteLength(firstPage.output, 'utf8')).toBeLessThanOrEqual(51_200);
    expect(firstPage.output).not.toContain('\uFFFD');
    expect(MAX_LINE_BYTES).toBe(65_536);
  });

  test('returns head and tail for settled truncated output and tail for running output', async () => {
    const log = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-ht' });
    const rows: string[] = [];
    for (let line = 1; line <= 8_432; line += 1) {
      if (line === 3) rows.push('FIRST_FAILURE');
      else if (line === 8_432) rows.push('FINAL_LOG');
      else rows.push(`row-${line}-payload-padding-123456`);
    }
    log.append(`${rows.join('\n')}\n`);

    const runningPreview = log.buildModelPreview(commandOf('running'));
    expect(runningPreview.text).toContain('FINAL_LOG');
    expect(runningPreview.text).not.toContain('FIRST_FAILURE');
    expect(runningPreview.page.truncated).toBe(true);

    await log.finish();
    const settledPreview = log.buildModelPreview(commandOf('failed', 1));
    expect(settledPreview.text).toContain('failed with exit code 1');
    expect(settledPreview.text).toContain('FIRST_FAILURE');
    expect(settledPreview.text).toContain('FINAL_LOG');
    expect(settledPreview.text).toContain('lines omitted');
    expect(settledPreview.text).toContain('64 KiB in-memory buffer');
    expect(settledPreview.page.issue).toBe('memory_limit');
    expect(log.totalBytes()).toBeGreaterThan(TAIL_BUFFER_BYTES);
  });

  test('validates line pagination parameters strictly', async () => {
    const log = new BackgroundCommandLog({ sessionId: 's', commandId: 'bg-val' });
    log.append('one\ntwo\n');
    await log.finish();

    await expect(log.readLines({ fromLine: 1, beforeLine: 2 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);
    await expect(log.readLines({ fromLine: 0 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);
    await expect(log.readLines({ beforeLine: 0 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);
    await expect(log.readLines({ limit: 2_001 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);
    await expect(log.readLines({ maxBytes: 100 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);
    await expect(log.readLines({ maxBytes: 65_537 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);
    await expect(log.readLines({ fromLine: 4 })).rejects.toBeInstanceOf(InvalidLogReadParamsError);

    const unchanged = await log.readLines({ ifTotalBytesChanged: log.totalBytes() });
    expect(unchanged.page.unchanged).toBe(true);
    expect(unchanged.output).toBe('');

    const boundary = await log.readLines({ fromLine: 3 });
    expect(boundary.output).toBe('');
    expect(boundary.page.hasMoreAfter).toBe(false);
  });

  test('normalizes newlines inside flushed unclosed OSC and CSI CR-LF sequences', () => {
    const oscLog = new BackgroundCommandLog({ sessionId: 'ses-1', commandId: 'bg-osc' });
    oscLog.append(`\x1b]8;;https://example.com\n${'x'.repeat(260)}\nnext\n`);
    expect(oscLog.totalLines()).toBe(3);

    const csiLog = new BackgroundCommandLog({ sessionId: 'ses-1', commandId: 'bg-csi' });
    csiLog.append('\x1b[31\r\nafter\n');
    expect(csiLog.totalLines()).toBe(2);
    expect(csiLog.legacyPreview()).not.toContain('\r');
  });

  test('returns fresh output for equal-length CR updates on an active open line', async () => {
    const log = new BackgroundCommandLog({ sessionId: 'ses-1', commandId: 'bg-cr' });
    log.append('progress 10%');
    const first = await log.readLines({ limit: 10, maxBytes: 1_024 });
    expect(first.output).toBe('progress 10%');

    log.append('\rprogress 99%');
    const second = await log.readLines({
      limit: 10,
      maxBytes: 1_024,
      ifTotalBytesChanged: first.page.totalBytes,
    });
    expect(second.page.unchanged).toBe(false);
    expect(second.output).toBe('progress 99%');
  });

  test('never emits inverted missing-line ranges in describeIssue', () => {
    const text = describeIssue('command_limit', 500, 450, 501);
    expect(text).toContain('output after line 500 was not saved to disk');
    expect(text).not.toContain('501 and 449');
  });
});
