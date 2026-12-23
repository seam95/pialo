import type { UIStoreSlice } from './types';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';

export const createAgentActions: UIStoreSlice<
  | 'setAgentScheduleToolEnabled'
  | 'setAgentTodosToolEnabled'
  | 'setAgentWorktreeToolEnabled'
  | 'setPermissionDefaultMode'
  | 'setAgentVisualizeEnabled'
  | 'setVisualizeOfflineOnly'
  | 'setAgentBackgroundCommandsToolEnabled'
  | 'setSubsessionNewTaskPrompt'
  | 'setSubsessionWaitsEnabled'
  | 'setSubsessionLeadEnabled'
  | 'setSubsessionLeadWakeImmediately'
  | 'setSubsessionLeadModelApproval'
> = (set) => ({
  setAgentScheduleToolEnabled: (value) => {
    set({ agentScheduleToolEnabled: value });
  },

  setAgentTodosToolEnabled: (value) => {
    set({ agentTodosToolEnabled: value });
  },

  setAgentWorktreeToolEnabled: (value) => {
    set({ agentWorktreeToolEnabled: value });
  },

  setPermissionDefaultMode: (value) => {
    set({ permissionDefaultMode: value });
  },

  setAgentVisualizeEnabled: (value) => {
    set({ agentVisualizeEnabled: value });
  },

  setVisualizeOfflineOnly: (value) => {
    set({ visualizeOfflineOnly: value });
  },

  setAgentBackgroundCommandsToolEnabled: (value) => {
    set({ agentBackgroundCommandsToolEnabled: value });
  },

  setSubsessionNewTaskPrompt: (value: SubsessionNewTaskPrompt) => {
    set({ subsessionNewTaskPrompt: value });
  },

  setSubsessionWaitsEnabled: (value: boolean) => {
    set({ subsessionWaitsEnabled: value });
  },

  setSubsessionLeadEnabled: (value: boolean) => {
    set({ subsessionLeadEnabled: value });
  },

  setSubsessionLeadWakeImmediately: (value: boolean) => {
    set({ subsessionLeadWakeImmediately: value });
  },

  setSubsessionLeadModelApproval: (value: boolean) => {
    set({ subsessionLeadModelApproval: value });
  },
});
