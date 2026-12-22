import { usePlanModeStore } from '@/stores/usePlanModeStore';

export interface DraftPlanGuard {
  readonly enabled: boolean;
  readExpectedLeafId: () => string | null | undefined;
  verifyCreated: (
    sessionId: string,
    directory: string | undefined,
    runtimeKey: string,
    discardCreatedSession: (sessionId: string) => Promise<boolean | void>,
  ) => Promise<void>;
  clearOnSuccess: () => void;
}

export const createDraftPlanGuard = (
  draftId: number,
  explicitPlanMode?: boolean,
): DraftPlanGuard => {
  const enabled = explicitPlanMode === true || usePlanModeStore.getState().getDraftPlanMode(draftId);
  let confirmedLeafId: string | null = null;

  return {
    enabled,
    readExpectedLeafId: () => (enabled ? confirmedLeafId : undefined),
    verifyCreated: async (sessionId, directory, runtimeKey, discardCreatedSession) => {
      if (!enabled) return;
      const state = await usePlanModeStore.getState().loadSessionPlan(sessionId, directory, runtimeKey);
      if (!state || state.status !== 'planning' || !state.leafId) {
        await discardCreatedSession(sessionId).catch(() => undefined);
        throw new Error('Could not confirm Plan Mode initialization on the new session.');
      }
      confirmedLeafId = state.leafId;
    },
    clearOnSuccess: () => {
      if (enabled) {
        usePlanModeStore.getState().clearDraftPlanMode(draftId);
      }
    },
  };
};

export const shouldShowPlanModeEntry = (input: {
  isBtw: boolean;
  readOnly?: boolean;
  runtimeSupported: boolean;
  pluginEnabled: boolean;
  status: 'off' | 'planning' | 'approved' | null;
  reviewRunning: boolean;
}): boolean => {
  if (input.isBtw || input.readOnly === true || !input.runtimeSupported) return false;
  if (input.pluginEnabled) return true;
  return input.status === 'planning' || input.reviewRunning;
};

export const isPlanDraftModeAction = (
  argument: string,
  currentlyEnabled: boolean,
): boolean => {
  const normalized = argument.trim().toLowerCase();
  if (normalized === 'on') return true;
  if (normalized === 'off') return false;
  return !currentlyEnabled;
};
