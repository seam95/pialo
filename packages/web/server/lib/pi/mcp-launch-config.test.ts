import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import type { ShellConfig } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  computeMcpCatalogKey,
  createMcpShellRunner,
  expandMcpHome,
  isCwdDependentMcpConfig,
  isDynamicMcpValue,
  isLocalScriptMcpCommand,
  resolveHttpHeaders,
  resolveMcpConfigValueOrThrow,
  resolveStdioStaticPlan,
} from './mcp-launch-config.js';

const neverRun = vi.fn((): undefined => {
  throw new Error('shell must not run');
});

beforeEach(() => {
  neverRun.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('resolveMcpConfigValueOrThrow', () => {
  test('literals, escapes and malformed references stay as written', () => {
    expect(resolveMcpConfigValueOrThrow('plain', 'd', {}, neverRun)).toBe('plain');
    expect(resolveMcpConfigValueOrThrow('$$', 'd', {}, neverRun)).toBe('$');
    expect(resolveMcpConfigValueOrThrow('$$HOME', 'd', {}, neverRun)).toBe('$HOME');
    expect(resolveMcpConfigValueOrThrow('$!', 'd', {}, neverRun)).toBe('!');
    expect(resolveMcpConfigValueOrThrow('${1BAD}', 'd', {}, neverRun)).toBe('${1BAD}');
    expect(resolveMcpConfigValueOrThrow('${}', 'd', {}, neverRun)).toBe('${}');
    expect(resolveMcpConfigValueOrThrow('${X', 'd', {}, neverRun)).toBe('${X');
    expect(resolveMcpConfigValueOrThrow('a$', 'd', {}, neverRun)).toBe('a$');
    expect(resolveMcpConfigValueOrThrow('', 'd', {}, neverRun)).toBe('');
  });

  test('${NAME} and bare $NAME read the environment', () => {
    const env = { VAR: 'x', OTHER: 'y' };
    expect(resolveMcpConfigValueOrThrow('${VAR}', 'd', env, neverRun)).toBe('x');
    expect(resolveMcpConfigValueOrThrow('a${VAR}b', 'd', env, neverRun)).toBe('axb');
    expect(resolveMcpConfigValueOrThrow('a$VAR-b', 'd', env, neverRun)).toBe('ax-b');
    expect(resolveMcpConfigValueOrThrow('$VAR$OTHER', 'd', env, neverRun)).toBe('xy');
    expect(resolveMcpConfigValueOrThrow('${VAR}${OTHER}', 'd', env, neverRun)).toBe('xy');
  });

  test('the env argument wins over process.env and an empty string falls back to it', () => {
    vi.stubEnv('PIALO_TEST_MCP_VAR', 'from-process');
    expect(resolveMcpConfigValueOrThrow('$PIALO_TEST_MCP_VAR', 'd', { PIALO_TEST_MCP_VAR: 'from-argument' }, neverRun))
      .toBe('from-argument');
    expect(resolveMcpConfigValueOrThrow('$PIALO_TEST_MCP_VAR', 'd', { PIALO_TEST_MCP_VAR: '' }, neverRun))
      .toBe('from-process');
    expect(resolveMcpConfigValueOrThrow('$PIALO_TEST_MCP_VAR', 'd', {}, neverRun)).toBe('from-process');
  });

  test('a !command resolves through the injected runner without the exclamation mark', () => {
    const runCommand = vi.fn((command: string) => (command === 'echo ok' ? 'ok' : undefined));
    expect(resolveMcpConfigValueOrThrow('!echo ok', 'd', {}, runCommand)).toBe('ok');
    expect(runCommand).toHaveBeenCalledWith('echo ok');
    expect(neverRun).not.toHaveBeenCalled();
  });

  test('error messages match the upstream wording', () => {
    expect(() => resolveMcpConfigValueOrThrow('!exit 1', 'token', {}, () => undefined))
      .toThrow('Failed to resolve token from shell command: exit 1');
    expect(() => resolveMcpConfigValueOrThrow('${MISSING}', 'token', {}, neverRun))
      .toThrow('Failed to resolve token from environment variable: MISSING');
    expect(() => resolveMcpConfigValueOrThrow('${A}${B}$A', 'token', {}, neverRun))
      .toThrow('Failed to resolve token from environment variables: A, B');
  });
});

describe('expandMcpHome', () => {
  test('~ and ~/... expand to the home directory and anything else stays', () => {
    expect(expandMcpHome('~', '/home/me')).toBe('/home/me');
    expect(expandMcpHome('~/tools', '/home/me')).toBe(path.join('/home/me', 'tools'));
    expect(expandMcpHome('~other/tools', '/home/me')).toBe('~other/tools');
    expect(expandMcpHome('relative/path', '/home/me')).toBe('relative/path');
    expect(expandMcpHome('', '/home/me')).toBe('');
    expect(expandMcpHome('~')).toBe(os.homedir());
  });
});

describe('isDynamicMcpValue', () => {
  test('only a leading exclamation mark makes a value dynamic', () => {
    expect(isDynamicMcpValue('!vault token')).toBe(true);
    expect(isDynamicMcpValue('!')).toBe(true);
    expect(isDynamicMcpValue('a!b')).toBe(false);
    expect(isDynamicMcpValue('$HOME')).toBe(false);
  });
});

describe('isLocalScriptMcpCommand', () => {
  test('interpreters, relative and absolute paths are local', () => {
    for (const command of ['node', 'python', 'python3', 'bun', 'deno', 'ruby', 'bash', 'sh']) {
      expect(isLocalScriptMcpCommand(command)).toBe(true);
    }
    for (const command of ['./server.js', '../bin/server', '/usr/local/bin/server']) {
      expect(isLocalScriptMcpCommand(command)).toBe(true);
    }
    expect(isLocalScriptMcpCommand('some-unknown-binary')).toBe(true);
  });

  test('package runners and containers are package commands, wherever they live', () => {
    for (const command of ['npx', 'uvx', 'pnpx', 'docker', 'bunx', 'pipx', '/usr/local/bin/npx']) {
      expect(isLocalScriptMcpCommand(command)).toBe(false);
    }
  });

  test('interpreters launching installed package paths are treated as package commands', () => {
    expect(isLocalScriptMcpCommand('node', ['/Users/me/.config/magpie/mcp-npm/abc/node_modules/tavily-mcp/build/index.js'])).toBe(false);
    expect(isLocalScriptMcpCommand('python3', ['/opt/venv/lib/python3.12/site-packages/my_mcp/server.py'])).toBe(false);
    expect(isLocalScriptMcpCommand('node', ['./server.js'])).toBe(true);
    expect(isLocalScriptMcpCommand('node', ['/Users/me/projects/my-mcp/dist/index.js'])).toBe(true);
  });
});

describe('isCwdDependentMcpConfig', () => {
  test('flags relative cwd, relative command, and relative flag arguments', () => {
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['/abs/server.js'] })).toBe(false);
    expect(isCwdDependentMcpConfig({ command: 'npx', args: ['-y', '@pkg/server'] })).toBe(false);
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['/abs/server.js'], cwd: '/opt/mcp' })).toBe(false);
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['/abs/server.js'], cwd: './sub' })).toBe(true);
    expect(isCwdDependentMcpConfig({ command: './bin/server' })).toBe(true);
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['./server.js'] })).toBe(true);
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['--root=.'] })).toBe(true);
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['--config=./mcp.json'] })).toBe(true);
    expect(isCwdDependentMcpConfig({ command: 'node', args: ['--dir=../shared'] })).toBe(true);
  });
});

