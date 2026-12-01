import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { ProjectCapabilityTab } from '@/components/sections/projects/ProjectCapabilityTab';
import { ProjectEnvironmentSection } from '@/components/sections/projects/ProjectEnvironmentSection';
import { ProjectGeneralTab } from '@/components/sections/projects/ProjectGeneralTab';
import { ProjectSettingsHeader } from '@/components/sections/projects/ProjectSettingsHeader';
import { ProjectWorkflowTab } from '@/components/sections/projects/ProjectWorkflowTab';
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

type ProjectSettingsPanelProps = {
  project: ProjectEntry;
  onIdentitySave: (data: ProjectIdentitySaveData) => void | Promise<void>;
  tab: ProjectSettingsTab;
  onTabChange: (tab: ProjectSettingsTab) => void;
  onOpenWorktrees?: () => void;
  onCloseProject?: () => void;
};

const isProjectSettingsTab = (id: string): id is ProjectSettingsTab => (
  id === 'general' || id === 'capability' || id === 'workflow' || id === 'environment'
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
    const ids: ProjectSettingsTab[] = ['general', 'capability', 'workflow', 'environment'];
    return ids.map((id) => ({
      id,
      label: t(`settings.projects.tab.${id}`),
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
      className="h-8 w-fit max-w-[32rem]"
    />
  );

  const closeButton = onCloseProject ? (
    <Button
      variant="ghost"
      size="xs"
      className="!font-normal text-[var(--status-error)] hover:text-[var(--status-error)]"
      data-settings-item="projects.close"
      onClick={onCloseProject}
    >
      <Icon name="close" className="size-3.5" />
      {t('settings.projects.page.actions.closeProject')}
    </Button>
  ) : null;

  return (
    <SettingsPageLayout title={header} headerEnd={closeButton} showSaveStatus outerClassName="bg-background">
      <div className="mb-6">{tabStrip}</div>
      {tab === 'general' ? <ProjectGeneralTab form={form} projectRef={projectRef} setupState={setupState} /> : null}
      {tab === 'capability' ? <ProjectCapabilityTab directory={project.path} /> : null}
      {tab === 'workflow' ? <ProjectWorkflowTab projectRef={projectRef} setupState={setupState} onOpenWorktrees={onOpenWorktrees} /> : null}
      {tab === 'environment' ? <ProjectEnvironmentSection projectRef={projectRef} /> : null}
    </SettingsPageLayout>
  );
};
