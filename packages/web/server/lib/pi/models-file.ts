import fs from 'node:fs';
import path from 'node:path';
import { applyEdits, modify, parse, parseTree, type Node, type ParseError } from 'jsonc-parser';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type {
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointModel,
  CustomEndpointModelConfig,
  ModelContextEntry,
  ModelFallbackEntry,
  WireJson,
} from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { isRecord, isString } from '../shared/object-guards.js';

const MODELS_PARSE = { allowTrailingComma: true };
const MODELS_FORMATTING = {
  formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
};
const EMPTY_MODELS_JSON = '{\n  "providers": {}\n}\n';
const CUSTOM_ID = /^[a-z0-9][a-z0-9-]*$/;
const isNumber = (value: unknown): value is number => typeof value === 'number';
const SAVE_FAILURE = "Couldn't save pi's models.json. Check the file and its permissions, then retry.";

const modelInput = z.array(z.enum(['text', 'image'])).optional();

const providerSchema = z
  .object({
    name: z.string().optional(),
    baseUrl: z.string().optional(),
    api: z.string().optional(),
    apiKey: z.string().optional(),
    models: z
      .array(
        z
          .object({ id: z.string(), name: z.string().optional(), input: modelInput })
          .passthrough(),
      )
      .optional(),
    modelOverrides: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const documentSchema = z
  .object({ providers: z.record(z.string(), providerSchema).default({}) })
  .passthrough();

type ModelsDocument = z.infer<typeof documentSchema>;

function normalizeModel(model: CustomEndpointModelConfig | CustomEndpointModel): CustomEndpointModel | null {
  if (isString(model)) return model.length > 0 ? { id: model } : null;
  if (!isRecord(model) || !isString(model.id) || model.id.length === 0) return null;
  const projected: CustomEndpointModel = { id: model.id };
  if (isString(model.name) && model.name.length > 0) projected.name = model.name;
  if (Array.isArray(model.input)) {
    const input = model.input.filter(
      (entry): entry is 'text' | 'image' => entry === 'text' || entry === 'image',
    );
    if (input.length > 0) projected.input = input;
  }
  return projected;
}

function normalizeModels(models: readonly CustomEndpointModelConfig[]): CustomEndpointModel[] {
  return models
    .map((model) => normalizeModel(model))
    .filter((model): model is CustomEndpointModel => model !== null);
}

export interface ModelsFileRuntime {
  path: () => string;
  readSource: () => string | undefined;
  readDocument: () => ModelsDocument;
  writeDocument: (source: string) => void;
  patch: (keyPath: (string | number)[], value: WireJson) => Promise<boolean>;
  serialize: <Value>(run: () => Promise<Value>) => Promise<Value>;
  listContextEntries: () => ModelContextEntry[];
  listFallbacks: () => ModelFallbackEntry[];
  setContextWindow: (provider: string, id: string, contextWindow: number | null) => Promise<boolean>;
  setServerFallback: (
    provider: string,
    id: string,
    fallbacks: Array<{ provider: string; model: string; cost: Record<string, number> }> | null,
  ) => Promise<boolean>;
  listCustomEndpoints: () => CustomEndpoint[];
  getCustomEndpointApiKey: (id: string, baseUrl: string) => string | undefined;
  saveCustomEndpoint: (input: CustomEndpointInput) => Promise<CustomEndpoint>;
  removeCustomEndpoint: (id: string) => Promise<boolean>;
}

function resolveModelsFile(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return target;
  }
}

function readSourceAt(target: string): string | undefined {
  try {
    return fs.readFileSync(target, 'utf8');
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return undefined;
    throw new Error("Couldn't read pi's models.json. Fix the file and retry.");
  }
}

function parseDocument(source: string | undefined): ModelsDocument {
  if (source === undefined) return { providers: {} };
  const errors: ParseError[] = [];
  const parsedJson: WireJson = parse(source.replace(/^\uFEFF/, ''), errors, MODELS_PARSE);
  if (errors.length > 0) {
    throw new Error("Pi's models.json isn't valid JSON. Fix the file and retry.");
  }
  const parsed = documentSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new Error("Pi's models.json doesn't match its schema. Fix the file and retry.");
  }
  return parsed.data;
}

function splitSource(source: string | undefined) {
  if (source === undefined) return { bom: '', body: EMPTY_MODELS_JSON };
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  return { bom, body: source.slice(bom.length) };
}

function customProviderId(input: CustomEndpointInput): string {
  const raw = input.id?.trim();
  if (raw && CUSTOM_ID.test(raw)) return raw.startsWith('custom-') ? raw : `custom-${raw}`;
  const slug = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new Error('A custom endpoint needs a usable name');
  return `custom-${slug}`;
}

