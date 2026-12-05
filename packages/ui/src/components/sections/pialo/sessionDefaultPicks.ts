import type { HostDefaultModelUpdate } from '@pialo/contracts';

import { ALL_THINKING_LEVELS } from '@/lib/modelEfforts';
import type { ModelThinkingValue } from '@/components/model-picker/modelThinkingLevels';

export const defaultModelUpdateFor = (value: ModelThinkingValue): HostDefaultModelUpdate => (
  value ? { model: { provider: value.providerID, id: value.modelID } } : { model: null }
);

export const defaultThinkingUpdateFor = (level: string | null | undefined): HostDefaultModelUpdate | null => {
  if (level == null) return { thinkingLevel: null };
  const known = ALL_THINKING_LEVELS.find((entry) => entry === level);
  return known ? { thinkingLevel: known } : null;
};
