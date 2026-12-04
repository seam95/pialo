import express from 'express';
import { z } from 'zod';

import type { UsageStats, UsageStatsRequest } from '@pialo/contracts';

import type { Application, RequestHandler, Response } from '../shared/http-contracts.js';
import { isNumber } from '../shared/object-guards.js';
import {
  UsageStatsProjectNotFoundError,
  UsageStatsUnavailableError,
  type UsageStatsService,
} from './index.js';

const parseJsonBody = express.json({ limit: '64kb' });

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const requestSchema = z.object({
  from: z.number().int().nonnegative().optional(),
  to: z.number().int().nonnegative().optional(),
  projectId: z.string().min(1).max(256).optional(),
  timezone: z.string().min(1).max(128).refine(isTimeZone, { message: 'timezone must be a valid IANA time zone' }),
  tools: z.enum(['none', 'detail']).optional(),
}).strict().refine(
  (value) => value.from === undefined || value.to === undefined || value.from <= value.to,
  { message: 'from must not be later than to' },
);

interface UsageStatsErrorResponse {
  error: { code: string; message: string };
}

function send(res: Response, status: number, payload: UsageStats | UsageStatsErrorResponse): void {
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(status).json(payload);
}

function failure(code: string, message: string): UsageStatsErrorResponse {
  return { error: { code, message } };
}

function isTooLarge(error: Error): boolean {
  return 'type' in error && error.type === 'entity.too.large';
}

const readBody: RequestHandler = (req, res, next) => {
  parseJsonBody(req, res, (error) => {
    if (error === undefined || error === null) {
      next();
      return;
    }
    if (error instanceof Error && isTooLarge(error)) {
      send(res, 413, failure('USAGE_STATS_INVALID_REQUEST', 'The request body is too large'));
      return;
    }
    if (error instanceof SyntaxError) {
      send(res, 400, failure('USAGE_STATS_INVALID_REQUEST', 'The request body is not valid JSON'));
      return;
    }
    if (error instanceof Error && 'status' in error && isNumber(error.status)
      && error.status >= 400 && error.status < 500) {
      send(res, error.status, failure('USAGE_STATS_INVALID_REQUEST', 'The request body could not be read'));
      return;
    }
    next(error);
  });
};

export function registerUsageStatsRoutes(
  app: Application,
  dependencies: { usageStatsService: UsageStatsService },
): void {
  const { usageStatsService } = dependencies;

  app.post('/api/pialo/usage-stats', readBody, async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      send(res, 400, failure('USAGE_STATS_INVALID_REQUEST', parsed.error.issues.map((issue) => issue.message).join('; ')));
      return;
    }
    const request: UsageStatsRequest = {
      timezone: parsed.data.timezone,
      tools: parsed.data.tools ?? 'none',
    };
    if (parsed.data.from !== undefined) request.from = parsed.data.from;
    if (parsed.data.to !== undefined) request.to = parsed.data.to;
    if (parsed.data.projectId !== undefined) request.projectId = parsed.data.projectId;

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      const stats = await usageStatsService.query(request, controller.signal);
      if (controller.signal.aborted) return;
      send(res, 200, stats);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof UsageStatsProjectNotFoundError) {
        send(res, 404, failure('USAGE_STATS_PROJECT_NOT_FOUND', error.message));
        return;
      }
      if (error instanceof UsageStatsUnavailableError) {
        send(res, 503, failure('USAGE_STATS_UNAVAILABLE', error.message));
        return;
      }
      console.warn('[usage-stats] report failed', error);
      send(res, 500, failure('USAGE_STATS_FAILED', 'The usage report failed'));
    }
  });
}
