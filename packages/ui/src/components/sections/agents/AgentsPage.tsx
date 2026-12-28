import React from 'react';
import type { AgentDefinition } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { useCapabilityDetailReset, useRuntimeKey } from '@/hooks/useCapabilityDetail';
import {
  CapabilityEmptyState,
  CapabilityGroupHeader,
  CapabilityRefreshButton,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { SettingsCardChip } from '@/components/sections/shared/SettingsCards';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { AgentDetail } from './AgentDetail';
import { agentEditorTargetOf, type AgentDefinitionFileScope, type AgentEditorTarget } from './agentSaveInput';
import { useAgentDefinitions } from '@/hooks/useAgentDefinitions';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { isBrowserClientRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';

type ScopeFilter = 'all' | 'builtin' | 'user' | 'project';
type RoleScope = AgentDefinition['scope'];

interface RoleCard {
  role: AgentDefinition;
  override: (AgentDefinition & { scope: AgentDefinitionFileScope }) | null;
}

interface AgentDetailSelection {
  directory: string | null;
  runtimeKey: string;
  target: AgentEditorTarget;
}

const GROUP_ORDER: readonly RoleScope[] = ['builtin', 'user', 'project'];

const GROUP_LABEL_KEYS = {
  builtin: 'settings.agents.group.builtin',
  user: 'settings.agents.group.user',
  project: 'settings.agents.group.project',
} as const;

const SCOPE_LABEL_KEYS = {
  builtin: 'settings.capability.filter.builtin',
  user: 'settings.capability.filter.user',
  project: 'settings.capability.filter.project',
} as const;

const OVERRIDE_LABEL_KEYS = {
  user: 'settings.agents.status.overriddenByUser',
  project: 'settings.agents.status.overriddenByProject',
} as const;

interface AgentsWorkbenchProps {
  directory: string | null;
  scope: AgentDefinitionFileScope;
}

const cardsOf = (roles: readonly AgentDefinition[], scope: AgentDefinitionFileScope): RoleCard[] => {
  const files = roles.filter((role): role is AgentDefinition & { scope: AgentDefinitionFileScope } => (
    role.file !== null && role.scope === scope
  ));
  const overridesBuiltin = (role: AgentDefinition): boolean => roles.some((entry) => entry.scope === 'builtin' && entry.name === role.name);
  const builtin: RoleCard[] = roles
    .filter((role) => role.scope === 'builtin')
    .map((role) => ({ role, override: files.find((file) => file.name === role.name) ?? null }))
    .filter((card) => card.override !== null || scope === 'user');
  const own: RoleCard[] = files.filter((role) => !overridesBuiltin(role)).map((role) => ({ role, override: null }));
  return [...builtin, ...own];
};

const cardScope = (card: RoleCard): RoleScope => card.role.scope;

export const AgentsWorkbench: React.FC<AgentsWorkbenchProps> = ({ directory, scope }) => {
  const { t } = useI18n();
  const controller = useAgentDefinitions(directory);
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [search, setSearch] = React.useState('');
  const [selection, setSelection] = React.useState<AgentDetailSelection | null>(null);
  const runtimeKey = useRuntimeKey();
  const activeTarget = selection !== null
    && selection.directory === directory
    && selection.runtimeKey === runtimeKey
    ? selection.target
    : null;
  const runtime = useRuntimeAPIs();
  const revealPath = runtime.files.revealPath?.bind(runtime.files);
  const canReveal = revealPath !== undefined && !isBrowserClientRuntime(runtime.runtime.platform);

  const revealFile = (target: string): void => {
    if (!revealPath) return;
    void revealPath(target).catch(() => {
      toast.error(t('sidebarFilesTree.toast.revealFailed'));
    });
  };

  const openTarget = (target: AgentEditorTarget): void => {
    setSelection({ directory, runtimeKey, target });
  };

  const backToList = (): void => {
    setSelection(null);
  };

  useCapabilityDetailReset(backToList, `${directory ?? ''}\0${runtimeKey}`);

  const snapshot = controller.snapshot;
  const roles = snapshot?.definitions ?? [];
  const problems = (snapshot?.diagnostics ?? []).filter((problem) => scope === 'user' || problem.source.startsWith('project:'));
  const projectTrusted = snapshot?.projectTrusted === true;
  const failedEmpty = controller.error !== null && roles.length === 0;
  const cards = React.useMemo(() => cardsOf(roles, scope), [roles, scope]);
  const counts = {
    all: cards.length,
    builtin: cards.filter((card) => cardScope(card) === 'builtin').length,
    user: cards.filter((card) => cardScope(card) === 'user').length,
    project: cards.filter((card) => cardScope(card) === 'project').length,
  };
  const ownScopeFilters: CapabilityFilterOption<ScopeFilter>[] = scope === 'project'
    ? [{ value: 'project', label: t('settings.capability.filter.project'), count: counts.project }]
    : [{ value: 'user', label: t('settings.capability.filter.user'), count: counts.user }];
  const filterOptions: CapabilityFilterOption<ScopeFilter>[] = scope === 'project' && counts.builtin === 0
    ? []
    : [
        { value: 'all', label: t('settings.capability.filter.all'), count: counts.all },
        { value: 'builtin', label: t('settings.capability.filter.builtin'), count: counts.builtin },
        ...ownScopeFilters,
      ];
  const visible = cards.filter((card) => (
    (scopeFilter === 'all' || cardScope(card) === scopeFilter)
    && matchesCapabilityQuery(search, card.role.name, (card.override ?? card.role).description, (card.override ?? card.role).file)
  ));
  const showTrustNotice = scope === 'project' && directory !== null && snapshot !== null && !projectTrusted;

  if (activeTarget !== null) {
    const detailKey = activeTarget.kind === 'create' ? 'create' : activeTarget.definition.source;
    return (
      <AgentDetail
        key={detailKey}
        target={activeTarget}
        snapshot={snapshot}
        saving={controller.saving}
        onRevealFile={canReveal ? revealFile : null}
        onBack={backToList}
        onSave={controller.save}
        onRemove={controller.remove}
      />
    );
  }

  const renderCard = ({ role, override }: RoleCard) => {
    const shown = override ?? role;
    const toolCount = shown.tools?.length ?? 0;
    const subtitle = shown.description || shown.file;
    const subtitleIsFile = !shown.description && shown.file !== null;
    return (
      <button
        key={role.source}
        type="button"
        className="tr-tile tr-tile-hover group flex w-full cursor-pointer items-center gap-3 rounded-lg px-3.5 py-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
        onClick={() => openTarget(agentEditorTargetOf(shown, scope, directory))}
      >
        <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
          <Icon name="robot-2" className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span dir="ltr" title={shown.name} className="min-w-0 truncate typography-ui-label font-medium text-foreground">{shown.name}</span>
            <SettingsCardChip>{t(SCOPE_LABEL_KEYS[role.scope])}</SettingsCardChip>
            {override ? <SettingsCardChip>{t(OVERRIDE_LABEL_KEYS[override.scope])}</SettingsCardChip> : null}
          </span>
          {subtitle ? (
            <span
              dir={subtitleIsFile ? 'ltr' : undefined}
              title={subtitle}
              className={`mt-0.5 block truncate typography-micro text-muted-foreground${subtitleIsFile ? ' font-mono' : ''}`}
            >
              {subtitle}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-0.5 typography-micro tabular-nums text-muted-foreground group-hover:text-foreground">
          {toolCount > 0 ? t('settings.plugins.workbench.extensionTools', { count: toolCount }) : null}
          <Icon name="arrow-right-s" className="size-3.5" />
        </span>
      </button>
    );
  };

  const listBody = () => {
    if (failedEmpty) return null;
    if (controller.loading && snapshot === null) {
      return <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p>;
    }
    if (visible.length === 0) {
      return (
        <CapabilityEmptyState
          icon="robot-2"
          title={search.trim() ? t('settings.agents.noMatches', { query: search.trim() }) : t('settings.agents.empty')}
        />
      );
    }
    return (
      <div className="space-y-6">
        {GROUP_ORDER.map((group) => {
          const entries = visible.filter((card) => cardScope(card) === group);
          if (entries.length === 0) return null;
          return (
            <div key={group} className="space-y-2.5">
              <CapabilityGroupHeader label={t(GROUP_LABEL_KEYS[group])} count={entries.length} />
              <div className="space-y-2">{entries.map(renderCard)}</div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <CapabilityToolbar
        filterValue={scopeFilter}
        filterOptions={filterOptions}
        onFilterChange={setScopeFilter}
        filterAriaLabel={t('settings.capability.filterAria')}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('settings.agents.searchPlaceholder')}
        searchAriaLabel={t('settings.agents.searchPlaceholder')}
        showProjectSelector={false}
        actions={(
          <>
            <CapabilityRefreshButton
              label={t('settings.capability.actions.refresh')}
              loading={controller.loading}
              onClick={() => void controller.refresh()}
            />
            <Button
              size="sm"
              data-settings-item={scope === 'user' ? 'agents.create' : undefined}
              onClick={() => openTarget({ kind: 'create', scope, directory })}
            >
              <Icon name="add" className="size-3.5" />
              {t('settings.agents.create')}
            </Button>
          </>
        )}
      />

      {showTrustNotice && directory ? (
        <div className="mb-5">
          <ProjectTrustNotice
            directory={directory}
            title={t('settings.agents.trust.title')}
            description={t('settings.agents.trust.description')}
            actionLabel={t('settings.capability.trust.action')}
            onManageTrust={() => openProjectTrustSettings(directory)}
          />
        </div>
      ) : null}

      {controller.error ? (
        <p role="alert" className="mb-5 typography-meta text-[var(--status-error)]">{controller.error}</p>
      ) : null}

      {problems.length > 0 ? (
        <SettingsSection title={t('settings.agents.problems.title')}>
          <div className="space-y-2">
            {problems.map((problem) => (
              <div key={`${problem.source}:${problem.reason}`} className="rounded-lg bg-[var(--status-warning)]/10 px-3.5 py-3">
                <p className="typography-ui-label font-medium text-foreground">{problem.name || problem.file}</p>
                <p dir="ltr" className="typography-micro break-all font-mono text-muted-foreground">{problem.file}</p>
                <p className="typography-meta text-muted-foreground">{problem.reason}</p>
              </div>
            ))}
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection settingsItem={scope === 'project' ? 'projects.capability.agents' : 'agents.list'} className={problems.length > 0 ? 'pt-6' : undefined}>
        {listBody()}
      </SettingsSection>
    </>
  );
};

export const AgentsPage: React.FC = () => {
  const { t } = useI18n();
  return (
    <SettingsPageLayout title={t('settings.page.agents.title')} namedBySidebar showSaveStatus={false}>
      <AgentsWorkbench directory={null} scope="user" />
    </SettingsPageLayout>
  );
};
