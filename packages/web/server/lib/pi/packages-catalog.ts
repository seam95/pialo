import fs from 'node:fs';
import path from 'node:path';

import {
  DefaultPackageManager,
  type LoadExtensionsResult,
  type SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type {
  ActivationState,
  PackagesCatalogResult,
  PackagesUpdateCheckResult,
  PackageUpdateEntry,
  WireExtensionEntry,
  WirePackageEntry,
  WirePromptEntry,
  WireThemeEntry,
} from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { DELEGATION_TOOL_DETAILS, DELEGATION_TOOL_NAMES } from './delegation-config.js';
import { PiHostError } from './errors.js';
import { isPathUnder, normalizeDirectory } from './project-directory.js';
import { SUBSESSIONS_TOOL_DETAILS, SUBSESSIONS_TOOL_NAMES } from './subsessions-tools.js';
import { SUBSESSIONS_FAMILY_TOOL_NAMES } from './subsessions-family-tools.js';
import { SESSION_WAIT_TOOL } from './extensions/waits.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import { samePackage, type PackageIdentityContext, type RepoIdentity } from './packages-identity.js';
import { createPiSettings } from './settings-view.js';
import { admittedSkills, wireSkillsOf } from './skills-governance.js';
import { loadStaticPrompts } from './static-prompts.js';

function repoIdentityOf(directory: string): RepoIdentity | null {
  let current = path.resolve(directory);
  while (current !== path.dirname(current)) {
    const git = path.join(current, '.git');
    try {
      const stat = fs.statSync(git);
      if (stat.isDirectory()) return { root: current, id: fs.realpathSync(git) };
      const content = fs.readFileSync(git, 'utf8').trim();
      const match = /^gitdir:\s*(.+)$/m.exec(content);
      if (match?.[1]) {
        const gitDir = path.resolve(current, match[1]);
        const marker = `${path.sep}worktrees${path.sep}`;
        const index = gitDir.indexOf(marker);
        const common = index >= 0 ? gitDir.slice(0, index) : gitDir;
        return { root: current, id: fs.realpathSync(common) };
      }
    } catch {
      current = path.dirname(current);
      continue;
    }
    current = path.dirname(current);
  }
  return null;
}

function identityContext(directory: string | undefined): PackageIdentityContext {
  if (directory === undefined) return {};
  return { directory, repoIdentity: repoIdentityOf };
}

function mtimeOf(filePath: string): number | undefined {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return undefined;
  }
}

export const isInternalExtensionPath = (extensionPath: string): boolean => (
  extensionPath.startsWith('builtin:') || extensionPath.startsWith('<inline:')
);

export const extensionResourceScope = (
  extensionPath: string,
  directory: string | undefined,
  agentDir: string,
): 'user' | 'project' => (
  directory !== undefined && !isPathUnder(extensionPath, agentDir) && isPathUnder(extensionPath, directory)
    ? 'project'
    : 'user'
);

const canonicalPath = (extensionPath: string): string => normalizeDirectory(extensionPath);

const TOOL_SEARCH_TOOL = 'tool_search';

function extensionEntry(extension: LoadExtensionsResult['extensions'][number]): WireExtensionEntry {
  const entry: WireExtensionEntry = {
    path: extension.resolvedPath || extension.path,
    tools: [...extension.tools.keys()],
    commands: [...extension.commands.keys()],
    toolDetails: [...extension.tools.entries()].flatMap(([name, tool]) => {
      const description = tool.definition.description.trim();
      return description === '' ? [] : [{ name, description }];
    }),
  };
  const mtimeMs = mtimeOf(entry.path);
  if (mtimeMs !== undefined) entry.mtimeMs = mtimeMs;
  return entry;
}

export interface PackagesCatalogRuntimeOptions {
  agentDir: string;
  trust: ProjectTrustRuntime;
  delegationActivationState?: () => ActivationState;
  applyDelegationSetting?: (enabled: boolean) => Promise<void>;
  subsessionsActivationState?: () => ActivationState;
  applySubsessionsSetting?: (enabled: boolean) => Promise<void>;
}

