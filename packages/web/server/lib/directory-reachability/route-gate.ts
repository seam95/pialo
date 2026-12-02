import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from '../shared/http-contracts.js';
import { directoryReachability, type DirectoryReachabilityRuntime } from './index.js';

const isString = (value: unknown): value is string => typeof value === 'string';

const expandLeadingTilde = (directory: string): string => {
  if (directory === '~') return os.homedir();
  if (directory.startsWith('~/') || directory.startsWith('~\\')) {
    return path.join(os.homedir(), directory.slice(2));
  }
  return directory;
};

export const createDirectoryReachabilityGate = (
  runtime: DirectoryReachabilityRuntime = directoryReachability,
) => async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  if (req.method === 'GET' && req.path === '/worktrees' && (!req.baseUrl || req.baseUrl === '/api/git')) {
    next();
    return;
  }
  const raw = req.query.directory;
  const directory = isString(raw) ? expandLeadingTilde(raw.trim()) : '';
  if (!directory) {
    next();
    return;
  }
  const probe = await runtime.check(directory);
  if (probe.state === 'unreachable') {
    res.status(503).json({
      error: 'Directory is unreachable',
      reason: 'unreachable',
      detail: probe.detail ?? null,
    });
    return;
  }
  next();
};
