import { execSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import type { McpStdioServerConfig } from '@earendil-works/pi-mcp';
import { getShellConfig, SHELL_COMMAND_ENV_VAR, type ShellConfig } from '@earendil-works/pi-coding-agent';

import { canonicalMcpJson, fingerprintMcpEntry } from './mcp-config.js';

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_VAR_NAME_PREFIX_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
const PACKAGE_RUNNER_COMMANDS = new Set(['npx', 'uvx', 'pnpx', 'docker', 'bunx', 'pipx']);
const PACKAGE_PATH_SEGMENTS = ['/node_modules/', '/.npm/', '/.pnpm/', '/.bun/install/', '/site-packages/', '/dist-packages/', '/mcp-npm/'];
const SHELL_COMMAND_TIMEOUT_MS = 10_000;

export type McpCommandRunner = (command: string) => string | undefined;

export interface McpStdioStaticPlan {
  command: string;
  args: string[];
  cwd: string;
  configFingerprint: string;
  staticEnvHash: string;
  hasDynamicEnv: boolean;
  resolveRuntimeEnv: () => Record<string, string>;
}

type TemplatePart = { type: 'literal'; value: string } | { type: 'env'; name: string };

function appendLiteral(parts: TemplatePart[], value: string): void {
  if (value) parts.push({ type: 'literal', value });
}

function parseTemplate(config: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let index = 0;
  while (index < config.length) {
    const dollarIndex = config.indexOf('$', index);
    if (dollarIndex < 0) {
      appendLiteral(parts, config.slice(index));
      break;
    }
    appendLiteral(parts, config.slice(index, dollarIndex));
    const nextChar = config[dollarIndex + 1];
    if (nextChar === '$' || nextChar === '!') {
      appendLiteral(parts, nextChar);
      index = dollarIndex + 2;
      continue;
    }
    if (nextChar === '{') {
      const endIndex = config.indexOf('}', dollarIndex + 2);
      if (endIndex < 0) {
        appendLiteral(parts, '$');
        index = dollarIndex + 1;
        continue;
      }
      const name = config.slice(dollarIndex + 2, endIndex);
      if (ENV_VAR_NAME_RE.test(name)) {
        parts.push({ type: 'env', name });
      } else {
        appendLiteral(parts, config.slice(dollarIndex, endIndex + 1));
      }
      index = endIndex + 1;
      continue;
    }
    const match = config.slice(dollarIndex + 1).match(ENV_VAR_NAME_PREFIX_RE);
    if (match) {
      parts.push({ type: 'env', name: match[0] });
      index = dollarIndex + 1 + match[0].length;
      continue;
    }
    appendLiteral(parts, '$');
    index = dollarIndex + 1;
  }
  return parts;
}

function envValueOf(name: string, env: NodeJS.ProcessEnv | undefined): string | undefined {
  return env?.[name] || process.env[name] || undefined;
}

function resolveTemplate(parts: TemplatePart[], env: NodeJS.ProcessEnv | undefined): string | undefined {
  let resolved = '';
  for (const part of parts) {
    if (part.type === 'literal') {
      resolved += part.value;
      continue;
    }
    const value = envValueOf(part.name, env);
    if (value === undefined) return undefined;
    resolved += value;
  }
  return resolved;
}

function missingEnvNames(parts: TemplatePart[], env: NodeJS.ProcessEnv | undefined): string[] {
  const names: string[] = [];
  for (const part of parts) {
    if (part.type === 'env' && !names.includes(part.name) && envValueOf(part.name, env) === undefined) {
      names.push(part.name);
    }
  }
  return names;
}

type ShellRun = { executed: boolean; value: string | undefined };

export interface McpShellRunnerDependencies {
  platform: NodeJS.Platform;
  configuredShell: () => ShellConfig;
  spawn: typeof spawnSync;
  exec: typeof execSync;
}

const runWithConfiguredShell = (deps: McpShellRunnerDependencies, command: string): ShellRun => {
  try {
    const { shell, args, commandTransport } = deps.configuredShell();
    const transport = commandTransport ?? 'argv';
    const fromStdin = transport === 'stdin';
    const result = deps.spawn(shell, transport === 'argv' ? [...args, command] : args, {
      encoding: 'utf-8',
      env: transport === 'env' ? { ...process.env, [SHELL_COMMAND_ENV_VAR]: command } : undefined,
      input: fromStdin ? command : undefined,
      timeout: SHELL_COMMAND_TIMEOUT_MS,
      stdio: [fromStdin ? 'pipe' : 'ignore', 'pipe', 'ignore'],
      shell: false,
      windowsHide: true,
    });
    if (result.error) return { executed: !('code' in result.error && result.error.code === 'ENOENT'), value: undefined };
    if (result.status !== 0) return { executed: true, value: undefined };
    return { executed: true, value: (result.stdout ?? '').trim() || undefined };
  } catch {
    return { executed: false, value: undefined };
  }
};

const runWithDefaultShell = (exec: typeof execSync, command: string): string | undefined => {
  try {
    const output = exec(command, {
      encoding: 'utf-8',
      timeout: SHELL_COMMAND_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return output.trim() || undefined;
  } catch {
    return undefined;
  }
};

export function createMcpShellRunner(deps: McpShellRunnerDependencies): McpCommandRunner {
  return (command) => {
    if (deps.platform === 'win32') {
      const configured = runWithConfiguredShell(deps, command);
      if (configured.executed) return configured.value;
    }
    return runWithDefaultShell(deps.exec, command);
  };
}

const runShellCommand = createMcpShellRunner({
  platform: process.platform,
  configuredShell: () => getShellConfig(),
  spawn: spawnSync,
  exec: execSync,
});

export function resolveMcpConfigValueOrThrow(
  value: string,
  description: string,
  env?: NodeJS.ProcessEnv,
  runCommand: McpCommandRunner = runShellCommand,
): string {
  if (value.startsWith('!')) {
    const command = value.slice(1);
    const output = runCommand(command);
    if (output !== undefined) return output;
    throw new Error(`Failed to resolve ${description} from shell command: ${command}`);
  }
  const parts = parseTemplate(value);
  const resolved = resolveTemplate(parts, env);
  if (resolved !== undefined) return resolved;
  const missing = missingEnvNames(parts, env);
  throw new Error(
    `Failed to resolve ${description} from environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`,
  );
}

export function expandMcpHome(value: string, home: string = os.homedir()): string {
  if (value === '~') return home;
  if (value.startsWith('~/') || (process.platform === 'win32' && value.startsWith('~\\'))) {
    return path.join(home, value.slice(2));
  }
  return value;
}

export function isDynamicMcpValue(value: string): boolean {
  return value.startsWith('!');
}

function hasPackageInstallPath(value: string): boolean {
  const normalized = value.replace(/\\/g, '/');
  return PACKAGE_PATH_SEGMENTS.some((segment) => normalized.includes(segment));
}

export function isLocalScriptMcpCommand(command: string, args: readonly string[] = []): boolean {
  if (PACKAGE_RUNNER_COMMANDS.has(path.basename(command))) return false;
  if (hasPackageInstallPath(command) || args.some(hasPackageInstallPath)) return false;
  return true;
}

function isRelativePathToken(token: string): boolean {
  return token === '.'
    || token === '..'
    || token.startsWith('./')
    || token.startsWith('../')
    || token.startsWith('.\\')
    || token.startsWith('..\\');
}

function hasRelativePathArgument(token: string): boolean {
  if (isRelativePathToken(token)) return true;
  const separator = token.indexOf('=');
  return separator > 0 && isRelativePathToken(token.slice(separator + 1));
}

export interface McpStdioCwdConfig {
  command: string;
  args?: readonly string[] | undefined;
  cwd?: string | undefined;
}

export function isCwdDependentMcpConfig(config: McpStdioCwdConfig): boolean {
  if (config.cwd !== undefined && config.cwd.trim().length > 0) {
    return !path.isAbsolute(expandMcpHome(config.cwd));
  }
  if (isRelativePathToken(config.command)) return true;
  return (config.args ?? []).some(hasRelativePathArgument);
}

export function resolveHttpHeaders(
  headers: Record<string, string> | undefined,
  serverName: string,
  env?: NodeJS.ProcessEnv,
  runCommand?: McpCommandRunner,
) {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    resolved[key] = resolveMcpConfigValueOrThrow(value, `MCP server "${serverName}" header "${key}"`, env, runCommand);
  }
  return resolved;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function resolveStdioStaticPlan(input: {
  name: string;
  config: McpStdioServerConfig;
  baseCwd: string;
  env?: NodeJS.ProcessEnv;
  runCommand?: McpCommandRunner;
}): McpStdioStaticPlan {
  const { name, config, baseCwd, env, runCommand } = input;
  const args: string[] = config.args ?? [];
  const configEnv: Record<string, string> = config.env ?? {};
  const envEntries = Object.entries(configEnv);
  const descriptionOf = (key: string): string => `MCP server "${name}" env "${key}"`;
  const staticEnv: Record<string, string> = {};
  let hasDynamicEnv = false;
  for (const [key, value] of envEntries) {
    if (isDynamicMcpValue(value)) {
      hasDynamicEnv = true;
      continue;
    }
    staticEnv[key] = resolveMcpConfigValueOrThrow(value, descriptionOf(key), env, runCommand);
  }
  return {
    command: expandMcpHome(config.command),
    args: args.map((arg) => expandMcpHome(arg)),
    cwd: path.resolve(baseCwd, expandMcpHome(config.cwd ?? '.')),
    configFingerprint: fingerprintMcpEntry(name, config),
    staticEnvHash: Object.keys(staticEnv).length === 0 ? '' : sha256(canonicalMcpJson(staticEnv)),
    hasDynamicEnv,
    resolveRuntimeEnv: () => Object.fromEntries(
      envEntries.map(([key, value]) => [key, resolveMcpConfigValueOrThrow(value, descriptionOf(key), env, runCommand)]),
    ),
  };
}

export function computeMcpCatalogKey(input: {
  serverName: string;
  configFingerprint: string;
  resolvedCwd: string;
  staticEnvHash: string;
}): string {
  return sha256(canonicalMcpJson(input));
}
