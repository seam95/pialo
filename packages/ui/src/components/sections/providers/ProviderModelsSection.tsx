import React from 'react';

import type { WireModel } from '@pialo/contracts';

import { Input } from '@/components/ui/input';
import { SettingsCardChip, SettingsCardSearch } from '@/components/sections/shared/SettingsCards';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { useI18n } from '@/lib/i18n';

/** Below this count the provider's models fit in one screen and need no filter. */
const INLINE_FILTER_MIN_MODELS = 7;

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const thousands = Math.round(tokens / 1_000);
    return `${thousands}K`;
  }
  return String(tokens);
}

interface ModelContextRowProps {
  model: WireModel;
  contextOverride: number | null;
  onSetContextWindow: (value: number | null) => Promise<boolean>;
}

const ModelContextRow: React.FC<ModelContextRowProps> = ({
  model,
  contextOverride,
  onSetContextWindow,
}) => {
  const { t } = useI18n();
  const externalContext = contextOverride === null ? '' : String(contextOverride);
  const [contextDraft, setContextDraft] = React.useState(externalContext);
  const [validationError, setValidationError] = React.useState<string | null>(null);
  const writingRef = React.useRef(false);

  React.useEffect(() => {
    setContextDraft(externalContext);
    setValidationError(null);
  }, [externalContext]);

  const commitContext = async (draft: string) => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setContextDraft('');
      setValidationError(null);
      if (contextOverride === null) return;
      writingRef.current = true;
      try {
        if (!(await onSetContextWindow(null))) {
          setContextDraft(externalContext);
          setValidationError(t('settings.providers.models.contextOverride.saveFailed'));
        }
      } finally {
        writingRef.current = false;
      }
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      setContextDraft(externalContext);
      setValidationError(t('settings.providers.models.contextOverride.invalid'));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1024) {
      setContextDraft(externalContext);
      setValidationError(t('settings.providers.models.contextOverride.invalid'));
      return;
    }
    setValidationError(null);
    if (parsed === contextOverride) {
      setContextDraft(String(parsed));
      return;
    }
    setContextDraft(String(parsed));
    writingRef.current = true;
    try {
      if (!(await onSetContextWindow(parsed))) {
        setContextDraft(externalContext);
        setValidationError(t('settings.providers.models.contextOverride.saveFailed'));
      }
    } finally {
      writingRef.current = false;
    }
  };

  return (
    <div className="py-2">
      <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-center @2xl:justify-between">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="typography-ui-label font-medium text-foreground">{model.name}</span>
            <SettingsCardChip>
              {formatContextWindow(model.contextWindow)} {t('settings.providers.page.models.tokenBadge.context')}
            </SettingsCardChip>
          </div>
          <p
            dir="ltr"
            title={`${model.provider}/${model.id}`}
            className="tr-ui-start-align typography-micro truncate font-mono text-muted-foreground"
          >
            {model.provider}/{model.id}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="typography-micro text-muted-foreground @2xl:hidden">
            {t('settings.providers.models.contextOverride')}
          </span>
          <Input
            inputSize="compact"
            dir="ltr"
            className="w-28 tabular-nums"
            value={contextDraft}
            placeholder={String(model.contextWindow)}
            aria-label={`${model.name} ${t('settings.providers.models.contextOverride')}`}
            aria-invalid={validationError !== null || undefined}
            onChange={(event) => {
              setContextDraft(event.target.value);
              if (validationError !== null) setValidationError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            onBlur={() => {
              if (writingRef.current) return;
              void commitContext(contextDraft);
            }}
          />
        </div>
      </div>
      {validationError ? (
        <p role="alert" className="mt-1 typography-micro text-[var(--status-error)]">
          {validationError}
        </p>
      ) : null}
    </div>
  );
};

export interface ProviderModelsSectionProps {
  models: readonly WireModel[];
  contextByKey: ReadonlyMap<string, number | null>;
  onSetContextWindow: (provider: string, id: string, value: number | null) => Promise<boolean>;
}

export const ProviderModelsSection: React.FC<ProviderModelsSectionProps> = ({
  models,
  contextByKey,
  onSetContextWindow,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = React.useState('');

  const visibleModels = React.useMemo(
    () => models.filter((model) => matchesCapabilityQuery(query, model.name, model.id)),
    [models, query],
  );

  return (
    <div className="space-y-1.5">
      {models.length >= INLINE_FILTER_MIN_MODELS ? (
        <SettingsCardSearch
          value={query}
          onChange={setQuery}
          placeholder={t('settings.providers.page.models.filterPlaceholder')}
          className="mb-0 w-full max-w-[16rem]"
          compact
        />
      ) : null}
      {visibleModels.length === 0 ? (
        <p className="typography-meta text-muted-foreground">
          {t('settings.providers.page.models.noModelsMatchFilter')}
        </p>
      ) : (
        <div>
          <div className="hidden items-center justify-between border-b border-edge-muted pb-1.5 typography-micro text-muted-foreground @2xl:flex">
            <span>{t('settings.providers.models.column.model')}</span>
            <span className="w-28">{t('settings.providers.models.contextOverride')}</span>
          </div>
          <div className="divide-y divide-edge-muted">
            {visibleModels.map((model) => {
              const key = `${model.provider}/${model.id}`;
              return (
                <ModelContextRow
                  key={key}
                  model={model}
                  contextOverride={contextByKey.get(key) ?? null}
                  onSetContextWindow={(value) => onSetContextWindow(model.provider, model.id, value)}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
