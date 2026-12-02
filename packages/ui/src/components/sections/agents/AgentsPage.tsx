import React from 'react';
import type { AgentDefinition } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import {
  CapabilityEmptyState,
  CapabilityGroupHeader,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { SettingsCardChip } from '@/components/sections/shared/SettingsCards';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { AgentEditorDialog } from './AgentEditorDialog';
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
  const [editor, setEditor] = React.useState<AgentEditorTarget | null>(null);
  const runtime = useRuntimeAPIs();
  const revealPath = runtime.files.revealPath?.bind(runtime.files);
  const canReveal = revealPath !== undefined && !isBrowserClientRuntime(runtime.runtime.platform);

  const revealFile = (target: string): void => {
    if (!revealPath) return;
    void revealPath(target).catch(() => {
      toast.error(t('sidebarFilesTree.toast.revealFailed'));
    });
  };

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
  const filterOptions: CapabilityFilterOption<ScopeFilter>[] = [
    { value: 'all', label: t('settings.capability.filter.all'), count: counts.all },
    { value: 'builtin', label: t('settings.capability.filter.builtin'), count: counts.builtin },
    ...ownScopeFilters,
  ];
  const visible = cards.filter((card) => (
    (scopeFilter === 'all' || cardScope(card) === scopeFilter)
    && matchesCapabilityQuery(search, card.role.name, (card.override ?? card.role).description, (card.override ?? card.role).file)
  ));
  const showTrustNotice = scope === 'project' && directory !== null && snapshot !== null && !projectTrusted;

  const renderCard = ({ role, override }: RoleCard) => {
    const shown = override ?? role;
    const revealTarget = canReveal ? shown.path : null;
    return (
      <div
        key={role.source}
        className="tr-tile flex flex-col gap-2.5 rounded-lg px-4 py-3 @sm:flex-row @sm:items-center @sm:gap-3"
      >
        <span className="tr-tile-inset hidden size-8 shrink-0 items-center justify-center rounded-md @sm:flex">
          <Icon name="robot-2" className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span dir="ltr" title={shown.name} className="min-w-0 truncate typography-ui-label font-medium text-foreground">{shown.name}</span>
            <SettingsCardChip>{t(SCOPE_LABEL_KEYS[role.scope])}</SettingsCardChip>
            {override ? <SettingsCardChip>{t(OVERRIDE_LABEL_KEYS[override.scope])}</SettingsCardChip> : null}
          </div>
          {shown.description ? (
            <p title={shown.description} className="typography-meta text-muted-foreground line-clamp-2">{shown.description}</p>
          ) : null}
          {shown.file ? (
            <p dir="ltr" className="typography-micro break-all font-mono text-muted-foreground">{shown.file}</p>
          ) : null}
          {shown.tools && shown.tools.length > 0 ? (
            <p dir="ltr" className="typography-micro text-muted-foreground">{t('settings.agents.tools', { tools: shown.tools.join(', ') })}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1.5">
          {revealTarget ? (
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={t('settings.agents.actions.reveal', { name: shown.name })}
              onClick={() => revealFile(revealTarget)}
            >
              <Icon name="folder-received" className="size-3.5" />
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('settings.agents.actions.edit', { name: shown.name })}
            onClick={() => setEditor(agentEditorTargetOf(shown, scope, directory))}
          >
            {t('settings.mcp.workbench.actions.edit')}
          </Button>
        </div>
      </div>
    );
  };

  const listBody = () => {
    if (failedEmpty) return null;
    if (controller.loading && roles.length === 0) {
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
            <Button size="sm" variant="ghost" disabled={controller.loading} onClick={() => void controller.refresh()}>
              {t('settings.capability.actions.refresh')}
            </Button>
            <Button
              size="sm"
              data-settings-item={scope === 'user' ? 'agents.create' : undefined}
              onClick={() => setEditor({ kind: 'create', scope, directory })}
            >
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

      <SettingsSection settingsItem={scope === 'project' ? 'projects.capability.agents' : 'agents.list'} className={problems.length > 0 ? 'pt-6' : undefined}>        {listBody()}
      </SettingsSection>

      {editor ? (
        <AgentEditorDialog
          target={editor}
          snapshot={snapshot}
          saving={controller.saving}
          onClose={() => setEditor(null)}
          onSave={controller.save}
          onRemove={controller.remove}
        />
      ) : null}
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
