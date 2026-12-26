import { z } from 'zod';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { isContextPanelMode } from '@/lib/surfaces/modes';
import type { ContextPanelMode } from '@/lib/surfaces/modes';
import {
  BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  BOTTOM_TERMINAL_MIN_HEIGHT,
  RIGHT_TOOLS_DEFAULT_WIDTH,
  RIGHT_TOOLS_MIN_WIDTH,
} from '@/lib/workspace/zones';
import type { ContextZone } from '@/lib/workspace/zones';
import type { PendingDiffScope, ContextPanelTab, ContextPanelTabDescriptor } from './types';

const CONTEXT_PANEL_MIN_WIDTH = RIGHT_TOOLS_MIN_WIDTH;

const CONTEXT_PANEL_DEFAULT_HEIGHT = BOTTOM_TERMINAL_DEFAULT_HEIGHT;

const CONTEXT_PANEL_MIN_HEIGHT = BOTTOM_TERMINAL_MIN_HEIGHT;

const CONTEXT_PANEL_MAX_PERSISTED_WIDTH = 10000;

export const CONTEXT_PANEL_MAX_TABS = 12;
export const CLOSED_RIGHT_TABS_MAX = 20;
export const RECENT_FILES_MAX = 5;
export const CONTEXT_HOME_TAB_KEY = 'home';

const optionalStringSchema = z.string();
const finiteNumberSchema = z.number().finite();
const rawTabEntrySchema = z.object({
  mode: z.string(),
  targetPath: z.unknown().optional(),
  targetDirectory: z.unknown().optional(),
  dedupeKey: z.unknown().optional(),
  label: z.unknown().optional(),
  sessionTitleFallback: z.unknown().optional(),
  readOnly: z.unknown().optional(),
  stagedDiff: z.unknown().optional(),
  diffScope: z.unknown().optional(),
  turnId: z.unknown().optional(),
  preview: z.unknown().optional(),
  ownerSessionId: z.unknown().optional(),
  ownerKey: z.unknown().optional(),
  touchedAt: z.unknown().optional(),
});

