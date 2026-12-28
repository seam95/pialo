import { create } from 'zustand';

export type ProjectSettingsTab = 'general' | 'skills' | 'mcp' | 'agents' | 'plugins';

export const useProjectSettingsTabStore = create<{
  tab: ProjectSettingsTab;
  setTab: (tab: ProjectSettingsTab) => void;
}>((set) => ({
  tab: 'general',
  setTab: (tab) => set({ tab }),
}));

const SEARCH_TARGET_TABS = new Map<string, ProjectSettingsTab>([
  ['projects.default-model', 'general'],
  ['projects.trust.pi-resources', 'general'],
  ['projects.trust.alias-skills', 'general'],
  ['projects.capability.skills', 'skills'],
  ['projects.capability.mcp', 'mcp'],
  ['projects.capability.agents', 'agents'],
  ['projects.capability.plugins', 'plugins'],
  ['mcp.reload', 'mcp'],
  ['projects.actions', 'general'],
  ['projects.worktree', 'general'],
  ['projects.worktree.create', 'general'],
  ['projects.worktree.setup.wait', 'general'],
  ['projects.worktree.setup.replace', 'general'],
  ['projects.planMode.directory', 'general'],
]);

export const projectSettingsTabForSearchTarget = (id: string): ProjectSettingsTab | null => SEARCH_TARGET_TABS.get(id) ?? null;

export const projectSettingsTabAnchors = (tab: ProjectSettingsTab): string[] =>
  [...SEARCH_TARGET_TABS].filter(([, owner]) => owner === tab).map(([id]) => id);
