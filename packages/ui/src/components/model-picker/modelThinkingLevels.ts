import type { ModelPickerProvider } from './ModelPickerList';
import { listModelVariantIds, type ModelVariantSource } from '@/lib/modelVariants';

export type ModelThinkingValue = { providerID: string; modelID: string } | null;

type PickerModel = { id?: string; modelID?: string; providerID?: string; name?: string; variants?: ModelVariantSource };

const modelOf = (providers: readonly ModelPickerProvider[], value: ModelThinkingValue): PickerModel | null => {
  if (!value) return null;
  const provider = providers.find((entry) => entry.id === value.providerID);
  const models = (provider?.models ?? []) as PickerModel[];
  return models.find((model) => model.id === value.modelID || model.modelID === value.modelID) ?? null;
};

export const modelThinkingLevels = (
  providers: readonly ModelPickerProvider[],
  value: ModelThinkingValue,
  fallback: readonly string[] = [],
): string[] => {
  const model = modelOf(providers, value);
  return model ? listModelVariantIds(model.variants) : [...fallback];
};