export interface PackagesCatalogRuntime {
  record: (directory: string, result: LoadExtensionsResult) => void;
  list: (directory?: string) => Promise<PackagesCatalogResult>;
  setEnabled: (source: string, enabled: boolean, directory?: string) => Promise<PackagesCatalogResult>;
  install: (scope: 'user' | 'project', directory: string | undefined, source: string) => Promise<PackagesCatalogResult>;
  remove: (scope: 'user' | 'project', directory: string | undefined, source: string) => Promise<PackagesCatalogResult>;
  update: (scope: 'user' | 'project', directory: string | undefined, source: string) => Promise<PackagesCatalogResult>;
  setResourceEnabled: (id: string, scope: 'user' | 'project', directory: string | undefined, enabled: boolean) => Promise<PackagesCatalogResult>;
  isDelegationEnabled: (directory?: string) => boolean;
  checkUpdates: (directory: string | undefined, force?: boolean) => Promise<PackagesUpdateCheckResult>;
  settingsFor: (directory: string | undefined) => SettingsManager;
  resolveResources: (directory?: string) => Promise<Awaited<ReturnType<DefaultPackageManager['resolve']>>>;
}

export function createPackagesCatalogRuntime(options: PackagesCatalogRuntimeOptions): PackagesCatalogRuntime {
  const extensions = new Map<string, WireExtensionEntry[]>();
  const knownExtensions = new Map<string, WireExtensionEntry>();

  const settingsFor = (directory: string | undefined): SettingsManager => {
    const cwd = directory ?? options.agentDir;
    return createPiSettings(cwd, options.agentDir, {
      projectTrusted: directory === undefined ? false : options.trust.isPiResourceTrusted(directory),
      packages: 'all',
    });
  };

  const managerFor = (directory: string | undefined): DefaultPackageManager =>
    new DefaultPackageManager({
      cwd: directory ?? options.agentDir,
      agentDir: options.agentDir,
      settingsManager: settingsFor(directory),
      builtinExtensions: ['mcp', 'tool-search'],
    });

  const updateCache = new Map<string, { at: number; result: PackagesUpdateCheckResult }>();
  const clearUpdateCache = (): void => updateCache.clear();
  let packageQueue: Promise<unknown> = Promise.resolve();
  const serialize = <Value>(run: () => Promise<Value>): Promise<Value> => {
    const next = packageQueue.then(run, run);
    packageQueue = next.then(() => undefined, () => undefined);
    return next;
  };
  const requireProjectTrust = (scope: 'user' | 'project', directory: string | undefined): void => {
    if (scope === 'project' && (directory === undefined || !options.trust.isPiResourceTrusted(directory))) {
      throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
    }
  };

  const disabledSources = (): string[] => options.trust.disabledPackages();
  const packageDisabled = (source: string, directory: string | undefined): boolean => disabledSources()
    .some((existing) => samePackage(existing, source, identityContext(directory)));

  const resolveList = async (directory: string | undefined): Promise<PackagesCatalogResult> => {
    const manager = managerFor(directory);
    const resolved = await manager.resolve(async () => 'skip');
    const packages: WirePackageEntry[] = manager.listConfiguredPackages().map((entry) => {
      const projected: WirePackageEntry = {
        source: entry.source,
        scope: entry.scope,
        enabled: !packageDisabled(entry.source, directory) && entry.filtered === false,
      };
      if (entry.installedPath !== undefined) projected.installedPath = entry.installedPath;
      return projected;
    });
    const root = directory ?? options.agentDir;
    const prompts: WirePromptEntry[] = await loadStaticPrompts(
      root,
      options.agentDir,
      directory !== undefined && options.trust.isPiResourceTrusted(directory),
    );
    const themes = resolved.themes.map((entry): WireThemeEntry => ({
      name: path.basename(entry.path, path.extname(entry.path)),
      path: entry.path,
    }));
    const skills = wireSkillsOf(admittedSkills({ cwd: root, agentDir: options.agentDir, trust: options.trust }));
    const subagentsEnabled = options.trust.isSubagentsEnabled();
    const subagents: WireExtensionEntry = {
      path: SUBAGENTS_PLUGIN_ID,
      id: SUBAGENTS_PLUGIN_ID,
      tools: [...DELEGATION_TOOL_NAMES],
      toolDetails: [...DELEGATION_TOOL_DETAILS],
      commands: [],
      enabled: subagentsEnabled,
      activationState: options.delegationActivationState?.() ?? (subagentsEnabled ? 'enabled' : 'disabled'),
    };
    const subsessionsEnabled = options.trust.isSubsessionsEnabled();
    const subsessions: WireExtensionEntry = {
      path: SUBSESSIONS_PLUGIN_ID,
      id: SUBSESSIONS_PLUGIN_ID,
      tools: [...SUBSESSIONS_TOOL_NAMES, ...SUBSESSIONS_FAMILY_TOOL_NAMES, SESSION_WAIT_TOOL],
      toolDetails: [...SUBSESSIONS_TOOL_DETAILS],
      commands: [],
      enabled: subsessionsEnabled,
      activationState: options.subsessionsActivationState?.() ?? (subsessionsEnabled ? 'enabled' : 'disabled'),
    };
    const toolSearchEnabled = options.trust.isResourceEnabled(TOOL_SEARCH_PLUGIN_ID);
    const toolSearch: WireExtensionEntry = {
      path: TOOL_SEARCH_PLUGIN_ID,
      id: TOOL_SEARCH_PLUGIN_ID,
      tools: [TOOL_SEARCH_TOOL],
      commands: [],
      enabled: toolSearchEnabled,
    };
    const runtimeEntries = directory === undefined ? [] : extensions.get(normalizeDirectory(directory)) ?? [];
    const runtimeByPath = new Map(runtimeEntries.map((entry) => [canonicalPath(entry.path), entry]));
    const packageRoots = resolved.extensions.flatMap((entry) => (
      entry.metadata.origin === 'package' && entry.metadata.packageRoot !== undefined
        ? [canonicalPath(entry.metadata.packageRoot)]
        : []
    ));
    const scopedEntries: WireExtensionEntry[] = [];
    const seen = new Set<string>();
    for (const entry of resolved.extensions) {
      if (entry.metadata.source === 'builtin' || isInternalExtensionPath(entry.path)) continue;
      const key = canonicalPath(entry.path);
      const local = runtimeByPath.get(key);
      const recorded = local ?? knownExtensions.get(key);
      seen.add(key);
      const projected: WireExtensionEntry = {
        path: entry.path,
        tools: recorded === undefined ? [] : [...recorded.tools],
        commands: recorded === undefined ? [] : [...recorded.commands],
        scope: entry.metadata.origin === 'package'
          ? (entry.metadata.scope === 'project' ? 'project' : 'user')
          : extensionResourceScope(entry.path, directory, options.agentDir),
      };
      if (local?.error !== undefined) projected.error = local.error;
      if (recorded?.toolDetails !== undefined) projected.toolDetails = [...recorded.toolDetails];
      const mtimeMs = mtimeOf(entry.path);
      if (mtimeMs !== undefined) projected.mtimeMs = mtimeMs;
      if (entry.metadata.origin === 'package') {
        projected.packageSource = entry.metadata.source;
      } else {
        projected.id = `extension:${entry.path}`;
        projected.enabled = entry.enabled && options.trust.isResourceEnabled(
          `extension:${entry.path}`,
          projected.scope === 'project' ? directory : undefined,
        );
        if (!entry.enabled) projected.readOnly = true;
      }
      scopedEntries.push(projected);
    }
    for (const [key, entry] of runtimeByPath) {
      if (seen.has(key) || isInternalExtensionPath(entry.path)) continue;
      if (packageRoots.some((packageRoot) => isPathUnder(key, packageRoot))) continue;
      const scope = extensionResourceScope(key, directory, options.agentDir);
      const resource = `extension:${entry.path}`;
      scopedEntries.push({
        ...entry,
        id: resource,
        scope,
        enabled: options.trust.isResourceEnabled(resource, scope === 'project' ? directory : undefined),
      });
    }
    return {
      packages,
      extensions: [subagents, subsessions, toolSearch, ...scopedEntries],
      skills,
      prompts,
      themes,
      installFailures: (resolved.installFailures ?? []).map((failure) => ({
        source: failure.source,
        scope: failure.scope === 'project' ? 'project' : 'user',
        message: failure.message,
      })),
    };
  };

  return {
    record: (directory, result) => {
      const loaded = result.extensions
        .filter((extension) => extension.hidden !== true && !isInternalExtensionPath(extension.resolvedPath || extension.path))
        .map(extensionEntry);
      for (const entry of loaded) knownExtensions.set(canonicalPath(entry.path), { ...entry });
      for (const error of result.errors) {
        if (isInternalExtensionPath(error.path)) continue;
        const existing = loaded.find((entry) => entry.path === error.path);
        if (existing) existing.error = error.error;
        else loaded.push({ path: error.path, tools: [], commands: [], error: error.error });
      }
      extensions.set(normalizeDirectory(directory), loaded);
    },
    list: resolveList,
    setEnabled: (source, enabled, directory) => serialize(async () => {
      const aliases = options.trust.disabledPackages()
        .filter((existing) => samePackage(existing, source, identityContext(directory)));
      options.trust.setPackageEnabled(source, enabled, aliases);
      clearUpdateCache();
      return resolveList(directory);
    }),
    install: (scope, directory, source) => serialize(async () => {
      requireProjectTrust(scope, directory);
      const manager = managerFor(directory);
      try {
        await manager.installAndPersist(source, { local: scope === 'project' });
        if (scope === 'project' && !options.trust.isPiResourceTrusted(directory ?? '')) {
          await manager.removeAndPersist(source, { local: true }).catch(() => undefined);
          throw new PiHostError('INVALID_PARAMS', 'The project resources are no longer trusted');
        }
      } catch (cause) {
        throw new PiHostError('INVALID_PARAMS', cause instanceof Error ? cause.message : String(cause));
      }
      clearUpdateCache();
      return resolveList(directory);
    }),
    remove: (scope, directory, source) => serialize(async () => {
      requireProjectTrust(scope, directory);
      const manager = managerFor(directory);
      try {
        await manager.removeAndPersist(source, { local: scope === 'project' });
      } catch (cause) {
        throw new PiHostError('INVALID_PARAMS', cause instanceof Error ? cause.message : String(cause));
      }
      clearUpdateCache();
      return resolveList(directory);
    }),
    update: (scope, directory, source) => serialize(async () => {
      requireProjectTrust(scope, directory);
      const manager = managerFor(directory);
      try {
        await manager.update(source);
      } catch (cause) {
        throw new PiHostError('INVALID_PARAMS', cause instanceof Error ? cause.message : String(cause));
      }
      clearUpdateCache();
      return resolveList(directory);
    }),
    setResourceEnabled: (id, scope, directory, enabled) => serialize(async () => {
      if (id === SUBAGENTS_PLUGIN_ID || id === SUBSESSIONS_PLUGIN_ID || id === TOOL_SEARCH_PLUGIN_ID) {
        if (scope !== 'user') {
          throw new PiHostError('INVALID_PARAMS', `The ${id} plugin is a global setting`);
        }
        options.trust.setResourceEnabled(id, 'global', null, enabled);
        if (id === SUBAGENTS_PLUGIN_ID) await options.applyDelegationSetting?.(enabled);
        else if (id === SUBSESSIONS_PLUGIN_ID) await options.applySubsessionsSetting?.(enabled);
        clearUpdateCache();
        return resolveList(directory);
      }
      if (id === 'builtin:mcp') {
        throw new PiHostError('INVALID_PARAMS', 'The MCP plugin is always on; manage its servers on the MCP page');
      }
      if (!id.startsWith('extension:')) {
        throw new PiHostError('INVALID_PARAMS', `Unknown resource switch: ${id}`);
      }
      requireProjectTrust(scope, directory);
      options.trust.setResourceEnabled(id, scope === 'project' ? 'project' : 'global', scope === 'project' ? directory ?? null : null, enabled);
      clearUpdateCache();
      return resolveList(directory);
    }),
    checkUpdates: async (directory, force = false) => {
      const key = directory === undefined ? '' : path.resolve(directory);
      const cached = updateCache.get(key);
      if (!force && cached !== undefined && Date.now() - cached.at < 5 * 60 * 1000) {
        return { ...cached.result, fromCache: true };
      }
      const offline = process.env.PI_OFFLINE === '1';
      try {
        const updates: PackageUpdateEntry[] = (await managerFor(directory).checkForAvailableUpdates())
          .map((update) => ({
            source: update.source,
            displayName: update.displayName,
            type: update.type,
            scope: update.scope,
          }))
          .filter((update) => !packageDisabled(update.source, directory));
        const result: PackagesUpdateCheckResult = {
          updates,
          checkedAt: Date.now(),
          fromCache: false,
          offline,
        };
        if (!offline) updateCache.set(key, { at: result.checkedAt, result });
        return result;
      } catch (cause) {
        return {
          updates: [],
          checkedAt: Date.now(),
          fromCache: false,
          offline,
          error: cause instanceof Error ? cause.message : String(cause),
        };
      }
    },
    settingsFor,
    resolveResources: (directory) => managerFor(directory).resolve(async () => 'skip'),
    isDelegationEnabled: () => options.trust.isSubagentsEnabled(),
  };
}
