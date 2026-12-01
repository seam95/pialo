import type { Model } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import { z } from 'zod';
import {
  type CustomEndpoint,
  type CustomEndpointModel,
  type CustomEndpointProbeResult,
  type HostDefaultModelSetting,
  type HostDefaultModelUpdate,
  type HostPiSettings,
  type HostPiSettingsUpdate,
  type PiCompactionSetting,
  type PiRetrySetting,
  type WireJson,
  type WireModel,
  type WsMethodName,
} from '@pialo/contracts';

import { isString } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { HostEnvironmentRuntime } from './host-env.js';
import type { ModelsFileRuntime } from './models-file.js';
import { providerAuthSummary, type ProviderAuth } from './provider-auth.js';
import type { PiRuntimeGenerationRuntime } from './runtime-generation.js';
import {
  readCacheWarming,
  readDefaultModelSetting,
  readHostPiSettings,
  writeCacheWarming,
  writeDefaultModelSetting,
  writeHostPiSettings,
} from './settings-view.js';

const thinkingLevel = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const modelRef = z.object({ provider: z.string().min(1), id: z.string().min(1) });
const noParams = z.object({}).passthrough();
const customEndpointApi = z.enum(['openai-responses', 'openai-completions', 'anthropic-messages']);
const customEndpointModel = z.union([
  z.string().min(1),
  z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    input: z.array(z.enum(['text', 'image'])).optional(),
  }),
]);
const literalCredential = z.string().refine(
  (value) => !value.startsWith('!'),
  'Command-style credential values are not accepted',
);

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && url.username === ''
      && url.password === '';
  } catch {
    return false;
  }
}

const httpUrl = z.string().min(1).refine(isHttpUrl, 'The endpoint must be an HTTP(S) URL');
const noNullByte = (value: string) => !value.includes('\0');
const piSettingsSet = z
  .object({
    transport: z.enum(['auto', 'sse', 'websocket', 'websocket-cached']).optional(),
    steeringMode: z.enum(['one-at-a-time', 'all']).optional(),
    followUpMode: z.enum(['one-at-a-time', 'all']).optional(),
    compaction: z
      .object({
        enabled: z.boolean().optional(),
        reserveTokens: z.number().int().min(0).max(2_000_000).optional(),
        keepRecentTokens: z.number().int().min(0).max(2_000_000).optional(),
      })
      .strict()
      .optional(),
    retry: z
      .object({
        enabled: z.boolean().optional(),
        maxRetries: z.number().int().min(0).max(20).optional(),
      })
      .strict()
      .optional(),
    modelThinkingLevels: z
      .record(
        z.string().regex(/^[^/]+\/.+$/, 'A model key is provider/model'),
        thinkingLevel.nullable(),
      )
      .optional(),
    shellPath: z
      .string()
      .refine(noNullByte, 'shellPath must not contain a null byte')
      .nullable()
      .optional(),
    npmCommand: z
      .array(z.string().refine(noNullByte, 'npmCommand entries must not contain a null byte'))
      .nullable()
      .optional(),
    codemodeEnabled: z.boolean().optional(),
  })
  .strict();

function hostPiSettingsUpdateOf(input: z.infer<typeof piSettingsSet>): HostPiSettingsUpdate {
  const update: HostPiSettingsUpdate = {};
  if (input.transport !== undefined) update.transport = input.transport;
  if (input.steeringMode !== undefined) update.steeringMode = input.steeringMode;
  if (input.followUpMode !== undefined) update.followUpMode = input.followUpMode;
  if (input.compaction !== undefined) {
    const compaction: Partial<PiCompactionSetting> = {};
    if (input.compaction.enabled !== undefined) compaction.enabled = input.compaction.enabled;
    if (input.compaction.reserveTokens !== undefined) {
      compaction.reserveTokens = input.compaction.reserveTokens;
    }
    if (input.compaction.keepRecentTokens !== undefined) {
      compaction.keepRecentTokens = input.compaction.keepRecentTokens;
    }
    update.compaction = compaction;
  }
  if (input.retry !== undefined) {
    const retry: Partial<PiRetrySetting> = {};
    if (input.retry.enabled !== undefined) retry.enabled = input.retry.enabled;
    if (input.retry.maxRetries !== undefined) retry.maxRetries = input.retry.maxRetries;
    update.retry = retry;
  }
  if (input.modelThinkingLevels !== undefined) {
    update.modelThinkingLevels = input.modelThinkingLevels;
  }
  if (input.shellPath !== undefined) update.shellPath = input.shellPath;
  if (input.npmCommand !== undefined) update.npmCommand = input.npmCommand;
  if (input.codemodeEnabled !== undefined) update.codemodeEnabled = input.codemodeEnabled;
  return update;
}

