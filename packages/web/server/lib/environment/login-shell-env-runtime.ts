import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { clearAppImageArgv0FromProcessEnv } from '../inherited-env.js';
import { mergePathValues } from '../shared/path-utils.js';

const SHELL_PROBE_TIMEOUT_MS = 5_000;
const WINDOWS_PROBE_TIMEOUT_MS = 10_000;
const LOGIN_SHELL_ENV_MARKER = '__PIALO_ENV__';
const LOGIN_SHELL_ENV_COMMAND = `echo ${LOGIN_SHELL_ENV_MARKER}; env -0`;

export interface LoginShellEnvRuntimeOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  spawnSyncImpl?: typeof spawnSync;
  providedSnapshot?: () => NodeJS.ProcessEnv | null | undefined;
}

const isString = (value: unknown): value is string => typeof value === 'string';

const stripShellStartupOutput = (text: string) => {
  const markerLine = `${LOGIN_SHELL_ENV_MARKER}\n`;
  const markerIndex = text.lastIndexOf(markerLine);
  return markerIndex === -1 ? text : text.slice(markerIndex + markerLine.length);
};

const parseNullSeparatedEnvSnapshot = (raw: string): NodeJS.ProcessEnv | null => {
  if (raw.length === 0) return null;
  const result: NodeJS.ProcessEnv = {};
  for (const entry of raw.split('\0')) {
    if (!entry) continue;
    const index = entry.indexOf('=');
    if (index <= 0) continue;
    result[entry.slice(0, index)] = entry.slice(index + 1);
  }
  if (Object.keys(result).length === 0) return null;
  if (process.platform === 'win32' && !isString(result.PATH)) {
    const pathEntry = Object.entries(result).find(([key]) => key.toLowerCase() === 'path');
    if (pathEntry && isString(pathEntry[1])) result.PATH = pathEntry[1];
  }
  return result;
};

export const isExecutable = (filePath: string): boolean => {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === 'win32') {
      const ext = path.extname(filePath).toLowerCase();
      if (!ext) return true;
      return ['.exe', '.cmd', '.bat', '.com'].includes(ext);
    }
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const isWindowsAppsPwsh = (candidate: string): boolean => (
  process.platform === 'win32'
  && /\\microsoft\\windowsapps\\pwsh\.exe$/i.test(candidate.replace(/\//g, '\\'))
);

const isWindowsAppsAlias = (candidate: string): boolean => {
  if (!isWindowsAppsPwsh(candidate)) return false;
  try {
    fs.lstatSync(candidate);
    return true;
  } catch {
    return false;
  }
};

export const searchPathFor = (binaryName: string, searchPath = process.env.PATH || ''): string | null => {
  const trimmed = binaryName.trim();
  if (!trimmed) return null;
  const candidateNames: string[] = [];
  if (process.platform === 'win32' && !path.extname(trimmed)) {
    const pathExt = process.env.PATHEXT || process.env.PathExt || '.COM;.EXE;.BAT;.CMD';
    for (const rawExt of pathExt.split(';')) {
      const normalizedExt = rawExt.trim();
      if (!normalizedExt) continue;
      candidateNames.push(`${trimmed}${normalizedExt.startsWith('.') ? normalizedExt : `.${normalizedExt}`}`);
    }
  }
  candidateNames.push(trimmed);
  for (const directory of searchPath.split(path.delimiter).filter(Boolean)) {
    for (const candidateName of candidateNames) {
      const candidate = path.join(directory, candidateName);
      if (isExecutable(candidate) || isWindowsAppsAlias(candidate)) return candidate;
    }
  }
  return null;
};

export const createLoginShellEnvRuntime = (options: LoginShellEnvRuntimeOptions = {}) => {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const runSpawnSync = options.spawnSyncImpl ?? spawnSync;
  let cached: NodeJS.ProcessEnv | null | undefined;

  const windowsSnapshot = () => {
    const comspec = env.ComSpec || 'cmd.exe';
    try {
      const result = runSpawnSync(comspec, ['/d', '/s', '/c', 'set'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        timeout: WINDOWS_PROBE_TIMEOUT_MS,
      });
      if (result.status === 0 && isString(result.stdout) && result.stdout.length > 0) {
        return parseNullSeparatedEnvSnapshot(result.stdout.replace(/\r?\n/g, '\0'));
      }
    } catch {
      void 0;
    }
    return null;
  };

  const getSnapshot = () => {
    if (cached !== undefined) return cached;
    const provided = options.providedSnapshot?.();
    if (provided !== undefined) {
      cached = provided;
      return provided;
    }
    if (platform === 'win32') {
      cached = windowsSnapshot();
      return cached;
    }
    const shells = [env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter((value): value is string => Boolean(value));
    for (const shellPath of shells) {
      if (!isExecutable(shellPath)) continue;
      try {
        const result = runSpawnSync(shellPath, ['-lic', LOGIN_SHELL_ENV_COMMAND], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
          timeout: SHELL_PROBE_TIMEOUT_MS,
        });
        if (result.status !== 0) continue;
        const parsed = parseNullSeparatedEnvSnapshot(stripShellStartupOutput(result.stdout || ''));
        if (parsed) {
          cached = parsed;
          return parsed;
        }
      } catch {
        void 0;
      }
    }
    cached = null;
    return null;
  };

  const apply = () => {
    clearAppImageArgv0FromProcessEnv();
    const snapshot = getSnapshot();
    if (!snapshot) return;
    const skipKeys = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'ARGV0']);
    for (const [key, value] of Object.entries(snapshot)) {
      if (skipKeys.has(key)) continue;
      const existing = env[key];
      if (isString(existing) && existing.length > 0) continue;
      env[key] = value;
    }
    const currentPath = env.PATH || '';
    const shellPath = snapshot.PATH || '';
    if (!shellPath) return;
    env.PATH = mergePathValues(shellPath, currentPath, path.delimiter);
  };

  return { getSnapshot, apply };
};
