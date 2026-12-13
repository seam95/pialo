import React from 'react';
import type {
  AgentDefinitionsSnapshot,
  RemoveAgentDefinitionInput,
  SaveAgentDefinitionInput,
  ThinkingLevel,
  WireModel,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ModelThinkingPicker, type ModelThinkingValue } from '@/components/model-picker/ModelThinkingPicker';
import {
  CapabilityDetailBackButton,
  CapabilityDetailHeader,
} from '@/components/sections/shared/CapabilityDetail';
import { useCapabilityDetailLeave, useMountedRef } from '@/hooks/useCapabilityDetail';
import { SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { SettingsInfoHint } from '@/components/sections/shared/SettingsInfoHint';
import {
  SETTINGS_FIELDS_STACK_CLASS,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_HELPER_CLASS,
  SETTINGS_OPTION_STACK_CLASS,
  SettingsCheckboxRow,
  SettingsControlGroup,
  SettingsStackedField,
} from '@/components/sections/shared/SettingsSection';
import type { AgentDefinitionRemoveOutcome, AgentDefinitionSaveOutcome } from '@/hooks/useAgentDefinitions';
import { usePiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import { useI18n } from '@/lib/i18n';
import { ALL_THINKING_LEVELS, formatEffortLabel } from '@/lib/modelEfforts';
import {
  agentRemoveInputOf,
  agentSaveInputOf,
  modelThinkingLevelsOf,
  removableDefinitionOf,
  resolveThinkingForModelChange,
  type AgentEditorTarget,
} from './agentSaveInput';
import { READ_ONLY_SELECTABLE_TOOLS, SELECTABLE_TOOLS } from './roleTools';

interface AgentDetailProps {
  target: AgentEditorTarget;
  snapshot: AgentDefinitionsSnapshot | null;
  saving: boolean;
  onRevealFile: ((path: string) => void) | null;
  onBack: () => void;
  onSave: (input: SaveAgentDefinitionInput) => Promise<AgentDefinitionSaveOutcome>;
  onRemove: (input: RemoveAgentDefinitionInput) => Promise<AgentDefinitionRemoveOutcome>;
}

interface EditorFailure {
  message: string;
  conflict: boolean;
  nameTaken: boolean;
}

const INHERIT_MODEL = 'inherit';
const ROLE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const thinkingLevelOf = (value: string): ThinkingLevel | null => (
  ALL_THINKING_LEVELS.find((level) => level === value) ?? null
);

const modelGroups = (models: readonly WireModel[]): Array<{ provider: string; models: WireModel[] }> => {
  const groups = new Map<string, WireModel[]>();
  for (const model of models) {
    const group = groups.get(model.provider);
    if (group) group.push(model);
    else groups.set(model.provider, [model]);
  }
  return [...groups].map(([provider, entries]) => ({ provider, models: entries }));
};

const sameStringList = (left: readonly string[], right: readonly string[]): boolean => (
  left.length === right.length && left.every((value, index) => value === right[index])
);

export const AgentDetail: React.FC<AgentDetailProps> = ({
  target,
  snapshot,
  saving,
  onRevealFile,
  onBack,
  onSave,
  onRemove,
}) => {
  const { t } = useI18n();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const catalog = usePiModelsCatalog();
  const source = target.kind === 'edit' ? target.definition : null;
  const overridesBuiltin = source !== null && snapshot?.definitions.some((entry) => entry.scope === 'builtin' && entry.name === source.name) === true;
  const removable = removableDefinitionOf(target);

  const initialName = source?.name ?? '';
  const initialDescription = source?.description ?? '';
  const initialModel = source?.model ?? INHERIT_MODEL;
  const initialThinking = source?.thinking ?? null;
  const initialPrompt = source?.prompt ?? '';
  const initialToolsInherited = source?.tools === undefined;
  const initialTools = source?.tools ?? [];

  const [name, setName] = React.useState(initialName);
  const [description, setDescription] = React.useState(initialDescription);
  const [model, setModel] = React.useState(initialModel);
  const [thinking, setThinking] = React.useState<ThinkingLevel | null>(initialThinking);
  const [thinkingResetNotice, setThinkingResetNotice] = React.useState<string | null>(null);
  const [prompt, setPrompt] = React.useState(initialPrompt);
  const [toolsInherited, setToolsInherited] = React.useState(initialToolsInherited);
  const [tools, setTools] = React.useState<string[]>(initialTools);
  const [failure, setFailure] = React.useState<EditorFailure | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const mountedRef = useMountedRef();
  const busy = saving || removing;

  const dirty = name !== initialName
    || description !== initialDescription
    || model !== initialModel
    || thinking !== initialThinking
    || prompt !== initialPrompt
    || toolsInherited !== initialToolsInherited
    || (!toolsInherited && !sameStringList(tools, initialTools));

  const { requestLeave, unsavedDialog } = useCapabilityDetailLeave({ dirty, onLeave: onBack });

  const readOnlyRole = source?.readOnly === true;
  const availableTools = readOnlyRole ? READ_ONLY_SELECTABLE_TOOLS : SELECTABLE_TOOLS;
  const readOnlyNames = READ_ONLY_SELECTABLE_TOOLS.map((tool) => tool.name).join(', ');
  const nameValid = ROLE_NAME.test(name.trim());
  const promptValid = prompt.trim().length > 0;
  const conflict = failure?.conflict === true;
  const catalogProviders = React.useMemo(() => modelGroups(catalog.models).map((group) => ({
    id: group.provider,
    name: group.provider,
    models: group.models.map((entry) => ({
      id: entry.id,
      modelID: entry.id,
      providerID: entry.provider,
      name: entry.name,
      variants: entry.thinkingLevels.map((level) => ({ id: level })),
    })),
  })), [catalog.models]);
  const selectedCatalogModel = model === INHERIT_MODEL
    ? null
    : catalog.models.find((entry) => `${entry.provider}/${entry.id}` === model) ?? null;
  const modelValue = React.useMemo<ModelThinkingValue>(() => {
    if (model === INHERIT_MODEL) return null;
    if (selectedCatalogModel) {
      return { providerID: selectedCatalogModel.provider, modelID: selectedCatalogModel.id };
    }
    const slash = model.indexOf('/');
    return slash > 0
      ? { providerID: model.slice(0, slash), modelID: model.slice(slash + 1) }
      : { providerID: '', modelID: model };
  }, [model, selectedCatalogModel]);
  const modelKnown = model === INHERIT_MODEL || selectedCatalogModel !== null;
  const availableThinkingLevels = modelThinkingLevelsOf(selectedCatalogModel);
  const thinkingKnown = thinking === null
    || availableThinkingLevels.some((level) => level === thinking);
  const keepsAdvancedFields = source !== null && source.maxTurns !== undefined;
  const modelNotice = catalog.error
    ? t('settings.agents.editor.modelsFailed')
    : catalog.loading || modelKnown
      ? undefined
      : t('settings.agents.editor.modelMissing', { model });
  const thinkingNotice = thinkingResetNotice
    ?? (!catalog.loading && !thinkingKnown && thinking !== null
      ? t('settings.agents.editor.thinkingNotSupportedByModel', { level: formatEffortLabel(thinking) })
      : undefined);
  const trimmedName = name.trim();
  const collidingDefinition = (entries: AgentDefinitionsSnapshot | null | undefined) => {
    const lower = trimmedName.toLowerCase();
    return entries?.definitions.find((entry) => (
      entry.file !== null
      && entry.scope === target.scope
      && entry.source !== source?.source
      && entry.name.toLowerCase() === lower
    )) ?? null;
  };
  const savedVersion = conflict
    ? (failure?.nameTaken || !source
      ? collidingDefinition(snapshot)
      : snapshot?.definitions.find((entry) => entry.source === source.source) ?? null)
    : null;

  const clearRecoverableFailure = (): void => {
    setFailure((current) => (current && (current.nameTaken || !current.conflict) ? null : current));
  };

  const handleModelChange = (nextModel: string): void => {
    setModel(nextModel);
    const nextCatalogModel = nextModel === INHERIT_MODEL
      ? null
      : catalog.models.find((entry) => `${entry.provider}/${entry.id}` === nextModel) ?? null;
    const resolved = resolveThinkingForModelChange(thinking, nextCatalogModel);
    setThinking(resolved.thinking);
    setThinkingResetNotice(resolved.cleared && thinking !== null
      ? t('settings.agents.editor.thinkingClearedUnsupportedLevel', { level: formatEffortLabel(thinking) })
      : null);
  };

  const toggleTool = (tool: string, checked: boolean): void => {
    setTools((current) => (checked
      ? current.includes(tool) ? current : [...current, tool]
      : current.filter((entry) => entry !== tool)));
  };

  const save = async (): Promise<void> => {
    if (saving || conflict || !nameValid || !promptValid) return;
    const selected = readOnlyRole
      ? tools.filter((tool) => !SELECTABLE_TOOLS.some((entry) => entry.name === tool) || READ_ONLY_SELECTABLE_TOOLS.some((entry) => entry.name === tool))
      : tools;
    const input = agentSaveInputOf(target, {
      name,
      description,
      prompt,
      model: model === INHERIT_MODEL ? null : model,
      thinking,
      tools: toolsInherited ? null : selected,
    });
    const outcome = await onSave(input);
    if (!mountedRef.current) return;
    if (outcome.kind === 'saved') {
      onBack();
      return;
    }
    if (outcome.kind !== 'conflict') {
      setFailure({ message: outcome.message, conflict: false, nameTaken: false });
      return;
    }
    const latestSource = source !== null
      ? outcome.snapshot?.definitions.find((entry) => entry.source === source.source)
      : undefined;
    const sourceUnchanged = source !== null
      && source.version !== null
      && latestSource !== undefined
      && latestSource.version === source.version;
    const renameCollided = sourceUnchanged
      && (collidingDefinition(outcome.snapshot) !== null || source.name !== trimmedName);
    setFailure({
      message: outcome.message,
      conflict: true,
      nameTaken: input.expectedVersion === undefined || renameCollided,
    });
  };

  const remove = async (): Promise<void> => {
    if (removable === null) return;
    const confirmed = await confirm({
      title: overridesBuiltin
        ? t('settings.agents.editor.restore.title', { name: removable.name })
        : t('settings.agents.editor.delete.title', { name: removable.name }),
      message: overridesBuiltin
        ? t('settings.agents.editor.restore.message', { name: removable.name })
        : t('settings.agents.editor.delete.message'),
      action: overridesBuiltin ? t('settings.agents.editor.restore.action') : t('settings.agents.editor.delete.action'),
      destructive: true,
    });
    if (!confirmed) return;
    setRemoving(true);
    const outcome = await onRemove(agentRemoveInputOf(target, removable, target.directory));
    if (!mountedRef.current) return;
    setRemoving(false);
    if (outcome.kind === 'removed') {
      onBack();
      return;
    }
    setFailure({ message: outcome.message, conflict: false, nameTaken: false });
  };

  const revealTarget = onRevealFile && source?.path ? source.path : null;

  return (
    <div>
      <CapabilityDetailBackButton label={t('settings.page.agents.title')} disabled={busy} onBack={requestLeave} />
      <CapabilityDetailHeader
        icon="robot-2"
        title={source ? t('settings.agents.editor.editTitle', { name: source.name }) : t('settings.agents.editor.createTitle')}
        badges={(
          <>
            {overridesBuiltin ? (
              <SettingsCardPill tone="info">{t('settings.agents.editor.overrideBadge')}</SettingsCardPill>
            ) : null}
            <SettingsInfoHint>
              <div className="space-y-1.5">
                <p>{t('settings.agents.editor.description')}</p>
                {overridesBuiltin ? <p>{t('settings.agents.editor.overrideNotice')}</p> : null}
              </div>
            </SettingsInfoHint>
          </>
        )}
        description={source?.file ? <span dir="ltr" className="font-mono typography-micro">{source.file}</span> : null}
        actions={revealTarget && source ? (
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={t('settings.agents.actions.reveal', { name: source.name })}
            onClick={() => onRevealFile?.(revealTarget)}
          >
            <Icon name="folder-received" className="size-3.5" />
          </Button>
        ) : null}
      />

      <div className="mt-6 space-y-4">
        <SettingsStackedField
          label={t('settings.agents.editor.name')}
          description={name.trim().length > 0 && !nameValid ? t('settings.agents.editor.nameInvalid') : undefined}
          descriptionPlacement="after"
        >
          <Input
            dir="ltr"
            value={name}
            placeholder={t('settings.agents.editor.namePlaceholder')}
            aria-label={t('settings.agents.editor.name')}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
              setName(event.target.value);
              clearRecoverableFailure();
            }}
          />
        </SettingsStackedField>
        <SettingsStackedField label={t('settings.agents.editor.descriptionLabel')}>
          <Input
            value={description}
            placeholder={t('settings.agents.editor.descriptionPlaceholder')}
            aria-label={t('settings.agents.editor.descriptionLabel')}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDescription(event.target.value)}
          />
        </SettingsStackedField>
        <SettingsStackedField
          label={t('settings.agents.editor.model')}
          info={(
            <div className="space-y-1.5">
              <p>{t('settings.agents.editor.modelInfo')}</p>
              <p>{t('settings.agents.editor.thinkingInfo')}</p>
            </div>
          )}
          description={thinkingNotice ?? modelNotice}
          descriptionPlacement="after"
          controlClassName="w-full max-w-none"
        >
          <ModelThinkingPicker
            providers={catalogProviders}
            value={modelValue}
            level={thinking}
            levelsWhenModelUnknown={ALL_THINKING_LEVELS}
            defaultLevel={null}
            onModelChange={(next) => {
              handleModelChange(next ? `${next.providerID}/${next.modelID}` : INHERIT_MODEL);
            }}
            onLevelChange={(next) => {
              setThinking(next == null ? null : thinkingLevelOf(next));
              setThinkingResetNotice(null);
            }}
            emptyModelLabel={t('settings.agents.editor.modelInherit')}
            noneOptionLabel={t('settings.agents.editor.modelInherit')}
            modelLabel={model === INHERIT_MODEL ? undefined : model}
            levelTitle={t('settings.agents.editor.thinking')}
            defaultLevelLabel={t('settings.agents.editor.thinkingInherit')}
            ariaLabel={t('settings.agents.editor.model')}
          />
        </SettingsStackedField>
        <SettingsControlGroup
          title={t('settings.agents.editor.tools')}
          info={t('settings.agents.editor.toolsInfo')}
          description={readOnlyRole ? t('settings.agents.editor.toolsReadOnly', { name: source?.name ?? '', tools: readOnlyNames }) : undefined}
        >
          <div className={SETTINGS_OPTION_STACK_CLASS}>
            <SettingsCheckboxRow
              checked={toolsInherited}
              onChange={setToolsInherited}
              label={t('settings.agents.editor.toolsInherit')}
              ariaLabel={t('settings.agents.editor.toolsInherit')}
            />
            <div className="ps-6">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                {availableTools.map((tool) => (
                  <SettingsCheckboxRow
                    key={tool.name}
                    checked={!toolsInherited && tools.includes(tool.name)}
                    disabled={toolsInherited}
                    onChange={(checked) => toggleTool(tool.name, checked)}
                    label={tool.name}
                    ariaLabel={tool.name}
                  />
                ))}
              </div>
              {source !== null && source.tools !== undefined && source.tools.some((tool) => !SELECTABLE_TOOLS.some((entry) => entry.name === tool)) ? (
                <p className="mt-1.5 typography-micro text-muted-foreground">
                  {t('settings.agents.editor.toolsOtherKept', { tools: source.tools.filter((tool) => !SELECTABLE_TOOLS.some((entry) => entry.name === tool)).join(', ') })}
                </p>
              ) : null}
            </div>
          </div>
        </SettingsControlGroup>
        <SettingsStackedField
          label={t('settings.agents.editor.prompt')}
          info={keepsAdvancedFields ? t('settings.agents.editor.advanced') : undefined}
          controlClassName="w-full max-w-none"
        >
          <Textarea
            rows={12}
            outerClassName="min-h-64"
            className="w-full"
            value={prompt}
            placeholder={t('settings.agents.editor.promptPlaceholder')}
            aria-label={t('settings.agents.editor.prompt')}
            onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setPrompt(event.target.value)}
          />
        </SettingsStackedField>
        {failure ? (
          <div role="alert" className="space-y-1">
            <p className="typography-meta text-[var(--status-error)]">
              {!conflict
                ? failure.message
                : failure.nameTaken
                  ? t('settings.agents.editor.nameTaken', { name: name.trim() })
                  : t('settings.agents.editor.conflict', { name: source?.name ?? name.trim() })}
            </p>
            {conflict ? <p dir="ltr" className="typography-micro break-all text-muted-foreground">{failure.message}</p> : null}
          </div>
        ) : null}
        {savedVersion ? (
          <div className={SETTINGS_FIELDS_STACK_CLASS}>
            <div className={SETTINGS_FIELD_LABEL_CLASS}>{t('settings.agents.editor.savedVersion')}</div>
            <p className="typography-meta text-muted-foreground">
              {savedVersion.description || savedVersion.name}
              {' · '}
              {savedVersion.model ?? t('settings.agents.editor.modelInherit')}
              {savedVersion.thinking ? ` · ${formatEffortLabel(savedVersion.thinking)}` : ''}
            </p>
            <Textarea
              rows={6}
              readOnly
              className="w-full"
              value={savedVersion.prompt}
              aria-label={t('settings.agents.editor.savedVersionPrompt')}
            />
          </div>
        ) : null}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={requestLeave}>{t('settings.mcp.workbench.editor.cancel')}</Button>
        <Button size="sm" disabled={busy || conflict || !nameValid || !promptValid} onClick={() => void save()}>
          {saving ? t('settings.mcp.workbench.editor.saving') : t('settings.mcp.workbench.editor.save')}
        </Button>
      </div>

      {removable !== null ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-edge-muted pt-4">
          <p className={`${SETTINGS_HELPER_CLASS} max-w-[46ch]`}>
            {overridesBuiltin
              ? t('settings.agents.editor.restore.message', { name: removable.name })
              : t('settings.agents.editor.delete.message')}
          </p>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}>
            {overridesBuiltin ? t('settings.agents.editor.restore.action') : t('settings.agents.editor.delete.action')}
          </Button>
        </div>
      ) : null}

      {confirmDialog}
      {unsavedDialog}
    </div>
  );
};
