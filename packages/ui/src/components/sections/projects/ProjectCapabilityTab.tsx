import React from 'react';

import { AgentsWorkbench } from '@/components/sections/agents/AgentsPage';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { McpWorkbench } from '@/components/sections/mcp/McpSettingsPage';
import { PluginsWorkbench } from '@/components/sections/plugins/PluginsPage';
import { SkillsWorkbench } from '@/components/sections/skills/SkillsPage';
import { useProjectCapabilityViewStore } from '@/components/sections/projects/projectSettingsTabs';
import { useI18n } from '@/lib/i18n';

interface ProjectCapabilityTabProps {
  directory: string;
}

export const ProjectCapabilityTab: React.FC<ProjectCapabilityTabProps> = ({ directory }) => {
  const { t } = useI18n();
  const view = useProjectCapabilityViewStore((state) => state.view);
  const setView = useProjectCapabilityViewStore((state) => state.setView);

  const items = React.useMemo<SortableTabsStripItem[]>(() => [
    { id: 'skills', label: t('settings.skills.workbench.tab.skills') },
    { id: 'mcp', label: t('settings.page.mcp.title') },
    { id: 'prompts', label: t('settings.skills.workbench.tab.prompts') },
    { id: 'agents', label: t('settings.page.agents.title') },
    { id: 'plugins', label: t('settings.page.plugins.title') },
  ], [t]);

  return (
    <div
      className="space-y-5 [&>section:first-of-type]:border-t-0 [&>section:first-of-type]:pt-0"
      data-settings-item={`projects.capability.${view}`}
    >
      <SortableTabsStrip
        items={items}
        activeId={view}
        onSelect={(id) => {
          if (id === 'skills' || id === 'mcp' || id === 'prompts' || id === 'agents' || id === 'plugins') setView(id);
        }}
        layoutMode="scrollable"
        variant="active-pill"
        intrinsicWidth
        pillSize="form"
        className="h-8 w-fit max-w-full"
      />
      {view === 'mcp' ? (
        <McpWorkbench directory={directory} />
      ) : view === 'agents' ? (
        <AgentsWorkbench directory={directory} scope="project" />
      ) : view === 'plugins' ? (
        <PluginsWorkbench directory={directory} scope="project" />
      ) : (
        <SkillsWorkbench
          directory={directory}
          tab={view}
          onTabChange={() => undefined}
          showTabStrip={false}
        />
      )}
    </div>
  );
};
