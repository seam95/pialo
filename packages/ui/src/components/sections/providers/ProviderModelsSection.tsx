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
  onSetContextWindow: (value: number | null) => void;
}

const ModelContextRow: React.FC<ModelContextRowProps> = ({
  model,
  contextOverride,
  onSetContextWindow,
}) => {
  const { t } = useI18n();
  const externalContext = contextOverride === null ? '' : String(contextOverride);
  const [contextDraft, setContextDraft] = React.useState(externalContext);

  React.useEffect(() => {
    setContextDraft(externalContext);
  }, [externalContext]);

  return (
    <div className="tr-tile-inset flex flex-col gap-3 rounded-md px-3 py-2.5 @2xl:flex-row @2xl:items-center @2xl:justify-between">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="typography-ui-label font-medium text-foreground">{model.name}</span>
          <SettingsCardChip>
            {formatContextWindow(model.contextWindow)} {t('settings.providers.page.models.tokenBadge.context')}
          </SettingsCardChip>
        </div>
        <p dir="ltr" className="typography-micro truncate font-mono text-muted-foreground">
          {model.provider}/{model.id}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-end gap-2">
        <div className="space-y-1">
          <span className="block typography-micro text-muted-foreground">
            {t('settings.providers.models.contextOverride')}
          </span>
          <Input
            inputSize="compact"
            dir="ltr"
            className="w-28 tabular-nums"
            value={contextDraft}
            placeholder={String(model.contextWindow)}
            aria-label={`${model.name} ${t('settings.providers.models.contextOverride')}`}
            onChange={(event) => setContextDraft(event.target.value)}
            onBlur={() => {
              const trimmed = contextDraft.trim();
              if (!trimmed) {
                setContextDraft('');
                if (contextOverride !== null) onSetContextWindow(null);
                return;
              }
              if (!/^\d+$/.test(trimmed)) {
                setContextDraft(externalContext);
                return;
              }
              const parsed = Number.parseInt(trimmed, 10);
              if (parsed < 1024) {
                setContextDraft(externalContext);
                return;
              }
              setContextDraft(String(parsed));
              if (parsed !== contextOverride) onSetContextWindow(parsed);
            }}
          />
        </div>
      </div>
    </div>
  );
};

export interface ProviderModelsSectionProps {
  models: readonly WireModel[];
  contextByKey: ReadonlyMap<string, number | null>;
  onSetContextWindow: (provider: string, id: string, value: number | null) => void;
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
        visibleModels.map((model) => {
          const key = `${model.provider}/${model.id}`;
          return (
            <ModelContextRow
              key={key}
              model={model}
              contextOverride={contextByKey.get(key) ?? null}
              onSetContextWindow={(value) => onSetContextWindow(model.provider, model.id, value)}
            />
          );
        })
      )}
    </div>
  );
};
