import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import { resolveSessionMenuPlacement } from './sessionMenuPlacement';

const session = (id: string, directory: string, overrides: Partial<Session> = {}): Session => ({
  id,
  projectID: 'project-a',
  directory,
  title: id,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  ...overrides,
});

const placementOf = (target: Session, byId: ReadonlyMap<string, Session> = new Map([[target.id, target]])) => (
  resolveSessionMenuPlacement(target, {
    projects: [{ id: 'project-a', path: '/repo' }],
    availableWorktreesByProject: new Map([['/repo', [{ path: '/repo-wt', projectDirectory: '/repo', branch: 'feat', label: 'wt' }]]]),
    authoritativeProjects: [],
    activeSessions: [...byId.values()],
    resolveLegacyScope: () => null,
    lookup: (id) => byId.get(id),
  })
);

describe('resolveSessionMenuPlacement', () => {
  test('a root session in the project root owns its work', () => {
    expect(placementOf(session('root', '/repo'))).toEqual({
      projectId: 'project-a',
      folderOwnerKey: 'project-a',
      ownsWork: true,
    });
  });

  test('a linked worktree root session keeps its folder and has its own Track / Done', () => {
    expect(placementOf(session('wt', '/repo-wt'))).toEqual({
      projectId: 'project-a',
      folderOwnerKey: 'work:/repo-wt',
      ownsWork: true,
    });
  });

  test('a nested child session in a linked worktree leaves Track / Done to its parent', () => {
    const parent = session('wt-parent', '/repo-wt');
    const child = session('wt-child', '/repo-wt', { parentID: 'wt-parent' });
    const byId = new Map([[parent.id, parent], [child.id, child]]);
    expect(placementOf(child, byId)).toEqual({
      projectId: 'project-a',
      folderOwnerKey: 'work:/repo-wt',
      ownsWork: false,
    });
  });
});
