import React from 'react';
import type {
  ManagedPromptView,
  ManagedSkillView,
  SkillDocument,
  PromptDocument,
  SkillUpdateCheckItem,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  CapabilityEmptyState,
  CapabilityGroupHeader,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { openGlobalCapabilitySettings, openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import {
  SettingsCardChip,
  SettingsCardPill,
} from '@/components/sections/shared/SettingsCards';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { SkillImportPanel } from './SkillImportPanel';
import { useSkillsSettings } from '@/hooks/useSkillsSettings';
import { useSkillsTab, type SkillsTab } from '@/hooks/useSkillsTab';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

type ScopeFilter = 'all' | 'builtin' | 'user' | 'project';
type EditorMode = 'create' | 'edit' | 'preview';
type EditorState =
  | { kind: 'skill'; mode: EditorMode; entry: ManagedSkillView | null; document: SkillDocument | null; scope: 'user' | 'project' }
  | { kind: 'prompt'; mode: EditorMode; entry: ManagedPromptView | null; document: PromptDocument | null; scope: 'user' | 'project' };

const GROUP_ORDER = ['builtin', 'user', 'project', 'alias'] as const;

const GROUP_LABEL_KEYS = {
  builtin: 'settings.skills.workbench.group.builtin',
  user: 'settings.skills.workbench.group.user',
  project: 'settings.skills.workbench.group.project',
  alias: 'settings.skills.workbench.group.alias',
} as const;

const skillTemplate = '---\nname: my-skill\ndescription: Describe when this skill applies.\n---\n\nWrite the instructions here.\n';
const promptTemplate = '---\ndescription: Describe the prompt.\n---\n\nWrite the prompt here. Use $1 and $@ for arguments.\n';

const bytesOf = (content: string): number => new TextEncoder().encode(content).length;

const shortCommit = (commit: string): string => commit.slice(0, 7);

const skillAnchorIcon = (skill: ManagedSkillView): 'github' | 'sparkling' | 'book-open' | 'file-text' => {
  if (skill.origin !== undefined) return 'github';
  if (skill.scope === 'builtin') return 'sparkling';
  if (skill.packageSource !== undefined) return 'book-open';
  return 'file-text';
};

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

interface DocumentDialogProps {
  open: boolean;
  title: string;
  mode: EditorMode;
  kind: 'skill' | 'prompt';
  name: string;
  path?: string | null;
  onNameChange: (name: string) => void;
  content: string;
  onContentChange: (content: string) => void;
  saving: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: () => void;
  onDelete?: () => void;
}

const DocumentDialog: React.FC<DocumentDialogProps> = ({
  open,
  title,
  mode,
  kind,
  name,
  path,
  onNameChange,
  content,
  onContentChange,
  saving,
  error,
  onOpenChange,
  onSave,
  onDelete,
}) => {
  const { t } = useI18n();
  const bytes = bytesOf(content);
  const nameValid = mode !== 'create' || /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {path ? (
            <p dir="ltr" className="break-all font-mono typography-micro text-muted-foreground">{path}</p>
          ) : null}
          <DialogDescription>{t('settings.skills.workbench.editor.description')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {mode === 'create' ? (
            <SettingsStackedField
              label={t('settings.skills.workbench.editor.name')}
              description={t('settings.skills.workbench.editor.nameHint')}
              descriptionPlacement="after"
            >
              <Input
                value={name}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) => onNameChange(event.target.value)}
                placeholder={t('settings.skills.workbench.editor.namePlaceholder')}
                aria-label={t('settings.skills.workbench.editor.name')}
              />
            </SettingsStackedField>
          ) : null}
          <SettingsStackedField
            label={kind === 'skill' ? 'SKILL.md' : t('settings.prompts.workbench.editor.content')}
            description={t('settings.skills.workbench.editor.bytes', { bytes })}
            descriptionPlacement="after"
            controlClassName="w-full max-w-none"
          >
            <Textarea
              dir="ltr"
              rows={12}
              outerClassName="min-h-64"
              className="w-full font-mono typography-meta bg-transparent"
              value={content}
              readOnly={mode === 'preview'}
              aria-label={kind === 'skill' ? 'SKILL.md' : t('settings.prompts.workbench.editor.content')}
              onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => onContentChange(event.target.value)}
            />
          </SettingsStackedField>
          {error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{error}</p> : null}
        </div>
        <DialogFooter>
          {mode === 'edit' && onDelete ? (
            <Button variant="ghost" onClick={onDelete}>{t('settings.mcp.workbench.actions.delete')}</Button>
          ) : null}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('settings.mcp.workbench.editor.cancel')}</Button>
          {mode !== 'preview' ? (
            <Button onClick={onSave} disabled={saving || !nameValid}>
              {saving ? t('settings.mcp.workbench.editor.saving') : t('settings.mcp.workbench.editor.save')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export interface SkillsWorkbenchProps {
  directory: string | null;
  tab: SkillsTab;
  onTabChange: (tab: SkillsTab) => void;
  showTabStrip?: boolean;
}

export const SkillsWorkbench: React.FC<SkillsWorkbenchProps> = ({
  directory,
  tab,
  onTabChange: setTab,
  showTabStrip = true,
}) => {
  const { t } = useI18n();
  const controller = useSkillsSettings(directory);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [search, setSearch] = React.useState('');
  const [editor, setEditor] = React.useState<EditorState | null>(null);
  const [draftName, setDraftName] = React.useState('');
  const [draftContent, setDraftContent] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [editorError, setEditorError] = React.useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [updateCheck, setUpdateCheck] = React.useState<SkillUpdatesCheckResult | null>(null);
  const [updateCheckDismissed, setUpdateCheckDismissed] = React.useState(false);
  const [updateItems, setUpdateItems] = React.useState<ReadonlyMap<string, SkillUpdateCheckItem>>(new Map());
  const [updatingId, setUpdatingId] = React.useState<string | null>(null);
  const [updateError, setUpdateError] = React.useState<string | null>(null);
  const previousUpdateDirectory = React.useRef(directory);

  const skills = controller.skills;
  const prompts = controller.prompts;
  const counts = {
    all: skills.length,
    builtin: skills.filter((skill) => skill.scope === 'builtin').length,
    user: skills.filter((skill) => skill.scope === 'user').length,
    project: skills.filter((skill) => skill.scope === 'project' || skill.scope === 'alias').length,
  };
  const filterOptions: CapabilityFilterOption<ScopeFilter>[] = [
    { value: 'all', label: t('settings.capability.filter.all'), count: counts.all },
    { value: 'builtin', label: t('settings.capability.filter.builtin'), count: counts.builtin },
    { value: 'user', label: t('settings.capability.filter.user'), count: counts.user },
    ...(directory !== null
      ? [{ value: 'project' as const, label: t('settings.capability.filter.project'), count: counts.project }]
      : []),
  ];
  const visibleScopes: readonly string[] = scopeFilter === 'project'
    ? ['project', 'alias']
    : scopeFilter === 'all' ? GROUP_ORDER : [scopeFilter];
  const filtered = skills.filter((skill) => (
    visibleScopes.includes(skill.scope)
    && matchesCapabilityQuery(search, skill.name, skill.description, skill.path, skill.scope, skill.packageSource)
  ));
  const promptCounts = {
    all: prompts.length,
    builtin: 0,
    user: prompts.filter((prompt) => prompt.scope === 'user').length,
    project: prompts.filter((prompt) => prompt.scope === 'project').length,
  };
  const promptFilterOptions: CapabilityFilterOption<ScopeFilter>[] = [
    { value: 'all', label: t('settings.capability.filter.all'), count: promptCounts.all },
    { value: 'user', label: t('settings.capability.filter.user'), count: promptCounts.user },
    { value: 'project', label: t('settings.capability.filter.project'), count: promptCounts.project },
  ];
  const visiblePrompts = prompts.filter((prompt) => (
    (scopeFilter === 'all' || scopeFilter === 'builtin' || prompt.scope === scopeFilter)
    && matchesCapabilityQuery(search, prompt.name, prompt.description, prompt.path, prompt.scope)
  ));
  const piResourcesUntrusted = controller.trust != null && controller.trust.piResourceTrust !== 'granted';
  const hasTrustNotice = controller.trust != null
    && (piResourcesUntrusted || controller.trust.pendingAliasSkills.length > 0);

  const statusOf = (skill: ManagedSkillView) => {
    const sharedSkill = skill.scope === 'user' || skill.scope === 'builtin';
    if (sharedSkill && !skill.globalEnabled) {
      return { label: t('settings.capability.globalDisabled'), tone: 'warning' as const };
    }
    if (!skill.admitted) return { label: t('settings.skills.workbench.status.untrusted'), tone: 'warning' as const };
    if (!skill.enabled) return { label: t('settings.skills.workbench.status.disabled'), tone: 'neutral' as const };
    if (skill.shadowed) return { label: t('settings.skills.workbench.status.shadowed'), tone: 'neutral' as const };
    return { label: t('settings.skills.workbench.status.effective'), tone: 'success' as const };
  };

  const openSkillEditor = async (entry: ManagedSkillView | null, mode: EditorMode): Promise<void> => {
    setEditorError(null);
    if (entry === null) {
      setDraftName('');
      setDraftContent(skillTemplate);
      setEditor({ kind: 'skill', mode: 'create', entry: null, document: null, scope: directory ? 'project' : 'user' });
      return;
    }
    try {
      const document = await controller.readSkill(entry.id);
      setDraftName(entry.name);
      setDraftContent(document.content);
      setEditor({ kind: 'skill', mode, entry, document, scope: entry.scope === 'project' || entry.scope === 'alias' ? 'project' : 'user' });
    } catch (cause) {
      setEditorError(errorMessage(cause));
    }
  };

  const openPromptEditor = async (entry: ManagedPromptView | null, mode: EditorMode): Promise<void> => {
    setEditorError(null);
    if (entry === null) {
      setDraftName('');
      setDraftContent(promptTemplate);
      setEditor({ kind: 'prompt', mode: 'create', entry: null, document: null, scope: directory ? 'project' : 'user' });
      return;
    }
    try {
      const document = await controller.readPrompt(entry.id);
      setDraftName(entry.name);
      setDraftContent(document.content);
      setEditor({ kind: 'prompt', mode, entry, document, scope: entry.scope });
    } catch (cause) {
      setEditorError(errorMessage(cause));
    }
  };

  const saveEditor = async (): Promise<void> => {
    if (!editor) return;
    setSaving(true);
    setEditorError(null);
    try {
      if (editor.kind === 'skill') {
        if (editor.mode === 'create') {
          await controller.saveSkill({ mode: 'create', scope: editor.scope, directory: directory ?? undefined, name: draftName, content: draftContent });
        } else if (editor.document) {
          await controller.saveSkill({ mode: 'edit', id: editor.document.id, directory: directory ?? undefined, content: draftContent, expectedMtimeMs: editor.document.metadata.mtimeMs });
        }
      } else if (editor.mode === 'create') {
        await controller.savePrompt({ mode: 'create', scope: editor.scope, directory: directory ?? undefined, name: draftName, content: draftContent });
      } else if (editor.document) {
        await controller.savePrompt({ mode: 'edit', id: editor.document.id, directory: directory ?? undefined, content: draftContent, expectedMtimeMs: editor.document.metadata.mtimeMs });
      }
      setEditor(null);
    } catch (cause) {
      setEditorError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const removeEntry = async (): Promise<void> => {
    if (!editor?.entry) return;
    const skillName = editor.entry.name;
    setEditor(null);
    const removed = await confirm({
      title: editor.kind === 'skill'
        ? t('settings.skills.workbench.delete.title', { name: skillName })
        : t('settings.prompts.workbench.delete.title', { name: skillName }),
      message: editor.kind === 'skill'
        ? t('settings.skills.workbench.delete.message')
        : t('settings.prompts.workbench.delete.message'),
      action: t('settings.mcp.workbench.actions.delete'),
      destructive: true,
    });
    if (!removed) return;
    try {
      if (editor.kind === 'skill') {
        const document = await controller.readSkill(editor.entry.id);
        await controller.removeSkill({ id: editor.entry.id, expectedMtimeMs: document.metadata.mtimeMs });
      } else {
        const document = await controller.readPrompt(editor.entry.id);
        await controller.removePrompt({ id: editor.entry.id, expectedMtimeMs: document.metadata.mtimeMs });
      }
    } catch (cause) {
      setEditorError(errorMessage(cause));
    }
  };

  React.useEffect(() => {
    if (previousUpdateDirectory.current === directory) return;
    previousUpdateDirectory.current = directory;
    setUpdateCheck(null);
    setUpdateCheckDismissed(false);
    setUpdateItems(new Map());
    setUpdateError(null);
    setUpdatingId(null);
  }, [directory]);

  const hasTrackedSkills = skills.some((skill) => skill.origin !== undefined);

  const checkForUpdates = async (): Promise<void> => {
    setCheckingUpdates(true);
    setUpdateCheckDismissed(false);
    setUpdateError(null);
    try {
      const result = await controller.checkUpdates();
      setUpdateCheck(result);
      setUpdateItems(new Map(result.items.map((item) => [item.id, item])));
    } catch (cause) {
      setUpdateError(errorMessage(cause));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const applyUpdateOutcome = (outcome: SkillUpdateFromSourceResult): void => {
    setUpdateItems((current) => {
      const next = new Map(current);
      next.delete(outcome.id);
      return next;
    });
    setUpdateCheck((current) => {
      if (current === null) return current;
      return { ...current, items: current.items.filter((item) => item.id !== outcome.id) };
    });
  };

  const updateFromSource = async (skill: ManagedSkillView): Promise<void> => {
    if (skill.origin === undefined) return;
    const scope = skill.scope === 'project' ? 'project' : 'user';
    setUpdatingId(skill.id);
    setUpdateError(null);
    try {
      const outcome = await controller.updateSkill({ id: skill.id, scope });
      if (outcome.status === 'local-changes-conflict') {
        const approved = await confirm({
          title: t('settings.skills.updates.conflict.title', { name: skill.name }),
          message: t('settings.skills.updates.conflict.message'),
          action: t('settings.skills.updates.update'),
          destructive: true,
        });
        if (!approved) return;
        const forced = await controller.updateSkill({ id: skill.id, scope, overwriteLocalChanges: true });
        applyUpdateOutcome(forced);
        if (forced.status !== 'local-changes-conflict') await controller.refresh();
        return;
      }
      applyUpdateOutcome(outcome);
      if (outcome.status === 'updated') await controller.refresh();
    } catch (cause) {
      setUpdateError(errorMessage(cause));
    } finally {
      setUpdatingId(null);
    }
  };

  const renderSkill = (skill: ManagedSkillView) => {
    const status = statusOf(skill);
    const updateItem = updateItems.get(skill.id);
    const updateAvailable = updateItem?.status === 'update-available';
    const updating = updatingId === skill.id;
    const globalScope = skill.scope === 'user' || skill.scope === 'builtin';
    const globallyLocked = globalScope && !skill.globalEnabled;
    const projectSwitch = globalScope && !directory ? null : (
      <Switch
        size="sm"
        checked={skill.enabled}
        disabled={globallyLocked || updating}
        aria-label={t('settings.skills.workbench.switch.project', { name: skill.name })}
        onCheckedChange={(checked: boolean) => void controller.setSkillEnabled(skill.id, 'project', checked)}
      />
    );
    const secondaryChips = skill.disableModelInvocation || skill.readOnly || skill.packageSource !== undefined;
    return (
      <div
        key={skill.id}
        className="tr-tile flex flex-col gap-2.5 rounded-lg px-4 py-3 @sm:flex-row @sm:items-center @sm:gap-3"
      >
        <span className="tr-tile-inset hidden size-8 shrink-0 items-center justify-center rounded-md @sm:flex">
          <Icon name={skillAnchorIcon(skill)} className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span title={skill.name} className="min-w-0 truncate typography-ui-label font-medium text-foreground">{skill.name}</span>
            <SettingsCardPill tone={status.tone}>{status.label}</SettingsCardPill>
            {updateAvailable ? (
              <SettingsCardPill tone="info">{t('settings.skills.updates.available')}</SettingsCardPill>
            ) : null}
          </div>
          {skill.description ? (
            <p title={skill.description} className="typography-meta text-muted-foreground line-clamp-2">{skill.description}</p>
          ) : null}
          {skill.origin !== undefined || secondaryChips ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 typography-micro text-muted-foreground">
              {skill.origin !== undefined ? (
                <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
                  <Icon name="github" className="size-3 shrink-0" />
                  <span dir="ltr" className="min-w-0 truncate">{skill.origin.repository}</span>
                  <span dir="ltr" className="font-mono">@{skill.origin.ref}</span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    {updateAvailable && updateItem?.latestCommit !== undefined
                      ? `${shortCommit(skill.origin.commit)} -> ${shortCommit(updateItem.latestCommit)}`
                      : shortCommit(skill.origin.commit)}
                  </span>
                  <span dir="ltr" className="min-w-0 truncate font-mono opacity-70">{skill.origin.repoPath}</span>
                </span>
              ) : null}
              {updateItem?.status === 'error' && updateItem.error !== undefined ? (
                <span className="text-[var(--status-error)]">{updateItem.error}</span>
              ) : null}
              {skill.disableModelInvocation ? (
                <SettingsCardChip>{t('settings.skills.workbench.manualOnly')}</SettingsCardChip>
              ) : null}
              {skill.readOnly ? (
                <SettingsCardChip>{t('settings.skills.workbench.status.readOnly')}</SettingsCardChip>
              ) : null}
              {skill.packageSource ? <SettingsCardChip>{skill.packageSource}</SettingsCardChip> : null}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {updateAvailable ? (
            <Button
              size="sm"
              variant="outline"
              disabled={updatingId !== null}
              onClick={() => void updateFromSource(skill)}
            >
              {updating ? <Spinner className="size-3.5" aria-hidden /> : t('settings.skills.updates.update')}
            </Button>
          ) : null}
          {!skill.packageSource ? (
            <>
              {globalScope && !directory ? (
                <span className="inline-flex h-7 items-center gap-1.5 typography-micro text-muted-foreground">
                  {t('settings.skills.workbench.global')}
                  <Switch
                    size="sm"
                    checked={skill.globalEnabled}
                    disabled={updating}
                    aria-label={t('settings.skills.workbench.switch.global', { name: skill.name })}
                    onCheckedChange={(checked: boolean) => void controller.setSkillEnabled(skill.id, 'global', checked)}
                  />
                </span>
              ) : null}
              {globalScope && directory ? (
                <span className="inline-flex h-7 items-center gap-1.5 typography-micro text-muted-foreground">
                  {t('settings.skills.workbench.project')}
                  {projectSwitch}
                </span>
              ) : projectSwitch}
              {globalScope && directory && skill.projectOverride !== null ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={updating}
                  onClick={() => void controller.setSkillEnabled(skill.id, 'project', null)}
                >
                  {t('settings.skills.workbench.inherit')}
                </Button>
              ) : null}
              {directory && globallyLocked ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={updating}
                  onClick={() => openGlobalCapabilitySettings('skills.installed')}
                >
                  {t('settings.capability.globalSettings')}
                </Button>
              ) : null}
            </>
          ) : null}
          <Button size="sm" variant="ghost" disabled={updating} onClick={() => void openSkillEditor(skill, skill.readOnly ? 'preview' : 'edit')}>
            {t('settings.mcp.workbench.actions.edit')}
          </Button>
        </div>
      </div>
    );
  };

  const renderPrompt = (prompt: ManagedPromptView) => (
    <div
      key={prompt.id}
      className="tr-tile flex flex-col gap-2 rounded-lg px-3.5 py-2 @sm:flex-row @sm:items-center @sm:gap-3"
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span title={prompt.name} className="min-w-0 truncate typography-ui-label font-medium text-foreground">{prompt.name}</span>
          {prompt.readOnly ? (
            <SettingsCardChip>{t('settings.prompts.workbench.readOnly')}</SettingsCardChip>
          ) : null}
          {prompt.packageSource ? (
            <SettingsCardChip>{prompt.packageSource}</SettingsCardChip>
          ) : null}
        </div>
        {prompt.description ? (
          <p title={prompt.description} className="truncate typography-meta text-muted-foreground">{prompt.description}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant="ghost" onClick={() => void openPromptEditor(prompt, prompt.readOnly ? 'preview' : 'edit')}>
          {t('settings.mcp.workbench.actions.edit')}
        </Button>
      </div>
    </div>
  );

  const tabItems = React.useMemo<Array<SortableTabsStripItem & { id: 'skills' | 'prompts' }>>(() => [
    { id: 'skills', label: t('settings.skills.workbench.tab.skills') },
    { id: 'prompts', label: t('settings.skills.workbench.tab.prompts') },
  ], [t]);

  return (
    <>
      {showTabStrip ? (
        <div className="mb-5">
          <SortableTabsStrip
            items={tabItems}
            activeId={tab}
            onSelect={(id) => {
              if (id === 'skills' || id === 'prompts') setTab(id);
            }}
            layoutMode="fit"
            variant="active-pill"
            intrinsicWidth
            pillSize="form"
            className="h-8 w-fit max-w-[20rem]"
          />
        </div>
      ) : null}

      <CapabilityToolbar
        showProjectSelector={false}
        filterValue={scopeFilter}
        filterOptions={tab === 'skills' ? filterOptions : promptFilterOptions}
        onFilterChange={setScopeFilter}
        filterAriaLabel={t('settings.capability.filterAria')}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={tab === 'skills'
          ? t('settings.skills.workbench.searchPlaceholder')
          : t('settings.prompts.workbench.searchPlaceholder')}
        searchAriaLabel={tab === 'skills'
          ? t('settings.skills.workbench.searchPlaceholder')
          : t('settings.prompts.workbench.searchPlaceholder')}
        actions={(
          <>
            <Button size="sm" variant="ghost" disabled={controller.loading} onClick={() => void controller.refresh()}>
              {t('settings.capability.actions.refresh')}
            </Button>
            {tab === 'skills' && hasTrackedSkills ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={checkingUpdates || updatingId !== null}
                onClick={() => void checkForUpdates()}
              >
                {checkingUpdates ? (
                  <Spinner className="me-1.5 size-3.5" aria-hidden />
                ) : (
                  <Icon name="refresh" className="me-1.5 size-3.5" />
                )}
                {t('settings.skills.updates.check')}
              </Button>
            ) : null}
            {tab === 'skills' ? (
              <SkillImportPanel directory={directory} onImported={() => void controller.refresh()} />
            ) : null}
            <Button
              size="sm"
              data-settings-item={tab === 'skills' ? 'skills.create' : 'prompts.create'}
              onClick={() => void (tab === 'skills' ? openSkillEditor(null, 'create') : openPromptEditor(null, 'create'))}
            >
              <Icon name="add" className="me-1.5 size-3.5" />
              {tab === 'skills' ? t('settings.skills.workbench.create') : t('settings.prompts.workbench.create')}
            </Button>
          </>
        )}
      />

      {hasTrustNotice && directory ? (
        <div className="mb-5">
          <ProjectTrustNotice
            directory={directory}
            title={piResourcesUntrusted ? t('settings.skills.workbench.trust.title') : t('settings.projects.trust.alias.title')}
            description={piResourcesUntrusted ? t('settings.skills.workbench.trust.description') : t('settings.projects.trust.alias.description')}
            actionLabel={t('settings.capability.trust.action')}
            onManageTrust={() => openProjectTrustSettings(directory)}
          />
        </div>
      ) : null}

      {controller.sourcesStatus === 'unreadable' ? (
        <div className="mb-5 flex items-start gap-2 rounded-lg bg-[var(--status-warning)]/10 px-3 py-2 text-[var(--status-warning)]">
          <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <p className="typography-meta break-words">{t('settings.skills.updates.sourcesUnreadable')}</p>
            {controller.sourcesError ? (
              <p className="typography-micro break-words opacity-80">{controller.sourcesError}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {updateError ? (
        <p role="alert" className="mb-5 typography-meta text-[var(--status-error)]">{updateError}</p>
      ) : null}

      {updateCheck !== null && !updateCheckDismissed ? (() => {
        const available = updateCheck.items.filter((item) => item.status === 'update-available').length;
        const failures = new Set(
          updateCheck.items.filter((item) => item.status === 'error').map((item) => item.repository),
        ).size;
        const toneClass = failures > 0
          ? 'bg-[var(--status-warning)]/10 text-[var(--status-warning)]'
          : available > 0
            ? 'bg-[var(--status-info)]/10 text-[var(--status-info)]'
            : 'bg-[var(--status-success)]/10 text-[var(--status-success)]';
        const message = failures > 0
          ? t('settings.skills.updates.partialFailed', { count: failures })
          : available > 0
            ? t('settings.skills.updates.found', { count: available })
            : t('settings.skills.updates.upToDate');
        return (
          <div className={`mb-5 flex items-start gap-2 rounded-lg px-3 py-2 ${toneClass}`}>
            <Icon name={failures > 0 ? 'alert' : available > 0 ? 'refresh' : 'check'} className="mt-0.5 size-3.5 shrink-0" />
            <p className="min-w-0 flex-1 typography-meta break-words">{message}</p>
            <button
              type="button"
              className="shrink-0 rounded-sm p-0.5 hover:bg-[var(--interactive-hover)]"
              aria-label={t('settings.skills.updates.dismiss')}
              onClick={() => setUpdateCheckDismissed(true)}
            >
              <Icon name="close" className="size-3.5" />
            </button>
          </div>
        );
      })() : null}

      {controller.error ? (
        <p role="alert" className="mb-5 typography-meta text-[var(--status-error)]">{controller.error}</p>
      ) : null}

      {tab === 'skills' ? (
        <SettingsSection settingsItem="skills.list">
          {controller.loading && skills.length === 0 ? (
            <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p>
          ) : skills.length === 0 ? (
            <CapabilityEmptyState icon="book-open" title={t('settings.skills.workbench.empty')} />
          ) : filtered.length === 0 ? (
            <CapabilityEmptyState icon="book-open" title={t('settings.skills.workbench.noMatches', { query: search.trim() })} />
          ) : (
            <div className="space-y-6">
              {GROUP_ORDER.map((scope) => {
                const entries = filtered.filter((skill) => skill.scope === scope);
                if (entries.length === 0) return null;
                return (
                  <div key={scope} className="space-y-2.5">
                    <CapabilityGroupHeader
                      label={t(GROUP_LABEL_KEYS[scope])}
                      path={scope === 'user' ? '~/.pi/agent/skills' : scope === 'project' && directory ? `${directory}/.pi/skills` : scope === 'alias' ? '.claude · .github · .gemini' : undefined}
                      count={entries.length}
                    />
                    <div className="space-y-2">{entries.map(renderSkill)}</div>
                  </div>
                );
              })}
            </div>
          )}
        </SettingsSection>
      ) : (
        <SettingsSection settingsItem="prompts.list">
          {controller.loading && prompts.length === 0 ? (
            <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p>
          ) : visiblePrompts.length === 0 ? (
            <CapabilityEmptyState icon="book-open" title={t('settings.prompts.workbench.empty')} />
          ) : (
            <div className="space-y-2">{visiblePrompts.map(renderPrompt)}</div>
          )}
        </SettingsSection>
      )}

      {editor ? (
        <DocumentDialog
          open
          title={editor.mode === 'create'
            ? (editor.kind === 'skill' ? t('settings.skills.workbench.editor.createTitle') : t('settings.prompts.workbench.editor.createTitle'))
            : t('settings.skills.workbench.editor.editTitle', { name: draftName })}
          mode={editor.mode}
          kind={editor.kind}
          name={draftName}
          path={editor.entry?.path ?? null}
          onNameChange={setDraftName}
          content={draftContent}
          onContentChange={setDraftContent}
          saving={saving}
          error={editorError}
          onOpenChange={(open: boolean) => { if (!open) setEditor(null); }}
          onSave={() => void saveEditor()}
          onDelete={editor.mode === 'edit' ? () => void removeEntry() : undefined}
        />
      ) : null}
      {confirmDialog}
    </>
  );
};

export const SkillsPage: React.FC = () => {
  const { t } = useI18n();
  const jumpRequest = useUIStore((state) => state.settingsJumpRequest);
  const [tab, setTab] = useSkillsTab(jumpRequest);
  return (
    <SettingsPageLayout title={t('settings.page.skills.title')} namedBySidebar showSaveStatus={false}>
      <SkillsWorkbench directory={null} tab={tab} onTabChange={setTab} />
    </SettingsPageLayout>
  );
};
