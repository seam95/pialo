import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpeechEngine } from './speech-engine.js';

const mockWorkerScript = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const [text] = JSON.parse(line);
  if (text === '__fail__') {
    process.stdout.write('\\n');
    return;
  }
  const pcm = Buffer.alloc(4800, 1);
  process.stdout.write(pcm.toString('base64') + '\\n');
});
`;

describe('createSpeechEngine', () => {
  const dirs = [];

  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('synthesizes WAV headers matching backend sample rate, rejects invalid inputs, and exits after idle timeout', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pialo-speech-engine-'));
    dirs.push(dir);
    const engine = createSpeechEngine(dir, '', 'supertonic', {
      executable: process.execPath,
      args: ['-e', mockWorkerScript],
      idleTimeoutMs: 60,
    });

    const wav = await engine.synthesize('Hello world', 1, 1, { voice: 'F1', language: 'en' });
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(44100);
    expect(engine.closed).toBe(false);

    await expect(engine.synthesize('a'.repeat(4001))).rejects.toThrow(/4000 characters/);
    await expect(engine.synthesize('__fail__')).rejects.toThrow(/could not synthesize/);

    await vi.waitFor(() => {
      expect(engine.closed).toBe(true);
    }, { timeout: 1000 });
    await expect(engine.synthesize('after close')).rejects.toThrow(/unavailable or busy/);
  });

  it('uses 24 kHz for Qwen backends and cancels cleanly on close()', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pialo-speech-engine-qwen-'));
    dirs.push(dir);
    const engine = createSpeechEngine(dir, '', 'qwenOnnx', {
      executable: process.execPath,
      args: ['-e', mockWorkerScript],
      idleTimeoutMs: 5000,
    });
    const wav = await engine.synthesize('你好', 1, 1, { voice: 'Vivian', language: 'chinese' });
    expect(wav.readUInt32LE(24)).toBe(24000);
    engine.close();
    expect(engine.closed).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('escalates to SIGKILL when the worker ignores SIGTERM', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pialo-speech-engine-kill-'));
    dirs.push(dir);
    const pidFile = path.join(dir, 'worker.pid');
    const stubbornWorker = `
      const fs = require('node:fs');
      process.on('SIGTERM', () => {});
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      setInterval(() => {}, 1000);
    `;
    const engine = createSpeechEngine(dir, '', 'qwenOnnx', {
      executable: process.execPath,
      args: ['-e', stubbornWorker],
      idleTimeoutMs: 5000,
      killTimeoutMs: 50,
    });
    let childPid = 0;
    try {
      childPid = await vi.waitFor(async () => {
        const pid = Number((await readFile(pidFile, 'utf8')).trim());
        expect(pid).toBeGreaterThan(0);
        return pid;
      }, { timeout: 2000 });
      engine.close();
      expect(engine.closed).toBe(true);
      await vi.waitFor(() => {
        expect(() => process.kill(childPid, 0)).toThrow();
      }, { timeout: 2000 });
    } finally {
      engine.close();
      if (childPid > 0) {
        try { process.kill(childPid, 'SIGKILL'); } catch {}
      }
    }
  });
});
