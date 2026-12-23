import { mkdtemp, rm } from 'node:fs/promises';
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
});
