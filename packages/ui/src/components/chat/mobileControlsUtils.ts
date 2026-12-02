import { getProviderModelDisplayName, type DisplayProvider } from '@/lib/modelDisplay';

export { formatEffortLabel } from '@/lib/modelEfforts';

export type MobileControlsPanel = 'model' | 'variant' | null;

export const getModelDisplayName = (
    provider: DisplayProvider,
    modelId: string | undefined,
    fallbackLabel = '',
) => {
    return getProviderModelDisplayName(provider, modelId, { fallbackLabel });
};

const EFFORT_TONE_CLASS = {
    default: 'text-muted-foreground',
    info: 'text-[var(--status-info-text)] opacity-75',
    warning: 'text-[var(--status-warning-text)] opacity-75',
    error: 'text-[var(--status-error-text)] opacity-75',
} as const;

type EffortTone = keyof typeof EFFORT_TONE_CLASS;

export const getEffortTone = (variant?: string): EffortTone => {
    const name = variant?.trim().toLowerCase();
    if (!name || name === 'default') return 'default';
    if (name === 'medium' || name === 'high') return 'warning';
    if (name === 'xhigh' || name === 'max') return 'error';
    return 'info';
};

export const getEffortToneClass = (variant?: string) => EFFORT_TONE_CLASS[getEffortTone(variant)];