describe('resolveHttpHeaders', () => {
  test('expands every header value against the environment', () => {
    const headers = resolveHttpHeaders(
      { Authorization: 'Bearer ${PIALO_TEST_MCP_TOKEN}', 'X-Static': 'fixed' },
      'docs',
      { PIALO_TEST_MCP_TOKEN: 'abc' },
      neverRun,
    );
    expect(headers).toEqual({ Authorization: 'Bearer abc', 'X-Static': 'fixed' });
  });

  test('missing headers resolve to an empty object', () => {
    expect(resolveHttpHeaders(undefined, 'docs', {}, neverRun)).toEqual({});
  });

  test('a missing variable names the server and the header', () => {
    expect(() => resolveHttpHeaders({ Authorization: '${MISSING}' }, 'docs', {}, neverRun))
      .toThrow('Failed to resolve MCP server "docs" header "Authorization" from environment variable: MISSING');
  });
});

describe('resolveStdioStaticPlan', () => {
  let root = '';

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-launch-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('dynamic env commands run only when the runtime env is resolved', () => {
    const marker = path.join(root, 'marker');
    const runCommand = vi.fn((command: string): string => {
      fs.writeFileSync(marker, command);
      return 'touched';
    });
    const plan = resolveStdioStaticPlan({
      name: 'srv',
      config: { command: 'node', args: ['server.js'], env: { STATIC: 'a', TOKEN: `!touch ${marker}` } },
      baseCwd: root,
      env: {},
      runCommand,
    });
    expect(fs.existsSync(marker)).toBe(false);
    expect(runCommand).not.toHaveBeenCalled();
    expect(plan.hasDynamicEnv).toBe(true);

    expect(plan.resolveRuntimeEnv()).toEqual({ STATIC: 'a', TOKEN: 'touched' });
    expect(fs.existsSync(marker)).toBe(true);
  });

  test('the runtime env is resolved again on every call', () => {
    let calls = 0;
    const plan = resolveStdioStaticPlan({
      name: 'srv',
      config: { command: 'node', env: { TOKEN: '!mint' } },
      baseCwd: root,
      env: {},
      runCommand: () => `token-${(calls += 1)}`,
    });
    expect(plan.resolveRuntimeEnv()).toEqual({ TOKEN: 'token-1' });
    expect(plan.resolveRuntimeEnv()).toEqual({ TOKEN: 'token-2' });
  });

  test('a failing dynamic command throws the upstream message at spawn time', () => {
    const plan = resolveStdioStaticPlan({
      name: 'srv',
      config: { command: 'node', env: { TOKEN: '!vault token' } },
      baseCwd: root,
      env: {},
      runCommand: () => undefined,
    });
    expect(plan.hasDynamicEnv).toBe(true);
    expect(() => plan.resolveRuntimeEnv())
      .toThrow('Failed to resolve MCP server "srv" env "TOKEN" from shell command: vault token');
  });

  test('staticEnvHash follows static env only', () => {
    const planOf = (env: Record<string, string>): string => resolveStdioStaticPlan({
      name: 'srv',
      config: { command: 'node', env },
      baseCwd: root,
      env: {},
      runCommand: () => 't',
    }).staticEnvHash;
    expect(planOf({ A: '1', D: '!cmd-one' })).toBe(planOf({ A: '1', D: '!cmd-two' }));
    expect(planOf({ A: '1', D: '!cmd-one' })).toBe(planOf({ D: '!other', A: '1' }));
    expect(planOf({ A: '1', D: '!cmd-one' })).not.toBe(planOf({ A: '2', D: '!cmd-one' }));
    expect(planOf({ A: '1', B: '2' })).not.toBe(planOf({ A: '1' }));
    expect(planOf({})).toBe('');
    expect(planOf({ D: '!only-dynamic' })).toBe('');
    expect(planOf({ A: '1' })).toMatch(/^[0-9a-f]{64}$/);
  });

  test('hasDynamicEnv is false without dynamic values', () => {
    const plan = resolveStdioStaticPlan({
      name: 'srv',
      config: { command: 'node', env: { A: '1' } },
      baseCwd: root,
      env: {},
    });
    expect(plan.hasDynamicEnv).toBe(false);
    expect(plan.resolveRuntimeEnv()).toEqual({ A: '1' });
    expect(resolveStdioStaticPlan({ name: 'srv', config: { command: 'node' }, baseCwd: root, env: {} }).hasDynamicEnv)
      .toBe(false);
  });

  test('command, args and cwd get home expansion only', () => {
    vi.stubEnv('PIALO_TEST_MCP_HOME', '/never');
    const plan = resolveStdioStaticPlan({
      name: 'srv',
      config: { command: '${PIALO_TEST_MCP_HOME}/bin/node', args: ['${PIALO_TEST_MCP_HOME}/server.js', '~/config'], cwd: 'sub' },
      baseCwd: root,
      env: {},
    });
    expect(plan.command).toBe('${PIALO_TEST_MCP_HOME}/bin/node');
    expect(plan.args).toEqual(['${PIALO_TEST_MCP_HOME}/server.js', path.join(os.homedir(), 'config')]);
    expect(plan.cwd).toBe(path.join(root, 'sub'));
    expect(resolveStdioStaticPlan({ name: 'srv', config: { command: 'node' }, baseCwd: root, env: {} }).cwd).toBe(root);
    expect(resolveStdioStaticPlan({ name: 'srv', config: { command: 'node', cwd: '~' }, baseCwd: root, env: {} }).cwd)
      .toBe(os.homedir());
  });

  test('a static env value that cannot be resolved fails when the plan is built', () => {
    expect(() => resolveStdioStaticPlan({
      name: 'srv',
      config: { command: 'node', env: { A: '${PIALO_TEST_MCP_MISSING}' } },
      baseCwd: root,
      env: {},
    })).toThrow('Failed to resolve MCP server "srv" env "A" from environment variable: PIALO_TEST_MCP_MISSING');
  });

  test('the config fingerprint is the entry fingerprint of the whole config', () => {
    const config = { command: 'node', env: { A: '1' } };
    const plan = resolveStdioStaticPlan({ name: 'srv', config, baseCwd: root, env: {} });
    expect(plan.configFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(resolveStdioStaticPlan({ name: 'srv', config: { ...config, env: { A: '2' } }, baseCwd: root, env: {} }).configFingerprint)
      .not.toBe(plan.configFingerprint);
  });
});

describe('computeMcpCatalogKey', () => {
  const base = { serverName: 'srv', configFingerprint: 'fp', resolvedCwd: '/project', staticEnvHash: 'hash' };

  test('the key is stable for the same inputs regardless of property order', () => {
    expect(computeMcpCatalogKey(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(computeMcpCatalogKey({ staticEnvHash: 'hash', resolvedCwd: '/project', configFingerprint: 'fp', serverName: 'srv' }))
      .toBe(computeMcpCatalogKey(base));
  });

  test('every input changes the key', () => {
    const key = computeMcpCatalogKey(base);
    expect(computeMcpCatalogKey({ ...base, serverName: 'other' })).not.toBe(key);
    expect(computeMcpCatalogKey({ ...base, configFingerprint: 'fp2' })).not.toBe(key);
    expect(computeMcpCatalogKey({ ...base, resolvedCwd: '/elsewhere' })).not.toBe(key);
    expect(computeMcpCatalogKey({ ...base, staticEnvHash: 'hash2' })).not.toBe(key);
  });

  test('a changed static env value changes the key and a dynamic command is never run for it', () => {
    const runCommand = vi.fn((): string => `token-${Math.random()}`);
    const keyOf = (env: Record<string, string>): string => {
      const plan = resolveStdioStaticPlan({ name: 'srv', config: { command: 'node', env }, baseCwd: '/project', env: {}, runCommand });
      return computeMcpCatalogKey({
        serverName: 'srv',
        configFingerprint: plan.configFingerprint,
        resolvedCwd: plan.cwd,
        staticEnvHash: plan.staticEnvHash,
      });
    };
    const env = { A: '1', TOKEN: '!mint' };
    expect(keyOf(env)).toBe(keyOf(env));
    expect(runCommand).not.toHaveBeenCalled();
    expect(keyOf({ ...env, A: '2' })).not.toBe(keyOf(env));
  });
});

describe('the default shell runner on Windows', () => {
  const spawnResult = (partial: { status: number | null; stdout: string; error?: Error }): ReturnType<typeof spawnSync> => ({
    pid: 1,
    output: [],
    stderr: '',
    signal: null,
    ...partial,
  });
  const configured = (shell: ShellConfig) => vi.fn(() => shell);
  const spawn = vi.fn<typeof spawnSync>();
  const exec = vi.fn<typeof execSync>();

  beforeEach(() => {
    spawn.mockReset();
    exec.mockReset();
  });

  test('a !command goes through the configured shell with its transport and falls back when that shell is missing', () => {
    spawn.mockReturnValueOnce(spawnResult({ status: 0, stdout: '  token-from-pwsh\n' }));
    exec.mockReturnValueOnce('fallback');
    const run = createMcpShellRunner({
      platform: 'win32',
      configuredShell: configured({ shell: 'pwsh.exe', args: ['-NoProfile'], commandTransport: 'stdin' }),
      spawn,
      exec,
    });
    expect(run('echo hi')).toBe('token-from-pwsh');
    expect(spawn).toHaveBeenCalledWith('pwsh.exe', ['-NoProfile'], expect.objectContaining({ input: 'echo hi', shell: false, windowsHide: true }));

    spawn.mockReturnValueOnce(spawnResult({ status: null, stdout: '', error: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) }));
    expect(run('printf fallback')).toBe('fallback');
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledWith('printf fallback', expect.anything());
  });

  test('a configured shell that exits non-zero reports failure without falling back', () => {
    spawn.mockReturnValueOnce(spawnResult({ status: 1, stdout: '' }));
    const run = createMcpShellRunner({ platform: 'win32', configuredShell: configured({ shell: 'pwsh.exe', args: ['-c'], commandTransport: 'argv' }), spawn, exec });
    expect(run('echo hi')).toBeUndefined();
    expect(exec).not.toHaveBeenCalled();
  });

  test('other platforms use the default shell directly', () => {
    exec.mockReturnValueOnce('direct');
    const run = createMcpShellRunner({ platform: 'darwin', configuredShell: configured({ shell: 'pwsh.exe', args: [], commandTransport: 'argv' }), spawn, exec });
    expect(run('printf direct')).toBe('direct');
    expect(spawn).not.toHaveBeenCalled();
  });
});
