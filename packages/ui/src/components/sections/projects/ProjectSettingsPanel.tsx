import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { AgentsWorkbench } from '@/components/sections/agents/AgentsPage';
import { McpWorkbench } from '@/components/sections/mcp/McpSettingsPage';
import { PluginsWorkbench } from '@/components/sections/plugins/PluginsPage';
import { SkillsWorkbench } from '@/components/sections/skills/SkillsPage';
import { ProjectGeneralTab } from '@/components/sections/projects/ProjectGeneralTab';
import { ProjectSettingsHeader } from '@/components/sections/projects/ProjectSettingsHeader';
import { projectSettingsTabAnchors, type ProjectSettingsTab } from '@/components/sections/projects/projectSettingsTabs';
import { SettingsNewBadge } from '@/components/sections/shared/SettingsSection';
import { useProjectSetup } from '@/components/sections/projects/useProjectSetup';
import {
  useProjectIdentityForm,
  type ProjectIdentitySaveData,
} from '@/components/sections/projects/useProjectIdentityForm';
import { useProjectIdentityAutoSave } from '@/components/sections/projects/useProjectIdentityAutoSave';
import type { ProjectEntry } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { SettingsDataCacheProvider } from '@/lib/settings/SettingsDataCacheProvider';

type ProjectSettingsPanelProps = {
  project: ProjectEntry;
  onIdentitySave: (data: ProjectIdentitySaveData) => void | Promise<void>;
  tab: ProjectSettingsTab;
  onTabChange: (tab: ProjectSettingsTab) => void;
  onOpenWorktrees?: () => void;
  onCloseProject?: () => void;
};

const isProjectSettingsTab = (id: string): id is ProjectSettingsTab => (
  id === 'general' || id === 'skills' || id === 'mcp' || id === 'agents' || id === 'plugins'
);

export const ProjectSettingsPanel: React.FC<ProjectSettingsPanelProps> = ({
  project,
  onIdentitySave,
  tab,
  onTabChange,
  onOpenWorktrees,
  onCloseProject,
}) => {
  const { t } = useI18n();
  const form = useProjectIdentityForm(project);
  useProjectIdentityAutoSave(form, onIdentitySave);

  const projectRef = React.useMemo(() => ({ id: project.id, path: project.path }), [project.id, project.path]);
  const setupState = useProjectSetup(projectRef);

  const tabs = React.useMemo<SortableTabsStripItem[]>(() => {
    const entries: Array<{ id: ProjectSettingsTab; label: string }> = [
      { id: 'general', label: t('settings.projects.tab.general') },
      { id: 'skills', label: t('settings.skills.workbench.tab.skills') },
      { id: 'mcp', label: t('settings.page.mcp.title') },
      { id: 'agents', label: t('settings.page.agents.title') },
      { id: 'plugins', label: t('settings.page.plugins.title') },
    ];
    return entries.map(({ id, label }) => ({
      id,
      label,
      accessory: <SettingsNewBadge items={projectSettingsTabAnchors(id)} />,
    }));
  }, [t]);

  const header = <ProjectSettingsHeader form={form} />;
  const tabStrip = (
    <SortableTabsStrip
      items={tabs}
      activeId={tab}
      onSelect={(id) => {
        if (isProjectSettingsTab(id)) onTabChange(id);
      }}
      layoutMode="scrollable"
      variant="active-pill"
      intrinsicWidth
      pillSize="form"
      className="h-8 w-fit max-w-full"
    />
  );

  const closeButton = onCloseProject ? (
    <Button
      variant="ghost"
      size="xs"
      className="text-[var(--status-error)] hover:text-[var(--status-error)]"
      data-settings-item="projects.close"
      onClick={onCloseProject}
    >
      <Icon name="close" className="size-3.5" />
      {t('settings.projects.page.actions.closeProject')}
    </Button>
  ) : null;

  return (
    <SettingsDataCacheProvider inherit>
      <SettingsPageLayout title={header} headerEnd={closeButton} showSaveStatus outerClassName="bg-background">
        <div className="mb-6">{tabStrip}</div>
        {tab === 'general' ? (
          <ProjectGeneralTab form={form} projectRef={projectRef} setupState={setupState} onOpenWorktrees={onOpenWorktrees} />
        ) : (
          <div
            className="space-y-5 [&>section:first-of-type]:border-t-0 [&>section:first-of-type]:pt-0"
            data-settings-item={`projects.capability.${tab}`}
          >
            {tab === 'skills' ? <SkillsWorkbench key={project.id} directory={project.path} /> : null}
            {tab === 'mcp' ? <McpWorkbench key={project.id} directory={project.path} /> : null}
            {tab === 'agents' ? <AgentsWorkbench key={project.id} directory={project.path} scope="project" /> : null}
            {tab === 'plugins' ? <PluginsWorkbench key={project.id} directory={project.path} scope="project" /> : null}
          </div>
        )}
      </SettingsPageLayout>
    </SettingsDataCacheProvider>
  );
};
