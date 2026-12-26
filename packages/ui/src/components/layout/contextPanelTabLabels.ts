import { useI18n } from '@/lib/i18n';
import { CONTEXT_SURFACES } from '@/lib/surfaces/registry';
import type { ContextPanelMode } from '@/stores/useUIStore';
import { isContextPanelSummaryTab, parseSubagentSessionTabDedupeKey } from '@/stores/ui/contextTabs';
import {
  getSessionIDFromDedupeKey,
  piSubagentTabLabel,
  type PiSubagentTabMeta,
} from './contextPanelSessionTitles';

export type TranslateFn = ReturnType<typeof useI18n>['t'];

export const getModeLabel = (
  mode: ContextPanelMode,
  t: TranslateFn
): string => t(CONTEXT_SURFACES.find((surface) => surface.mode === mode)?.labelKey ?? 'contextPanel.mode.context');

const getFileNameFromPath = (path: string | null): string | null => {
  if (!path) {
    return null;
  }

  const normalized = path.replace(/\\/g, '/').trim();
  if (!normalized) {
    return null;
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) {
    return normalized;
  }

  return segments[segments.length - 1] || null;
};

export const getTabLabel = (
  tab: { mode: ContextPanelMode; label: string | null; targetPath: string | null; dedupeKey?: string; sessionTitleFallback?: string | null; stagedDiff?: boolean },
  sessionTitleById: ReadonlyMap<string, string>,
  piSubagentMetaByKey: ReadonlyMap<string, PiSubagentTabMeta>,
  t: TranslateFn
): string => {
  if (tab.mode === 'chat' || tab.mode === 'subagents') {
    if (tab.mode === 'subagents' && isContextPanelSummaryTab({ mode: 'subagents', dedupeKey: tab.dedupeKey ?? '' })) {
      return tab.label || t('contextPanel.mode.subagents');
    }

    const piLabel = piSubagentTabLabel(tab, piSubagentMetaByKey, t('chat.workStatus.subagent.untitled'));
    if (piLabel !== null) {
      return piLabel;
    }

    const sessionID = getSessionIDFromDedupeKey(tab.dedupeKey)
      ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
    if (sessionID) {
      const sessionTitle = sessionTitleById.get(sessionID)?.trim();
      if (sessionTitle) {
        return sessionTitle;
      }
    }

    const sessionTitleFallback = tab.sessionTitleFallback?.trim();
    if (sessionTitleFallback) {
      return sessionTitleFallback;
    }

    return t(tab.mode === 'subagents' ? 'contextPanel.mode.subagents' : 'contextPanel.mode.chat');
  }

  if (tab.label) {
    return tab.label;
  }

  if (tab.mode === 'file') {
    return getFileNameFromPath(tab.targetPath) || t('contextPanel.mode.files');
  }

  if (tab.mode === 'diff') {
    return t('contextPanel.mode.diff');
  }

  if (tab.mode === 'home') {
    return t('toolsHome.title');
  }

  if (tab.mode === 'tasks') {
    return tab.label || t('contextPanel.mode.tasks');
  }

  return getModeLabel(tab.mode, t);
};
