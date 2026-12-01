import fs from 'node:fs';
import {
  getAgentDir,
  SettingsManager,
  type PackageSource,
} from '@earendil-works/pi-coding-agent';
import type {
  CacheWarmingMode,
  CacheWarmingSetting,
  HostDefaultModelSetting,
  HostDefaultModelUpdate,
  HostPiSettings,
  HostPiSettingsUpdate,
  PiCompactionSetting,
  PiRetrySetting,
  WsErrorCode,
} from '@pialo/contracts';
import { DEFAULT_CACHE_WARMING_MODE } from '@pialo/contracts';
import { z } from 'zod';
import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { isNumber, isRecord } from '../shared/object-guards.js';
import { errorMessageOf, PiHostError } from './errors.js';

export type PiSettingsPackages = 'all' | 'enabled' | 'none';

export interface PiSettingsOptions {
  projectTrusted?: boolean;
  packages: PiSettingsPackages;
  isPackageEnabled?: (declaration: PackageSource, scope: 'user' | 'project') => boolean;
}

type SettingsSnapshot = ReturnType<SettingsManager['getGlobalSettings']>;

const patched = new WeakSet<SettingsManager>();

function withPackageView(
  settings: SettingsManager,
  keep: (declaration: PackageSource, scope: 'user' | 'project') => boolean,
): SettingsManager {
  if (patched.has(settings)) throw new Error('pi settings already carry a package view');
  patched.add(settings);
  const filter = <Value extends SettingsSnapshot>(
    current: Value,
    scope: 'user' | 'project',
  ): Value => {
    const packages: PackageSource[] | undefined = current.packages;
    if (!packages) return current;
    const kept = packages.filter((declaration) => keep(declaration, scope));
    return kept.length === packages.length ? current : { ...current, packages: kept };
  };
  const getGlobalSettings = settings.getGlobalSettings.bind(settings);
  const getProjectSettings = settings.getProjectSettings.bind(settings);
  settings.getGlobalSettings = () => filter(getGlobalSettings(), 'user');
  settings.getProjectSettings = () => filter(getProjectSettings(), 'project');
  const refuse = () => {
    throw new Error('pi settings opened with a package view are read-only for packages');
  };
  settings.setPackages = refuse;
  settings.setProjectPackages = refuse;
  return settings;
}

export function createPiSettings(
  cwd: string,
  agentDir: string | undefined,
  options: PiSettingsOptions,
): SettingsManager {
  const settings = SettingsManager.create(
    cwd,
    agentDir,
    options.projectTrusted === undefined ? undefined : { projectTrusted: options.projectTrusted },
  );
  if (options.packages === 'all') return settings;
  if (options.packages === 'none') return withPackageView(settings, () => false);
  const isEnabled = options.isPackageEnabled;
  if (!isEnabled) return settings;
  return withPackageView(settings, (declaration, scope) => isEnabled(declaration, scope));
}

export function createHostSettings(): SettingsManager {
  const agentDir = getAgentDir();
  return createPiSettings(agentDir, agentDir, { projectTrusted: false, packages: 'all' });
}

interface SettingsStamp {
  readonly path: string;
  readonly mtimeMs: number;
  readonly size: number;
}

let knownCacheWarming: { stamp: SettingsStamp; mode: CacheWarmingMode | undefined } | undefined;
const modelField = z.string();
const thinkingLevelField = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

export function sameHostDefaultModelSetting(
  left: HostDefaultModelSetting | null | undefined,
  right: HostDefaultModelSetting | null | undefined,
): boolean {
  if (!left || !right) return left === right;
  if (left.configured !== right.configured || left.thinkingLevel !== right.thinkingLevel) return false;
  if (left.model === null || right.model === null) return left.model === right.model;
  return left.model.provider === right.model.provider && left.model.id === right.model.id;
}

