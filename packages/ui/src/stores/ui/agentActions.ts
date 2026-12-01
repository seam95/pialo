import type { UIStoreSlice } from './types';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';

export const createAgentActions: UIStoreSlice<
  | 'setAgentScheduleToolEnabled'
  | 'setAgentTodosToolEnabled'
  | 'setPermissionDefaultMode'
  | 'setAgentRenderToolEnabled'
  | 'setAgentBackgroundCommandsToolEnabled'
  | 'setSubsessionNewTaskPrompt'
> = (set) => ({
  setAgentScheduleToolEnabled: (value) => {
    set({ agentScheduleToolEnabled: value });
  },

  setAgentTodosToolEnabled: (value) => {
    set({ agentTodosToolEnabled: value });
  },

  setPermissionDefaultMode: (value) => {
    set({ permissionDefaultMode: value });
  },

  setAgentRenderToolEnabled: (value) => {
    set({ agentRenderToolEnabled: value });
  },

  setAgentBackgroundCommandsToolEnabled: (value) => {
    set({ agentBackgroundCommandsToolEnabled: value });
  },

  setSubsessionNewTaskPrompt: (value: SubsessionNewTaskPrompt) => {
    set({ subsessionNewTaskPrompt: value });
  },
});
