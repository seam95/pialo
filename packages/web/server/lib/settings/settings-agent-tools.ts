import { z } from 'zod';
import { DEFAULT_PLAN_MODE_DIRECTORY, normalizePlanModeDirectory } from '@pialo/contracts';
import { isBoolean, isString } from '../shared/object-guards.js';

export const AGENT_TOOL_BOOLEAN_KEYS = [
  'agentScheduleToolEnabled', 'agentTodosToolEnabled', 'agentVisualizeEnabled',
  'agentBackgroundCommandsToolEnabled', 'agentWorktreeToolEnabled', 'agentPlanModeEnabled',
] as const;

export const VISUALIZE_BOOLEAN_KEYS = ['visualizeOfflineOnly'] as const;

export type AgentToolBooleanKey = (typeof AGENT_TOOL_BOOLEAN_KEYS)[number];
export type VisualizeBooleanKey = (typeof VISUALIZE_BOOLEAN_KEYS)[number];

export interface AgentVisualizeSettingSource {
  agentVisualizeEnabled?: unknown;
  agentRenderToolEnabled?: unknown;
}

export interface AgentPlanModeSettingSource {
  agentPlanModeEnabled?: unknown;
  planModeDirectory?: unknown;
}

export interface SanitizedAgentToolSettings {
  agentScheduleToolEnabled?: boolean;
  agentTodosToolEnabled?: boolean;
  agentVisualizeEnabled?: boolean;
  agentBackgroundCommandsToolEnabled?: boolean;
  agentWorktreeToolEnabled?: boolean;
  agentPlanModeEnabled?: boolean;
  visualizeOfflineOnly?: boolean;
  planModeDirectory?: string;
}

export const agentVisualizeEnabledOf = (settings: AgentVisualizeSettingSource | null | undefined): boolean => {
  if (isBoolean(settings?.agentVisualizeEnabled)) return settings.agentVisualizeEnabled;
  if (isBoolean(settings?.agentRenderToolEnabled)) return settings.agentRenderToolEnabled;
  return true;
};

export const agentPlanModeEnabledOf = (settings: AgentPlanModeSettingSource | null | undefined): boolean => (
  isBoolean(settings?.agentPlanModeEnabled) ? settings.agentPlanModeEnabled : true
);

export const sanitizePlanModeDirectorySetting = z.unknown().transform((value): string | undefined => {
  if (!isString(value)) return undefined;
  const parsed = normalizePlanModeDirectory(value);
  return parsed.ok ? parsed.value : undefined;
}).parse;

export const globalPlanModeDirectoryOf = (settings: AgentPlanModeSettingSource | null | undefined): string => (
  sanitizePlanModeDirectorySetting(settings?.planModeDirectory) ?? DEFAULT_PLAN_MODE_DIRECTORY
);

const agentToolSettingsCandidateSchema = z.looseObject({});
type AgentToolSettingsCandidate = z.infer<typeof agentToolSettingsCandidateSchema>;

export const sanitizeAgentToolSettings = (
  candidate: AgentToolSettingsCandidate,
  result: SanitizedAgentToolSettings,
): void => {
  for (const key of [...AGENT_TOOL_BOOLEAN_KEYS, ...VISUALIZE_BOOLEAN_KEYS]) {
    if (isBoolean(candidate[key])) result[key] = candidate[key];
  }
  const planDirectory = sanitizePlanModeDirectorySetting(candidate.planModeDirectory);
  if (planDirectory !== undefined) result.planModeDirectory = planDirectory;
};
