import type { SettingsDocument } from './settings-helpers.js';
import type { SettingsProject, createSettingsNormalizationRuntime } from './settings-normalization-runtime.js';
import type { SettingsWriteQueue } from './settings-write-queue.js';

export interface SettingsSessionProjectDependencies {
  queue: SettingsWriteQueue;
  readStrict: () => Promise<SettingsDocument>;
  sanitizeProjects: ReturnType<typeof createSettingsNormalizationRuntime>['sanitizeProjects'];
  write: (settings: SettingsDocument) => Promise<void>;
}

export interface SettingsSessionProjectInput {
  resolveProject: (projects: SettingsProject[]) => SettingsProject | Promise<SettingsProject>;
}

export const createSettingsSessionProject = ({
  queue,
  readStrict,
  sanitizeProjects,
  write,
}: SettingsSessionProjectDependencies) => ({
  register: ({ resolveProject }: SettingsSessionProjectInput) => queue.run(async () => {
    const current = await readStrict();
    if (Array.isArray(current) || (current.projects !== undefined && !Array.isArray(current.projects))) {
      throw new Error('Project registry is malformed');
    }
    const projects = sanitizeProjects(current.projects) || [];
    const project = await resolveProject(projects);
    if (!projects.some((entry) => entry.id === project.id)) {
      await write({ ...current, projects: [...(current.projects || []), project] });
    }
    return project;
  }),
});
