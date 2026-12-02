import type { GitCommandOptions, GitCommandResult } from './service-contracts.js';

export interface IntegrateGitPort {
  run: (cwd: string, args: string[], options?: GitCommandOptions) => Promise<GitCommandResult>;
  runNonInteractive?: (cwd: string, args: string[], options?: GitCommandOptions) => Promise<GitCommandResult>;
  runOrThrow: (cwd: string, args: string[], fallbackMessage?: string) => Promise<GitCommandResult>;
  ok: (result: GitCommandResult) => boolean;
  stdout: (result: GitCommandResult) => string;
  stderr: (result: GitCommandResult) => string;
  trimLines: (value: string) => string[];
  normalizePath: <Value>(value: Value) => Value | string;
  isPrimitiveString: (value: unknown) => value is string;
}

let current: IntegrateGitPort | null = null;

export const provideIntegrateGitPort = (port: IntegrateGitPort) => {
  current = port;
};

export const integrateGit = (): IntegrateGitPort => {
  if (!current) throw new Error('Integrate git runtime is not configured');
  return current;
};
