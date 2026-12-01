import { describe, expect, it } from 'vitest';

import { createBoundedOutputCollector, EXEC_JOB_MAX_OUTPUT_BYTES } from './exec-output.js';

describe('exec output collector', () => {
  it('keeps output below the limit untouched', () => {
    const collector = createBoundedOutputCollector({ maxBytes: 64 });
    collector.appendStdout(Buffer.from('hello '));
    collector.appendStderr(Buffer.from('world'));

    expect(collector.snapshot()).toEqual({
      stdout: 'hello ',
      stderr: 'world',
      outputTruncated: false,
    });
  });

  it('truncates at a complete UTF-8 character boundary', () => {
    const collector = createBoundedOutputCollector({ maxBytes: 7 });
    collector.appendStdout(Buffer.from('你好世界', 'utf8'));

    const snapshot = collector.snapshot();
    expect(snapshot.outputTruncated).toBe(true);
    expect(snapshot.stdout).toBe('你好');
    expect(snapshot.stdout).not.toContain('\uFFFD');
  });

  it('drops a multi-byte character split across chunks when the budget runs out', () => {
    const collector = createBoundedOutputCollector({ maxBytes: 4 });
    collector.appendStdout(Buffer.from('你'));
    collector.appendStdout(Buffer.from('好'));

    const snapshot = collector.snapshot();
    expect(snapshot.outputTruncated).toBe(true);
    expect(snapshot.stdout).toBe('你');
  });

  it('shares one byte budget across stdout and stderr', () => {
    const collector = createBoundedOutputCollector({ maxBytes: 8 });
    collector.appendStdout(Buffer.from('abcd'));
    collector.appendStderr(Buffer.from('efghij'));

    const snapshot = collector.snapshot();
    expect(snapshot.outputTruncated).toBe(true);
    expect(snapshot.stdout).toBe('abcd');
    expect(snapshot.stderr).toBe('efgh');
  });

  it('marks truncation when a single chunk exceeds the default one MiB limit', () => {
    const collector = createBoundedOutputCollector();
    collector.appendStdout(Buffer.alloc(EXEC_JOB_MAX_OUTPUT_BYTES + 1, 'x'));

    const snapshot = collector.snapshot();
    expect(snapshot.outputTruncated).toBe(true);
    expect(snapshot.stdout.length).toBe(EXEC_JOB_MAX_OUTPUT_BYTES);
  });
});
