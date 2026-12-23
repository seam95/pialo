import type { McpScope } from '@pialo/contracts';
import { resolveProjectForSessionDirectory } from '@/lib/projectResolution';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useMcpPendingSelectionStore } from '@/components/sections/mcp/mcpPendingSelection';
import { useProjectCapabilityViewStore, useProjectSettingsTabStore } from '@/components/sections/projects/projectSettingsTabs';

function projectForDirectory(directory: string | null) {
  if (!directory) return null;
  return resolveProjectForSessionDirectory(
    useProjectsStore.getState().projects,
    useSessionUIStore.getState().availableWorktreesByProject,
    directory,
  );
}

export function openProjectTrustSettings(directory: string | null): void {
  const project = projectForDirectory(directory);
  if (project) {
    useUIStore.getState().setSettingsProjectsSelectedId(project.id);
  }
  useUIStore.getState().openSettingsAt('projects', 'projects.trust.pi-resources');
}

export function openProjectCapabilitySettings(directory: string | null, view: 'skills' | 'mcp'): void {
  const project = projectForDirectory(directory);
  if (project) {
    useUIStore.getState().setSettingsProjectsSelectedId(project.id);
  }
  useProjectSettingsTabStore.getState().setTab('capability');
  useProjectCapabilityViewStore.getState().setView(view);
  useUIStore.getState().openSettingsAt('projects', `projects.capability.${view}`);
}

export function openGlobalCapabilitySettings(page: 'skills.installed' | 'mcp' | 'agents'): void {
  useUIStore.getState().openSettingsAt(page);
}

export function openMcpServerSettings(
  server: { scope: McpScope; name: string },
  directory: string | null,
): void {
  if (server.scope === 'user') {
    useMcpPendingSelectionStore.getState().request({
      scope: server.scope,
      name: server.name,
      directory: null,
    });
    openGlobalCapabilitySettings('mcp');
    return;
  }
  const project = projectForDirectory(directory);
  if (!project) {
    useMcpPendingSelectionStore.getState().clear();
    useUIStore.getState().openSettingsAt('projects', 'projects.capability.mcp');
    return;
  }
  useMcpPendingSelectionStore.getState().request({
    scope: 'project',
    name: server.name,
    directory: project.path,
  });
  openProjectCapabilitySettings(directory, 'mcp');
}
