import type { PermissionMode } from './utils/permissionAutoAccept';
import { create } from 'zustand';
import { findCatalogModel } from '@/lib/pi/model';

type BtwModelSelection = { providerId: string; modelId: string };
export type BtwSelection = {
  model: BtwModelSelection | null;
  variant: string | null | undefined;
};

export const btwModelAvailability = (
  providers: readonly { id: string; models: readonly { id: string; modelID: string }[] }[],
  _autoReady: boolean,
): ((model: BtwModelSelection) => boolean) | undefined => {
  if (providers.length === 0) return undefined;
  return ({ providerId, modelId }) => {
    const provider = providers.find((candidate) => candidate.id === providerId);
    return Boolean(provider && findCatalogModel(provider.models, modelId));
  };
};

export const resolveBtwSelection = ({ savedModel, savedVariant, composerModel, composerVariant, isModelAvailable }: {
  savedModel: BtwModelSelection | null;
  savedVariant?: string | null;
  composerModel: BtwModelSelection | null;
  composerVariant: string | null | undefined;
  isModelAvailable?: (model: BtwModelSelection) => boolean;
}): BtwSelection => {
  const savedUsable = savedModel !== null && (isModelAvailable === undefined || isModelAvailable(savedModel));
  return {
    model: savedUsable ? savedModel : composerModel,
    variant: savedUsable ? savedVariant : composerVariant,
  };
};

type BtwPanelUIState = {
  collapsed?: boolean;
  creating?: boolean;
  destroying?: boolean;
  pending?: boolean;
  replacing?: boolean;
  pendingPermissionMode?: PermissionMode;
  pendingSend?: symbol;

  cancelRequested?: boolean;
  destroyFailed?: boolean;
  promoting?: boolean;
};

type BtwStore = {
  byParent: Record<string, BtwPanelUIState>;
  setPanelState: (parentSessionId: string, patch: BtwPanelUIState) => void;
  clearPanelState: (parentSessionId: string) => void;
};

export const useBtwStore = create<BtwStore>()((set) => ({
  byParent: {},
  setPanelState: (parentSessionId, patch) =>
    set((state) => ({
      byParent: {
        ...state.byParent,
        [parentSessionId]: { ...state.byParent[parentSessionId], ...patch },
      },
    })),
  clearPanelState: (parentSessionId) =>
    set((state) => {
      if (!(parentSessionId in state.byParent)) return state;
      const byParent = { ...state.byParent };
      delete byParent[parentSessionId];
      return { byParent };
    }),
}));
