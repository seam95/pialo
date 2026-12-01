import React from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SettingsFieldRow,
  SettingsSection,
  SETTINGS_SELECT_ROW_TRIGGER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { selectIsModelMissingFromCatalog, selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { parseModelIdentifier } from '@/lib/modelIdentifier';
import { modelVariantNames } from '@/lib/modelVariants';
import type { ProjectRef } from '@/lib/pialoConfig';
import { useI18n } from '@/lib/i18n';
import type { useProjectIdentityForm } from './useProjectIdentityForm';
import type { ProjectSetupState } from './useProjectSetup';
import { ProjectTrustSection } from './ProjectTrustSection';

type ProjectIdentityFormState = ReturnType<typeof useProjectIdentityForm>;

const INHERIT_MODEL_VALUE = '__inherit__';
const NO_VARIANT_VALUE = '__default__';

const formatVariantLabel = (variant: string): string => variant.charAt(0).toUpperCase() + variant.slice(1);

const ChatDefaultsSection: React.FC<{ form: ProjectIdentityFormState }> = ({ form }) => {
  const { t } = useI18n();
  const directoryProviders = useConfigStore((state) => selectProvidersForDirectory(state, form.project?.path));
  const globalProviders = useConfigStore((state) => state.providers);
  const providers = directoryProviders.length > 0 ? directoryProviders : globalProviders;
  const { parsedDefaultModel, defaultVariant } = form;
  const modelUnavailableNote = useConfigStore((state) => {
    const directory = form.project?.path;
    if (!selectIsModelMissingFromCatalog(state, directory, parsedDefaultModel.providerId, parsedDefaultModel.modelId)) return null;
    const global = parseModelIdentifier(state.settingsDefaultModel);
    const globalRuns = global !== null
      && !selectIsModelMissingFromCatalog(state, directory, global.providerId, global.modelId);
    return globalRuns
      ? 'settings.projects.page.field.projectModelUnavailableUsesGlobal' as const
      : 'settings.projects.page.field.projectModelUnavailable' as const;
  });

  const modelGroups = React.useMemo(() => providers.map((provider) => ({
    id: provider.id,
    label: provider.name,
    models: provider.models.map((model) => {
      const providerKey = model.providerID || provider.id;
      const modelKey = model.modelID || model.id;
      return { value: `${providerKey}/${modelKey}`, label: model.name || modelKey };
    }),
  })).filter((provider) => provider.models.length > 0), [providers]);

  const defaultModel = form.defaultModel ?? '';
  const selectedModel = modelGroups
    .flatMap((group) => group.models)
    .find((model) => model.value === defaultModel);
  const modelKnown = Boolean(selectedModel);
  const modelValue = defaultModel ? defaultModel : INHERIT_MODEL_VALUE;
  const selectedModelLabel = defaultModel
    ? (selectedModel?.label ?? defaultModel)
    : t('settings.projects.page.option.modelInherit');

  const availableVariants = React.useMemo(() => {
    const { providerId, modelId } = parsedDefaultModel;
    if (!providerId || !modelId) return [];
    const model = providers
      .find((provider) => provider.id === providerId)
      ?.models.find((entry) => entry.id === modelId || entry.modelID === modelId);
    return modelVariantNames(model);
  }, [parsedDefaultModel, providers]);

  if (!form.project) return null;

  return (
    <SettingsSection
      title={t('settings.projects.page.section.chatDefaults')}
      info={t('settings.projects.page.section.chatDefaultsDescription')}
      contentClassName="space-y-0"
    >
      <SettingsFieldRow
        settingsItem="projects.default-model"
        label={t('settings.projects.page.field.projectModel')}
        description={modelUnavailableNote
          ? <span className="text-[var(--status-warning)]">{t(modelUnavailableNote)}</span>
          : undefined}
      >
        <Select
          value={modelValue}
          onValueChange={(value) => {
            if (!value || value === INHERIT_MODEL_VALUE) {
              form.handleDefaultModelChange('', '');
              return;
            }
            const parsed = parseModelIdentifier(value);
            if (parsed) {
              form.handleDefaultModelChange(parsed.providerId, parsed.modelId);
            }
          }}
        >
          <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.projects.page.field.projectModel')}>
            <SelectValue>{selectedModelLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={INHERIT_MODEL_VALUE}>{t('settings.projects.page.option.modelInherit')}</SelectItem>
            {defaultModel && !modelKnown ? <SelectItem value={defaultModel}>{defaultModel}</SelectItem> : null}
            {modelGroups.map((group) => (
              <SelectGroup key={group.id}>
                <SelectLabel>{group.label}</SelectLabel>
                {group.models.map((model) => (
                  <SelectItem key={model.value} value={model.value}>{model.label}</SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </SettingsFieldRow>

      {availableVariants.length > 0 ? (
        <SettingsFieldRow settingsItem="projects.default-thinking" label={t('settings.projects.page.field.projectThinking')}>
          <Select
            value={defaultVariant ?? NO_VARIANT_VALUE}
            onValueChange={(value) => form.handleDefaultVariantChange(value === NO_VARIANT_VALUE ? undefined : value)}
          >
            <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.projects.page.field.projectThinking')}>
              <SelectValue>
                {defaultVariant ? formatVariantLabel(defaultVariant) : t('settings.projects.page.option.thinkingDefault')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_VARIANT_VALUE}>{t('settings.projects.page.option.thinkingDefault')}</SelectItem>
              {availableVariants.map((variant) => (
                <SelectItem key={variant} value={variant}>{formatVariantLabel(variant)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsFieldRow>
      ) : null}
    </SettingsSection>
  );
};

export const ProjectGeneralTab: React.FC<{
  form: ProjectIdentityFormState;
  projectRef: ProjectRef;
  setupState: ProjectSetupState;
}> = ({ form, projectRef, setupState }) => (
  <>
    <ChatDefaultsSection form={form} />
    <ProjectTrustSection directory={form.project?.path ?? null} projectRef={projectRef} setupState={setupState} />
  </>
);
