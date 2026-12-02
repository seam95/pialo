import React from 'react';
import type {
  AgentDefinitionsSnapshot,
  RemoveAgentDefinitionInput,
  SaveAgentDefinitionInput,
  ThinkingLevel,
  WireModel,
} from '@pialo/contracts';

import { formatEffortLabel } from '@/components/chat/mobileControlsUtils';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { SettingsInfoHint } from '@/components/sections/shared/SettingsInfoHint';
import {
  SETTINGS_FIELDS_STACK_CLASS,
  SETTINGS_FIELD_LABEL_CLASS,
  SETTINGS_OPTION_STACK_CLASS,
  SettingsCheckboxRow,
  SettingsControlGroup,
  SettingsStackedField,
} from '@/components/sections/shared/SettingsSection';
import type { AgentDefinitionRemoveOutcome, AgentDefinitionSaveOutcome } from '@/hooks/useAgentDefinitions';
import { usePiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import { useI18n } from '@/lib/i18n';
import {
  ALL_THINKING_LEVELS,
  agentRemoveInputOf,
  agentSaveInputOf,
  modelThinkingLevelsOf,
  removableDefinitionOf,
  resolveThinkingForModelChange,
  type AgentEditorTarget,
} from './agentSaveInput';
import { READ_ONLY_SELECTABLE_TOOLS, SELECTABLE_TOOLS } from './roleTools';

interface AgentEditorDialogProps {
  target: AgentEditorTarget;
  snapshot: AgentDefinitionsSnapshot | null;
  saving: boolean;
  onClose: () => void;
  onSave: (input: SaveAgentDefinitionInput) => Promise<AgentDefinitionSaveOutcome>;
  onRemove: (input: RemoveAgentDefinitionInput) => Promise<AgentDefinitionRemoveOutcome>;
}

interface EditorFailure {
  message: string;
  conflict: boolean;
  nameTaken: boolean;
}

const INHERIT_MODEL = 'inherit';
const INHERIT_THINKING = 'inherit';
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

export const AgentEditorDialog: React.FC<AgentEditorDialogProps> = ({
  target,
  snapshot,
  saving,
  onClose,
  onSave,
  onRemove,
}) => {
  const { t } = useI18n();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const catalog = usePiModelsCatalog();
  const source = target.kind === 'edit' ? target.definition : null;
  const overridesBuiltin = source !== null && snapshot?.definitions.some((entry) => entry.scope === 'builtin' && entry.name === source.name) === true;
  const removable = removableDefinitionOf(target);
  const [name, setName] = React.useState(source?.name ?? '');
  const [description, setDescription] = React.useState(source?.description ?? '');
  const [model, setModel] = React.useState(source?.model ?? INHERIT_MODEL);
  const [thinking, setThinking] = React.useState<ThinkingLevel | null>(source?.thinking ?? null);
  const [thinkingResetNotice, setThinkingResetNotice] = React.useState<string | null>(null);
  const [prompt, setPrompt] = React.useState(source?.prompt ?? '');
  const [toolsInherited, setToolsInherited] = React.useState(source?.tools === undefined);
  const [tools, setTools] = React.useState<string[]>(source?.tools ?? []);
  const [failure, setFailure] = React.useState<EditorFailure | null>(null);
  const [removing, setRemoving] = React.useState(false);

  const readOnlyRole = source?.readOnly === true;
  const availableTools = readOnlyRole ? READ_ONLY_SELECTABLE_TOOLS : SELECTABLE_TOOLS;
  const readOnlyNames = READ_ONLY_SELECTABLE_TOOLS.map((tool) => tool.name).join(', ');
  const nameValid = ROLE_NAME.test(name.trim());
  const promptValid = prompt.trim().length > 0;
  const conflict = failure?.conflict === true;
  const groups = modelGroups(catalog.models);
  const selectedCatalogModel = model === INHERIT_MODEL
    ? null
    : catalog.models.find((entry) => `${entry.provider}/${entry.id}` === model) ?? null;
  const modelKnown = model === INHERIT_MODEL || selectedCatalogModel !== null;
  const availableThinkingLevels = modelThinkingLevelsOf(selectedCatalogModel);
  const modelSupportsThinking = selectedCatalogModel === null || availableThinkingLevels.length > 0;
  const thinkingKnown = thinking === null
    || (modelSupportsThinking && availableThinkingLevels.some((level) => level === thinking));
  const thinkingDisabled = !modelSupportsThinking && thinking === null;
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
    if (resolved.clearedReason !== null && thinking !== null) {
      const level = formatEffortLabel(thinking);
      setThinkingResetNotice(t(resolved.clearedReason === 'unsupported-model'
        ? 'settings.agents.editor.thinkingClearedUnsupportedModel'
        : 'settings.agents.editor.thinkingClearedUnsupportedLevel', { level }));
    } else {
      setThinkingResetNotice(null);
    }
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
    if (outcome.kind === 'saved') {
      onClose();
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
    setRemoving(false);
    if (outcome.kind === 'removed') {
      onClose();
      return;
    }
    setFailure({ message: outcome.message, conflict: false, nameTaken: false });
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-1.5 pe-8">
              <DialogTitle>
                {source ? t('settings.agents.editor.editTitle', { name: source.name }) : t('settings.agents.editor.createTitle')}
              </DialogTitle>
              {overridesBuiltin ? (
                <SettingsCardPill tone="info">{t('settings.agents.editor.overrideBadge')}</SettingsCardPill>
              ) : null}
              <SettingsInfoHint>
                <div className="space-y-1.5">
                  <p>{t('settings.agents.editor.description')}</p>
                  {overridesBuiltin ? <p>{t('settings.agents.editor.overrideNotice')}</p> : null}
                </div>
              </SettingsInfoHint>
            </div>
            <DialogDescription className="sr-only">
              {overridesBuiltin
                ? `${t('settings.agents.editor.description')} ${t('settings.agents.editor.overrideNotice')}`
                : t('settings.agents.editor.description')}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pe-1">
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
            <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
              <SettingsStackedField
                label={t('settings.agents.editor.model')}
                info={t('settings.agents.editor.modelInfo')}
                description={modelNotice}
                descriptionPlacement="after"
                controlClassName="w-full max-w-none"
              >
                <Select value={model} onValueChange={handleModelChange}>
                  <SelectTrigger className="w-full" aria-label={t('settings.agents.editor.model')}>
                    <SelectValue>
                      {model === INHERIT_MODEL ? t('settings.agents.editor.modelInherit') : model}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={INHERIT_MODEL}>{t('settings.agents.editor.modelInherit')}</SelectItem>
                    {!modelKnown ? <SelectItem value={model}>{model}</SelectItem> : null}
                    {groups.length > 0 ? <SelectSeparator /> : null}
                    {groups.map((group) => (
                      <SelectGroup key={group.provider}>
                        {groups.length > 1 ? <SelectLabel>{group.provider}</SelectLabel> : null}
                        {group.models.map((entry) => (
                          <SelectItem key={entry.id} value={`${entry.provider}/${entry.id}`}>{`${entry.provider}/${entry.id}`}</SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsStackedField>
              <SettingsStackedField
                label={t('settings.agents.editor.thinking')}
                info={t('settings.agents.editor.thinkingInfo')}
                description={thinkingNotice}
                descriptionPlacement="after"
                controlClassName="w-full max-w-none"
              >
                <Select
                  value={thinking ?? INHERIT_THINKING}
                  disabled={thinkingDisabled}
                  onValueChange={(value: string) => {
                    setThinking(thinkingLevelOf(value));
                    setThinkingResetNotice(null);
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={t('settings.agents.editor.thinking')}>
                    <SelectValue>
                      {thinkingDisabled
                        ? t('settings.agents.editor.thinkingUnsupported')
                        : thinking === null
                          ? t('settings.agents.editor.thinkingInherit')
                          : formatEffortLabel(thinking)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={INHERIT_THINKING}>{t('settings.agents.editor.thinkingInherit')}</SelectItem>
                    {!thinkingKnown && thinking !== null ? (
                      <SelectItem value={thinking}>{formatEffortLabel(thinking)}</SelectItem>
                    ) : null}
                    {availableThinkingLevels.length > 0 ? <SelectSeparator /> : null}
                    {availableThinkingLevels.map((level) => (
                      <SelectItem key={level} value={level}>{formatEffortLabel(level)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsStackedField>
            </div>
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
                  <div className={SETTINGS_OPTION_STACK_CLASS}>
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
                    <p className="typography-micro text-muted-foreground">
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
                rows={10}
                outerClassName="min-h-56"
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
          <DialogFooter>
            {removable !== null ? (
              <Button variant="ghost" className="me-auto" disabled={removing} onClick={() => void remove()}>
                {overridesBuiltin ? t('settings.agents.editor.restore.action') : t('settings.agents.editor.delete.action')}
              </Button>
            ) : null}
            <Button variant="ghost" onClick={onClose}>{t('settings.mcp.workbench.editor.cancel')}</Button>
            <Button disabled={saving || conflict || !nameValid || !promptValid} onClick={() => void save()}>
              {saving ? t('settings.mcp.workbench.editor.saving') : t('settings.mcp.workbench.editor.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </>
  );
};
