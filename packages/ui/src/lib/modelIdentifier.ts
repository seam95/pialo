export interface ParsedModelIdentifier {
  providerId: string;
  modelId: string;
}

export const parseModelIdentifier = (value: string | undefined): ParsedModelIdentifier | null => {
  if (!value) {
    return null;
  }

  const separatorIndex = value.indexOf('/');
  if (separatorIndex <= 0 || separatorIndex >= value.length - 1) {
    return null;
  }

  return {
    providerId: value.slice(0, separatorIndex),
    modelId: value.slice(separatorIndex + 1),
  };
};

interface ModelSelection {
  providerID: string;
  modelID: string;
  variant?: string;
}

export const parseModelSelection = (
  model: string | null | undefined,
  variant?: string | null,
): ModelSelection | null => {
  const trimmed = model?.trim();
  if (!trimmed) return null;
  const separator = trimmed.indexOf('/');
  if (separator <= 0) return null;
  const providerID = trimmed.slice(0, separator);
  if (providerID.includes('#')) return null;
  const hash = trimmed.indexOf('#', separator + 1);
  const modelID = trimmed.slice(separator + 1, hash === -1 ? undefined : hash);
  const embedded = hash === -1 ? undefined : trimmed.slice(hash + 1);
  if (!modelID) return null;
  const chosen = embedded !== undefined ? embedded : variant?.trim();
  if (chosen !== undefined && (!chosen || chosen.includes('#'))) return { providerID, modelID };
  return chosen ? { providerID, modelID, variant: chosen } : { providerID, modelID };
};

export const formatModelSelection = ({ providerID, modelID, variant }: ModelSelection): string | null => {
  const provider = providerID.trim();
  const model = modelID.trim();
  if (!provider || !model) return null;
  const trimmedVariant = variant?.trim();
  return trimmedVariant ? `${provider}/${model}#${trimmedVariant}` : `${provider}/${model}`;
};
