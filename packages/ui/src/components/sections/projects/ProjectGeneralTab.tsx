import React from 'react';
import { SettingsFieldRow, SettingsSection, SETTINGS_SELECT_ROW_TRIGGER_CLASS } from '@/components/sections/shared/SettingsSection';
import { selectIsModelMissingFromCatalog, selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { parseModelIdentifier } from '@/lib/modelIdentifier';
import type { ProjectRef } from '@/lib/pialoConfig';
import { useI18n } from '@/lib/i18n';
import { ModelThinkingPicker } from '@/components/model-picker/ModelThinkingPicker';
import type { useProjectIdentityForm } from './useProjectIdentityForm';
import type { ProjectSetupState } from './useProjectSetup';
import { ProjectTrustSection } from './ProjectTrustSection';

type ProjectIdentityFormState = ReturnType<typeof useProjectIdentityForm>;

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

  const defaultModel = form.defaultModel ?? '';
  const selectedModelLabel = React.useMemo(() => {
    if (!defaultModel) return undefined;
    const provider = providers.find((entry) => entry.id === parsedDefaultModel.providerId);
    const model = provider?.models?.find((entry) => entry.id === parsedDefaultModel.modelId || entry.modelID === parsedDefaultModel.modelId);
    return model?.name || parsedDefaultModel.modelId || defaultModel;
  }, [defaultModel, parsedDefaultModel, providers]);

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
        <ModelThinkingPicker
          providers={providers}
          value={parsedDefaultModel.providerId && parsedDefaultModel.modelId
            ? { providerID: parsedDefaultModel.providerId, modelID: parsedDefaultModel.modelId }
            : null}
          level={defaultVariant}
          defaultLevel={undefined}
          onModelChange={(next) => {
            if (!next) {
              form.handleDefaultModelChange('', '');
              return;
            }
            form.handleDefaultModelChange(next.providerID, next.modelID);
          }}
          onLevelChange={(next) => form.handleDefaultVariantChange(next ?? undefined)}
          emptyModelLabel={t('settings.projects.page.option.modelInherit')}
          noneOptionLabel={t('settings.projects.page.option.modelInherit')}
          modelLabel={selectedModelLabel}
          levelTitle={t('chat.modelControls.thinkingLevel')}
          defaultLevelLabel={t('settings.projects.page.option.thinkingDefault')}
          ariaLabel={t('settings.projects.page.field.projectModel')}
          triggerClassName={SETTINGS_SELECT_ROW_TRIGGER_CLASS}
        />
      </SettingsFieldRow>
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
