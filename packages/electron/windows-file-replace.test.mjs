import assert from 'node:assert/strict';
import test from 'node:test';

import { readJsonFileWithRetry, replaceFileWithRetry, withSettingsFileLock, writeFileAtomicWithRetry } from './windows-file-replace.mjs';

const fileError = (code = 'EPERM') => Object.assign(new Error(code), { code });

test('retries transient Windows rename failures until replacement succeeds', async () => {
  const delays = [];
  let attempts = 0;

  await replaceFileWithRetry('settings.tmp', 'settings.json', {
    platform: 'win32',
    rename: async () => {
      attempts += 1;
      if (attempts < 4) throw fileError();
    },
    wait: async (delay) => delays.push(delay),
  });

  assert.equal(attempts, 4);
  assert.deepEqual(delays, [50, 100, 200]);
});

test('does not retry rename errors that are not transient Windows locks', async () => {
  let attempts = 0;
  const error = fileError('ENOENT');

  await assert.rejects(
    replaceFileWithRetry('settings.tmp', 'settings.json', {
      platform: 'win32',
      rename: async () => {
        attempts += 1;
        throw error;
      },
      wait: async () => assert.fail('unexpected wait'),
    }),
    error,
  );

  assert.equal(attempts, 1);
});

test('does not retry transient error codes outside Windows', async () => {
  let attempts = 0;
  const error = fileError();

  await assert.rejects(
    replaceFileWithRetry('settings.tmp', 'settings.json', {
      platform: 'linux',
      rename: async () => {
        attempts += 1;
        throw error;
      },
      wait: async () => assert.fail('unexpected wait'),
    }),
    error,
  );

  assert.equal(attempts, 1);
});

test('returns the final Windows lock error after the retry window', async () => {
  const delays = [];
  let attempts = 0;

  await assert.rejects(
    replaceFileWithRetry('settings.tmp', 'settings.json', {
      platform: 'win32',
      rename: async () => {
        attempts += 1;
        throw fileError();
      },
      wait: async (delay) => delays.push(delay),
    }),
    { code: 'EPERM' },
  );

  assert.equal(attempts, 8);
  assert.deepEqual(delays, [50, 100, 200, 400, 800, 1_000, 1_000]);
});

test('flushes a replacement file before renaming it', async () => {
  const calls = [];
  const handle = {
    writeFile: async () => { calls.push('write'); },
    datasync: async () => { calls.push('datasync'); },
    sync: async () => { calls.push('sync'); },
    close: async () => { calls.push('close'); },
  };
  const fileSystem = {
    open: async () => handle,
    chmod: async () => undefined,
    mkdir: async () => undefined,
    rename: async () => { calls.push('rename'); },
    rm: async () => undefined,
  };

  await writeFileAtomicWithRetry('/tmp/settings.json', '{}', { fs: fileSystem, platform: 'linux' });

  assert.deepEqual(calls, ['write', 'datasync', 'close', 'rename']);
});

test('falls back to sync when datasync is unavailable', async () => {
  const calls = [];
  const handle = {
    writeFile: async () => undefined,
    datasync: async () => { throw new Error('unsupported'); },
    sync: async () => { calls.push('sync'); },
    close: async () => undefined,
  };
  const fileSystem = {
    open: async () => handle,
    chmod: async () => undefined,
    mkdir: async () => undefined,
    rename: async () => { calls.push('rename'); },
    rm: async () => undefined,
  };

  await writeFileAtomicWithRetry('/tmp/settings.json', '{}', { fs: fileSystem, platform: 'linux' });

  assert.deepEqual(calls, ['sync', 'rename']);
});

test('treats only a missing file as empty and retries a half-written one', () => {
  assert.deepEqual(readJsonFileWithRetry('/tmp/settings.json', {
    readFileSync: () => { throw fileError('ENOENT'); },
    platform: 'win32',
  }), {});

  assert.deepEqual(readJsonFileWithRetry('/tmp/settings.json', {
    readFileSync: () => '\uFEFF{"projects":["bom"]}',
    platform: 'win32',
  }), { projects: ['bom'] });

  const delays = [];
  let attempts = 0;
  const parsed = readJsonFileWithRetry('/tmp/settings.json', {
    platform: 'win32',
    readFileSync: () => {
      attempts += 1;
      if (attempts === 1) {
        throw new SyntaxError('Unexpected end of JSON input');
      }
      return '{"projects":["kept"]}';
    },
    wait: async (delay) => delays.push(delay),
  });

  assert.deepEqual(parsed, { projects: ['kept'] });
  assert.deepEqual(delays, [50]);
});

test('gives up on a persistently corrupt file instead of returning an empty document', () => {
  let attempts = 0;
  assert.throws(() => readJsonFileWithRetry('/tmp/settings.json', {
    platform: 'win32',
    readFileSync: () => {
      attempts += 1;
      throw new SyntaxError('bad json');
    },
    wait: async () => undefined,
  }), SyntaxError);
  assert.equal(attempts, 5);
});

test('does not retry a lock error outside Windows', () => {
  let attempts = 0;
  assert.throws(() => readJsonFileWithRetry('/tmp/settings.json', {
    platform: 'linux',
    readFileSync: () => {
      attempts += 1;
      throw fileError('EBUSY');
    },
    wait: async () => undefined,
  }), { code: 'EBUSY' });
  assert.equal(attempts, 1);
});

test('serializes access with the shared .settings-write.lock file and keeps replaced owner locks', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-win-lock-'));
  try {
    const settingsPath = path.join(root, 'settings.json');
    const lockPath = path.join(root, '.settings-write.lock');
    const order = [];
    let releaseFirst;
    let firstEntered;
    const gate = new Promise((resolve) => { releaseFirst = resolve; });
    const enteredPromise = new Promise((resolve) => { firstEntered = resolve; });
    const first = withSettingsFileLock(settingsPath, async () => {
      order.push('first:start');
      firstEntered();
      await gate;
      order.push('first:end');
    });
    await enteredPromise;
    let secondStarted = false;
    let releaseWait;
    let waitHit;
    const polledPromise = new Promise((resolve) => { waitHit = resolve; });
    const second = withSettingsFileLock(settingsPath, async () => {
      secondStarted = true;
      order.push('second');
    }, {
      pollMs: 5,
      wait: () => new Promise((resolve) => {
        waitHit();
        releaseWait = resolve;
      }),
    });
    await polledPromise;
    assert.equal(secondStarted, false);
    assert.ok(await fs.stat(lockPath));
    releaseFirst();
    await first;
    releaseWait?.();
    await second;
    assert.deepEqual(order, ['first:start', 'first:end', 'second']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
