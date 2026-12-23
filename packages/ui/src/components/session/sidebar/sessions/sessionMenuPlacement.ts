import type { Project, Session } from '@/lib/pi/model';
import { resolveSessionNestingParentId } from '@/lib/sessionWorkLineage';
import type { WorktreeMetadata } from '@/types/worktree';
import { normalizePath } from '../utils';
import { resolveSessionFolderOwnerKey } from './sessionFolderIdentity';
import { createSessionOwnershipIndex } from './sessionOwnership';

type SessionMenuPlacement = {
  projectId: string | null;
  folderOwnerKey: string | null;
  ownsWork: boolean;
};

type PlacementSources = {
  projects: readonly { id: string; path: string }[];
  availableWorktreesByProject: Map<string, WorktreeMetadata[]>;
  authoritativeProjects: readonly Pick<Project, 'id' | 'worktree'>[];
  activeSessions: readonly Session[];
  resolveLegacyScope: (session: Session) => string | null;
  lookup: (sessionId: string) => Session | undefined;
};

export const resolveSessionMenuPlacement = (session: Session, sources: PlacementSources): SessionMenuPlacement => {
  const archived = Boolean(session.time?.archived);
  const projects = sources.projects.flatMap((project) => {
    const normalizedPath = normalizePath(project.path);
    return normalizedPath ? [{ id: project.id, normalizedPath }] : [];
  });
  const ownership = createSessionOwnershipIndex(
    archived ? [] : [session],
    projects,
    sources.availableWorktreesByProject,
    archived ? [session] : [],
    sources.authoritativeProjects,
  );
  const owner = ownership.bySessionId.get(session.id);
  return {
    projectId: owner?.projectId ?? null,
    folderOwnerKey: resolveSessionFolderOwnerKey(session, owner, false),
    ownsWork: resolveSessionNestingParentId(session, sources.lookup) === null,
  };
};
