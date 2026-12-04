import {
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type { WireModel } from '@pialo/contracts';

import { settleAllWithin, type BoundedSettleResult } from './bounded-settle.js';

const CATALOG_REFRESH_TIMEOUT_MS = 15_000;
const CREDENTIAL_SETTLE_TIMEOUT_MS = 5_000;

export interface PiRuntimeGeneration {
  readonly id: number;
  readonly runtime: ModelRuntime;
  readonly providerIds: ReadonlySet<string>;
}

export interface CatalogRefreshOutcome {
  completed: boolean;
}

export interface PiRuntimeGenerationOptions {
  createRuntime?: () => Promise<ModelRuntime>;
  refreshTimeoutMs?: number;
  now?: () => number;
}

export interface CredentialSettler {
  settleCredentialWrites: () => Promise<void>;
}

export interface PiRuntimeGenerationRuntime {
  getGeneration: () => Promise<PiRuntimeGeneration>;
  settleCredentialWrites: (
    extraRuntimes?: Iterable<CredentialSettler>,
    timeoutMs?: number,
  ) => Promise<BoundedSettleResult>;
  refreshCatalogs: (
    runtime: Pick<ModelRuntime, 'refresh'>,
    options?: { force?: boolean },
  ) => Promise<CatalogRefreshOutcome>;
  reset: () => void;
}

class CatalogRefreshTimeout extends Error {
  constructor() {
    super('model catalog refresh exceeded its budget');
    this.name = 'CatalogRefreshTimeout';
  }
}

function withTimeout<Value>(
  task: Promise<Value>,
  timeoutMs: number,
  onTimeout: () => Value,
): Promise<Value> {
  return new Promise<Value>((resolve, reject) => {
    const timer = setTimeout(() => resolve(onTimeout()), timeoutMs);
    timer.unref?.();
    void task.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (cause: unknown) => {
        clearTimeout(timer);
        reject(cause);
      },
    );
  });
}

export async function advancePiExtensionCache(): Promise<void> {
  const agentDir = getAgentDir();
  const loader = new DefaultResourceLoader({
    cwd: agentDir,
    agentDir,
    settingsManager: SettingsManager.inMemory({}),
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  await loader.reload();
}

async function createRuntimeOffline(): Promise<ModelRuntime> {
  return ModelRuntime.create({ allowModelNetwork: false });
}

export function createPiRuntimeGenerationRuntime(
  options: PiRuntimeGenerationOptions = {},
): PiRuntimeGenerationRuntime {
  const refreshTimeoutMs = options.refreshTimeoutMs ?? CATALOG_REFRESH_TIMEOUT_MS;
  const createRuntime = options.createRuntime ?? createRuntimeOffline;
  const inflight = new WeakMap<
    Pick<ModelRuntime, 'refresh'>,
    { task: Promise<void>; force: boolean }
  >();
  let nextId = 1;
  let active: Promise<PiRuntimeGeneration> | null = null;

  const build = async (): Promise<PiRuntimeGeneration> => {
    await advancePiExtensionCache();
    const prior = process.env.PI_OFFLINE;
    process.env.PI_OFFLINE = '1';
    let runtime: ModelRuntime;
    try {
      runtime = await createRuntime();
    } finally {
      if (prior === undefined) delete process.env.PI_OFFLINE;
      else process.env.PI_OFFLINE = prior;
    }
    return {
      id: nextId++,
      runtime,
      providerIds: new Set(runtime.getProviders().map((provider) => provider.id)),
    };
  };

  const getGeneration = (): Promise<PiRuntimeGeneration> => {
    if (!active) {
      const created = build();
      active = created;
      created.catch(() => {
        if (active === created) active = null;
      });
    }
    return active;
  };

  const runRefresh = async (
    runtime: Pick<ModelRuntime, 'refresh'>,
    force: boolean,
  ): Promise<void> => {
    const result = await runtime.refresh({
      allowNetwork: true,
      force,
      signal: AbortSignal.timeout(refreshTimeoutMs),
    });
    if (result.aborted) throw new CatalogRefreshTimeout();
  };

  const refreshCatalogs = async (
    runtime: Pick<ModelRuntime, 'refresh'>,
    refreshOptions: { force?: boolean } = {},
  ): Promise<CatalogRefreshOutcome> => {
    if (process.env.PI_OFFLINE) return { completed: true };
    const force = refreshOptions.force === true;
    const existing = inflight.get(runtime);
    if (existing && (existing.force || !force)) {
      return timedRefresh(existing.task, refreshTimeoutMs);
    }
    const started = existing
      ? existing.task.then(() => runRefresh(runtime, force))
      : runRefresh(runtime, force);
    const task: Promise<void> = started.finally(() => {
      if (inflight.get(runtime)?.task === task) inflight.delete(runtime);
    });
    inflight.set(runtime, { task, force });
    return timedRefresh(task, refreshTimeoutMs);
  };

  const settleCredentialWrites = async (
    extraRuntimes: Iterable<CredentialSettler> = [],
    timeoutMs = CREDENTIAL_SETTLE_TIMEOUT_MS,
  ): Promise<BoundedSettleResult> => {
    const runtimes = new Set<CredentialSettler>(extraRuntimes);
    const tasks = [...runtimes].map(async (runtime) => runtime.settleCredentialWrites());
    if (active) tasks.push(active.then(({ runtime }) => {
      if (!runtimes.has(runtime)) return runtime.settleCredentialWrites();
    }, () => undefined));
    return settleAllWithin(tasks, timeoutMs);
  };

  const reset = (): void => {
    active = null;
  };

  return { getGeneration, settleCredentialWrites, refreshCatalogs, reset };
}

async function timedRefresh(
  task: Promise<void>,
  timeoutMs: number,
): Promise<CatalogRefreshOutcome> {
  return withTimeout(
    task.then<CatalogRefreshOutcome>(() => ({ completed: true })),
    timeoutMs,
    () => ({ completed: false }),
  );
}

export function toWireModel(model: {
  id: string;
  name: string;
  provider: string;
  contextWindow: number;
  reasoning: boolean;
  cost: { input: number; output: number };
  input: string[];
}, thinkingLevels: WireModel['thinkingLevels']): WireModel {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    contextWindow: model.contextWindow,
    reasoning: model.reasoning,
    thinkingLevels,
    cost: { input: model.cost.input, output: model.cost.output },
    input: [...model.input],
  };
}
