import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, test } from 'vitest';

import type { UsageStats, WireJson } from '@pialo/contracts';

import type { Application } from '../shared/http-contracts.js';
import { UsageStatsProjectNotFoundError, UsageStatsUnavailableError, type UsageStatsService } from './index.js';
import { registerUsageStatsRoutes } from './routes.js';

const emptyStats: UsageStats = {
  range: { from: 0, to: 1 },
  sessions: 0,
  subagents: 0,
  prompts: 0,
  steps: 0,
  tokens: {
    input: 0,
    output: 0,
    reasoning: 0,
    reasoningReportedOutput: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
  },
  cost: 0,
  tools: { mode: 'none' },
  activeDays: 0,
  streak: 0,
  activity: [],
  models: [],
};

function appWith(usageStatsService: UsageStatsService): Application {
  const app = express();
  registerUsageStatsRoutes(app, { usageStatsService });
  return app;
}

async function withServer<T>(app: Application, work: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', resolve); });
  // SAFETY: a listening server always reports an AddressInfo, and the port was chosen by the OS.
  const { port } = server.address() as AddressInfo;
  try {
    return await work(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  }
}

function post(baseUrl: string, body: string, signal?: AbortSignal): Promise<Response> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  };
  if (signal !== undefined) init.signal = signal;
  return fetch(`${baseUrl}/api/pialo/usage-stats`, init);
}

function postJson(baseUrl: string, body: WireJson, signal?: AbortSignal): Promise<Response> {
  return post(baseUrl, JSON.stringify(body), signal);
}

function failing(error: Error): UsageStatsService {
  return { query: async () => { throw error; } };
}

describe('the usage stats route', () => {
  test('returns the report with a private no-store header', async () => {
    await withServer(appWith({ query: async () => emptyStats }), async (baseUrl) => {
      const response = await postJson(baseUrl, { timezone: 'UTC', tools: 'detail' });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toEqual(emptyStats);
    });
  });

  test('rejects a bad timezone, an inverted range, unknown fields and malformed JSON', async () => {
    await withServer(appWith({ query: async () => emptyStats }), async (baseUrl) => {
      for (const body of [
        { tools: 'none' },
        { timezone: 'Not/AZone' },
        { timezone: 'UTC', from: 10, to: 5 },
        { timezone: 'UTC', extra: true },
        { timezone: 'UTC', tools: 'everything' },
      ]) {
        const response = await postJson(baseUrl, body);
        expect(response.status).toBe(400);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const payload: { error: { code: string } } = await response.json();
        expect(payload.error.code).toBe('USAGE_STATS_INVALID_REQUEST');
      }
      const malformed = await post(baseUrl, '{');
      expect(malformed.status).toBe(400);
      expect(malformed.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await malformed.json();
      expect(payload.error.code).toBe('USAGE_STATS_INVALID_REQUEST');
    });
  });

  test('maps an unsupported body charset to a JSON 415', async () => {
    await withServer(appWith({ query: async () => emptyStats }), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/pialo/usage-stats`, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=x-unknown' },
        body: '{}',
      });
      expect(response.status).toBe(415);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('USAGE_STATS_INVALID_REQUEST');
    });
  });

  test('rejects a body over 64 KB with 413', async () => {
    await withServer(appWith({ query: async () => emptyStats }), async (baseUrl) => {
      const response = await post(baseUrl, JSON.stringify({ timezone: 'UTC', padding: 'x'.repeat(70 * 1024) }));
      expect(response.status).toBe(413);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('USAGE_STATS_INVALID_REQUEST');
    });
  });

  test('maps a missing project to 404 and an unavailable directory to 503', async () => {
    await withServer(appWith(failing(new UsageStatsProjectNotFoundError('Unknown project'))), async (baseUrl) => {
      const response = await postJson(baseUrl, { timezone: 'UTC', projectId: 'missing' });
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('USAGE_STATS_PROJECT_NOT_FOUND');
    });
    await withServer(appWith(failing(new UsageStatsUnavailableError('Unavailable'))), async (baseUrl) => {
      const response = await postJson(baseUrl, { timezone: 'UTC' });
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('USAGE_STATS_UNAVAILABLE');
    });
    await withServer(appWith(failing(new Error('boom'))), async (baseUrl) => {
      const response = await postJson(baseUrl, { timezone: 'UTC' });
      expect(response.status).toBe(500);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('USAGE_STATS_FAILED');
    });
  });

  test('aborts the query only when the client disconnects early', async () => {
    let startQuery: () => void = () => {};
    const started = new Promise<void>((resolve) => { startQuery = resolve; });
    let markAborted: () => void = () => {};
    const aborted = new Promise<void>((resolve) => { markAborted = resolve; });
    const service: UsageStatsService = {
      query: async (_request, signal) => {
        startQuery();
        signal?.addEventListener('abort', () => markAborted());
        return new Promise<UsageStats>(() => {});
      },
    };
    await withServer(appWith(service), async (baseUrl) => {
      const controller = new AbortController();
      const pending = postJson(baseUrl, { timezone: 'UTC' }, controller.signal).catch(() => null);
      await started;
      controller.abort();
      await aborted;
      await pending;
    });
  });

  test('does not abort after a finished response', async () => {
    let aborted = false;
    const service: UsageStatsService = {
      query: async (_request, signal) => {
        signal?.addEventListener('abort', () => { aborted = true; });
        return emptyStats;
      },
    };
    await withServer(appWith(service), async (baseUrl) => {
      const response = await postJson(baseUrl, { timezone: 'UTC' });
      expect(response.status).toBe(200);
      await response.json();
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      expect(aborted).toBe(false);
    });
  });
});
