import { isBoolean } from '../shared/object-guards.js';

export const AGENT_TOOL_BOOLEAN_KEYS = [
  'agentScheduleToolEnabled', 'agentTodosToolEnabled', 'agentVisualizeEnabled',
  'agentBackgroundCommandsToolEnabled', 'agentWorktreeToolEnabled',
] as const;

export const VISUALIZE_BOOLEAN_KEYS = ['visualizeOfflineOnly'] as const;

export interface AgentVisualizeSettingSource {
  agentVisualizeEnabled?: unknown;
  agentRenderToolEnabled?: unknown;
}

export const agentVisualizeEnabledOf = (settings: AgentVisualizeSettingSource | null | undefined): boolean => {
  if (isBoolean(settings?.agentVisualizeEnabled)) return settings.agentVisualizeEnabled;
  if (isBoolean(settings?.agentRenderToolEnabled)) return settings.agentRenderToolEnabled;
  return true;
};
