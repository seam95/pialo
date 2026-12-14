import type * as fsPromises from 'node:fs/promises';
import type * as nodePath from 'node:path';

export type TerminalShellId = 'bash' | 'zsh' | 'sh' | 'fish' | 'pwsh' | 'powershell' | 'cmd' | 'dash' | 'ksh' | 'nu';
export type TerminalShellPreference = 'auto' | TerminalShellId;
export type TerminalLaunchMode = 'interactive' | 'command';

export interface TerminalShellLaunchOptions {
  mode?: TerminalLaunchMode | undefined;
  command?: string | null | undefined;
  loginShell?: boolean;
  platform?: NodeJS.Platform;
}

export interface TerminalShellResolverOptions {
  fs: { promises: Pick<typeof fsPromises, 'readFile'> };
  path: Pick<typeof nodePath, 'join'>;
  searchPathFor: (name: string, searchPath: string) => string | null;
  isExecutable: (candidate: string) => boolean;
  probeExecutable?: ((candidate: string) => Promise<boolean>) | undefined;
  buildAugmentedPath?: () => string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export type TerminalShellChoice = {
  id: 'auto';
  name: string;
  executable: string | null;
  supportsLogin: boolean;
} | {
  id: TerminalShellId;
  name: string;
  executable: string;
  supportsLogin: boolean;
};

export interface TerminalShellResolution {
  id: TerminalShellPreference;
  executables: AsyncIterable<string> | string[];
}

const TERMINAL_SHELL_IDS: TerminalShellId[] = ['bash', 'zsh', 'sh', 'fish', 'pwsh', 'powershell', 'cmd', 'dash', 'ksh', 'nu'];
const TERMINAL_SHELL_ID_SET = new Set<string>(TERMINAL_SHELL_IDS);
const isString = (value: unknown): value is string => String(value) === value;
const isShellText = (value: unknown): value is string => typeof value === 'string';
const isTerminalShellId = (value: string): value is TerminalShellId => TERMINAL_SHELL_ID_SET.has(value);

export const normalizeTerminalShell = (value: string | null | undefined) => {
  if (!isShellText(value)) return null;
  const normalized = value.trim().toLowerCase();
  return normalized === 'auto' || isTerminalShellId(normalized) ? normalized : null;
};

const shellIdFromPath = (value: string) => {
  const filename = String(value || '').replace(/\\/g, '/').split('/').pop()?.toLowerCase() || '';
  const id = filename.endsWith('.exe') ? filename.slice(0, -4) : filename;
  return isTerminalShellId(id) ? id : null;
};

const SHELL_LABELS = new Map<TerminalShellId, string>([
  ['pwsh', 'PowerShell'], ['powershell', 'Windows PowerShell'], ['cmd', 'Command Prompt'],
]);
const shellLabel = (id: TerminalShellId) => SHELL_LABELS.get(id) ?? id;

export const getTerminalShellLoginArgs = (executable: string, platform = process.platform) => {
  const id = shellIdFromPath(executable);
  if (id === 'bash' || id === 'zsh' || id === 'ksh') return ['-l'];
  if (id === 'fish' || id === 'nu') return ['--login'];
  if (id === 'pwsh' && platform !== 'win32') return ['-Login'];
  return null;
};

export const buildTerminalShellLaunch = (executable: string, { mode = 'interactive', command = null, loginShell = false, platform = process.platform }: TerminalShellLaunchOptions = {}) => {
  const loginArgs = loginShell ? getTerminalShellLoginArgs(executable, platform) : [];
  if (!loginArgs) throw new Error(`Terminal shell "${shellIdFromPath(executable) ?? executable}" does not support login mode`);

  if (mode === 'interactive') return { executable, args: loginArgs };

  const trimmedCommand = isString(command) ? command.trim() : '';
  if (!trimmedCommand) throw new Error('Terminal command is required');

  const id = shellIdFromPath(executable);
  if (id === 'nu') return { executable, args: [...loginArgs, '-c', trimmedCommand] };
  if (id === 'pwsh' || id === 'powershell') return { executable, args: [...loginArgs, '-Command', trimmedCommand] };
  if (id === 'cmd') return { executable, args: ['/d', '/s', '/c', trimmedCommand] };
  return { executable, args: [...loginArgs, '-i', '-c', trimmedCommand] };
};

export async function* terminalShellLaunches(resolution: TerminalShellResolution, loginShell: boolean, platform = process.platform) {
  for await (const executable of resolution.executables) {
    const login = resolution.id === 'auto' ? loginShell && Boolean(getTerminalShellLoginArgs(executable, platform)) : loginShell;
    yield { executable, loginShell: login };
  }
}

export const createTerminalShellResolver = ({ fs, path, searchPathFor, isExecutable, probeExecutable, buildAugmentedPath = () => env.PATH || '', platform = process.platform, env = process.env }: TerminalShellResolverOptions) => {
  const isWindowsAppsPwsh = (candidate: string) => (
    platform === 'win32'
    && /\\microsoft\\windowsapps\\pwsh\.exe$/i.test(candidate.replace(/\//g, '\\'))
  );
  const windowsAppsProbes = new Map<string, Promise<boolean>>();
  const probeWindowsAppsPwsh = (candidate: string) => {
    if (!probeExecutable) return Promise.resolve(false);
    let pending = windowsAppsProbes.get(candidate);
    if (!pending) {
      pending = probeExecutable(candidate);
      windowsAppsProbes.set(candidate, pending);
    }
    return pending;
  };

  const resolveExecutable = async (candidate: string | undefined) => {
    if (!candidate) return null;
    const value = String(candidate);
    const hasSeparator = value.includes('/') || value.includes('\\');
    const augmentedPath = hasSeparator ? '' : buildAugmentedPath();
    const found = hasSeparator ? value : searchPathFor(value, augmentedPath);
    if (found && isExecutable(found)) return found;
    if (isExecutable(value)) return value;
    if (found && isWindowsAppsPwsh(found) && await probeWindowsAppsPwsh(found)) {
      return found;
    }
    if (!found && platform === 'win32' && /^(?:pwsh|pwsh\.exe)$/i.test(value.trim())) {
      for (const dir of augmentedPath.split(';').map((entry) => entry.trim()).filter(Boolean)) {
        if (!/\\microsoft\\windowsapps$/i.test(dir.replace(/\//g, '\\').replace(/\\+$/, ''))) continue;
        const alias = `${dir.replace(/[\\/]+$/, '')}\\pwsh.exe`;
        if (await probeWindowsAppsPwsh(alias)) return alias;
      }
    }
    return null;
  };

  const defaultCandidates = () => platform === 'win32'
    ? [
        env.PIALO_TERMINAL_SHELL,
        env.SHELL,
        env.ComSpec,
        path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        'pwsh.exe',
        'powershell.exe',
        'cmd.exe',
      ]
    : [env.PIALO_TERMINAL_SHELL, env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh', 'zsh', 'bash', 'sh'];

  const resolveCandidates = async function* (
    candidates: (string | undefined)[],
    cache = new Map<string | undefined, Promise<string | null>>(),
    seen = new Set<string>(),
  ) {
    for (const candidate of candidates) {
      if (!cache.has(candidate)) cache.set(candidate, resolveExecutable(candidate));
      const executable = await cache.get(candidate);
      if (executable && !seen.has(executable)) {
        seen.add(executable);
        yield executable;
      }
    }
  };

  const candidatesForList = async () => {
    let configuredShells: string[] = [];
    if (platform !== 'win32') {
      try {
        const contents = await fs.promises.readFile('/etc/shells', 'utf8');
        configuredShells = contents
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#'));
      } catch { configuredShells = []; }
    }

    return platform === 'win32'
      ? [...defaultCandidates(), ...TERMINAL_SHELL_IDS]
      : [env.PIALO_TERMINAL_SHELL, env.SHELL, ...configuredShells, ...TERMINAL_SHELL_IDS, '/bin/zsh', '/bin/bash', '/bin/sh'];
  };

  const list = async () => {
    const cache = new Map<string | undefined, Promise<string | null>>();
    let autoExecutable: string | null = null;
    for await (const executable of resolveCandidates(defaultCandidates(), cache)) {
      autoExecutable = executable;
      break;
    }
    const byId = new Map<TerminalShellPreference, TerminalShellChoice>([
      ['auto', {
        id: 'auto',
        name: 'Auto',
        executable: autoExecutable,
        supportsLogin: Boolean(autoExecutable && getTerminalShellLoginArgs(autoExecutable, platform)),
      }],
    ]);
    for await (const executable of resolveCandidates(await candidatesForList(), cache)) {
      const id = shellIdFromPath(executable);
      if (id && !byId.has(id)) {
        byId.set(id, { id, name: shellLabel(id), executable, supportsLogin: Boolean(getTerminalShellLoginArgs(executable, platform)) });
      }
    }
    return [...byId.values()];
  };

  const autoExecutables = async function* (loginShell: boolean) {
    const candidates = defaultCandidates();
    if (!loginShell) { yield* resolveCandidates(candidates); return; }
    const cache = new Map<string | undefined, Promise<string | null>>();
    const seen = new Set<string>();
    yield* resolveCandidates(candidates.filter((candidate) => candidate && getTerminalShellLoginArgs(candidate, platform)), cache, seen);
    yield* resolveCandidates(candidates, cache, seen);
  };

  const resolve = async (preference: string | null | undefined, { loginShell = false }: { loginShell?: boolean } = {}): Promise<TerminalShellResolution> => {
    const normalized = normalizeTerminalShell(preference ?? 'auto');
    if (!normalized) throw new Error('Invalid terminal shell');
    if (normalized === 'auto') return { id: 'auto', executables: autoExecutables(loginShell) };
    const candidates = (await candidatesForList()).filter((candidate) => candidate && shellIdFromPath(candidate) === normalized);
    for await (const executable of resolveCandidates(candidates)) {
      if (shellIdFromPath(executable) === normalized) return { id: normalized, executables: [executable] };
    }
    throw new Error(`Terminal shell "${normalized}" is not available`);
  };

  return { list, resolve };
};
