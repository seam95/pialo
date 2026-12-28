import type { SubagentStatus, WireSubagentSummary } from '@pialo/contracts';

import type { I18nKey } from '@/lib/i18n';
import { getProviderModelDisplayName, type DisplayProvider } from '@/lib/modelDisplay';
import {
  buildBtwTabDedupeKey,
  buildPiSubagentTabDedupeKey,
  buildSubagentSessionTabDedupeKey,
  parseBtwTabDedupeKey,
  parsePiSubagentTabDedupeKey,
  parseSessionTabDedupeKey,
  parseSubagentSessionTabDedupeKey,
} from '@/stores/ui/contextTabs';
import { useUIStore } from '@/stores/useUIStore';

export {
  buildBtwTabDedupeKey,
  buildPiSubagentTabDedupeKey,
  buildSubagentSessionTabDedupeKey,
  parseBtwTabDedupeKey,
  parsePiSubagentTabDedupeKey,
  parseSessionTabDedupeKey,
  parseSubagentSessionTabDedupeKey,
};

const STATUS_LABEL_KEYS = {
  queued: 'subagents.panel.status.queued',
  running: 'subagents.panel.status.running',
  completed: 'subagents.panel.status.completed',
  failed: 'subagents.panel.status.failed',
  stopped: 'subagents.panel.status.stopped',
  interrupted: 'subagents.panel.status.interrupted',
} as const satisfies Record<SubagentStatus, I18nKey>;

export function subagentStatusLabelKey(status: SubagentStatus): I18nKey {
  return STATUS_LABEL_KEYS[status];
}

export function subagentModelLabel(
  summary: Pick<WireSubagentSummary, 'model' | 'thinking'>,
  providers: readonly ({ id: string } & DisplayProvider)[],
): string | null {
  const { model, thinking } = summary;
  const name = model
    ? getProviderModelDisplayName(providers.find((provider) => provider.id === model.provider), model.id)
    : '';
  const label = [name, thinking].filter(Boolean).join(' · ');
  return label || null;
}

export interface OpenPiSubagentTabOptions {
  sessionId: string;
  childSessionId: string;
  label?: string | null;
}

export interface OpenSubagentSessionTabOptions {
  parentSessionId: string;
  childSessionId: string;
  directory?: string | null;
  label?: string | null;
}

const normalizeOptionalDirectory = (directory: string | null | undefined, parentDirectory: string): string | null => {
  const trimmed = directory?.trim();
  if (!trimmed || trimmed === parentDirectory) return null;
  return trimmed.replace(/\\/g, '/');
};

export const openPiSubagentTab = (directory: string, options: OpenPiSubagentTabOptions): void => {
  const { sessionId, childSessionId } = options;
  if (!directory || !sessionId || !childSessionId) {
    return;
  }

  const label = options.label?.trim() || null;
  useUIStore.getState().openContextPanelTab(directory, {
    mode: 'subagents',
    dedupeKey: buildPiSubagentTabDedupeKey(sessionId, childSessionId),
    label,
    sessionTitleFallback: label,
    readOnly: true,
    ownerSessionId: sessionId,
  });
};

export const openSubagentSessionTab = (directory: string, options: OpenSubagentSessionTabOptions): void => {
  const { parentSessionId, childSessionId } = options;
  if (!directory || !parentSessionId || !childSessionId) {
    return;
  }

  const label = options.label?.trim() || null;
  useUIStore.getState().openContextPanelTab(directory, {
    mode: 'subagents',
    dedupeKey: buildSubagentSessionTabDedupeKey(childSessionId),
    label,
    sessionTitleFallback: label,
    readOnly: true,
    targetDirectory: normalizeOptionalDirectory(options.directory, directory),
    ownerSessionId: parentSessionId,
  });
};
