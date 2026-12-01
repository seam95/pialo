import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import type { HostPiSettings, WireJson } from '@pialo/contracts';

import { createHostEnvironmentRuntime } from './host-env.js';
import { createHostRoutes, type HostRoutesDependencies } from './host-routes.js';
import { createModelsFileRuntime } from './models-file.js';
import { createProviderAuth } from './provider-auth.js';
import { createPiRuntimeGenerationRuntime } from './runtime-generation.js';
import { writeHostPiSettings } from './settings-view.js';

let root = '';
let agentDir = '';
let dataDir = '';

const generation = createPiRuntimeGenerationRuntime();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-host-routes-'));
  agentDir = path.join(root, 'agent');
  dataDir = path.join(root, 'data');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

type ProbeFetch = NonNullable<HostRoutesDependencies['fetchImpl']>;

async function createRoutes(published: HostPiSettings[], fetchImpl?: ProbeFetch) {
  const { runtime } = await generation.getGeneration();
  const providerAuth = createProviderAuth({
    getProviders: () => runtime.getProviders(),
    getModels: (providerId) => runtime.getModels(providerId),
    getAvailableSnapshot: () => runtime.getAvailableSnapshot(),
    getProviderAuthStatus: (providerId) => runtime.getProviderAuthStatus(providerId),
    isUsingOAuth: (providerId) => runtime.isUsingOAuth(providerId),
    login: (providerId, type, interaction, loginOptions) =>
      runtime.login(providerId, type, interaction, loginOptions),
    logout: (providerId, logoutOptions) => runtime.logout(providerId, logoutOptions),
    getAuth: (providerId) => runtime.getAuth(providerId),
    providerAuthCapabilities: (providerId) => {
      const auth = runtime.getProvider(providerId)?.auth;
      return {
        oauth: auth?.oauth !== undefined && auth?.oauth !== null,
        apiKeyLogin: auth?.apiKey?.login !== undefined && auth?.apiKey?.login !== null,
      };
    },
  });

  const dependencies: HostRoutesDependencies = {
    generation,
    modelsFile: createModelsFileRuntime(),
    hostEnvironment: createHostEnvironmentRuntime({ dataDir }),
    getProviderAuth: () => providerAuth,
    publishProviderStatus: () => {},
    publishHostDefaults: () => {},
    publishHostPiSettings: (setting) => published.push(setting),
  };
  if (fetchImpl) dependencies.fetchImpl = fetchImpl;
  return createHostRoutes(dependencies);
}

describe('host Pi settings routes', () => {
  test('get returns the defaults and does not wait for the model runtime', async () => {
    const published: HostPiSettings[] = [];
    const routes = await createRoutes(published);

    expect(routes.handles('host.piSettingsGet')).toBe(true);
    const result = await routes.handleRequest('host.piSettingsGet', {}, 'client');
    expect(result).toMatchObject({
      transport: 'auto',
      compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
      codemodeEnabled: true,
    });
    expect(published).toEqual([]);
  });

  test('set rejects values outside the contract', async () => {
    const routes = await createRoutes([]);
    const invalid: WireJson[] = [
      { compaction: { reserveTokens: -1 } },
      { compaction: { keepRecentTokens: 2_000_001 } },
      { retry: { maxRetries: 21 } },
      { modelThinkingLevels: { noSlash: 'high' } },
      { shellPath: 'a\0b' },
      { npmCommand: ['a\0b'] },
    ];

    for (const params of invalid) {
      await expect(
        routes.handleRequest('host.piSettingsSet', params, 'client'),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
  });

  test('set writes the settings and publishes the saved value', async () => {
    const published: HostPiSettings[] = [];
    const routes = await createRoutes(published);

    const result = await routes.handleRequest(
      'host.piSettingsSet',
      {
        transport: 'websocket',
        retry: { maxRetries: 4 },
        modelThinkingLevels: { 'openai/gpt-5': 'high' },
      },
      'client',
    );

    expect(result).toMatchObject({
      transport: 'websocket',
      retry: { enabled: true, maxRetries: 4 },
      modelThinkingLevels: { 'openai/gpt-5': 'high' },
    });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ transport: 'websocket', codemodeEnabled: true });
  });

  test('set refuses a malformed settings file with the write error code', async () => {
    fs.writeFileSync(path.join(agentDir, 'settings.json'), '{ not json');
    const routes = await createRoutes([]);

    await expect(
      routes.handleRequest('host.piSettingsSet', { transport: 'sse' }, 'client'),
    ).rejects.toMatchObject({ code: 'PI_SETTINGS_WRITE_FAILED' });
  });

  test('get reflects a value written through the settings view', async () => {
    await writeHostPiSettings({ codemodeEnabled: false, shellPath: '/bin/zsh' });
    const routes = await createRoutes([]);

    const result = await routes.handleRequest('host.piSettingsGet', {}, 'client');
    expect(result).toMatchObject({ codemodeEnabled: false, shellPath: '/bin/zsh' });
  });
});

