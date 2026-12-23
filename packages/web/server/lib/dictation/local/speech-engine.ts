import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { speechWav } from './speech-controls.js';
import { resolveEngineThreads } from './engine-threads.js';
import { multilingualProgram } from './multilingual-tts.js';

export type SpeechEngineBackend = 'supertonic' | 'qwenMlx' | 'qwenOnnx';

export interface SpeechEngineOptions {
  idleTimeoutMs?: number;
  requestTimeoutMs?: number;
  executable?: string;
  args?: string[];
}

export interface SpeechEngineSynthesisTarget {
  voice: string;
  language: string;
}

const DEFAULT_IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const MAX_PENDING_REQUESTS = 8;
const MAX_TEXT_LENGTH = 4000;

export function createSpeechEngine(
  dir: string,
  pythonRelPath: string,
  backend: SpeechEngineBackend,
  options: SpeechEngineOptions = {},
) {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const executable = options.executable ?? path.join(dir, pythonRelPath);
  const args = options.args ?? [
    '-I', '-S', '-B', '-c', multilingualProgram, backend, String(resolveEngineThreads()),
  ];

  const child = spawn(executable, args, {
    cwd: dir,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const pending: Array<{
    resolve: (audio: Buffer) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  let closed = false;
  let idle: NodeJS.Timeout | undefined;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    idle = undefined;
    child.kill();
    lines.close();
    for (const job of pending.splice(0)) {
      clearTimeout(job.timer);
      job.reject(new Error('Speech engine stopped before returning audio'));
    }
  }

  child.once('error', close);
  child.once('exit', close);
  child.stdin.on('error', close);

  lines.on('line', (line) => {
    const job = pending.shift();
    if (!job) return;
    clearTimeout(job.timer);
    const pcm = Buffer.from(line, 'base64');
    if (pcm.length) {
      job.resolve(pcm);
    } else {
      job.reject(new Error('Speech engine could not synthesize this text'));
    }
    if (!pending.length && !closed) {
      idle = setTimeout(close, idleTimeoutMs);
    }
  });

  return {
    close,
    get closed() {
      return closed;
    },
    async synthesize(
      text: string,
      speed?: number,
      pitch?: number,
      target: SpeechEngineSynthesisTarget = { voice: '', language: 'en' },
    ) {
      const pcm = await new Promise<Buffer>((resolve, reject) => {
        if (text.length > MAX_TEXT_LENGTH) {
          reject(new Error('Speech engine accepts up to 4000 characters per request'));
          return;
        }
        if (closed || pending.length >= MAX_PENDING_REQUESTS) {
          reject(new Error('Speech engine is unavailable or busy'));
          return;
        }
        clearTimeout(idle);
        idle = undefined;
        pending.push({
          resolve,
          reject,
          timer: setTimeout(close, requestTimeoutMs),
        });
        child.stdin.write(`${JSON.stringify([text, target.voice, target.language])}\n`);
      });
      return speechWav(pcm, backend === 'supertonic' ? 44100 : 24000, speed, pitch);
    },
  };
}
