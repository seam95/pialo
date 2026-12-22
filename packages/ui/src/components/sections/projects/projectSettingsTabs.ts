import { create } from 'zustand';

export type ProjectSettingsTab = 'general' | 'capability' | 'workflow' | 'environment';

export const useProjectSettingsTabStore = create<{
  tab: ProjectSettingsTab;
  setTab: (tab: ProjectSettingsTab) => void;
}>((set) => ({
  tab: 'general',
  setTab: (tab) => set({ tab }),
}));

export type ProjectCapabilityView = 'skills' | 'mcp' | 'prompts' | 'agents' | 'plugins' | 'instructions';

export const useProjectCapabilityViewStore = create<{
  view: ProjectCapabilityView;
  setView: (view: ProjectCapabilityView) => void;
}>((set) => ({
  view: 'skills',
  setView: (view) => set({ view }),
}));

export const projectCapabilityViewForSearchTarget = (id: string): ProjectCapabilityView | null => {
  if (id === 'projects.capability.mcp' || id === 'mcp.reload') return 'mcp';
  if (id === 'projects.capability.prompts') return 'prompts';
  if (id === 'projects.capability.skills') return 'skills';
  if (id === 'projects.capability.agents') return 'agents';
  if (id === 'projects.capability.plugins') return 'plugins';
  if (id === 'projects.capability.instructions') return 'instructions';
  return null;
};

const SEARCH_TARGET_TABS = new Map<string, ProjectSettingsTab>([
  ['projects.default-model', 'general'],
  ['projects.trust.pi-resources', 'general'],
  ['projects.trust.alias-skills', 'general'],
  ['projects.capability.skills', 'capability'],
  ['projects.capability.mcp', 'capability'],
  ['projects.capability.prompts', 'capability'],
  ['projects.capability.agents', 'capability'],
  ['projects.capability.plugins', 'capability'],
  ['projects.capability.instructions', 'capability'],
  ['mcp.reload', 'capability'],
  ['projects.actions', 'workflow'],
  ['projects.worktree', 'workflow'],
  ['projects.worktree.create', 'workflow'],
  ['projects.worktree.setup.wait', 'workflow'],
  ['projects.worktree.setup.replace', 'workflow'],
  ['projects.worktree.teardown', 'workflow'],
  ['projects.planMode.directory', 'workflow'],
  ['projects.environment', 'environment'],
]);

export const projectSettingsTabForSearchTarget = (id: string): ProjectSettingsTab | null => SEARCH_TARGET_TABS.get(id) ?? null;

export const projectSettingsTabAnchors = (tab: ProjectSettingsTab): string[] =>
  [...SEARCH_TARGET_TABS].filter(([, owner]) => owner === tab).map(([id]) => id);