const schemas = {
  modelList: noParams,
  modelRefresh: z.object({ force: z.boolean().optional() }).passthrough(),
  modelClampThinking: modelRef.extend({ level: thinkingLevel }),
  modelContextSettings: noParams,
  modelSetContextWindow: modelRef.extend({ contextWindow: z.number().int().min(1024).nullable() }),
  modelSetServerFallback: modelRef.extend({ allowedFallbackModels: z.array(z.string()).max(3).nullable() }),
  providerStatus: noParams,
  providerLoginStart: z.object({ provider: z.string().min(1), method: z.enum(['oauth', 'api_key']) }),
  providerLoginReply: z.object({ loginId: z.string().min(1), value: z.string() }),
  providerLoginCancel: z.object({ loginId: z.string().min(1) }),
  providerLogout: z.object({ provider: z.string().min(1) }),
  customEndpointsList: noParams,
  customEndpointsProbe: z.object({
    baseUrl: httpUrl,
    api: customEndpointApi,
    apiKey: literalCredential.optional(),
    endpointId: z.string().min(1).optional(),
  }),
  customEndpointsSave: z.object({
    id: z.string().optional(),
    name: z.string().min(1),
    baseUrl: httpUrl,
    api: customEndpointApi,
    apiKey: literalCredential.optional(),
    models: z.array(customEndpointModel).optional(),
  }),
  customEndpointsRemove: z.object({ id: z.string().min(1) }),
  hostEnvironmentStatus: noParams,
  hostUpdateEnvironment: z.object({
    updates: z.object({
      agentDir: z.string().nullable().optional(),
      set: z.array(z.object({ name: z.string(), value: z.string() })).max(256).optional(),
      unset: z.array(z.string()).max(256).optional(),
    }),
  }),
  hostCacheWarmingGet: noParams,
  hostCacheWarmingSet: z.object({ mode: z.enum(['off', 'streaming', 'idle']) }),
  hostDefaultModelGet: noParams,
  hostDefaultModelSet: z.object({
    model: modelRef.nullable().optional(),
    thinkingLevel: thinkingLevel.nullable().optional(),
    legacy: z.object({ model: modelRef, thinkingLevel: thinkingLevel.optional() }).optional(),
  }),
  hostPiSettingsGet: noParams,
  hostPiSettingsSet: piSettingsSet,
} satisfies Record<string, z.ZodType>;

const METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'model.list',
  'model.refresh',
  'model.clampThinking',
  'model.contextSettings',
  'model.setContextWindow',
  'model.setServerFallback',
  'provider.status',
  'provider.loginStart',
  'provider.loginReply',
  'provider.loginCancel',
  'provider.logout',
  'customEndpoints.list',
  'customEndpoints.probe',
  'customEndpoints.save',
  'customEndpoints.remove',
  'host.environmentStatus',
  'host.updateEnvironment',
  'host.cacheWarmingGet',
  'host.cacheWarmingSet',
  'host.defaultModelGet',
  'host.defaultModelSet',
  'host.piSettingsGet',
  'host.piSettingsSet',
]);

function parseParams<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

function wireResult<Value>(value: Value): WireJson {
  // SAFETY: results are assembled from contract values and JSON primitives, which is what the wire carries.
  return value as WireJson;
}

