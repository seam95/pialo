import { create } from 'zustand';

export type ProjectSettingsTab = 'general' | 'capability' | 'trust' | 'actions' | 'worktrees' | 'environment';

export const useProjectSettingsTabStore = create<{
  tab: ProjectSettingsTab;
  setTab: (tab: ProjectSettingsTab) => void;
}>((set) => ({
  tab: 'general',
  setTab: (tab) => set({ tab }),
}));

export type ProjectCapabilityView = 'skills' | 'mcp' | 'prompts' | 'agents';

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
  return null;
};

const SEARCH_TARGET_TABS = new Map<string, ProjectSettingsTab>([
  ['projects.default-agent', 'general'],
  ['projects.default-model', 'general'],
  ['projects.default-thinking', 'general'],
  ['projects.shared', 'general'],
  ['projects.trust.pi-resources', 'trust'],
  ['projects.trust.alias-skills', 'trust'],
  ['projects.capability.skills', 'capability'],
  ['projects.capability.mcp', 'capability'],
  ['projects.capability.prompts', 'capability'],
  ['projects.capability.agents', 'capability'],
  ['mcp.reload', 'capability'],
  ['projects.actions', 'actions'],
  ['projects.worktree', 'worktrees'],
  ['projects.worktree.create', 'worktrees'],
  ['projects.worktree.setup.wait', 'worktrees'],
  ['projects.worktree.setup.replace', 'worktrees'],
  ['projects.worktree.teardown', 'worktrees'],
  ['projects.environment', 'environment'],
]);

export const projectSettingsTabForSearchTarget = (id: string): ProjectSettingsTab | null => SEARCH_TARGET_TABS.get(id) ?? null;

export const projectSettingsTabAnchors = (tab: ProjectSettingsTab): string[] =>
  [...SEARCH_TARGET_TABS].filter(([, owner]) => owner === tab).map(([id]) => id);
