import type { ProjectEntry } from "@/lib/api/types";
import type { WorktreeMetadata } from "@/types/worktree";

import { normalizePath } from "@/lib/pathNormalization";
export const normalizeProjectPath = normalizePath;

const isAtOrUnder = (path: string, base: string): boolean => {
  if (path === base) return true;
  if (!path.startsWith(base)) return false;
  if (base.endsWith('/')) return true;
  return path.charCodeAt(base.length) === 47;
};

export const resolveProjectForDirectory = (
  projects: readonly ProjectEntry[],
  directory: string | null,
): ProjectEntry | null => {
  const nd = normalizeProjectPath(directory);
  if (!nd) return null;
  let best: ProjectEntry | null = null;
  for (const p of projects) {
    const pp = normalizeProjectPath(p.path);
    if (!pp) continue;
    if (!isAtOrUnder(nd, pp)) continue;
    if (!best || pp.length > (normalizeProjectPath(best.path)?.length ?? 0)) best = p;
  }
  return best;
};

const resolveProjectFromWorktreeDirectory = (
  projects: readonly ProjectEntry[],
  availableWorktreesByProject: ReadonlyMap<string, readonly WorktreeMetadata[]>,
  directory: string | null,
): { project: ProjectEntry; matchedWorktreePathLength: number } | null => {
  const nd = normalizeProjectPath(directory);
  if (!nd) return null;
  let matchedWorktree: WorktreeMetadata | null = null;
  let matchedProjectPath: string | null = null;
  let bestLen = -1;
  for (const [projectPath, worktrees] of availableWorktreesByProject.entries()) {
    for (const wt of worktrees) {
      const wp = normalizeProjectPath(wt.path);
      if (!wp) continue;
      if (!isAtOrUnder(nd, wp)) continue;
      if (wp.length > bestLen) {
        bestLen = wp.length;
        matchedWorktree = wt;
        matchedProjectPath = normalizeProjectPath(projectPath);
      }
    }
  }
  if (!matchedWorktree) return null;
  const candidates = [normalizeProjectPath(matchedWorktree.projectDirectory), matchedProjectPath]
    .filter((v): v is string => Boolean(v));
  for (const c of candidates) {
    const exact = projects.find((p) => normalizeProjectPath(p.path) === c) ?? null;
    if (exact) return { project: exact, matchedWorktreePathLength: bestLen };
    const nested = resolveProjectForDirectory(projects, c);
    if (nested) return { project: nested, matchedWorktreePathLength: bestLen };
  }
  return null;
};

const resolveIntegrateCheckoutProject = (
  projects: readonly ProjectEntry[],
  directory: string | null,
): ProjectEntry | null => {
  const nd = normalizeProjectPath(directory);
  if (!nd) return null;
  let best: ProjectEntry | null = null;
  for (const project of projects) {
    const pp = normalizeProjectPath(project.path)?.replace(/\/+$/, '') ?? '';
    if (!pp) continue;
    if (!nd.startsWith(`${pp}-pialo-integrate-`)) continue;
    if (!best || pp.length > (normalizeProjectPath(best.path)?.replace(/\/+$/, '').length ?? 0)) best = project;
  }
  return best;
};

export const resolveProjectForSessionDirectory = (
  projects: readonly ProjectEntry[],
  availableWorktreesByProject: ReadonlyMap<string, readonly WorktreeMetadata[]>,
  directory: string | null,
  _spaceProjectDirectory?: string | null,
): ProjectEntry | null => {
  const directProject = resolveProjectForDirectory(projects, directory);
  const integrateProject = resolveIntegrateCheckoutProject(projects, directory);
  if (integrateProject) {
    const integrateLen = normalizeProjectPath(integrateProject.path)?.length ?? 0;
    const directLen = directProject ? (normalizeProjectPath(directProject.path)?.length ?? 0) : -1;
    if (integrateLen > directLen) return integrateProject;
  }
  if (!directProject) {
    return resolveProjectFromWorktreeDirectory(projects, availableWorktreesByProject, directory)?.project ?? null;
  }
  const worktreeResolution = resolveProjectFromWorktreeDirectory(projects, availableWorktreesByProject, directory);
  if (!worktreeResolution) return directProject;

  const directPathLength = normalizeProjectPath(directProject.path)?.length ?? 0;
  return worktreeResolution.matchedWorktreePathLength > directPathLength
    ? worktreeResolution.project
    : directProject;
};
