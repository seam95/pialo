import React from 'react';
import type {
  ManagedPromptView,
  ManagedSkillView,
  SkillUpdateCheckItem,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { useCapabilityDetailReset, useRuntimeKey } from '@/hooks/useCapabilityDetail';
import {
  CapabilityEmptyState,
  CapabilityGroupHeader,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import {
  SettingsCardChip,
  SettingsCardPill,
} from '@/components/sections/shared/SettingsCards';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { SkillDetail, type SkillDetailTarget } from './SkillDetail';
import { SkillImportPanel } from './SkillImportPanel';
import { shortCommit, skillAnchorIcon, skillStatusOf } from './skillMeta';
import { useSkillsSettings } from '@/hooks/useSkillsSettings';
import { useSkillsTab, type SkillsTab } from '@/hooks/useSkillsTab';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

type ScopeFilter = 'all' | 'builtin' | 'user' | 'project';

interface SkillDetailSelection {
  directory: string | null;
  runtimeKey: string;
  tab: SkillsTab;
  target: SkillDetailTarget;
}

const GROUP_ORDER = ['builtin', 'user', 'project', 'alias'] as const;

const GROUP_LABEL_KEYS = {
  builtin: 'settings.skills.workbench.group.builtin',
  user: 'settings.skills.workbench.group.user',
  project: 'settings.skills.workbench.group.project',
  alias: 'settings.skills.workbench.group.alias',
} as const;

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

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
  const [selection, setSelection] = React.useState<SkillDetailSelection | null>(null);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [updateCheck, setUpdateCheck] = React.useState<SkillUpdatesCheckResult | null>(null);
  const [updateCheckDismissed, setUpdateCheckDismissed] = React.useState(false);
  const [updateItems, setUpdateItems] = React.useState<ReadonlyMap<string, SkillUpdateCheckItem>>(new Map());
  const [updatingId, setUpdatingId] = React.useState<string | null>(null);
  const [updateError, setUpdateError] = React.useState<string | null>(null);
  const previousUpdateDirectory = React.useRef(directory);
  const runtimeKey = useRuntimeKey();

  const backToList = (): void => { setSelection(null); };
  useCapabilityDetailReset(backToList, `${directory ?? ''}\0${runtimeKey}\0${tab}`);

  const openDetail = (target: SkillDetailTarget): void => {
    setSelection({ directory, runtimeKey, tab, target });
  };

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

  const updateFromSource = async (skill: ManagedSkillView): Promise<boolean> => {
    if (skill.origin === undefined) return false;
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
        if (!approved) return false;
        const forced = await controller.updateSkill({ id: skill.id, scope, overwriteLocalChanges: true });
        applyUpdateOutcome(forced);
        if (forced.status !== 'local-changes-conflict') {
          await controller.refresh();
          return forced.status === 'updated';
        }
        return false;
      }
      applyUpdateOutcome(outcome);
      if (outcome.status === 'updated') {
        await controller.refresh();
        return true;
      }
      return false;
    } catch (cause) {
      setUpdateError(errorMessage(cause));
      return false;
    } finally {
      setUpdatingId(null);
    }
  };

  const activeTarget = selection !== null
    && selection.directory === directory
    && selection.runtimeKey === runtimeKey
    && selection.tab === tab
    ? selection.target
    : null;

  const selectedSkill = activeTarget?.kind === 'skill' && activeTarget.mode !== 'create'
    ? skills.find((entry) => entry.id === activeTarget.skillId) ?? null
    : null;
  const selectedPrompt = activeTarget?.kind === 'prompt' && activeTarget.mode !== 'create'
    ? prompts.find((entry) => entry.id === activeTarget.promptId) ?? null
    : null;

  const detailReady = activeTarget !== null && (
    activeTarget.mode === 'create'
    || (activeTarget.kind === 'skill' ? selectedSkill !== null : selectedPrompt !== null)
  );

  const tabItems = React.useMemo<Array<SortableTabsStripItem & { id: 'skills' | 'prompts' }>>(() => [
    { id: 'skills', label: t('settings.skills.workbench.tab.skills') },
    { id: 'prompts', label: t('settings.skills.workbench.tab.prompts') },
  ], [t]);

  if (detailReady && activeTarget !== null) {
    const detailKey = activeTarget.mode === 'create'
      ? `${activeTarget.kind}:create`
      : activeTarget.kind === 'skill'
        ? `skill:${activeTarget.skillId}`
        : `prompt:${activeTarget.promptId}`;
    return (
      <>
        <SkillDetail
          key={detailKey}
          target={activeTarget}
          directory={directory}
          skillEntry={selectedSkill}
          promptEntry={selectedPrompt}
          updateItem={selectedSkill ? updateItems.get(selectedSkill.id) : undefined}
          updating={selectedSkill !== null && updatingId === selectedSkill.id}
          error={controller.error}
          updateError={updateError}
          onBack={backToList}
          onReadSkill={controller.readSkill}
          onReadPrompt={controller.readPrompt}
          onSaveSkill={controller.saveSkill}
          onSavePrompt={controller.savePrompt}
          onRemoveSkill={controller.removeSkill}
          onRemovePrompt={controller.removePrompt}
          onSetSkillEnabled={controller.setSkillEnabled}
          onUpdateFromSource={updateFromSource}
        />
        {confirmDialog}
      </>
    );
  }

  const renderSkill = (skill: ManagedSkillView) => {
    const status = skillStatusOf(skill, t);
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
        onCheckedChange={(checked: boolean) => { void controller.setSkillEnabled(skill.id, 'project', checked).catch(() => {}); }}
      />
    );
    const secondaryChips = skill.disableModelInvocation || skill.readOnly || skill.packageSource !== undefined;
    const open = () => openDetail({
      kind: 'skill',
      mode: skill.readOnly ? 'preview' : 'edit',
      skillId: skill.id,
      scope: skill.scope === 'project' || skill.scope === 'alias' ? 'project' : 'user',
    });
    return (
      <div
        key={skill.id}
        className="tr-tile tr-tile-hover group flex items-center gap-3 rounded-lg px-3.5 py-2.5"
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)] rounded-md"
          onClick={open}
        >
          <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
            <Icon name={skillAnchorIcon(skill)} className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span title={skill.name} className="min-w-0 truncate typography-ui-label font-medium text-foreground">{skill.name}</span>
              <SettingsCardPill tone={status.tone}>{status.label}</SettingsCardPill>
              {updateAvailable ? (
                <SettingsCardPill tone="info">{t('settings.skills.updates.available')}</SettingsCardPill>
              ) : null}
            </span>
            {skill.description ? (
              <span title={skill.description} className="block truncate typography-micro text-muted-foreground">{skill.description}</span>
            ) : null}
            {skill.origin !== undefined || secondaryChips ? (
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 typography-micro text-muted-foreground">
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
              </span>
            ) : null}
          </span>
          <span className="flex shrink-0 items-center text-muted-foreground group-hover:text-foreground">
            <Icon name="arrow-right-s" className="size-3.5" />
          </span>
        </button>
        {!skill.packageSource ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {globalScope && !directory ? (
              <span className="inline-flex h-7 items-center gap-1.5 typography-micro text-muted-foreground">
                {t('settings.skills.workbench.global')}
                <Switch
                  size="sm"
                  checked={skill.globalEnabled}
                  disabled={updating}
                  aria-label={t('settings.skills.workbench.switch.global', { name: skill.name })}
                  onCheckedChange={(checked: boolean) => { void controller.setSkillEnabled(skill.id, 'global', checked).catch(() => {}); }}
                />
              </span>
            ) : null}
            {globalScope && directory ? (
              <span className="inline-flex h-7 items-center gap-1.5 typography-micro text-muted-foreground">
                {t('settings.skills.workbench.project')}
                {projectSwitch}
              </span>
            ) : projectSwitch}
          </div>
        ) : null}
      </div>
    );
  };

  const renderPrompt = (prompt: ManagedPromptView) => {
    const open = () => openDetail({
      kind: 'prompt',
      mode: prompt.readOnly ? 'preview' : 'edit',
      promptId: prompt.id,
      scope: prompt.scope,
    });
    return (
      <button
        key={prompt.id}
        type="button"
        className="tr-tile tr-tile-hover group flex w-full cursor-pointer items-center gap-3 rounded-lg px-3.5 py-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
        onClick={open}
      >
        <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
          <Icon name="file-text" className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span title={prompt.name} className="min-w-0 truncate typography-ui-label font-medium text-foreground">{prompt.name}</span>
            {prompt.readOnly ? (
              <SettingsCardChip>{t('settings.prompts.workbench.readOnly')}</SettingsCardChip>
            ) : null}
            {prompt.packageSource ? (
              <SettingsCardChip>{prompt.packageSource}</SettingsCardChip>
            ) : null}
          </span>
          {prompt.description ? (
            <span title={prompt.description} className="mt-0.5 block truncate typography-micro text-muted-foreground">{prompt.description}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center text-muted-foreground group-hover:text-foreground">
          <Icon name="arrow-right-s" className="size-3.5" />
        </span>
      </button>
    );
  };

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
              onClick={() => openDetail(tab === 'skills'
                ? { kind: 'skill', mode: 'create', scope: directory ? 'project' : 'user' }
                : { kind: 'prompt', mode: 'create', scope: directory ? 'project' : 'user' })}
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
