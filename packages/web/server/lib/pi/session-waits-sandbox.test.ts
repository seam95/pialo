import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SCRIPT_CODE_MAX_CHARS, runWaitScript, type WaitSandboxBridge } from './session-waits-sandbox.js';

let root = '';

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-sandbox-')));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const bridge = (overrides: Partial<WaitSandboxBridge> = {}): WaitSandboxBridge => ({
  sessionList: async () => 'Sessions on this machine:',
  sessionInfo: async () => 'status: idle',
  sessionRead: async () => '  user: hi',
  gitStatus: async () => ({ branch: 'main', head: 'abc1234', dirty: false }),
  now: () => 1_700_000_000_000,
  ...overrides,
});

describe('wait script sandbox', () => {
  test('returns continue with updated state, then wake when script returns non-empty string or { wake }', async () => {
    const first = await runWaitScript({
      code: 'if (!state) state = {}; state.runs = (state.runs ?? 0) + 1; return state.runs < 2 ? undefined : "build finished";',
      state: null,
      bridge: bridge(),
    });
    expect(first.kind).toBe('continue');
    if (first.kind === 'continue') expect(first.state).toEqual({ runs: 1 });

    const second = await runWaitScript({
      code: 'return "done";',
      state: { runs: 2 },
      bridge: bridge(),
    });
    expect(second).toEqual({ kind: 'wake', text: 'done', state: { runs: 2 } });

    const third = await runWaitScript({
      code: 'return { wake: "wake text", state: { next: 7 } };',
      state: null,
      bridge: bridge(),
    });
    expect(third).toEqual({ kind: 'wake', text: 'wake text', state: { next: 7 } });
  });

  test('forwards tools.sessionInfo / sessionList / sessionRead / gitStatus through read-only bridge', async () => {
    const calls: string[] = [];
    const result = await runWaitScript({
      code: `
        const info = await tools.sessionInfo('child-1');
        const list = await tools.sessionList({ linked: true });
        const page = await tools.sessionRead('child-1', { limit: 5 });
        const git = await tools.gitStatus();
        return info + '|' + list + '|' + page + '|' + git.branch + '|' + String(tools.now() > 0);
      `,
      state: null,
      bridge: bridge({
        sessionInfo: async (target) => {
          calls.push(`info:${target}`);
          return 'idle';
        },
        sessionList: async (options) => {
          calls.push(`list:${options ? 'opts' : 'none'}`);
          return 'roster';
        },
        sessionRead: async (target) => {
          calls.push(`read:${target}`);
          return 'page';
        },
        gitStatus: async () => {
          calls.push('git');
          return { branch: 'feat', head: null, dirty: true };
        },
      }),
    });
    expect(calls).toEqual(['info:child-1', 'list:opts', 'read:child-1', 'git']);
    if (result.kind === 'wake') {
      expect(result.text).toBe('idle|roster|page|feat|true');
    } else {
      expect.unreachable('expected a wake result');
    }
  });

  test('terminates an infinite loop within timeoutMs and returns error without stalling the main thread', async () => {
    const started = Date.now();
    const result = await runWaitScript({
      code: 'while (true) {}',
      state: null,
      bridge: bridge(),
      timeoutMs: 600,
    });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.kind).toBe('error');
    if (result.kind === 'error') expect(result.message.length).toBeGreaterThan(0);
  });

  test('keeps process, fs, require, fetch and constructor escapes out of the vm context', async () => {
    for (const snippet of [
      'return typeof process;',
      'return typeof require;',
      'return typeof fetch;',
    ]) {
      const result = await runWaitScript({ code: snippet, state: null, bridge: bridge() });
      expect(result.kind).toBe('wake');
      if (result.kind === 'wake') expect(result.text).toBe('undefined');
    }
    for (const snippet of [
      'return process.env.PATH;',
      'const escaped = globalThis.constructor.constructor("return process")(); return escaped.cwd;',
      'return typeof (await import("node:fs"));',
      'return tools.constructor.constructor("return process")().env;',
    ]) {
      const result = await runWaitScript({ code: snippet, state: null, bridge: bridge() });
      expect(result.kind).toBe('error');
    }
  });

  test('rejects code above 8,000 chars, state above 16 KiB, and truncates wake text at 4,000 chars', async () => {
    const longCode = `return "${'x'.repeat(SCRIPT_CODE_MAX_CHARS)}";`;
    const tooLong = await runWaitScript({ code: longCode, state: null, bridge: bridge() });
    expect(tooLong).toEqual({ kind: 'error', message: 'Script exceeds the 8000 character limit.' });

    const bigState = { blob: 'y'.repeat(17 * 1024) };
    const bigStateResult = await runWaitScript({ code: 'return true;', state: bigState, bridge: bridge() });
    expect(bigStateResult).toEqual({ kind: 'error', message: 'Wait state exceeds the 16384 byte limit.' });

    const stateResult = await runWaitScript({ code: 'return { state: { blob: "z".repeat(17 * 1024) } };', state: null, bridge: bridge() });
    expect(stateResult).toEqual({ kind: 'error', message: 'Wait state exceeds the 16384 byte limit.' });

    const wake = await runWaitScript({ code: `return "w".repeat(5_000) + "<script>";`, state: null, bridge: bridge() });
    if (wake.kind !== 'wake') throw new Error('expected wake');
    expect([...wake.text].length).toBeLessThanOrEqual(4_000);
    expect(wake.text).not.toContain('<');
    expect(wake.text.startsWith('w')).toBe(true);
  });
});
