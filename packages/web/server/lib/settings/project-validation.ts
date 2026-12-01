export interface ProjectEntryValidationDependencies {
  stat: (directory: string) => Promise<{ isDirectory: () => boolean }>;
  probe: (directory: string) => Promise<{ state: string }>;
  warn: (message: string) => void;
}

const hasProjectFields = (value: unknown): value is { path?: unknown } => value != null;

const isString = (value: unknown): value is string => typeof value === 'string';

const hasErrorCode = (value: unknown): value is { code: string } => (
  value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
);

export function createProjectEntryValidator({
  stat,
  probe,
  warn,
}: ProjectEntryValidationDependencies) {
  return async (projects: unknown[]) => {
    if (!Array.isArray(projects)) {
      return [];
    }

    const validations = projects.map(async (project) => {
      if (!project || !hasProjectFields(project) || !isString(project.path) || project.path.length === 0) {
        warn('[validateProjectEntries] Dropping project entry with missing or empty path');
        return null;
      }
      const reachability = await probe(project.path);
      if (reachability.state === 'unreachable') {
        return project;
      }
      try {
        const stats = await stat(project.path);
        if (!stats.isDirectory()) {
          warn(`[validateProjectEntries] Dropping project — path is not a directory: ${project.path}`);
          return null;
        }
        return project;
      } catch (error) {
        if (hasErrorCode(error) && error.code === 'ENOENT') {
          warn(`[validateProjectEntries] Dropping project — directory no longer exists: ${project.path}`);
          return null;
        }
        return project;
      }
    });

    return (await Promise.all(validations)).filter((project) => project !== null);
  };
}
