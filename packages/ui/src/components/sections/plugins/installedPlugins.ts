import type { WireExtensionEntry, WirePackageEntry } from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';

export type InstalledScope = 'user' | 'project';

export type InstalledItem =
  | { kind: 'package'; key: string; scope: InstalledScope; enabled: boolean; entry: WirePackageEntry; extensions: WireExtensionEntry[] }
  | { kind: 'local'; key: string; scope: InstalledScope; enabled: boolean; entry: WireExtensionEntry };

const BUILTIN_IDS: ReadonlySet<string> = new Set([SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID]);

const normalizePath = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '');

export const basenameOf = (extensionPath: string): string => {
  const segments = normalizePath(extensionPath).split('/');
  return segments[segments.length - 1] ?? extensionPath;
};

const isUnder = (extensionPath: string, installedPath: string | undefined): boolean => {
  if (!installedPath) return false;
  const base = normalizePath(installedPath);
  const candidate = normalizePath(extensionPath);
  return candidate === base || candidate.startsWith(`${base}/`);
};

export const linkedExtensions = (entry: WirePackageEntry, extensions: readonly WireExtensionEntry[]): WireExtensionEntry[] => {
  const bySource = extensions.filter((extension) => (
    extension.packageSource === entry.source && (!extension.scope || extension.scope === entry.scope)
  ));
  if (bySource.length > 0) return bySource;
  return extensions.filter((extension) => !extension.packageSource && isUnder(extension.path, entry.installedPath));
};

export const groupInstalledPlugins = (
  packages: readonly WirePackageEntry[],
  extensions: readonly WireExtensionEntry[],
): InstalledItem[] => {
  const claimed = new Set<string>();
  const items: InstalledItem[] = packages.map((entry) => {
    const linked = linkedExtensions(entry, extensions);
    for (const extension of linked) claimed.add(extension.path);
    return { kind: 'package', key: `${entry.scope}:${entry.source}`, scope: entry.scope, enabled: entry.enabled, entry, extensions: linked };
  });
  for (const extension of extensions) {
    if (BUILTIN_IDS.has(extension.path) || BUILTIN_IDS.has(extension.id ?? '')) continue;
    if (extension.packageSource || claimed.has(extension.path)) continue;
    if (packages.some((entry) => isUnder(extension.path, entry.installedPath))) continue;
    items.push({
      kind: 'local',
      key: extension.path,
      scope: extension.scope ?? 'user',
      enabled: extension.enabled ?? true,
      entry: extension,
    });
  }
  return items;
};

export const installedPluginsMatch = (search: string, item: InstalledItem): boolean => {
  if (item.kind === 'package') {
    return matchesCapabilityQuery(
      search,
      item.entry.source,
      item.entry.installedPath,
      item.scope,
      ...item.extensions.flatMap((extension) => [extension.path, extension.error, ...extension.tools, ...extension.commands]),
    );
  }
  return matchesCapabilityQuery(
    search,
    item.entry.path,
    basenameOf(item.entry.path),
    item.scope,
    item.entry.error,
    ...item.entry.tools,
    ...item.entry.commands,
  );
};

export const resourceIdOf = (entry: WireExtensionEntry): string => entry.id ?? `extension:${entry.path}`;

export const capabilitiesOf = (item: InstalledItem) => {
  const extensions = item.kind === 'package' ? item.extensions : [item.entry];
  const toolDetails = new Map<string, string>();
  for (const extension of extensions) {
    for (const detail of extension.toolDetails ?? []) toolDetails.set(detail.name, detail.description);
  }
  return {
    tools: extensions.flatMap((extension) => extension.tools),
    toolDetails: [...toolDetails].map(([name, description]) => ({ name, description })),
    commands: extensions.flatMap((extension) => extension.commands),
  };
};