function settingsStamp(): SettingsStamp {
  const filePath = `${getAgentDir()}/settings.json`;
  try {
    const info = fs.statSync(filePath);
    return { path: filePath, mtimeMs: info.mtimeMs, size: info.size };
  } catch {
    return { path: filePath, mtimeMs: -1, size: -1 };
  }
}

function sameStamp(left: SettingsStamp, right: SettingsStamp): boolean {
  return left.path === right.path && left.mtimeMs === right.mtimeMs && left.size === right.size;
}

function configuredCacheWarmingOf(settings: SettingsManager): CacheWarmingMode | undefined {
  const mode = settings.getGlobalSettings().cacheWarming;
  return mode === 'off' || mode === 'streaming' || mode === 'idle' ? mode : undefined;
}

function persistedCacheWarmingMode(): CacheWarmingMode | undefined {
  const stamp = settingsStamp();
  if (knownCacheWarming && sameStamp(knownCacheWarming.stamp, stamp)) return knownCacheWarming.mode;
  const mode = configuredCacheWarmingOf(createHostSettings());
  knownCacheWarming = { stamp, mode };
  return mode;
}

function configuredCacheWarming(): CacheWarmingMode {
  return persistedCacheWarmingMode() ?? DEFAULT_CACHE_WARMING_MODE;
}

export const DEFAULT_COMPACTION_RESERVE_RATIO = 0.2;

interface CompactionModelInfo {
  provider: string;
  id: string;
  contextWindow?: number | undefined;
}

function hasExplicitCompactionReserve(
  settings: SettingsManager,
  model: CompactionModelInfo | undefined,
): boolean {
  const modelKey = model ? `${model.provider}/${model.id}` : undefined;
  for (const snapshot of [settings.getGlobalSettings(), settings.getProjectSettings()]) {
    const compaction = snapshot.compaction;
    if (!isRecord(compaction)) continue;
    if (isNumber(compaction.reserveTokens)) return true;
    if (modelKey !== undefined && isRecord(compaction.modelOverrides)) {
      const override = compaction.modelOverrides[modelKey];
      if (isRecord(override) && isNumber(override.reserveTokens)) return true;
    }
  }
  return false;
}

export function effectiveCompactionReserveTokens(
  settings: SettingsManager,
  model: CompactionModelInfo | undefined,
  baseReserveTokens: number,
): number {
  if (hasExplicitCompactionReserve(settings, model)) return baseReserveTokens;
  const contextWindow = model?.contextWindow;
  if (!isNumber(contextWindow) || contextWindow <= 0) return baseReserveTokens;
  return Math.max(baseReserveTokens, Math.floor(contextWindow * DEFAULT_COMPACTION_RESERVE_RATIO));
}

export function buildSessionSettings(
  cwd: string,
  projectTrusted: boolean,
  isPackageEnabled?: (declaration: PackageSource, scope: 'user' | 'project') => boolean,
): SettingsManager {
  const options: PiSettingsOptions = { projectTrusted, packages: 'enabled' };
  if (isPackageEnabled !== undefined) options.isPackageEnabled = isPackageEnabled;
  const settings = createPiSettings(cwd, undefined, options);
  const readReserveTokens = settings.getCompactionReserveTokens.bind(settings);
  settings.getCompactionReserveTokens = (model) => (
    effectiveCompactionReserveTokens(settings, model, readReserveTokens(model))
  );
  settings.getImageAutoResize = () => false;
  settings.getCacheWarmingMode = () => configuredCacheWarming();
  return settings;
}

export function readCacheWarming(): CacheWarmingSetting {
  const mode = persistedCacheWarmingMode();
  return mode === undefined
    ? { mode: DEFAULT_CACHE_WARMING_MODE, configured: false }
    : { mode, configured: true };
}

export async function writeCacheWarming(mode: CacheWarmingMode): Promise<CacheWarmingSetting> {
  await mutateGlobalSettingsFile('CACHE_WARMING_WRITE_FAILED', (raw) => {
    raw.cacheWarming = mode;
  });
  return readCacheWarming();
}

