import type { NextFunction, Request, Response } from '../shared/http-contracts.js';
import { directoryReachability, type DirectoryReachabilityRuntime } from './index.js';

const isString = (value: unknown): value is string => typeof value === 'string';

export const createDirectoryReachabilityGate = (
  runtime: DirectoryReachabilityRuntime = directoryReachability,
) => async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const raw = req.query.directory;
  const directory = isString(raw) ? raw.trim() : '';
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