const asString = (value: unknown): string | null => {
  const parsed = optionalStringSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

const ownerSessionIdSchema = z.string().trim().min(1);

const ownerKeySchema = z.string().trim().min(1);

export const buildContextPanelOwnerKey = (runtimeKey: string, sessionId: string | null): string =>
  `${runtimeKey}\u0000${sessionId ?? ''}`;

const CONTEXT_PANEL_MAX_LABEL_LENGTH = 120;

const CONTEXT_SESSION_TAB_PREFIX = 'session:';
const CONTEXT_BTW_TAB_PREFIX = 'btw:';
const CONTEXT_PI_SUBAGENT_TAB_PREFIX = 'pi-subagent:';
const CONTEXT_SUBAGENT_SESSION_TAB_PREFIX = 'subagent-session:';

export const CONTEXT_SUBAGENTS_SUMMARY_KEY = 'subagents';

export const normalizeContextPanelDirectoryKey = (value: string): string => normalizeDirectoryPath(value);

const decodeTabSegment = (value: string): string | null => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

const buildEncodedTabKey = (prefix: string, id: string): string => `${prefix}${encodeURIComponent(id)}`;

const parseEncodedTabKey = (prefix: string, dedupeKey: string): string | null => {
  if (!dedupeKey.startsWith(prefix)) return null;
  const segment = dedupeKey.slice(prefix.length);
  if (!segment || segment.includes(':')) return null;
  return decodeTabSegment(segment);
};

export const buildSessionTabDedupeKey = (sessionId: string): string =>
  buildEncodedTabKey(CONTEXT_SESSION_TAB_PREFIX, sessionId);

export const parseSessionTabDedupeKey = (dedupeKey: string | null | undefined): string | null =>
  dedupeKey ? parseEncodedTabKey(CONTEXT_SESSION_TAB_PREFIX, dedupeKey) : null;

export const buildBtwTabDedupeKey = (parentSessionId: string): string =>
  buildEncodedTabKey(CONTEXT_BTW_TAB_PREFIX, parentSessionId);

export const parseBtwTabDedupeKey = (dedupeKey: string | null | undefined): string | null =>
  dedupeKey ? parseEncodedTabKey(CONTEXT_BTW_TAB_PREFIX, dedupeKey) : null;

export const buildPiSubagentTabDedupeKey = (sessionId: string, childSessionId: string): string =>
  `${CONTEXT_PI_SUBAGENT_TAB_PREFIX}${encodeURIComponent(sessionId)}:${encodeURIComponent(childSessionId)}`;

export const parsePiSubagentTabDedupeKey = (
  dedupeKey: string | null | undefined,
): { sessionId: string; childSessionId: string } | null => {
  if (!dedupeKey || !dedupeKey.startsWith(CONTEXT_PI_SUBAGENT_TAB_PREFIX)) {
    return null;
  }

  const segments = dedupeKey.slice(CONTEXT_PI_SUBAGENT_TAB_PREFIX.length).split(':');
  if (segments.length !== 2) {
    return null;
  }

  const [encodedSessionId, encodedChildSessionId] = segments;
  if (!encodedSessionId || !encodedChildSessionId) {
    return null;
  }

  const sessionId = decodeTabSegment(encodedSessionId);
  const childSessionId = decodeTabSegment(encodedChildSessionId);
  if (!sessionId || !childSessionId) {
    return null;
  }

  return { sessionId, childSessionId };
};

export const buildSubagentSessionTabDedupeKey = (childSessionId: string): string =>
  buildEncodedTabKey(CONTEXT_SUBAGENT_SESSION_TAB_PREFIX, childSessionId);

export const parseSubagentSessionTabDedupeKey = (dedupeKey: string | null | undefined): string | null =>
  dedupeKey ? parseEncodedTabKey(CONTEXT_SUBAGENT_SESSION_TAB_PREFIX, dedupeKey) : null;

export const contextTabKeyOwnerSessionId = (dedupeKey: string | null | undefined): string | null => {
  if (!dedupeKey) return null;
  return parseBtwTabDedupeKey(dedupeKey)
    ?? parsePiSubagentTabDedupeKey(dedupeKey)?.sessionId
    ?? null;
};

export const contextTabOwnerSessionId = (tab: {
  dedupeKey: string;
  ownerSessionId: string | null;
}): string | null => tab.ownerSessionId ?? contextTabKeyOwnerSessionId(tab.dedupeKey);

export const isContextPanelSummaryTab = (tab: { mode: ContextPanelMode; dedupeKey: string }): boolean =>
  tab.mode === 'subagents' && tab.dedupeKey === CONTEXT_SUBAGENTS_SUMMARY_KEY;

export const isToolsHomeTab = (tab: { mode: ContextPanelMode }): boolean => tab.mode === 'home';

export const isRestorableRightTab = (tab: {
  mode: ContextPanelMode;
  dedupeKey: string;
}): boolean =>
  tab.mode !== 'home'
  && tab.mode !== 'terminal'
  && !isContextPanelSummaryTab(tab)
  && parseBtwTabDedupeKey(tab.dedupeKey) === null;

export const isContextTabVisibleToSession = (
  tab: { dedupeKey: string; ownerSessionId: string | null; ownerKey?: string | null },
  ownerSessionId: string | null,
  ownerKey?: string | null,
): boolean => {
  if (tab.ownerKey && ownerKey) return tab.ownerKey === ownerKey;
  const owner = contextTabOwnerSessionId(tab);
  return owner === null || owner === ownerSessionId;
};

export const filterContextPanelTabsForOwner = <T extends { dedupeKey: string; ownerSessionId: string | null; ownerKey?: string | null }>(
  tabs: readonly T[],
  ownerSessionId: string | null,
  ownerKey?: string | null,
): T[] => tabs.filter((tab) => isContextTabVisibleToSession(tab, ownerSessionId, ownerKey));

export const normalizeDirectoryPath = (value: string): string => {
  if (!value) return '';

  const raw = value.replace(/\\/g, '/');
  const hadUncPrefix = raw.startsWith('//');
  let normalized = raw.replace(/\/+$/g, '');
  normalized = normalized.replace(/\/+/g, '/');

  if (hadUncPrefix && !normalized.startsWith('//')) {
    normalized = `/${normalized}`;
  }

  if (normalized === '') {
    return raw.startsWith('/') ? '/' : '';
  }

  return normalized;
};

const clampContextPanelWidth = (width: number): number => {
  if (!Number.isFinite(width)) {
    return RIGHT_TOOLS_DEFAULT_WIDTH;
  }

  return Math.min(CONTEXT_PANEL_MAX_PERSISTED_WIDTH, Math.max(CONTEXT_PANEL_MIN_WIDTH, Math.round(width)));
};

const clampContextPanelHeight = (height: number): number => {
  if (!Number.isFinite(height)) {
    return CONTEXT_PANEL_DEFAULT_HEIGHT;
  }

  return Math.min(CONTEXT_PANEL_MAX_PERSISTED_WIDTH, Math.max(CONTEXT_PANEL_MIN_HEIGHT, Math.round(height)));
};

export const clampContextZoneSize = (zone: ContextZone, pixels: number): number => (
  zone === 'bottom' ? clampContextPanelHeight(pixels) : clampContextPanelWidth(pixels)
);

export const normalizeContextTargetPath = (value: string | null | undefined): string | null => {
  const raw = asString(value);
  if (raw === null) {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  const path = /^(?:[\\/]|[A-Za-z]:[\\/])/.test(raw) ? raw : trimmed;
  return path.replace(/\\/g, '/');
};

export const normalizeContextTargetDirectory = (value: string | null | undefined): string | null => {
  const normalizedPath = normalizeContextTargetPath(value);
  if (!normalizedPath) {
    return null;
  }

  return normalizeContextPanelDirectoryKey(normalizedPath) || null;
};

export const contextPanelModeKeepsTargetDirectory = (mode: ContextPanelMode): boolean => {
  return mode === 'terminal' || mode === 'chat' || mode === 'diff';
};

const normalizeContextTabLabel = (value: string | null | undefined): string | null => {
  const raw = asString(value);
  if (raw === null) {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  return trimmed.length > CONTEXT_PANEL_MAX_LABEL_LENGTH
    ? trimmed.slice(0, CONTEXT_PANEL_MAX_LABEL_LENGTH)
    : trimmed;
};

export const normalizePendingDiffScope = (value: unknown): PendingDiffScope | null => {
  return value === 'working' || value === 'staged' || value === 'turn' || value === 'branch' || value === 'commit' ? value : null;
};

const buildDefaultContextPanelTabDedupeKey = (mode: ContextPanelMode, targetPath: string | null): string => {
  if (mode === 'file') {
    return targetPath || mode;
  }

  return mode;
};

const normalizeContextPanelTabDedupeKey = (
  mode: ContextPanelMode,
  targetPath: string | null,
  dedupeKey: string | null | undefined,
): string => {
  if (mode === 'diff') {
    return mode;
  }

  if (mode === 'file' && dedupeKey === targetPath && targetPath) return targetPath;

  const rawDedupe = asString(dedupeKey);
  if (rawDedupe !== null) {
    const trimmed = rawDedupe.trim();
    if (trimmed) {
      return trimmed;
    }
  }

  return buildDefaultContextPanelTabDedupeKey(mode, targetPath);
};

export const buildContextPanelTabID = (mode: ContextPanelMode, dedupeKey: string): string => {
  return dedupeKey === mode ? mode : `${mode}:${dedupeKey}`;
};

export const createContextPanelTab = (descriptor: ContextPanelTabDescriptor): ContextPanelTab => {
  const normalizedTargetPath = normalizeContextTargetPath(descriptor.targetPath);
  const normalizedTargetDirectory = contextPanelModeKeepsTargetDirectory(descriptor.mode)
    ? normalizeContextTargetDirectory(descriptor.targetDirectory)
    : null;
  const dedupeKey = normalizeContextPanelTabDedupeKey(
    descriptor.mode,
    normalizedTargetPath,
    descriptor.dedupeKey,
  );
  const ownerSessionId = descriptor.ownerSessionId ?? contextTabKeyOwnerSessionId(dedupeKey);
  return {
    id: buildContextPanelTabID(descriptor.mode, dedupeKey),
    mode: descriptor.mode,
    targetPath: normalizedTargetPath,
    targetDirectory: normalizedTargetDirectory,
    dedupeKey,
    ownerSessionId,
    ownerKey: ownerKeySchema.safeParse(descriptor.ownerKey).data
      ?? (ownerSessionId ? buildContextPanelOwnerKey(getRuntimeKey(), ownerSessionId) : null),
    label: normalizeContextTabLabel(descriptor.label),
    sessionTitleFallback: normalizeContextTabLabel(descriptor.sessionTitleFallback),
    readOnly: descriptor.readOnly === true,
    stagedDiff: descriptor.stagedDiff === true,
    diffScope: normalizePendingDiffScope(descriptor.diffScope) ?? (descriptor.stagedDiff === true ? 'staged' : null),
    turnId: (() => {
      const raw = asString(descriptor.turnId);
      return raw && raw.trim() ? raw.trim() : null;
    })(),
    preview: descriptor.mode === 'file' && descriptor.preview === true,
    touchedAt: Date.now(),
  };
};

export const isProtectedContextPanelTab = (tab: { mode: ContextPanelMode; dedupeKey: string }): boolean =>
  isContextPanelSummaryTab(tab);

export const clampContextPanelTabs = (
  tabs: ContextPanelTab[],
  maxTabsPerMode: number,
  activeTabId: string | null,
  isDirtyFile?: (path: string) => boolean,
): ContextPanelTab[] => {
  const counts = new Map<ContextPanelMode, number>();
  for (const tab of tabs) counts.set(tab.mode, (counts.get(tab.mode) ?? 0) + 1);
  const over = [...counts.entries()].filter(([, count]) => count > maxTabsPerMode);
  if (over.length === 0) return tabs;

  const removeSet = new Set<string>();
  for (const [mode, count] of over) {
    const modeTabs = tabs.filter((tab) => tab.mode === mode);
    const removable = [...modeTabs]
      .sort((a, b) => a.touchedAt - b.touchedAt)
      .filter((tab) => (
        tab.id !== activeTabId
        && !isProtectedContextPanelTab(tab)
        && !(tab.mode === 'file' && tab.targetPath && isDirtyFile?.(tab.targetPath))
      ));
    for (const tab of removable.slice(0, count - maxTabsPerMode)) removeSet.add(tab.id);
  }

  return removeSet.size === 0 ? tabs : tabs.filter((tab) => !removeSet.has(tab.id));
};

export const sanitizeContextPanelTabs = (tabs: unknown): ContextPanelTab[] => {
  if (!Array.isArray(tabs)) {
    return [];
  }
  const result: ContextPanelTab[] = [];
  const seen = new Set<string>();

  for (const entry of tabs) {
    const parsed = rawTabEntrySchema.safeParse(entry);
    if (!parsed.success) {
      continue;
    }
    const candidate = parsed.data;
    if (!isContextPanelMode(candidate.mode)) {
      continue;
    }

    const targetPath = normalizeContextTargetPath(asString(candidate.targetPath));
    const targetDirectory = contextPanelModeKeepsTargetDirectory(candidate.mode)
      ? normalizeContextTargetDirectory(asString(candidate.targetDirectory))
      : null;
    const dedupeKey = normalizeContextPanelTabDedupeKey(
      candidate.mode,
      targetPath,
      asString(candidate.dedupeKey),
    );
    const id = buildContextPanelTabID(candidate.mode, dedupeKey);
    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    const ownerSessionId = ownerSessionIdSchema.safeParse(candidate.ownerSessionId).data
      ?? contextTabKeyOwnerSessionId(dedupeKey);
    const rawTurn = asString(candidate.turnId);
    const rawTurnId = rawTurn ? rawTurn.trim() : '';
    const parsedTouchedAt = finiteNumberSchema.safeParse(candidate.touchedAt);
    result.push({
      id,
      mode: candidate.mode,
      targetPath,
      targetDirectory,
      dedupeKey,
      label: normalizeContextTabLabel(asString(candidate.label)),
      sessionTitleFallback: normalizeContextTabLabel(asString(candidate.sessionTitleFallback)),
      readOnly: candidate.readOnly === true,
      stagedDiff: candidate.stagedDiff === true,
      diffScope: normalizePendingDiffScope(candidate.diffScope) ?? (candidate.stagedDiff === true ? 'staged' : null),
      turnId: rawTurnId || null,
      preview: candidate.mode === 'file' && candidate.preview === true,
      ownerSessionId,
      ownerKey: ownerKeySchema.safeParse(candidate.ownerKey).data
        ?? (ownerSessionId ? buildContextPanelOwnerKey(getRuntimeKey(), ownerSessionId) : null),
      touchedAt: parsedTouchedAt.success ? parsedTouchedAt.data : Date.now(),
    });
  }

  return result;
};

export const resolveActiveContextPanelTabID = (tabs: ContextPanelTab[], activeTabId: string | null): string | null => {
  if (activeTabId && tabs.some((tab) => tab.id === activeTabId)) {
    return activeTabId;
  }

  if (tabs.length === 0) {
    return null;
  }

  return tabs[tabs.length - 1].id;
};