function toWireModel(model: Model<string>, runtime: ModelRuntime): WireModel {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    contextWindow: model.contextWindow,
    reasoning: model.reasoning,
    thinkingLevels: getSupportedThinkingLevels(model),
    cost: { input: model.cost.input, output: model.cost.output },
    input: [...model.input],
    auth: providerAuthSummary(runtime, model.provider),
  };
}

function availableModels(runtime: ModelRuntime): WireModel[] {
  const models = runtime.getAvailableSnapshot();
  if (!runtime.isUsingOAuth('openai')) {
    return models.map((model) => toWireModel(model, runtime));
  }
  const codexIds = new Set(runtime.getModels('openai-codex').map((model) => model.id));
  return models
    .filter((model) => model.provider !== 'openai' || codexIds.has(model.id))
    .map((model) => toWireModel(model, runtime));
}

const PROBE_BODY_LIMIT = 1024 * 1024;
const PROBE_TIMEOUT_MS = 10_000;

async function readCappedBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > PROBE_BODY_LIMIT) {
      await reader.cancel();
      throw new Error('The model listing is larger than 1 MiB');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

const PROBE_MAX_REDIRECTS = 3;
const ANTHROPIC_VERSION = '2023-06-01';

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function buildProbeUrls(baseUrl: string): URL[] {
  const normalized = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const primary = new URL('models', normalized);
  const basePath = new URL(normalized).pathname.replace(/\/+$/, '');
  if (basePath.endsWith('/v1')) return [primary];
  return [primary, new URL('v1/models', normalized)];
}

function buildProbeHeaders(
  api: CustomEndpoint['api'],
  apiKey: string | undefined,
  useBearerFallback: boolean,
): Headers {
  const headers = new Headers({ accept: 'application/json' });
  if (api === 'anthropic-messages') {
    headers.set('anthropic-version', ANTHROPIC_VERSION);
    if (apiKey !== undefined && apiKey.length > 0) {
      if (useBearerFallback) headers.set('authorization', `Bearer ${apiKey}`);
      else headers.set('x-api-key', apiKey);
    }
    return headers;
  }
  if (apiKey !== undefined && apiKey.length > 0) {
    headers.set('authorization', `Bearer ${apiKey}`);
  }
  return headers;
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  initialHeaders: Headers,
  fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  signal: AbortSignal,
): Promise<Response> {
  let currentUrl = initialUrl;
  let currentHeaders = new Headers(initialHeaders);
  for (let hop = 0; hop <= PROBE_MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(currentUrl, {
      headers: currentHeaders,
      redirect: 'manual',
      signal,
    });
    if (!isRedirectStatus(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    const nextUrl = new URL(location, currentUrl);
    if (!isHttpUrl(nextUrl.toString())) {
      throw new Error('The endpoint redirected to a non-HTTP(S) URL');
    }
    if (nextUrl.origin !== currentUrl.origin) {
      currentHeaders = new Headers(currentHeaders);
      currentHeaders.delete('authorization');
      currentHeaders.delete('x-api-key');
    }
    currentUrl = nextUrl;
  }
  throw new Error('The endpoint redirected too many times');
}

function parseProbeModelIds(source: string): string[] | { error: string } {
  let body: WireJson;
  try {
    body = JSON.parse(source);
  } catch {
    return { error: 'The model listing is not valid JSON' };
  }
  const modelEntry = z.object({ id: z.string().min(1) }).passthrough();
  if (Array.isArray(body)) {
    const parsedArray = z.array(modelEntry).safeParse(body);
    if (!parsedArray.success) return { error: 'Unexpected model listing' };
    return [...new Set(parsedArray.data.map((entry) => entry.id))];
  }
  const parsed = z
    .object({
      data: z.array(modelEntry).optional(),
      models: z.array(modelEntry).optional(),
    })
    .passthrough()
    .safeParse(body);
  if (!parsed.success) return { error: 'Unexpected model listing' };
  const entries = parsed.data.data ?? parsed.data.models;
  if (entries === undefined) {
    return { error: 'The model listing has no data array' };
  }
  return [...new Set(entries.map((entry) => entry.id))];
}

async function probeEndpoint(
  baseUrl: string,
  api: CustomEndpoint['api'],
  apiKey: string | undefined,
  fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): Promise<CustomEndpointProbeResult> {
  if (!isHttpUrl(baseUrl)) {
    return { ok: false, models: [], error: 'The endpoint must be an HTTP(S) URL' };
  }
  if (apiKey?.startsWith('!')) {
    return { ok: false, models: [], error: 'Command-style credentials are not accepted' };
  }
  const urls = buildProbeUrls(baseUrl);
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  try {
    let response: Response | undefined;
    for (let index = 0; index < urls.length; index += 1) {
      const target = urls[index];
      if (!target) continue;
      response = await fetchWithSafeRedirects(
        target,
        buildProbeHeaders(api, apiKey, false),
        fetchImpl,
        signal,
      );
      if (
        api === 'anthropic-messages'
        && apiKey !== undefined
        && apiKey.length > 0
        && (response.status === 401 || response.status === 403)
      ) {
        response = await fetchWithSafeRedirects(
          target,
          buildProbeHeaders(api, apiKey, true),
          fetchImpl,
          signal,
        );
      }
      if (response.status !== 404 || index === urls.length - 1) break;
    }
    if (!response) return { ok: false, models: [], error: 'Unable to reach endpoint' };
    if (!response.ok) return { ok: false, models: [], error: `HTTP ${response.status}` };
    const source = await readCappedBody(response);
    const parsed = parseProbeModelIds(source);
    if (!Array.isArray(parsed)) return { ok: false, models: [], error: parsed.error };
    return { ok: true, models: parsed };
  } catch (cause) {
    return { ok: false, models: [], error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function resolveFallbacks(
  runtime: ModelRuntime,
  provider: string,
  fallbacks: readonly string[],
): Array<{ provider: string; model: string; cost: Record<string, number> }> {
  const available = runtime.getAvailableSnapshot();
  return fallbacks.map((entry) => {
    const [maybeProvider, maybeId] = entry.includes('/') ? entry.split('/', 2) : [provider, entry];
    if (!maybeProvider || !maybeId) {
      throw new PiHostError('INVALID_PARAMS', `Invalid fallback model: ${entry}`);
    }
    const model = available.find(
      (candidate) => candidate.provider === maybeProvider && candidate.id === maybeId,
    ) ?? runtime.getModel(maybeProvider, maybeId);
    if (!model) {
      throw new PiHostError('MODEL_UNAVAILABLE', `Unknown fallback model: ${entry}`);
    }
    return {
      provider: model.provider,
      model: model.id,
      cost: {
        input: model.cost.input,
        output: model.cost.output,
        cacheRead: model.cost.cacheRead,
        cacheWrite: model.cost.cacheWrite,
      },
    };
  });
}

export interface HostRoutesDependencies {
  generation: PiRuntimeGenerationRuntime;
  modelsFile: ModelsFileRuntime;
  hostEnvironment: HostEnvironmentRuntime;
  getProviderAuth: (runtime: ModelRuntime) => ProviderAuth;
  publishProviderStatus: (runtime: ModelRuntime) => void;
  publishHostDefaults: (setting: HostDefaultModelSetting) => void;
  publishHostPiSettings: (setting: HostPiSettings) => void;
  replyMcpPastedRedirectUrl?: (loginId: string, value: string) => boolean;
  fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

export interface HostRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (
    method: WsMethodName,
    params: WireJson,
    clientKey: string,
  ) => Promise<WireJson>;
}

export function createHostRoutes(dependencies: HostRoutesDependencies): HostRoutes {
  const runtimeOf = async (): Promise<ModelRuntime> => (await dependencies.generation.getGeneration()).runtime;
  return {
    handles: (method) => METHODS.has(method),
    handleRequest: async (method, params, clientKey) => {
      if (method === 'host.defaultModelGet') {
        parseParams(schemas.hostDefaultModelGet, params);
        return wireResult(readDefaultModelSetting());
      }
      if (method === 'host.defaultModelSet') {
        const input = parseParams(schemas.hostDefaultModelSet, params);
        const update: HostDefaultModelUpdate = {};
        if (input.model !== undefined) update.model = input.model;
        if (input.thinkingLevel !== undefined) update.thinkingLevel = input.thinkingLevel;
        if (input.legacy) {
          update.legacy = { model: input.legacy.model };
          if (input.legacy.thinkingLevel !== undefined) update.legacy.thinkingLevel = input.legacy.thinkingLevel;
        }
        const setting = await writeDefaultModelSetting(update);
        dependencies.publishHostDefaults(setting);
        return wireResult(setting);
      }
      if (method === 'host.piSettingsGet') {
        parseParams(schemas.hostPiSettingsGet, params);
        return wireResult(readHostPiSettings());
      }
      if (method === 'host.piSettingsSet') {
        const input = parseParams(schemas.hostPiSettingsSet, params);
        const setting = await writeHostPiSettings(hostPiSettingsUpdateOf(input));
        dependencies.publishHostPiSettings(setting);
        return wireResult(setting);
      }
      const runtime = await runtimeOf();
      switch (method) {
        case 'model.list':
          return wireResult({ models: availableModels(runtime) });
        case 'model.refresh': {
          const input = parseParams(schemas.modelRefresh, params);
          const outcome = await dependencies.generation.refreshCatalogs(runtime, { force: input.force === true });
          return wireResult({ models: availableModels(runtime), complete: outcome.completed });
        }
        case 'model.clampThinking': {
          const input = parseParams(schemas.modelClampThinking, params);
          const model = runtime.getModel(input.provider, input.id);
          if (!model) {
            throw new PiHostError('MODEL_UNAVAILABLE', `Unknown model: ${input.provider}/${input.id}`);
          }
          return wireResult({ level: clampThinkingLevel(model, input.level) });
        }
        case 'model.contextSettings':
          return wireResult({
            models: dependencies.modelsFile.listContextEntries(),
            fallbacks: dependencies.modelsFile.listFallbacks(),
          });
        case 'model.setContextWindow': {
          const input = parseParams(schemas.modelSetContextWindow, params);
          await dependencies.modelsFile.setContextWindow(input.provider, input.id, input.contextWindow);
          await runtime.refresh({ allowNetwork: false });
          return wireResult({
            models: dependencies.modelsFile.listContextEntries(),
            fallbacks: dependencies.modelsFile.listFallbacks(),
          });
        }
        case 'model.setServerFallback': {
          const input = parseParams(schemas.modelSetServerFallback, params);
          const fallbacks = input.allowedFallbackModels === null
            ? null
            : resolveFallbacks(runtime, input.provider, input.allowedFallbackModels);
          await dependencies.modelsFile.setServerFallback(input.provider, input.id, fallbacks);
          await runtime.refresh({ allowNetwork: false });
          return wireResult({ updated: true });
        }
        case 'provider.status':
          return wireResult({ providers: dependencies.getProviderAuth(runtime).status() });
        case 'provider.loginStart': {
          const input = parseParams(schemas.providerLoginStart, params);
          const login = dependencies.getProviderAuth(runtime).start(input.provider, input.method, clientKey);
          if (login.status === 'failed' && login.loginId === '') {
            throw new PiHostError('PROVIDER_UNSUPPORTED', login.error ?? 'Login is not supported');
          }
          return wireResult({ login });
        }
        case 'provider.loginReply': {
          const input = parseParams(schemas.providerLoginReply, params);
          if (input.loginId.startsWith('mcplogin_')) {
            if (!dependencies.replyMcpPastedRedirectUrl?.(input.loginId, input.value)) {
              throw new PiHostError('LOGIN_NOT_FOUND', `Unknown or finished MCP login: ${input.loginId}`);
            }
            return wireResult({ accepted: true });
          }
          dependencies.getProviderAuth(runtime).reply(input.loginId, input.value, clientKey);
          return wireResult({ accepted: true });
        }
        case 'provider.loginCancel': {
          const input = parseParams(schemas.providerLoginCancel, params);
          if (input.loginId.startsWith('mcplogin_')) {
            const cancelled = dependencies.replyMcpPastedRedirectUrl?.(input.loginId, '') === true;
            return wireResult({ cancelled });
          }
          return wireResult({ cancelled: dependencies.getProviderAuth(runtime).cancel(input.loginId, clientKey) });
        }
        case 'provider.logout': {
          const input = parseParams(schemas.providerLogout, params);
          await dependencies.getProviderAuth(runtime).logout(input.provider);
          return wireResult({ loggedOut: true });
        }
        case 'customEndpoints.list':
          return wireResult({ endpoints: dependencies.modelsFile.listCustomEndpoints() });
        case 'customEndpoints.probe': {
          const input = parseParams(schemas.customEndpointsProbe, params);
          const effectiveApiKey = input.apiKey
            ?? (input.endpointId
              ? dependencies.modelsFile.getCustomEndpointApiKey(input.endpointId, input.baseUrl)
              : undefined);
          return wireResult({
            result: await probeEndpoint(
              input.baseUrl,
              input.api,
              effectiveApiKey,
              dependencies.fetchImpl ?? fetch,
            ),
          });
        }
        case 'customEndpoints.save': {
          const input = parseParams(schemas.customEndpointsSave, params);
          const saveInput: Parameters<typeof dependencies.modelsFile.saveCustomEndpoint>[0] = {
            name: input.name,
            baseUrl: input.baseUrl,
            api: input.api,
          };
          if (input.id !== undefined) saveInput.id = input.id;
          if (input.apiKey !== undefined) saveInput.apiKey = input.apiKey;
          if (input.models !== undefined) {
            saveInput.models = input.models.map((model) => {
              if (isString(model)) return model;
              const projected: CustomEndpointModel = { id: model.id };
              if (model.name !== undefined) projected.name = model.name;
              if (model.input !== undefined) projected.input = [...model.input];
              return projected;
            });
          }
          const endpoint: CustomEndpoint = await dependencies.modelsFile.saveCustomEndpoint(saveInput);
          await runtime.refresh({ allowNetwork: false });
          const applied = dependencies.modelsFile.listCustomEndpoints().some((candidate) => candidate.id === endpoint.id);
          if (!applied) {
            throw new PiHostError(
              'MODELS_FILE_INVALID',
              `The custom endpoint ${endpoint.id} was saved but is not active`,
            );
          }
          dependencies.publishProviderStatus(runtime);
          return wireResult({ endpoint });
        }
        case 'customEndpoints.remove': {
          const input = parseParams(schemas.customEndpointsRemove, params);
          const removed = await dependencies.modelsFile.removeCustomEndpoint(input.id);
          await runtime.refresh({ allowNetwork: false });
          dependencies.publishProviderStatus(runtime);
          return wireResult({ removed });
        }
        case 'host.environmentStatus':
          return wireResult({ status: dependencies.hostEnvironment.status() });
        case 'host.updateEnvironment': {
          const input = parseParams(schemas.hostUpdateEnvironment, params);
          const updates: Parameters<HostEnvironmentRuntime['update']>[0] = {};
          if (input.updates.agentDir !== undefined) updates.agentDir = input.updates.agentDir;
          if (input.updates.set !== undefined) updates.set = input.updates.set;
          if (input.updates.unset !== undefined) updates.unset = input.updates.unset;
          return wireResult({ result: dependencies.hostEnvironment.update(updates) });
        }
        case 'host.cacheWarmingGet':
          return wireResult(readCacheWarming());
        case 'host.cacheWarmingSet': {
          const input = parseParams(schemas.hostCacheWarmingSet, params);
          return wireResult(await writeCacheWarming(input.mode));
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown host method: ${String(method)}`);
      }
    },
  };
}