function defaultModelSettingOf(settings: SettingsManager): HostDefaultModelSetting {
  const global = settings.getGlobalSettings();
  const provider = modelField.safeParse(global.defaultProvider).data?.trim();
  const id = modelField.safeParse(global.defaultModel).data?.trim();
  const model = provider && id ? { provider, id } : null;
  const thinkingLevel = thinkingLevelField.safeParse(global.defaultThinkingLevel).data ?? null;
  const configured = provider !== undefined || id !== undefined;
  return { configured, model, thinkingLevel };
}

export function readDefaultModelSetting(): HostDefaultModelSetting {
  const settings = createHostSettings();
  if (settings.drainErrors().some((entry) => entry.scope === 'global')) {
    throw new PiHostError('INTERNAL_ERROR', 'Could not read the Pi settings file');
  }
  return defaultModelSettingOf(settings);
}

export function writeDefaultModelSetting(update: HostDefaultModelUpdate): Promise<HostDefaultModelSetting> {
  return mutateGlobalSettingsFile('DEFAULT_MODEL_WRITE_FAILED', (raw) => {
    const current = defaultModelSettingOfRaw(raw);
    const legacy = current.configured ? undefined : update.legacy;
    const model = update.model === undefined && update.thinkingLevel !== undefined ? legacy?.model : update.model;
    const thinking = update.thinkingLevel === undefined && model && current.thinkingLevel === null
      ? legacy?.thinkingLevel : update.thinkingLevel;
    if (model !== undefined) {
      raw.defaultProvider = model?.provider ?? '';
      raw.defaultModel = model?.id ?? '';
    }
    if (thinking !== undefined) {
      if (thinking === null) delete raw.defaultThinkingLevel;
      else raw.defaultThinkingLevel = thinking;
    }
    return defaultModelSettingOfRaw(raw);
  });
}

const transportField = z.enum(['auto', 'sse', 'websocket', 'websocket-cached']);
const queueModeField = z.enum(['one-at-a-time', 'all']);
const compactionField = z
  .object({
    enabled: z.boolean().optional(),
    reserveTokens: z.number().finite().min(0).optional(),
    keepRecentTokens: z.number().finite().min(0).optional(),
  })
  .passthrough();
const retryField = z
  .object({
    enabled: z.boolean().optional(),
    maxRetries: z.number().finite().min(0).optional(),
  })
  .passthrough();
const modelThinkingLevelsField = z.record(z.string(), thinkingLevelField);
const stringListField = z.array(z.string());
const rawSettingsSchema = z.record(z.string(), z.unknown());

const CODEMODE_PATH = 'builtin:codemode';

let globalSettingsWrites: Promise<unknown> = Promise.resolve();

function settingsFilePath(): string {
  return `${getAgentDir()}/settings.json`;
}

function readRawGlobalSettings(): z.output<typeof rawSettingsSchema> {
  let content: string;
  try {
    content = fs.readFileSync(settingsFilePath(), 'utf8');
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return {};
    throw error;
  }
  const source = content.replace(/^\uFEFF/, '');
  const parsed = rawSettingsSchema.safeParse(JSON.parse(source));
  if (!parsed.success) throw new Error('The Pi settings file is not a valid settings object');
  return parsed.data;
}

async function mutateGlobalSettingsFile<Result>(
  errorCode: WsErrorCode,
  mutate: (raw: z.output<typeof rawSettingsSchema>) => Result,
): Promise<Result> {
  const run = globalSettingsWrites.then(async () => {
    const settingsPath = settingsFilePath();
    try {
      return await withFileLock(`${settingsPath}.pialo.lock`, () => {
        const raw = readRawGlobalSettings();
        const result = mutate(raw);
        writeFileAtomicSync(settingsPath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 });
        knownCacheWarming = undefined;
        return result;
      });
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      throw new PiHostError(errorCode, `Could not write the Pi settings file: ${errorMessageOf(error)}`);
    }
  });
  globalSettingsWrites = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function compactionSettingOf(raw: z.output<typeof rawSettingsSchema>): PiCompactionSetting {
  const current = compactionField.safeParse(raw.compaction).data;
  return {
    enabled: current?.enabled ?? true,
    reserveTokens: Math.trunc(current?.reserveTokens ?? 16384),
    keepRecentTokens: Math.trunc(current?.keepRecentTokens ?? 20000),
  };
}

