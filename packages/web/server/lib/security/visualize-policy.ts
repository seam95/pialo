export type VisualizeOfflineLockReason = 'env' | null;

export interface VisualizeNetworkPolicy {
  offlineOnly: boolean;
  locked: boolean;
  lockReason: VisualizeOfflineLockReason;
}

export interface VisualizePolicySettings {
  visualizeOfflineOnly?: boolean | undefined;
}

export interface VisualizePolicyInput {
  env?: NodeJS.ProcessEnv | undefined;
  settings?: VisualizePolicySettings | null | undefined;
}

const OFFLINE_ONLY_ENV = 'PIALO_VISUALIZE_OFFLINE_ONLY';

const isEnabledFlag = (value: string | undefined): boolean => {
  if (value === undefined) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
};

export const getVisualizeNetworkPolicy = (input: VisualizePolicyInput = {}): VisualizeNetworkPolicy => {
  const environment = input.env ?? process.env;
  const lockedByEnv = isEnabledFlag(environment[OFFLINE_ONLY_ENV]);
  const offlineOnly = lockedByEnv || input.settings?.visualizeOfflineOnly === true;
  return { offlineOnly, locked: lockedByEnv, lockReason: lockedByEnv ? 'env' : null };
};

let agentVisualizeEnabled = true;

export const isAgentVisualizeEnabled = (): boolean => agentVisualizeEnabled;

export const setAgentVisualizeEnabled = (enabled: boolean): void => {
  agentVisualizeEnabled = enabled;
};

export const agentVisualizeEnabledOf = (settings: { agentVisualizeEnabled?: boolean | undefined } | null | undefined): boolean =>
  settings?.agentVisualizeEnabled !== false;
