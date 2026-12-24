import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { ModelPickerList, type ModelPickerEntry } from '@/components/model-picker/ModelPickerList';
import { SETTINGS_SELECT_ROW_TRIGGER_CLASS, SettingsFieldRow } from '@/components/sections/shared/SettingsSection';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { dropdownTriggerVariants } from '@/components/ui/dropdown-trigger';
import { useI18n } from '@/lib/i18n';
import { parseModelIdentifier } from '@/lib/modelIdentifier';
import { loadDesktopSettings, reportSettingsSaveState, updateDesktopSettings } from '@/lib/persistence';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';

export const SessionTitleModelField: React.FC = () => {
  const { t } = useI18n();
  const providers = useConfigStore((state) => state.providers);
  const [savedModel, setSavedModel] = React.useState('');
  const [loaded, setLoaded] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const savingRef = React.useRef(false);

  React.useEffect(() => {
    let cancelled = false;
    void loadDesktopSettings()
      .then((settings) => {
        if (!cancelled) {
          setSavedModel(settings?.sessionTitleModel ?? '');
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const parsedModel = React.useMemo(() => parseModelIdentifier(savedModel), [savedModel]);
  const selectedModel = React.useMemo(() => {
    if (parsedModel) {
      return { providerID: parsedModel.providerId, modelID: parsedModel.modelId };
    }
    return savedModel ? { providerID: '', modelID: savedModel } : null;
  }, [parsedModel, savedModel]);

  const modelKnown = React.useMemo(() => Boolean(selectedModel && providers.some((provider) => (
    provider.id === selectedModel.providerID
    && (provider.models ?? []).some((model) => model.id === selectedModel.modelID || model.modelID === selectedModel.modelID)
  ))), [providers, selectedModel]);

  const disabled = !loaded || saving;
  const defaultLabel = t('settings.pialo.defaults.titleModel.default');
  const triggerLabel = savedModel || defaultLabel;

  const saveModel = async (next: string | null) => {
    if (savingRef.current) return;
    const previous = savedModel;
    const value = next ?? '';
    savingRef.current = true;
    setSaving(true);
    setSavedModel(value);
    setOpen(false);
    reportSettingsSaveState('saving');
    try {
      const result = await updateDesktopSettings({ sessionTitleModel: value });
      if (!result.ok) {
        setSavedModel(previous);
        reportSettingsSaveState('error');
        return;
      }
      reportSettingsSaveState('saved');
    } catch {
      setSavedModel(previous);
      reportSettingsSaveState('error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleOpenChange = (next: boolean) => {
    if (disabled && next) return;
    if (next) setQuery('');
    setOpen(next);
  };

  const handleSelect = (entry: ModelPickerEntry) => {
    void saveModel(`${entry.providerID}/${entry.modelID}`);
  };

  return (
    <SettingsFieldRow
      settingsItem="sessions.title-model"
      label={t('settings.pialo.defaults.titleModel.title')}
      info={savedModel && !modelKnown ? (
        <>
          <p>{t('settings.pialo.defaults.titleModel.description')}</p>
          <p className="mt-1.5">{t('settings.pialo.defaults.field.modelUnavailable')}</p>
        </>
      ) : t('settings.pialo.defaults.titleModel.description')}
    >
      <DropdownMenu open={open} onOpenChange={handleOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={t('settings.pialo.defaults.titleModel.title')}
            className={cn(dropdownTriggerVariants(), 'w-fit max-w-[32ch] min-w-0', SETTINGS_SELECT_ROW_TRIGGER_CLASS)}
          >
            <span className="min-w-0 truncate">{triggerLabel}</span>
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
              list: t('settings.pialo.defaults.titleModel.title'),
              noResults: t('chat.modelControls.noModelsFound'),
              favorites: '',
              recent: '',
              keyboardHint: '',
              notSelected: defaultLabel,
            }}
            selectedModel={selectedModel}
            disabled={disabled}
            includeNotSelected
            onSelectNone={() => void saveModel(null)}
            onEscape={() => setOpen(false)}
            showKeyboardHints={false}
            tooltipsEnabled={false}
            maxHeightClassName="max-h-[min(400px,calc(var(--available-height)-4rem))]"
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsFieldRow>
  );
};
