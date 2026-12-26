import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import type { WorkspaceZone } from './zones';

const isWorkspaceZone = (value: string | null | undefined): value is WorkspaceZone => (
  value === 'right' || value === 'bottom'
);

export const toggleExpandedContextZone = (directory: string | null): void => {
  if (!directory) return;
  const key = normalizeContextPanelDirectoryKey(directory);
  const state = useUIStore.getState();
  const panel = state.contextPanelByDirectory[key];
  const rightOpen = Boolean(panel?.isOpen && panel.activeTabId);
  const bottomOpen = Boolean(panel?.bottomTerminal?.isOpen);

  if (state.expandedContextZone === 'right' && rightOpen) {
    state.toggleContextPanelExpanded(key, 'right');
    return;
  }
  if (state.expandedContextZone === 'bottom' && bottomOpen) {
    state.toggleContextPanelExpanded(key, 'bottom');
    return;
  }

  const focusedZone = globalThis.document?.activeElement?.closest('[data-context-zone]')?.getAttribute('data-context-zone');
  if (isWorkspaceZone(focusedZone)) {
    if (focusedZone === 'right' && rightOpen) {
      state.toggleContextPanelExpanded(key, 'right');
      return;
    }
    if (focusedZone === 'bottom' && bottomOpen) {
      state.toggleContextPanelExpanded(key, 'bottom');
      return;
    }
  }

  if (rightOpen) {
    state.toggleContextPanelExpanded(key, 'right');
    return;
  }
  if (bottomOpen) {
    state.toggleContextPanelExpanded(key, 'bottom');
    return;
  }

  state.toggleRightToolsPanel(key);
  const opened = useUIStore.getState();
  if (opened.contextPanelByDirectory[key]?.isOpen && opened.expandedContextZone !== 'right') {
    opened.toggleContextPanelExpanded(key, 'right');
  }
};
