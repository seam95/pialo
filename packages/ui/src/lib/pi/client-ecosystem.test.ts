import { describe, expect, test } from 'bun:test';

import { backgroundCommandOutput, mcpSetServerEnabled } from './client-ecosystem';
import type { PiWsClient } from './ws-client';

type EnabledParams = { scope?: string; directory?: string; name: string; enabled: boolean; temporary?: boolean };

const recordingClient = () => {
  const requests: Array<{ method: string; params: EnabledParams }> = [];
  // SAFETY: mcpSetServerEnabled only calls `request`, so the proxy needs no other member.
  const client = new Proxy({} as PiWsClient, {
    get: (_target, property) => property === 'request'
      ? async (method: string, params: EnabledParams) => {
          requests.push({ method, params });
          return { directory: null, servers: [], projectTrusted: false };
        }
      : undefined,
  });
  return { client, requests };
};

describe('MCP server switch requests', () => {
  test('a project switch carries its directory with the explicit scope', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, '/repo/alpha', 'docs', false, 'project');

    expect(requests[0]?.params).toEqual({
      scope: 'project',
      directory: '/repo/alpha',
      name: 'docs',
      enabled: false,
    });
  });

  test('a global switch omits the directory', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, null, 'docs', true, 'global');

    expect(requests[0]?.params).toEqual({ scope: 'global', name: 'docs', enabled: true });
  });

  test('an old request keeps the directory inference', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, '/repo/alpha', 'docs', false);

    expect(requests[0]?.params).toEqual({ directory: '/repo/alpha', name: 'docs', enabled: false });
  });

  test('forwards temporary when explicitly passed', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, '/repo/alpha', 'docs', false, 'project', true);

    expect(requests[0]?.params).toEqual({
      scope: 'project',
      directory: '/repo/alpha',
      name: 'docs',
      enabled: false,
      temporary: true,
    });
  });
});

describe('backgroundCommandOutput requests', () => {
  test('omits optional fields for legacy calls and forwards line pagination options when passed', async () => {
    type OutputParams = {
      sessionId: string;
      commandId: string;
      beforeLine?: number;
      fromLine?: number;
      limit?: number;
      maxBytes?: number;
      ifTotalBytesChanged?: number;
    };
    const requests: Array<{ method: string; params: OutputParams }> = [];
    // SAFETY: backgroundCommandOutput only calls `request`.
    const client = new Proxy({} as PiWsClient, {
      get: (_target, property) => property === 'request'
        ? async (method: string, params: OutputParams) => {
            requests.push({ method, params });
            return { command: { id: 'bg-1', command: 'echo', status: 'exited', startedAt: 1, truncated: false }, output: '' };
          }
        : undefined,
    });

    await backgroundCommandOutput(client, 'ses-1', 'bg-1');
    expect(requests[0]?.params).toEqual({ sessionId: 'ses-1', commandId: 'bg-1' });

    await backgroundCommandOutput(client, 'ses-1', 'bg-1', { beforeLine: 201, limit: 200, maxBytes: 16_384 });
    expect(requests[1]?.params).toEqual({
      sessionId: 'ses-1',
      commandId: 'bg-1',
      beforeLine: 201,
      limit: 200,
      maxBytes: 16_384,
    });

    await backgroundCommandOutput(client, 'ses-1', 'bg-1', { ifTotalBytesChanged: 512 });
    expect(requests[2]?.params).toEqual({
      sessionId: 'ses-1',
      commandId: 'bg-1',
      ifTotalBytesChanged: 512,
    });
  });
});
