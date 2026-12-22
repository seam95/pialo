import { describe, expect, test, vi } from 'vitest';

import { InvalidLogReadParamsError } from './background-command-log.js';
import type { BackgroundCommandsRuntime } from './background-commands.js';
import { createResourcesRoutes } from './resources-routes.js';
import type { SubagentsRuntime } from './subagents-host.js';
import type { SubsessionsRuntime } from './subsessions-host.js';

const makeRoutes = (outputImpl: BackgroundCommandsRuntime['output']) => {
  // SAFETY: this test invokes only backgroundCommand.output, so subagents and subsessions are unused.
  const subagents = {} as SubagentsRuntime;
  // SAFETY: this test invokes only backgroundCommand.output, so subsessions are unused.
  const subsessions = {} as Pick<SubsessionsRuntime, 'promoteSubagent'>;
  return createResourcesRoutes({
    subagents,
    subsessions,
    background: {
      snapshot: () => [],
      stop: async () => false,
      output: outputImpl,
    },
  });
};

describe('resourcesRoutes backgroundCommand.output', () => {
  test('passes valid line pagination options and keeps legacy calls option-free', async () => {
    const spy = vi.fn<BackgroundCommandsRuntime['output']>(async () => ({
      command: {
        id: 'bg-11111111-1111-4111-8111-111111111111',
        command: 'echo hi',
        status: 'exited',
        startedAt: 1,
        endedAt: 2,
        exitCode: 0,
        truncated: false,
      },
      output: 'hi',
      page: {
        startLine: 1,
        endLine: 1,
        totalLines: 1,
        totalBytes: 3,
        hasMoreBefore: false,
        hasMoreAfter: false,
        truncated: false,
        unchanged: false,
      },
    }));
    const routes = makeRoutes(spy);

    await routes.handleRequest('backgroundCommand.output', {
      sessionId: 'ses-1',
      commandId: 'bg-11111111-1111-4111-8111-111111111111',
    });
    expect(spy).toHaveBeenLastCalledWith('ses-1', 'bg-11111111-1111-4111-8111-111111111111', undefined);

    const result = await routes.handleRequest('backgroundCommand.output', {
      sessionId: 'ses-1',
      commandId: 'bg-11111111-1111-4111-8111-111111111111',
      beforeLine: 201,
      limit: 200,
      maxBytes: 16_384,
    });
    expect(spy).toHaveBeenLastCalledWith('ses-1', 'bg-11111111-1111-4111-8111-111111111111', {
      beforeLine: 201,
      limit: 200,
      maxBytes: 16_384,
    });
    expect(JSON.stringify(result)).not.toContain('fullLogPath');
  });

  test('rejects mutually exclusive, out-of-range, and unknown fields with INVALID_PARAMS', async () => {
    const routes = makeRoutes(async () => null);
    const base = { sessionId: 'ses-1', commandId: 'bg-11111111-1111-4111-8111-111111111111' };

    for (const bad of [
      { ...base, beforeLine: 10, fromLine: 1 },
      { ...base, beforeLine: 0 },
      { ...base, fromLine: 1.5 },
      { ...base, limit: 2001 },
      { ...base, maxBytes: 100 },
      { ...base, maxBytes: 65537 },
      { ...base, path: '/etc/passwd' },
    ]) {
      await expect(routes.handleRequest('backgroundCommand.output', bad)).rejects.toMatchObject({
        code: 'INVALID_PARAMS',
      });
    }
  });

  test('maps missing commands to SESSION_NOT_FOUND and log param errors to INVALID_PARAMS', async () => {
    const missing = makeRoutes(async () => null);
    await expect(missing.handleRequest('backgroundCommand.output', {
      sessionId: 'ses-1',
      commandId: 'bg-11111111-1111-4111-8111-111111111111',
    })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });

    const outOfRange = makeRoutes(async () => {
      throw new InvalidLogReadParamsError('fromLine out of range');
    });
    await expect(outOfRange.handleRequest('backgroundCommand.output', {
      sessionId: 'ses-1',
      commandId: 'bg-11111111-1111-4111-8111-111111111111',
      fromLine: 99,
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});
