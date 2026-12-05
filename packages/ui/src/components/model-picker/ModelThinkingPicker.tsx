import React from 'react';

import { EffortSlider } from '@/components/chat/EffortSlider';
import { Icon } from '@/components/icon/Icon';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { dropdownTriggerVariants } from '@/components/ui/dropdown-trigger';
import { useI18n } from '@/lib/i18n';
import { formatEffortLabel } from '@/lib/modelEfforts';
import { modelThinkingLevels, type ModelThinkingValue } from './modelThinkingLevels';
import { cn } from '@/lib/utils';
import { ModelPickerList, type ModelPickerEntry, type ModelPickerProvider } from './ModelPickerList';

export type { ModelThinkingValue } from './modelThinkingLevels';

const entryModelIds = (entry: ModelPickerEntry) => ({
  providerID: entry.providerID,
  modelID: entry.modelID,
});

export interface ModelThinkingPickerProps {
  providers: ModelPickerProvider[];
  value: ModelThinkingValue;
  level: string | null | undefined;
  levelsWhenModelUnknown?: readonly string[];
  defaultLevel: string | null | undefined;
  onModelChange: (value: ModelThinkingValue) => void;
  onLevelChange: (level: string | null | undefined) => void;
  emptyModelLabel: string;
  noneOptionLabel?: string;
  modelLabel?: string;
  levelTitle: string;
  defaultLevelLabel: string;
  ariaLabel: string;
  triggerClassName?: string;
  disabled?: boolean;
}

export const ModelThinkingPicker: React.FC<ModelThinkingPickerProps> = ({
  providers,
  value,
  level,
  levelsWhenModelUnknown = [],
  defaultLevel,
  onModelChange,
  onLevelChange,
  emptyModelLabel,
  noneOptionLabel,
  modelLabel,
  levelTitle,
  defaultLevelLabel,
  ariaLabel,
  triggerClassName,
  disabled = false,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  const handleOpenChange = (next: boolean) => {
    if (disabled && next) return;
    if (next) setQuery('');
    setOpen(next);
  };

  const levels = React.useMemo(
    () => modelThinkingLevels(providers, value, levelsWhenModelUnknown),
    [levelsWhenModelUnknown, providers, value],
  );

  const modelText = value ? (modelLabel || `${value.providerID}/${value.modelID}`) : emptyModelLabel;
  const levelText = level
    ? formatEffortLabel(level)
    : (levels.length > 0 ? defaultLevelLabel : null);
  const levelRepeatsModel = !value && level == null && defaultLevel == null && defaultLevelLabel === emptyModelLabel;

  const handleSelect = (entry: ModelPickerEntry) => {
    onModelChange(entryModelIds(entry));
    setOpen(false);
  };

  const handleSelectNone = () => {
    if (noneOptionLabel === undefined) return;
    onModelChange(null);
    setOpen(false);
  };

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          className={cn(dropdownTriggerVariants(), 'w-fit max-w-[32ch] min-w-0', triggerClassName)}
        >
          <span className="min-w-0 truncate">{modelText}</span>
          {levelText && !levelRepeatsModel ? <span className="shrink-0 lowercase text-muted-foreground">/ {levelText}</span> : null}
          <Icon name="arrow-down-s" className="size-4 opacity-50" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="flex w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden p-0"
      >
        <ModelPickerList
          providers={providers}
          favoriteModels={[]}
          recentModels={[]}
          searchQuery={query}
          onSearchQueryChange={setQuery}
          onSelect={handleSelect}
          labels={{
            searchPlaceholder: t('chat.modelControls.searchModels'),
            list: ariaLabel,
            noResults: t('chat.modelControls.noModelsFound'),
            favorites: '',
            recent: '',
            keyboardHint: '',
            notSelected: noneOptionLabel,
          }}
          selectedModel={value}
          disabled={disabled}
          includeNotSelected={noneOptionLabel !== undefined}
          onSelectNone={handleSelectNone}
          onEscape={() => setOpen(false)}
          showKeyboardHints={levels.length > 0}
          tooltipsEnabled={false}
          maxHeightClassName={
            levels.length > 0
              ? 'max-h-[min(360px,calc(var(--available-height)-8rem))]'
              : 'max-h-[min(400px,calc(var(--available-height)-4rem))]'
          }
          renderRowEnd={(entry, state) => {
            if (!state.isSelected) return null;
            const entryLevels = modelThinkingLevels(providers, { providerID: entry.providerID, modelID: entry.modelID });
            if (entryLevels.length === 0) return null;
            const label = level ? formatEffortLabel(level) : defaultLevelLabel;
            return <span className="typography-micro lowercase text-muted-foreground">{label}</span>;
          }}
          footerContent={levels.length > 0 ? (
            <div className="pt-1">
              <EffortSlider
                levels={levels}
                value={level ?? null}
                onSelect={(next) => onLevelChange(next ?? defaultLevel)}
                labels={{ title: levelTitle, default: defaultLevelLabel }}
              />
            </div>
          ) : undefined}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
