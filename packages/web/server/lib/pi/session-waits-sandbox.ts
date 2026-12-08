import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import type { WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';

export const SCRIPT_TIMEOUT_MS = 15_000;
export const SCRIPT_WAKE_MAX_CHARS = 4_000;
export const SCRIPT_CODE_MAX_CHARS = 8_000;
export const SCRIPT_STATE_MAX_BYTES = 16 * 1024;

export interface WaitSandboxBridge {
  sessionList: (options?: Record<string, WireJson> | undefined) => Promise<string>;
  sessionInfo: (target: string) => Promise<string>;
  sessionRead: (target: string, options?: Record<string, WireJson> | undefined) => Promise<string>;
  gitStatus: () => Promise<{ branch: string | null; head: string | null; dirty: boolean }>;
  now: () => number;
}

export type WaitScriptResult =
  | { kind: 'continue'; state: WireJson | null }
  | { kind: 'wake'; text: string; state: WireJson | null }
  | { kind: 'error'; message: string };

export interface RunWaitScriptInput {
  code: string;
  state: WireJson | null;
  bridge: WaitSandboxBridge;
  timeoutMs?: number | undefined;
}

type BridgeArg = string | Record<string, WireJson> | undefined;

interface BridgeCallMessage {
  type: 'bridge-call';
  id: number;
  name: string;
  argsJson: string;
}

interface ResultMessage {
  type: 'result';
  ok: boolean;
  value?: WireJson | null;
  state?: WireJson | null;
  message?: string;
}

const workerEntryUrl = (): string => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const built = path.join(here, 'session-waits-worker.js');
  // SAFETY: asar paths need the unpacked copy; the worker file is listed in asarUnpack.
  const unpacked = built.includes(`${path.sep}app.asar${path.sep}`)
    ? built.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`)
    : built;
  if (existsSync(unpacked)) return unpacked;
  if (existsSync(built)) return built;
  return path.join(here, 'session-waits-worker.ts');
};

const stateBytes = (state: WireJson | null): number => Buffer.byteLength(JSON.stringify(state ?? null), 'utf8');

const sanitizeWakeText = (text: string): string => (
  [...text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()].slice(0, SCRIPT_WAKE_MAX_CHARS).join('')
);

const interpret = (value: WireJson | null, previous: WireJson | null): WaitScriptResult => {
  if (isString(value)) {
    if (value.trim().length === 0) return { kind: 'continue', state: previous };
    return { kind: 'wake', text: sanitizeWakeText(value), state: previous };
  }
  if (isRecord(value)) {
    // SAFETY: the value came through JSON serialization from the sandbox worker, so wake/state are wire values.
    const nextState = value.state === undefined ? previous : (value.state as WireJson | null);
    if (isString(value.wake) && value.wake.trim().length > 0) {
      return { kind: 'wake', text: sanitizeWakeText(value.wake), state: nextState };
    }
    return { kind: 'continue', state: nextState };
  }
  return { kind: 'continue', state: previous };
};

const bridgeArgsOf = (argsJson: string): BridgeArg[] => {
  try {
    const parsed: unknown = JSON.parse(argsJson);
    if (!Array.isArray(parsed)) return [];
    // SAFETY: the sandbox worker serialises each bridge argument as a wire value or undefined.
    return parsed as BridgeArg[];
  } catch {
    return [];
  }
};

export async function runWaitScript(input: RunWaitScriptInput): Promise<WaitScriptResult> {
  if ([...input.code].length > SCRIPT_CODE_MAX_CHARS) {
    return { kind: 'error', message: `Script exceeds the ${SCRIPT_CODE_MAX_CHARS} character limit.` };
  }
  if (stateBytes(input.state) > SCRIPT_STATE_MAX_BYTES) {
    return { kind: 'error', message: `Wait state exceeds the ${SCRIPT_STATE_MAX_BYTES} byte limit.` };
  }

  const worker = new Worker(workerEntryUrl(), {
    resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
  });
  const bridge = input.bridge;
  let settled = false;

  return new Promise<WaitScriptResult>((resolve) => {
    const finish = (result: WaitScriptResult): void => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish({ kind: 'error', message: 'The wait script did not finish in time and was stopped.' });
    }, input.timeoutMs ?? SCRIPT_TIMEOUT_MS);
    timer.unref?.();

    worker.on('message', (raw: BridgeCallMessage | ResultMessage) => {
      if (raw.type === 'bridge-call') {
        void (async () => {
          try {
            const args = bridgeArgsOf(raw.argsJson);
            let value: unknown;
            switch (raw.name) {
              case 'sessionInfo':
                value = await bridge.sessionInfo(String(args[0] ?? ''));
                break;
              case 'sessionList':
                // SAFETY: bridge args arrive from the sandbox worker's structured bridge call with wire payloads.
                value = await bridge.sessionList(isRecord(args[0]) ? (args[0] as Record<string, WireJson>) : undefined);
                break;
              case 'sessionRead':
                // SAFETY: the read options are a wire object or undefined, never a bare string.
                value = await bridge.sessionRead(String(args[0] ?? ''), isRecord(args[1]) ? (args[1] as Record<string, WireJson>) : undefined);
                break;
              case 'gitStatus':
                value = await bridge.gitStatus();
                break;
              case 'now':
                value = bridge.now();
                break;
              default:
                throw new Error(`blocked: unknown bridge call ${raw.name}`);
            }
            worker.postMessage({ type: 'bridge-result', id: raw.id, ok: true, value });
          } catch (error) {
            worker.postMessage({
              type: 'bridge-result',
              id: raw.id,
              ok: false,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        })();
        return;
      }
      if (raw.type === 'result') {
        clearTimeout(timer);
        if (!raw.ok) {
          finish({ kind: 'error', message: raw.message ?? 'The wait script failed.' });
          return;
        }
        try {
          const mutated = raw.state === undefined ? input.state : raw.state;
          const normalized = isRecord(mutated) && Object.keys(mutated).length === 0 ? null : mutated;
          const next = interpret(raw.value ?? null, normalized);
          if (next.kind !== 'error' && stateBytes(next.state) > SCRIPT_STATE_MAX_BYTES) {
            finish({ kind: 'error', message: `Wait state exceeds the ${SCRIPT_STATE_MAX_BYTES} byte limit.` });
            return;
          }
          finish(next);
        } catch {
          finish({ kind: 'error', message: 'The wait script returned a value that cannot be stored.' });
        }
      }
    });
    worker.on('error', (error) => {
      clearTimeout(timer);
      finish({ kind: 'error', message: error.message });
    });
    worker.on('exit', (code) => {
      if (!settled) {
        clearTimeout(timer);
        finish(code === 0
          ? { kind: 'error', message: 'The wait script ended without returning a result.' }
          : { kind: 'error', message: `The wait script worker exited unexpectedly (code ${code}).` });
      }
    });

    worker.postMessage({ type: 'run', code: input.code, state: input.state, nowMs: bridge.now() });
  });
}
