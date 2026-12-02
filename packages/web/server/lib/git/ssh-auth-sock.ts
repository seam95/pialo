import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const gpgconfCandidates = ['gpgconf', '/opt/homebrew/bin/gpgconf', '/usr/local/bin/gpgconf'];
const gpgAgentLaunchesWithoutSocket = new Set<string>();
let inFlight: Promise<string | null> | null = null;
let retryAfter = 0;

export interface ResolveSshAuthSockOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  execFileImpl?: typeof execFileAsync;
  timeoutMs?: number;
  homeDir?: string;
  now?: () => number;
  failedRetryMs?: number;
}

export const resetSshAuthSockState = () => {
  inFlight = null;
  retryAfter = 0;
  gpgAgentLaunchesWithoutSocket.clear();
};

const isSocketPath = async (candidate: string) => {
  if (!candidate) return false;
  try {
    const stat = await fs.promises.stat(candidate);
    return stat.isSocket();
  } catch {
    return false;
  }
};

const resolveNow = async ({
  env = process.env,
  platform = process.platform,
  execFileImpl = execFileAsync,
  timeoutMs = 3_000,
  homeDir = os.homedir(),
  now = Date.now,
  failedRetryMs = 60_000,
}: ResolveSshAuthSockOptions) => {
  const existing = (env.SSH_AUTH_SOCK || '').trim();
  if (existing) return existing;
  if (platform === 'win32') return null;

  const gpgSock = path.join(homeDir, '.gnupg', 'S.gpg-agent.ssh');
  if (await isSocketPath(gpgSock)) return gpgSock;

  const runGpgconf = async (args: string[]) => {
    for (const candidate of gpgconfCandidates) {
      try {
        const { stdout } = await execFileImpl(candidate, args, {
          timeout: timeoutMs,
          windowsHide: true,
          encoding: 'utf8',
        });
        return String(stdout || '');
      } catch {
        continue;
      }
    }
    return '';
  };

  const candidate = (await runGpgconf(['--list-dirs', 'agent-ssh-socket'])).trim();
  if (candidate && await isSocketPath(candidate)) return candidate;

  if (candidate && !gpgAgentLaunchesWithoutSocket.has(candidate)) {
    const beforeLaunch = now();
    await runGpgconf(['--launch', 'gpg-agent']);
    const retried = (await runGpgconf(['--list-dirs', 'agent-ssh-socket'])).trim();
    if (retried && await isSocketPath(retried)) return retried;
    if (now() - beforeLaunch >= 0) {
      gpgAgentLaunchesWithoutSocket.add(candidate);
      retryAfter = now() + failedRetryMs;
    }
    return null;
  }

  retryAfter = now() + failedRetryMs;
  return null;
};

export const resolveSshAuthSock = (options: ResolveSshAuthSockOptions = {}): Promise<string | null> => {
  const existing = (options.env ?? process.env).SSH_AUTH_SOCK?.trim();
  if (existing) return Promise.resolve(existing);
  if ((options.platform ?? process.platform) === 'win32') return Promise.resolve(null);
  const now = options.now ?? Date.now;
  if (now() < retryAfter) return Promise.resolve(null);
  if (inFlight) return inFlight;

  const pending = resolveNow(options).finally(() => {
    if (inFlight === pending) inFlight = null;
  });
  inFlight = pending;
  return pending;
};