function retrySettingOf(raw: z.output<typeof rawSettingsSchema>): PiRetrySetting {
  const current = retryField.safeParse(raw.retry).data;
  return {
    enabled: current?.enabled ?? true,
    maxRetries: Math.trunc(current?.maxRetries ?? 3),
  };
}

function globMatches(value: string, pattern: string): boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${source}$`).test(value);
}

function extensionOverrides(raw: z.output<typeof rawSettingsSchema>) {
  const extensions = stringListField.safeParse(raw.extensions).data ?? [];
  const overrides = extensions.filter(
    (entry) => entry.startsWith('!') || entry.startsWith('+') || entry.startsWith('-'),
  );
  return {
    excludes: overrides.filter((entry) => entry.startsWith('!')).map((entry) => entry.slice(1)),
    forceIncludes: overrides.filter((entry) => entry.startsWith('+')).map((entry) => entry.slice(1)),
    forceExcludes: overrides.filter((entry) => entry.startsWith('-')).map((entry) => entry.slice(1)),
  };
}

function codemodeEnabledOf(raw: z.output<typeof rawSettingsSchema>): boolean {
  const { excludes, forceIncludes, forceExcludes } = extensionOverrides(raw);
  let enabled = true;
  if (excludes.some((pattern) => globMatches(CODEMODE_PATH, pattern))) enabled = false;
  if (forceIncludes.includes(CODEMODE_PATH)) enabled = true;
  if (forceExcludes.includes(CODEMODE_PATH)) enabled = false;
  return enabled;
}

function hostPiSettingsOf(raw: z.output<typeof rawSettingsSchema>): HostPiSettings {
  const shellPath = modelField.safeParse(raw.shellPath).data;
  const npmCommand = stringListField.safeParse(raw.npmCommand).data;
  return {
    transport: transportField.safeParse(raw.transport).data ?? 'auto',
    steeringMode: queueModeField.safeParse(raw.steeringMode).data ?? 'one-at-a-time',
    followUpMode: queueModeField.safeParse(raw.followUpMode).data ?? 'one-at-a-time',
    compaction: compactionSettingOf(raw),
    retry: retrySettingOf(raw),
    modelThinkingLevels: modelThinkingLevelsField.safeParse(raw.modelThinkingLevels).data ?? {},
    shellPath: shellPath ? shellPath : null,
    npmCommand: npmCommand && npmCommand.length > 0 ? npmCommand : null,
    codemodeEnabled: codemodeEnabledOf(raw),
  };
}

function defaultModelSettingOfRaw(raw: z.output<typeof rawSettingsSchema>): HostDefaultModelSetting {
  const provider = modelField.safeParse(raw.defaultProvider).data?.trim();
  const id = modelField.safeParse(raw.defaultModel).data?.trim();
  const model = provider && id ? { provider, id } : null;
  const thinkingLevel = thinkingLevelField.safeParse(raw.defaultThinkingLevel).data ?? null;
  const configured = provider !== undefined || id !== undefined;
  return { configured, model, thinkingLevel };
}

function applyCodemodeEnabled(
  raw: z.output<typeof rawSettingsSchema>,
  enabled: boolean,
): void {
  const current = stringListField.safeParse(raw.extensions).data ?? [];
  const excluded = `-${CODEMODE_PATH}`;
  const included = `+${CODEMODE_PATH}`;
  let next = current.filter((entry) => entry !== (enabled ? excluded : included));
  if (enabled) {
    const alreadyIncluded = next.includes(included);
    if (!alreadyIncluded && extensionOverrides(raw).excludes.some((pattern) => globMatches(CODEMODE_PATH, pattern))) {
      next = [...next, included];
    }
  } else if (!next.includes(excluded)) {
    next = [...next, excluded];
  }
  if (next.length === 0) delete raw.extensions;
  else raw.extensions = next;
}

function applyHostPiSettingsUpdate(
  raw: z.output<typeof rawSettingsSchema>,
  update: HostPiSettingsUpdate,
): void {
  if (update.transport !== undefined) raw.transport = update.transport;
  if (update.steeringMode !== undefined) raw.steeringMode = update.steeringMode;
  if (update.followUpMode !== undefined) raw.followUpMode = update.followUpMode;
  if (update.compaction !== undefined) {
    raw.compaction = { ...compactionField.safeParse(raw.compaction).data, ...update.compaction };
  }
  if (update.retry !== undefined) {
    raw.retry = { ...retryField.safeParse(raw.retry).data, ...update.retry };
  }
  if (update.modelThinkingLevels !== undefined) {
    const merged = { ...modelThinkingLevelsField.safeParse(raw.modelThinkingLevels).data };
    for (const [key, level] of Object.entries(update.modelThinkingLevels)) {
      if (level === null) delete merged[key];
      else merged[key] = level;
    }
    if (Object.keys(merged).length === 0) delete raw.modelThinkingLevels;
    else raw.modelThinkingLevels = merged;
  }
  if (update.shellPath !== undefined) {
    if (update.shellPath === null || update.shellPath === '') delete raw.shellPath;
    else raw.shellPath = update.shellPath;
  }
  if (update.npmCommand !== undefined) {
    if (update.npmCommand === null || update.npmCommand.length === 0) delete raw.npmCommand;
    else raw.npmCommand = [...update.npmCommand];
  }
  if (update.codemodeEnabled !== undefined) {
    applyCodemodeEnabled(raw, update.codemodeEnabled);
  }
}

export function readHostPiSettings(): HostPiSettings {
  try {
    return hostPiSettingsOf(readRawGlobalSettings());
  } catch (error) {
    throw new PiHostError('INTERNAL_ERROR', `Could not read the Pi settings file: ${errorMessageOf(error)}`);
  }
}

export function writeHostPiSettings(update: HostPiSettingsUpdate): Promise<HostPiSettings> {
  return mutateGlobalSettingsFile('PI_SETTINGS_WRITE_FAILED', (raw) => {
    applyHostPiSettingsUpdate(raw, update);
    return hostPiSettingsOf(raw);
  });
}

function sameStringList(left: string[] | null, right: string[] | null): boolean {
  if (left === null || right === null) return left === right;
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

export function sameHostPiSettings(
  left: HostPiSettings | null | undefined,
  right: HostPiSettings | null | undefined,
): boolean {
  if (!left || !right) return left === right;
  if (
    left.transport !== right.transport
    || left.steeringMode !== right.steeringMode
    || left.followUpMode !== right.followUpMode
    || left.compaction.enabled !== right.compaction.enabled
    || left.compaction.reserveTokens !== right.compaction.reserveTokens
    || left.compaction.keepRecentTokens !== right.compaction.keepRecentTokens
    || left.retry.enabled !== right.retry.enabled
    || left.retry.maxRetries !== right.retry.maxRetries
    || left.shellPath !== right.shellPath
    || left.codemodeEnabled !== right.codemodeEnabled
    || !sameStringList(left.npmCommand, right.npmCommand)
  ) {
    return false;
  }
  const leftKeys = Object.keys(left.modelThinkingLevels);
  if (leftKeys.length !== Object.keys(right.modelThinkingLevels).length) return false;
  return leftKeys.every((key) => left.modelThinkingLevels[key] === right.modelThinkingLevels[key]);
}
