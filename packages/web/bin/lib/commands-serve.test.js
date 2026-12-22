import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createServeCommand } from './commands-serve.js';

const waitForChildExit = (pid) => {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    void 0;
  }
};

describe('commands-serve unauthenticated LAN warning', () => {
  const tempDirs = [];
  const childPids = [];
  const originalDataDir = process.env.PIALO_DATA_DIR;

  afterEach(() => {
    while (childPids.length > 0) {
      waitForChildExit(childPids.pop());
    }
    if (originalDataDir === undefined) delete process.env.PIALO_DATA_DIR;
    else process.env.PIALO_DATA_DIR = originalDataDir;
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  const runWithReadyPayload = async (readyPayload) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-serve-test-'));
    tempDirs.push(dataDir);
    process.env.PIALO_DATA_DIR = dataDir;
    const serverPath = path.join(dataDir, 'fake-server.mjs');
    fs.writeFileSync(
      serverPath,
      [
        `process.send(${JSON.stringify(readyPayload)});`,
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );

    const output = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output.push(String(chunk));
      return true;
    });

    const serve = createServeCommand({
      serverPath,
      getServerRuntimeBinary: () => process.execPath,
      setForegroundServerActive: vi.fn(),
      setForegroundShutdown: vi.fn(),
    });

    await serve({
      port: 0,
      host: '127.0.0.1',
      uiPassword: 'secret-password',
      json: true,
    });

    const parsed = JSON.parse(output.join(''));
    if (Number.isInteger(parsed.pid)) childPids.push(parsed.pid);
    return parsed;
  };

  it('emits UI_PASSWORD_MISSING when the daemon reports unauthenticatedLan: true', async () => {
    const result = await runWithReadyPayload({
      type: 'pialo:ready',
      port: 43211,
      unauthenticatedLan: true,
    });
    expect(result.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warning',
          code: 'UI_PASSWORD_MISSING',
        }),
      ]),
    );
  });

  it('stays silent when the daemon reports unauthenticatedLan: false', async () => {
    const result = await runWithReadyPayload({
      type: 'pialo:ready',
      port: 43212,
      unauthenticatedLan: false,
    });
    expect(result.messages.filter((message) => message.code === 'UI_PASSWORD_MISSING')).toEqual([]);
  });
});