function mockFetch(handler: (url: string, headers: Headers) => Promise<Response>): ProbeFetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return handler(url, new Headers(init?.headers));
  };
}

describe('customEndpoints.probe', () => {
  test('uses x-api-key and anthropic-version for anthropic-messages endpoints and falls back to v1/models', async () => {
    const calls: Array<{ url: string; apiKey: string | null; version: string | null }> = [];
    const fetchMock = mockFetch(async (url, headers) => {
      calls.push({
        url,
        apiKey: headers.get('x-api-key'),
        version: headers.get('anthropic-version'),
      });
      if (url === 'https://anthropic.example/models') {
        return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-sonnet-4-5' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const routes = await createRoutes([], fetchMock);
    const result = await routes.handleRequest(
      'customEndpoints.probe',
      { baseUrl: 'https://anthropic.example', api: 'anthropic-messages', apiKey: 'sk-ant-test' },
      'client',
    );

    expect(result).toEqual({ result: { ok: true, models: ['claude-sonnet-4-5'] } });
    expect(calls).toEqual([
      { url: 'https://anthropic.example/models', apiKey: 'sk-ant-test', version: '2023-06-01' },
      { url: 'https://anthropic.example/v1/models', apiKey: 'sk-ant-test', version: '2023-06-01' },
    ]);
  });

  test('falls back to the stored apiKey when probing an existing endpointId without a new key', async () => {
    const seenAuth: Array<string | null> = [];
    const fetchMock = mockFetch(async (_url, headers) => {
      seenAuth.push(headers.get('authorization'));
      return new Response(JSON.stringify({ data: [{ id: 'deepseek-chat' }] }), { status: 200 });
    });

    const routes = await createRoutes([], fetchMock);
    const saved = await routes.handleRequest(
      'customEndpoints.save',
      {
        name: 'My Gateway',
        baseUrl: 'https://gateway.example/v1',
        api: 'openai-completions',
        apiKey: 'sk-saved-secret',
        models: ['deepseek-chat'],
      },
      'client',
    );
    const savedId = z.object({ endpoint: z.object({ id: z.string() }) }).parse(saved).endpoint.id;
    expect(savedId).toMatch(/^custom-/);

    const result = await routes.handleRequest(
      'customEndpoints.probe',
      { baseUrl: 'https://gateway.example/v1', api: 'openai-completions', endpointId: savedId },
      'client',
    );

    expect(result).toEqual({ result: { ok: true, models: ['deepseek-chat'] } });
    expect(seenAuth).toEqual(['Bearer sk-saved-secret']);

    const crossOrigin = await routes.handleRequest(
      'customEndpoints.probe',
      { baseUrl: 'https://other.example/v1', api: 'openai-completions', endpointId: savedId },
      'client',
    );
    expect(crossOrigin).toEqual({ result: { ok: true, models: ['deepseek-chat'] } });
    expect(seenAuth).toEqual(['Bearer sk-saved-secret', null]);
  });

  test('follows safe redirects and strips auth headers on cross-origin redirects', async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const fetchMock = mockFetch(async (url, headers) => {
      calls.push({ url, auth: headers.get('authorization') });
      if (url === 'https://a.example/v1/models') {
        return new Response(null, { status: 302, headers: { location: 'https://b.example/v1/models' } });
      }
      return new Response(JSON.stringify({ models: [{ id: 'gpt-4o' }] }), { status: 200 });
    });

    const routes = await createRoutes([], fetchMock);
    const result = await routes.handleRequest(
      'customEndpoints.probe',
      { baseUrl: 'https://a.example/v1', api: 'openai-completions', apiKey: 'sk-secret' },
      'client',
    );

    expect(result).toEqual({ result: { ok: true, models: ['gpt-4o'] } });
    expect(calls).toEqual([
      { url: 'https://a.example/v1/models', auth: 'Bearer sk-secret' },
      { url: 'https://b.example/v1/models', auth: null },
    ]);
  });
});
