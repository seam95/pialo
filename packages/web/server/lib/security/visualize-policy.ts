export type VisualizeOfflineLockReason = 'env' | null;

export interface VisualizeNetworkPolicy {
  offlineOnly: boolean;
  locked: boolean;
  lockReason: VisualizeOfflineLockReason;
}

export interface VisualizePolicySettings {
  agentVisualizeEnabled?: boolean | undefined;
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

let cachedSettings: VisualizePolicySettings | null = null;

export const getVisualizeNetworkPolicy = (input: VisualizePolicyInput = {}): VisualizeNetworkPolicy => {
  const environment = input.env ?? process.env;
  const settings = input.settings === undefined ? cachedSettings : input.settings;
  const lockedByEnv = isEnabledFlag(environment[OFFLINE_ONLY_ENV]);
  const offlineOnly = lockedByEnv || settings?.visualizeOfflineOnly === true;
  return { offlineOnly, locked: lockedByEnv, lockReason: lockedByEnv ? 'env' : null };
};

let agentVisualizeEnabled = true;

export const isAgentVisualizeEnabled = (): boolean => agentVisualizeEnabled;

export const setAgentVisualizeEnabled = (enabled: boolean): void => {
  agentVisualizeEnabled = enabled;
};

export const agentVisualizeEnabledOf = (settings: { agentVisualizeEnabled?: boolean | undefined } | null | undefined): boolean =>
  settings?.agentVisualizeEnabled !== false;

export const applyVisualizeSettings = (settings: VisualizePolicySettings | null | undefined): void => {
  cachedSettings = settings ?? null;
  setAgentVisualizeEnabled(agentVisualizeEnabledOf(settings));
};

export const withVisualizeSettings = async <Value extends VisualizePolicySettings | null | undefined>(
  reading: Promise<Value>,
): Promise<Value> => {
  const settings = await reading;
  applyVisualizeSettings(settings);
  return settings;
};
