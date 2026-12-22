import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { BackgroundCommandLog } from './background-command-log.js';
import { createBackgroundCommandLogStore } from './background-command-log-store.js';

const CMD_1 = 'bg-11111111-1111-4111-8111-111111111111';
const CMD_2 = 'bg-22222222-2222-4222-8222-222222222222';
const tempRoots: string[] = [];

const makeRoot = async (): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-bg-log-test-'));
  tempRoots.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('BackgroundCommandLogStore', () => {
  test('does not create files for small logs, lazily persists truncated logs between 16 KiB and 64 KiB, and streams past 64 KiB', async () => {
    const rootDir = await makeRoot();
    const store = createBackgroundCommandLogStore({ rootDir });

    const small = new BackgroundCommandLog({ sessionId: 'ses-1', commandId: CMD_1, store });
    small.append('hello\nworld\n');
    await small.finish();
    expect(await small.ensurePersistedIfTruncated()).toBeUndefined();
    expect(await fs.readdir(rootDir)).toEqual([]);

    const medium = new BackgroundCommandLog({ sessionId: 'ses-1', commandId: CMD_1, store });
    const mediumLines = Array.from({ length: 400 }, (_, i) => `med-line-${i + 1}`);
    medium.append(`${mediumLines.join('\n')}\n`);
    const mediumPath = await medium.ensurePersistedIfTruncated();
    if (!mediumPath) throw new Error('expected medium log path');
    expect(await fs.readFile(mediumPath, 'utf8')).toBe(`${mediumLines.join('\n')}\n`);

    if (process.platform !== 'win32') {
      const dirMode = (await fs.stat(store.instanceDir)).mode & 0o777;
      const fileMode = (await fs.stat(mediumPath)).mode & 0o777;
      expect(dirMode).toBe(0o700);
      expect(fileMode).toBe(0o600);
    }

    const large = new BackgroundCommandLog({ sessionId: 'ses-1', commandId: CMD_2, store });
    const largeRows = Array.from({ length: 8_432 }, (_, i) => {
      if (i + 1 === 3) return 'FIRST_FAILURE';
      if (i + 1 === 4_000) return 'MIDDLE_MARKER_4000';
      if (i + 1 === 8_432) return 'FINAL_LOG';
      return `row-${i + 1}-padding-0123456789abcdef`;
    });
    large.append(`${largeRows.join('\n')}\n`);
    await large.finish();

    const readMiddle = await large.readLines({ fromLine: 3_999, limit: 3 });
    expect(readMiddle.output.split('\n')).toEqual([
      'row-3999-padding-0123456789abcdef',
      'MIDDLE_MARKER_4000',
      'row-4001-padding-0123456789abcdef',
    ]);
    const readBackward = await large.readLines({ beforeLine: 4_002, limit: 3 });
    expect(readBackward.output).toBe(readMiddle.output);
    expect(readBackward.page.startLine).toBe(3_999);
    expect(readBackward.page.endLine).toBe(4_001);

    await store.shutdown();
    expect(store.totalReservedBytes()).toBe(0);
  });

  test('enforces command and session byte quotas without blocking writes to other commands', async () => {
    const rootDir = await makeRoot();
    const store = createBackgroundCommandLogStore({
      rootDir,
      maxCommandBytes: 70_000,
      maxSessionBytes: 120_000,
    });

    const first = new BackgroundCommandLog({ sessionId: 'ses-q', commandId: CMD_1, store });
    first.append(`${'a'.repeat(1_000)}\n`.repeat(80));
    await first.finish();
    const firstPage = await first.readLines({ fromLine: 1, limit: 10 });
    expect(firstPage.page.issue).toBe('command_limit');
    expect(firstPage.page.retainedEndLine).toBeGreaterThan(0);
    expect(firstPage.page.retainedEndLine).toBeLessThan(80);

    const second = new BackgroundCommandLog({ sessionId: 'ses-q', commandId: CMD_2, store });
    second.append(`${'b'.repeat(1_000)}\n`.repeat(80));
    await second.finish();
    const secondPage = await second.readLines({ fromLine: 1, limit: 10 });
    expect(secondPage.page.issue).toBe('session_limit');
    expect(secondPage.page.retainedEndLine).toBeLessThan(80);

    expect(store.sessionReservedBytes('ses-q')).toBeLessThanOrEqual(120_000);
    await store.disposeSession('ses-q');
    expect(store.sessionReservedBytes('ses-q')).toBe(0);
  });

  test('expires settled files after retention without losing in-memory head and tail', async () => {
    const rootDir = await makeRoot();
    let scheduled: (() => void) | undefined;
    let resolveUnlink: (() => void) | undefined;
    const unlinked = new Promise<void>((resolve) => { resolveUnlink = resolve; });
    const realUnlink = fs.unlink.bind(fs);
    const store = createBackgroundCommandLogStore({
      rootDir,
      retentionMs: 24 * 60 * 60 * 1000,
      setTimeout: (callback) => {
        scheduled = callback;
        // SAFETY: the fake timer handle is only passed back to clearTimeout in this test.
        return {} as ReturnType<typeof setTimeout>;
      },
      clearTimeout: () => undefined,
      fs: {
        unlink: async (target) => {
          await realUnlink(target);
          if (String(target).endsWith('.log')) resolveUnlink?.();
        },
      },
    });

    const log = new BackgroundCommandLog({ sessionId: 'ses-exp', commandId: CMD_1, store });
    const rows = Array.from({ length: 4_000 }, (_, i) => (
      i === 2 ? 'EARLY_ERROR' : i === 3_999 ? 'LAST_LINE' : `line-${i + 1}-padding-abcdefghij`
    ));
    log.append(`${rows.join('\n')}\n`);
    await log.finish();
    const filePath = await log.ensurePersistedIfTruncated();
    if (!filePath) throw new Error('expected persisted log path');
    expect(scheduled).toBeUndefined();

    store.markSettled('ses-exp', CMD_1);
    expect(scheduled).toBeTypeOf('function');
    scheduled?.();
    await unlinked;
    await store.disposeSession('ses-exp');

    await expect(fs.stat(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    const preview = log.buildModelPreview({
      id: CMD_1,
      command: 'test',
      status: 'failed',
      startedAt: 1,
      endedAt: 2,
      exitCode: 1,
      truncated: true,
    });
    expect(preview.page.issue).toBe('expired');
    expect(preview.text).toContain('EARLY_ERROR');
    expect(preview.text).toContain('LAST_LINE');
    expect(preview.text).toContain('expired after 24 hours');
    expect(store.totalReservedBytes()).toBe(0);
    await store.shutdown();
  });

  test('stops disk writes on failure or unlink error and keeps quota charged until retry succeeds', async () => {
    const rootDir = await makeRoot();
    let failUnlink = true;
    const realUnlink = fs.unlink.bind(fs);
    const store = createBackgroundCommandLogStore({
      rootDir,
      fs: {
        unlink: async (target) => {
          if (failUnlink && String(target).endsWith('.log')) {
            throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
          }
          return realUnlink(target);
        },
      },
    });

    const log = new BackgroundCommandLog({ sessionId: 'ses-del', commandId: CMD_1, store });
    log.append(`${'x'.repeat(200)}\n`.repeat(150));
    await log.finish();
    await log.ensurePersistedIfTruncated();
    const chargedBefore = store.sessionReservedBytes('ses-del');
    expect(chargedBefore).toBeGreaterThan(0);

    await store.disposeSession('ses-del');
    expect(store.sessionReservedBytes('ses-del')).toBe(chargedBefore);

    failUnlink = false;
    await store.disposeSession('ses-del');
    expect(store.sessionReservedBytes('ses-del')).toBe(0);
  });

  test('sweeps only confirmed dead instance directories and skips active, unknown, and symlink entries', async () => {
    const rootDir = await makeRoot();
    const deadDir = path.join(rootDir, 'inst-dead');
    const liveDir = path.join(rootDir, 'inst-live');
    const unknownDir = path.join(rootDir, 'unknown-dir');
    const linkTarget = await makeRoot();
    const symlinkDir = path.join(rootDir, 'inst-link');

    await fs.mkdir(deadDir);
    await fs.writeFile(path.join(deadDir, 'instance.json'), JSON.stringify({
      version: 1,
      host: os.hostname(),
      pid: 999991,
      instanceId: 'inst-dead',
    }));

    await fs.mkdir(liveDir);
    await fs.writeFile(path.join(liveDir, 'instance.json'), JSON.stringify({
      version: 1,
      host: os.hostname(),
      pid: 999992,
      instanceId: 'inst-live',
    }));

    await fs.mkdir(unknownDir);
    await fs.symlink(linkTarget, symlinkDir);

    const store = createBackgroundCommandLogStore({
      rootDir,
      isProcessAlive: (pid) => pid === 999992,
    });

    const removed = await store.sweepStaleInstances();
    expect(removed).toBe(1);
    await expect(fs.stat(deadDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(liveDir)).resolves.toBeDefined();
    await expect(fs.stat(unknownDir)).resolves.toBeDefined();
    await expect(fs.lstat(symlinkDir)).resolves.toBeDefined();
  });

  test('recreates instance directory after emptying and handles allowPartialSingleLine=false and ENOENT on read', async () => {
    const rootDir = await makeRoot();
    const store = createBackgroundCommandLogStore({ rootDir });

    const first = new BackgroundCommandLog({ sessionId: 'ses-a', commandId: CMD_1, store });
    first.append(`${'a'.repeat(120)}\n`.repeat(200));
    await first.finish();
    const firstPath = await first.ensurePersistedIfTruncated();
    if (!firstPath) throw new Error('expected first log path');
    await store.disposeSession('ses-a');
    await expect(fs.stat(store.instanceDir)).rejects.toMatchObject({ code: 'ENOENT' });

    const second = new BackgroundCommandLog({ sessionId: 'ses-b', commandId: CMD_2, store });
    second.append(`${'b'.repeat(200)}\n`.repeat(150));
    await second.finish();
    const secondPath = await second.ensurePersistedIfTruncated();
    if (!secondPath) throw new Error('expected second log path');
    expect(second.buildModelPreview({
      id: CMD_2,
      command: 'test',
      status: 'exited',
      startedAt: 1,
      endedAt: 2,
      exitCode: 0,
      truncated: true,
    }).page.issue).toBeUndefined();

    const fileHandle = store.openFile('ses-b', CMD_2);
    if (!fileHandle) throw new Error('expected open file handle');
    const unclipped = await fileHandle.readLines({
      beforeLine: 2,
      limit: 5,
      maxBytes: 50,
      allowPartialSingleLine: false,
    });
    expect(unclipped.lines).toEqual([]);
    expect(unclipped.truncatedLine).toBe(true);

    await fs.unlink(secondPath);
    const missing = await fileHandle.readLines({ fromLine: 1, limit: 5, maxBytes: 1_000 });
    expect(missing.lines).toEqual([]);
    await store.shutdown();
  });
});
