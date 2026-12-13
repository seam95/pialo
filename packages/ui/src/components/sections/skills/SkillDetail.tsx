import React from 'react';
import type {
  ManagedPromptView,
  ManagedSkillView,
  PromptDocument,
  PromptRemoveInput,
  PromptSaveInput,
  SkillDocument,
  SkillRemoveInput,
  SkillSaveInput,
  SkillUpdateCheckItem,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  CapabilityDetailBackButton,
  CapabilityDetailHeader,
} from '@/components/sections/shared/CapabilityDetail';
import { useCapabilityDetailLeave, useKeyedEffect, useMountedRef } from '@/hooks/useCapabilityDetail';
import { openGlobalCapabilitySettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { SettingsCardChip, SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import {
  SETTINGS_HELPER_CLASS,
  SettingsSection,
  SettingsStackedField,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { shortCommit, skillAnchorIcon, skillStatusOf } from './skillMeta';

export type SkillDetailTarget =
  | { kind: 'skill'; mode: 'create'; scope: 'user' | 'project' }
  | { kind: 'skill'; mode: 'edit' | 'preview'; skillId: string; scope: 'user' | 'project' }
  | { kind: 'prompt'; mode: 'create'; scope: 'user' | 'project' }
  | { kind: 'prompt'; mode: 'edit' | 'preview'; promptId: string; scope: 'user' | 'project' };

const skillTemplate = '---\nname: my-skill\ndescription: Describe when this skill applies.\n---\n\nWrite the instructions here.\n';
const promptTemplate = '---\ndescription: Describe the prompt.\n---\n\nWrite the prompt here. Use $1 and $@ for arguments.\n';

const bytesOf = (content: string): number => new TextEncoder().encode(content).length;
const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

interface SkillDetailProps {
  target: SkillDetailTarget;
  directory: string | null;
  skillEntry: ManagedSkillView | null;
  promptEntry: ManagedPromptView | null;
  updateItem: SkillUpdateCheckItem | undefined;
  updating: boolean;
  error: string | null;
  updateError: string | null;
  onBack: () => void;
  onReadSkill: (id: string) => Promise<SkillDocument>;
  onReadPrompt: (id: string) => Promise<PromptDocument>;
  onSaveSkill: (input: SkillSaveInput) => Promise<SkillDocument>;
  onSavePrompt: (input: PromptSaveInput) => Promise<PromptDocument>;
  onRemoveSkill: (input: Omit<SkillRemoveInput, 'directory'>) => Promise<void>;
  onRemovePrompt: (input: Omit<PromptRemoveInput, 'directory'>) => Promise<void>;
  onSetSkillEnabled: (id: string, scope: 'global' | 'project', enabled: boolean | null) => Promise<void>;
  onUpdateFromSource: (skill: ManagedSkillView) => Promise<boolean>;
}

export const SkillDetail: React.FC<SkillDetailProps> = ({
  target,
  directory,
  skillEntry,
  promptEntry,
  updateItem,
  updating,
  error,
  updateError,
  onBack,
  onReadSkill,
  onReadPrompt,
  onSaveSkill,
  onSavePrompt,
  onRemoveSkill,
  onRemovePrompt,
  onSetSkillEnabled,
  onUpdateFromSource,
}) => {
  const { t } = useI18n();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const isCreate = target.mode === 'create';
  const isPreview = target.mode === 'preview';
  const isSkill = target.kind === 'skill';
  const defaultTemplate = isSkill ? skillTemplate : promptTemplate;

  const [loading, setLoading] = React.useState(!isCreate);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [document, setDocument] = React.useState<SkillDocument | PromptDocument | null>(null);
  const [initialContent, setInitialContent] = React.useState(isCreate ? defaultTemplate : '');
  const [draftName, setDraftName] = React.useState('');
  const [draftContent, setDraftContent] = React.useState(isCreate ? defaultTemplate : '');
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const loadSeqRef = React.useRef(0);
  const mountedRef = useMountedRef();
  const busy = saving || deleting || updating;

  const loadDocument = React.useCallback(async () => {
    if (target.mode === 'create') return;
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    setLoading(true);
    setLoadError(null);
    try {
      const loaded = target.kind === 'skill'
        ? await onReadSkill(target.skillId)
        : await onReadPrompt(target.promptId);
      if (loadSeqRef.current !== seq) return;
      setDocument(loaded);
      setInitialContent(loaded.content);
      setDraftContent(loaded.content);
    } catch (cause) {
      if (loadSeqRef.current !== seq) return;
      setLoadError(errorMessage(cause));
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  }, [onReadPrompt, onReadSkill, target]);

  const loadKey = target.mode === 'create'
    ? `${target.kind}:create`
    : target.kind === 'skill'
      ? `skill:${target.skillId}`
      : `prompt:${target.promptId}`;
  useKeyedEffect(loadKey, () => {
    void loadDocument();
    return () => {
      loadSeqRef.current += 1;
    };
  });

  const dirty = !isPreview && !loading && (
    (isCreate && draftName.length > 0)
    || draftContent !== initialContent
  );

  const { requestLeave, unsavedDialog } = useCapabilityDetailLeave({ dirty, onLeave: onBack });

  const nameValid = !isCreate || /^[a-z0-9][a-z0-9_-]{0,63}$/.test(draftName);
  const bytes = bytesOf(draftContent);

  const save = async (): Promise<void> => {
    if (saving || isPreview || !nameValid) return;
    setSaving(true);
    setActionError(null);
    try {
      if (target.kind === 'skill') {
        if (target.mode === 'create') {
          await onSaveSkill({
            mode: 'create',
            scope: target.scope,
            directory: directory ?? undefined,
            name: draftName,
            content: draftContent,
          });
        } else if (document) {
          await onSaveSkill({
            mode: 'edit',
            id: document.id,
            directory: directory ?? undefined,
            content: draftContent,
            expectedMtimeMs: document.metadata.mtimeMs,
          });
        }
      } else if (target.mode === 'create') {
        await onSavePrompt({
          mode: 'create',
          scope: target.scope,
          directory: directory ?? undefined,
          name: draftName,
          content: draftContent,
        });
      } else if (document) {
        await onSavePrompt({
          mode: 'edit',
          id: document.id,
          directory: directory ?? undefined,
          content: draftContent,
          expectedMtimeMs: document.metadata.mtimeMs,
        });
      }
      if (mountedRef.current) onBack();
    } catch (cause) {
      if (mountedRef.current) setActionError(errorMessage(cause));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const remove = async (): Promise<void> => {
    const entry = isSkill ? skillEntry : promptEntry;
    if (!entry) return;
    const confirmed = await confirm({
      title: isSkill
        ? t('settings.skills.workbench.delete.title', { name: entry.name })
        : t('settings.prompts.workbench.delete.title', { name: entry.name }),
      message: isSkill
        ? t('settings.skills.workbench.delete.message')
        : t('settings.prompts.workbench.delete.message'),
      action: t('settings.mcp.workbench.actions.delete'),
      destructive: true,
    });
    if (!confirmed) return;
    setDeleting(true);
    setActionError(null);
    try {
      if (isSkill) {
        const latest = await onReadSkill(entry.id);
        await onRemoveSkill({ id: entry.id, expectedMtimeMs: latest.metadata.mtimeMs });
      } else {
        const latest = await onReadPrompt(entry.id);
        await onRemovePrompt({ id: entry.id, expectedMtimeMs: latest.metadata.mtimeMs });
      }
      if (mountedRef.current) onBack();
    } catch (cause) {
      if (mountedRef.current) setActionError(errorMessage(cause));
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  const handleUpdateFromSource = async (): Promise<void> => {
    if (!skillEntry) return;
    if (dirty) {
      const discard = await confirm({
        title: t('settings.capability.unsaved.title'),
        message: t('settings.capability.unsaved.message'),
        action: t('settings.capability.unsaved.discard'),
        destructive: true,
      });
      if (!discard) return;
    }
    const updated = await onUpdateFromSource(skillEntry);
    if (updated && mountedRef.current) {
      await loadDocument();
    }
  };

  const entryName = isSkill ? skillEntry?.name : promptEntry?.name;
  const entryPath = isSkill ? skillEntry?.path : promptEntry?.path;
  const backLabel = isSkill
    ? t('settings.skills.workbench.tab.skills')
    : t('settings.skills.workbench.tab.prompts');
  const title = isCreate
    ? (isSkill ? t('settings.skills.workbench.editor.createTitle') : t('settings.prompts.workbench.editor.createTitle'))
    : t('settings.skills.workbench.editor.editTitle', { name: entryName ?? '' });

  const skillStatus = isSkill && skillEntry ? skillStatusOf(skillEntry, t) : null;
  const updateAvailable = updateItem?.status === 'update-available';
  const globalScope = skillEntry !== null && (skillEntry.scope === 'user' || skillEntry.scope === 'builtin');
  const globallyLocked = globalScope && !skillEntry.globalEnabled;

  const headerActions = (): React.ReactNode => {
    if (!isSkill || !skillEntry || skillEntry.packageSource) return null;
    const projectSwitch = globalScope && !directory ? null : (
      <Switch
        size="sm"
        checked={skillEntry.enabled}
        disabled={globallyLocked || busy}
        aria-label={t('settings.skills.workbench.switch.project', { name: skillEntry.name })}
        onCheckedChange={(checked: boolean) => { void onSetSkillEnabled(skillEntry.id, 'project', checked).catch(() => {}); }}
      />
    );
    return (
      <>
        {globalScope && directory && skillEntry.projectOverride !== null ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => { void onSetSkillEnabled(skillEntry.id, 'project', null).catch(() => {}); }}
          >
            {t('settings.skills.workbench.inherit')}
          </Button>
        ) : null}
        {directory && globallyLocked ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => openGlobalCapabilitySettings('skills.installed')}
          >
            {t('settings.capability.globalSettings')}
          </Button>
        ) : null}
        {globalScope && !directory ? (
          <span className="inline-flex h-7 items-center gap-1.5 typography-micro text-muted-foreground">
            {t('settings.skills.workbench.global')}
            <Switch
              size="sm"
              checked={skillEntry.globalEnabled}
              disabled={busy}
              aria-label={t('settings.skills.workbench.switch.global', { name: skillEntry.name })}
              onCheckedChange={(checked: boolean) => { void onSetSkillEnabled(skillEntry.id, 'global', checked).catch(() => {}); }}
            />
          </span>
        ) : null}
        {globalScope && directory ? (
          <span className="inline-flex h-7 items-center gap-1.5 typography-micro text-muted-foreground">
            {t('settings.skills.workbench.project')}
            {projectSwitch}
          </span>
        ) : projectSwitch}
      </>
    );
  };

  return (
    <div>
      <CapabilityDetailBackButton label={backLabel} disabled={busy} onBack={requestLeave} />
      <CapabilityDetailHeader
        icon={isSkill && skillEntry ? skillAnchorIcon(skillEntry) : 'file-text'}
        title={title}
        badges={(
          <>
            {skillStatus ? <SettingsCardPill tone={skillStatus.tone}>{skillStatus.label}</SettingsCardPill> : null}
            {updateAvailable ? (
              <SettingsCardPill tone="info">{t('settings.skills.updates.available')}</SettingsCardPill>
            ) : null}
            {skillEntry?.disableModelInvocation ? (
              <SettingsCardChip>{t('settings.skills.workbench.manualOnly')}</SettingsCardChip>
            ) : null}
            {(skillEntry?.readOnly || promptEntry?.readOnly) ? (
              <SettingsCardChip>
                {isSkill ? t('settings.skills.workbench.status.readOnly') : t('settings.prompts.workbench.readOnly')}
              </SettingsCardChip>
            ) : null}
            {(skillEntry?.packageSource ?? promptEntry?.packageSource) ? (
              <SettingsCardChip>{skillEntry?.packageSource ?? promptEntry?.packageSource}</SettingsCardChip>
            ) : null}
          </>
        )}
        description={(
          <div className="space-y-1">
            {entryPath ? (
              <p dir="ltr" className="break-all font-mono typography-micro">{entryPath}</p>
            ) : null}
            {!isPreview ? <p>{t('settings.skills.workbench.editor.description')}</p> : null}
          </div>
        )}
        actions={headerActions()}
      />

      {error ? (
        <p role="alert" className="mt-3 typography-meta break-all text-[var(--status-error)]">{error}</p>
      ) : null}
      {updateError ? (
        <p role="alert" className="mt-3 typography-meta break-all text-[var(--status-error)]">{updateError}</p>
      ) : null}

      {isSkill && skillEntry?.origin !== undefined ? (
        <SettingsSection title={t('settings.plugins.detail.source')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 typography-micro text-muted-foreground">
              <Icon name="github" className="size-3.5 shrink-0" />
              <span dir="ltr" className="text-foreground">{skillEntry.origin.repository}</span>
              <span dir="ltr" className="font-mono">@{skillEntry.origin.ref}</span>
              <span dir="ltr" className="font-mono tabular-nums">
                {updateAvailable && updateItem?.latestCommit !== undefined
                  ? `${shortCommit(skillEntry.origin.commit)} -> ${shortCommit(updateItem.latestCommit)}`
                  : shortCommit(skillEntry.origin.commit)}
              </span>
              <span dir="ltr" className="break-all font-mono opacity-75">{skillEntry.origin.repoPath}</span>
            </div>
            {updateAvailable ? (
              <Button
                size="sm"
                variant="outline"
                disabled={updating}
                onClick={() => void handleUpdateFromSource()}
              >
                {updating ? <Spinner className="size-3.5" aria-hidden /> : t('settings.skills.updates.update')}
              </Button>
            ) : null}
          </div>
          {updateItem?.status === 'error' && updateItem.error !== undefined ? (
            <p className="mt-2 typography-meta text-[var(--status-error)]">{updateItem.error}</p>
          ) : null}
        </SettingsSection>
      ) : null}

      <div className="mt-6 space-y-4">
        {loading ? (
          <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p>
        ) : loadError ? (
          <div role="alert" className="space-y-2">
            <p className="typography-meta text-[var(--status-error)]">{loadError}</p>
            <Button size="sm" variant="outline" onClick={() => void loadDocument()}>
              {t('settings.plugins.builtin.retry')}
            </Button>
          </div>
        ) : (
          <>
            {isCreate ? (
              <SettingsStackedField
                label={t('settings.skills.workbench.editor.name')}
                description={t('settings.skills.workbench.editor.nameHint')}
                descriptionPlacement="after"
              >
                <Input
                  dir="ltr"
                  value={draftName}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDraftName(event.target.value)}
                  placeholder={t('settings.skills.workbench.editor.namePlaceholder')}
                  aria-label={t('settings.skills.workbench.editor.name')}
                />
              </SettingsStackedField>
            ) : null}
            <SettingsStackedField
              label={isSkill ? 'SKILL.md' : t('settings.prompts.workbench.editor.content')}
              description={t('settings.skills.workbench.editor.bytes', { bytes })}
              descriptionPlacement="after"
              controlClassName="w-full max-w-none"
            >
              <Textarea
                dir="ltr"
                rows={16}
                outerClassName="min-h-72"
                className="w-full font-mono typography-meta bg-transparent"
                value={draftContent}
                readOnly={isPreview}
                aria-label={isSkill ? 'SKILL.md' : t('settings.prompts.workbench.editor.content')}
                onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setDraftContent(event.target.value)}
              />
            </SettingsStackedField>
          </>
        )}
        {actionError ? <p role="alert" className="typography-meta text-[var(--status-error)]">{actionError}</p> : null}
      </div>

      {!isPreview && !loading && !loadError ? (
        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={requestLeave}>{t('settings.mcp.workbench.editor.cancel')}</Button>
          <Button size="sm" onClick={() => void save()} disabled={busy || !nameValid}>
            {saving ? t('settings.mcp.workbench.editor.saving') : t('settings.mcp.workbench.editor.save')}
          </Button>
        </div>
      ) : null}

      {target.mode === 'edit' && (skillEntry !== null || promptEntry !== null) ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-edge-muted pt-4">
          <p className={`${SETTINGS_HELPER_CLASS} max-w-[46ch]`}>
            {isSkill ? t('settings.skills.workbench.delete.message') : t('settings.prompts.workbench.delete.message')}
          </p>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()}>
            {t('settings.mcp.workbench.actions.delete')}
          </Button>
        </div>
      ) : null}

      {confirmDialog}
      {unsavedDialog}
    </div>
  );
};