function readModelsTree(source: string | undefined): Node | undefined {
  if (source === undefined) return undefined;
  const errors: ParseError[] = [];
  const root = parseTree(source.replace(/^\uFEFF/, ''), errors, MODELS_PARSE);
  if (errors.length > 0) {
    throw new Error("Pi's models.json isn't valid JSON. Fix the file and retry.");
  }
  return root;
}

export function createModelsFileRuntime(): ModelsFileRuntime {
  let writes: Promise<unknown> = Promise.resolve();
  const pathOf = () => path.join(getAgentDir(), 'models.json');

  const readSource = (): string | undefined => readSourceAt(resolveModelsFile(pathOf()));

  const writeDocument = (source: string): void => {
    const target = resolveModelsFile(pathOf());
    try {
      writeFileAtomicSync(target, source, { mode: 0o600 });
    } catch {
      throw new Error(SAVE_FAILURE);
    }
  };

  const patch = (keyPath: (string | number)[], value: WireJson): Promise<boolean> =>
    serialize(async () => {
      const target = pathOf();
      const source = readSourceAt(resolveModelsFile(target));
      readModelsTree(source);
      const { bom, body } = splitSource(source);
      const next = bom + applyEdits(body, modify(body, keyPath, value, MODELS_FORMATTING));
      if (next === source) return false;
      writeDocument(next);
      return true;
    });

  const serialize = <Value>(run: () => Promise<Value>): Promise<Value> => {
    const next = writes.catch(() => undefined).then(run);
    writes = next;
    return next;
  };

  const listContextEntries = (): ModelContextEntry[] => {
    const document = parseDocument(readSource());
    const entries: ModelContextEntry[] = [];
    for (const [providerId, provider] of Object.entries(document.providers)) {
      for (const [modelId, override] of Object.entries(provider.modelOverrides ?? {})) {
        if (!isRecord(override)) continue;
        const contextWindow = override.contextWindow;
        if (!isNumber(contextWindow)) continue;
        entries.push({ provider: providerId, id: modelId, contextWindow, override: contextWindow });
      }
    }
    return entries;
  };

  const listFallbacks = (): ModelFallbackEntry[] => {
    const document = parseDocument(readSource());
    const entries: ModelFallbackEntry[] = [];
    for (const [providerId, provider] of Object.entries(document.providers)) {
      for (const [modelId, override] of Object.entries(provider.modelOverrides ?? {})) {
        if (!isRecord(override)) continue;
        const compat = override.compat;
        if (!isRecord(compat)) continue;
        const fallbacks = compat.allowedFallbackModels;
        if (!Array.isArray(fallbacks)) continue;
        const resolved: string[] = [];
        for (const fallback of fallbacks) {
          if (!isRecord(fallback)) continue;
          const fallbackProvider = isString(fallback.provider) ? fallback.provider : providerId;
          const fallbackModel = isString(fallback.model) ? fallback.model : undefined;
          if (fallbackModel === undefined) continue;
          resolved.push(`${fallbackProvider}/${fallbackModel}`);
        }
        entries.push({
          provider: providerId,
          id: modelId,
          allowedFallbackModels: resolved,
        });
      }
    }
    return entries;
  };

  const setContextWindow = async (
    provider: string,
    id: string,
    contextWindow: number | null,
  ): Promise<boolean> =>
    serialize(async () => {
      const target = pathOf();
      const source = readSourceAt(resolveModelsFile(target));
      readModelsTree(source);
      const { bom, body } = splitSource(source);
      const next =
        bom +
        applyEdits(
          body,
          modify(
            body,
            ['providers', provider, 'modelOverrides', id, 'contextWindow'],
            contextWindow === null ? undefined : contextWindow,
            MODELS_FORMATTING,
          ),
        );
      if (next === source) return false;
      writeDocument(next);
      return true;
    });

  const setServerFallback = async (
    provider: string,
    id: string,
    fallbacks: Array<{ provider: string; model: string; cost: Record<string, number> }> | null,
  ): Promise<boolean> =>
    serialize(async () => {
      const target = pathOf();
      const source = readSourceAt(resolveModelsFile(target));
      readModelsTree(source);
      const { bom, body } = splitSource(source);
      const next =
        bom +
        applyEdits(
          body,
          modify(
            body,
            ['providers', provider, 'modelOverrides', id, 'compat', 'allowedFallbackModels'],
            fallbacks === null ? undefined : fallbacks,
            MODELS_FORMATTING,
          ),
        );
      if (next === source) return false;
      writeDocument(next);
      return true;
    });

  const listCustomEndpoints = (): CustomEndpoint[] => {
    const document = parseDocument(readSource());
    const endpoints: CustomEndpoint[] = [];
    for (const [id, provider] of Object.entries(document.providers)) {
      if (!id.startsWith('custom-') || !provider.baseUrl) continue;
      const api = provider.api;
      if (api !== 'openai-responses' && api !== 'openai-completions' && api !== 'anthropic-messages') {
        continue;
      }
      endpoints.push({
        id,
        name: provider.name ?? id,
        baseUrl: provider.baseUrl,
        api,
        hasApiKey: Boolean(provider.apiKey),
        models: normalizeModels((provider.models ?? []).map((model) => {
          const entry: CustomEndpointModel = { id: model.id };
          if (model.name !== undefined) entry.name = model.name;
          if (model.input !== undefined) entry.input = model.input;
          return entry;
        })),
      });
    }
    return endpoints;
  };

  const getCustomEndpointApiKey = (id: string, baseUrl: string): string | undefined => {
    if (!id.startsWith('custom-')) return undefined;
    const provider = parseDocument(readSource()).providers[id];
    if (!provider || !isString(provider.apiKey) || provider.apiKey.length === 0) return undefined;
    if (!isString(provider.baseUrl) || provider.baseUrl.length === 0) return undefined;
    try {
      if (new URL(provider.baseUrl).origin !== new URL(baseUrl).origin) return undefined;
    } catch {
      return undefined;
    }
    return provider.apiKey;
  };

  const saveCustomEndpoint = (input: CustomEndpointInput): Promise<CustomEndpoint> =>
    serialize(async () => {
      const id = customProviderId(input);
      const document = parseDocument(readSource());
      const existing = document.providers[id];
      const existingModels: CustomEndpointModel[] = (existing?.models ?? []).map((model) => {
        const entry: CustomEndpointModel = { id: model.id };
        if (model.name !== undefined) entry.name = model.name;
        if (model.input !== undefined) entry.input = model.input;
        return entry;
      });
      const models: CustomEndpointModel[] = normalizeModels(input.models ?? existingModels);
      const target = pathOf();
      const source = readSourceAt(resolveModelsFile(target));
      readModelsTree(source);
      const { bom, body } = splitSource(source);
      const edits: Array<{ path: (string | number)[]; value: WireJson }> = [
        { path: ['providers', id, 'name'], value: input.name },
        { path: ['providers', id, 'baseUrl'], value: input.baseUrl },
        { path: ['providers', id, 'api'], value: input.api },
        {
          path: ['providers', id, 'models'],
          value: models.map((model) => {
            const entry: WireJson = { id: model.id };
            if (model.name !== undefined) entry.name = model.name;
            if (model.input !== undefined) entry.input = model.input;
            return entry;
          }),
        },
      ];
      if (input.apiKey !== undefined) {
        edits.push({
          path: ['providers', id, 'apiKey'],
          value: input.apiKey.length > 0 ? input.apiKey : undefined,
        });
      }
      let edited = body;
      for (const edit of edits) {
        edited = applyEdits(edited, modify(edited, edit.path, edit.value, MODELS_FORMATTING));
      }
      writeDocument(bom + edited);
      const saved = parseDocument(readSource()).providers[id];
      if (!saved) {
        throw new Error(`The custom endpoint ${id} did not appear in models.json after saving`);
      }
      return {
        id,
        name: saved.name ?? input.name,
        baseUrl: saved.baseUrl ?? input.baseUrl,
        api: input.api,
        hasApiKey: isString(saved.apiKey) && saved.apiKey.length > 0,
        models,
      };
    });

  const removeCustomEndpoint = async (id: string): Promise<boolean> =>
    serialize(async () => {
      if (!id.startsWith('custom-')) return false;
      const target = pathOf();
      const source = readSourceAt(resolveModelsFile(target));
      readModelsTree(source);
      const document = parseDocument(source);
      if (document.providers[id] === undefined) return false;
      const { bom, body } = splitSource(source);
      const next =
        bom + applyEdits(body, modify(body, ['providers', id], undefined, MODELS_FORMATTING));
      if (next === source) return false;
      writeDocument(next);
      return true;
    });

  return {
    path: pathOf,
    readSource,
    readDocument: () => parseDocument(readSource()),
    writeDocument,
    patch,
    serialize,
    listContextEntries,
    listFallbacks,
    setContextWindow,
    setServerFallback,
    listCustomEndpoints,
    getCustomEndpointApiKey,
    saveCustomEndpoint,
    removeCustomEndpoint,
  };
}
