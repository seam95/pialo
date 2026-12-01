import { resolveProjectForSessionDirectory } from '@/lib/projectResolution';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';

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

export function openGlobalCapabilitySettings(page: 'skills.installed' | 'mcp' | 'agents'): void {
  useUIStore.getState().openSettingsAt(page);
}
