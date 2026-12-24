import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import { getWorkFolderOwnerKey } from './sessions/sessionFolderIdentity';
import type { DirectoryOwner } from './sessions/sessionOwnership';
import type { ProjectSection } from './projects/sessionProjectRender';
import { buildSessionSidebarRowModel, type SessionSidebarRow, type SessionSidebarRowModelArgs, type SessionSidebarWorkEntry } from './sessionSidebarRowModel';
import type { SessionGroup, SessionNode } from './types';

const session = (id: string, directory: string, workState?: 'open' | 'done', parentID?: string): Session => {
  const record: Session = {
    id,
    projectID: 'p',
    directory,
    title: id,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  };
  if (parentID) record.parentID = parentID;
  if (workState) record.metadata = { pialo: { work: { state: workState } } };
  return record;
};

const node = (s: Session, children: SessionNode[] = []): SessionNode => ({ session: s, children, worktree: null });

const worktreeGroup = (id: string, sessions: SessionNode[]): SessionGroup => ({
  id,
  label: id,
  branch: `feature/${id}`,
  description: null,
  isMain: false,
  worktree: { path: `/${id}`, projectDirectory: '/repo', branch: `feature/${id}`, label: id },
  directory: `/${id}`,
  folderScopeKey: `/${id}`,
  sessions,
});

const build = (group: SessionGroup, overrides: Partial<SessionSidebarRowModelArgs> = {}) => {
  const sections: ProjectSection[] = [{ project: { id: 'p', normalizedPath: '/repo' }, groups: [group] }];
  const sessionOwnerById = new Map<string, DirectoryOwner>();
  const register = (items: readonly SessionNode[]) => {
    for (const item of items) {
      sessionOwnerById.set(item.session.id, { projectId: 'p', projectRoot: '/repo', scopeDirectory: group.directory ?? '/wt', kind: 'worktree' });
      register(item.children);
    }
  };
  register(group.sessions);
  const workEntries: readonly SessionSidebarWorkEntry[] = overrides.workEntries ?? [{ kind: 'group', groupKey: `p:${group.id}`, projectId: 'p', group }];
  return buildSessionSidebarRowModel({
    sections,
    authoritativeSections: sections,
    chatGroup: null,
    workEntries,
    foldersMap: {},
    collapsedProjects: new Set(),
    collapsedGroups: new Set(),
    collapsedFolders: new Set(),
    collapsedActivities: new Set(),
    collapsedParents: new Set(),
    visibleCountByContainer: new Map(),
    pinnedSessionIds: new Set(),
    sessionOrderIndex: new Map(),
    groupStatusByKey: new Map(),
    folderAuthorityByOwner: new Map([[getWorkFolderOwnerKey(group.directory ?? '/wt'), { scopeKeys: [group.directory ?? '/wt'], complete: true }]]),
    sessionOwnerById,
    activeProjectId: 'p',
    singleProjectMode: false,
    singleProjectId: null,
    showOnlyMainWorkspace: false,
    hideDirectoryControls: false,
    ...overrides,
  });
};

describe('worktree root Done state in In work', () => {
  test('hides completed roots in activity:work while keeping full group and open nested work', () => {
    const doneRoot = node(session('done-root', '/wt', 'done'));
    const activeRoot = node(session('active-root', '/wt', 'open'), [node(session('child', '/wt', 'open', 'active-root'))]);
    const doneWithOpenNestedRoot = node(session('done-with-open', '/wt', 'done'), [node(session('nested-open', '/wt', 'open'))]);
    const group = worktreeGroup('wt', [doneRoot, activeRoot, doneWithOpenNestedRoot]);

    const model = build(group);
    const workHeader = model.rows.find((row) => row.kind === 'group-header' && row.key.startsWith('activity:work:'));
    if (workHeader?.kind !== 'group-header') throw new Error('Missing activity:work group header');

    expect(workHeader.group.sessions.map((item) => item.session.id)).toEqual(['done-root', 'active-root', 'done-with-open']);
    expect(workHeader.group.listedSessions?.map((item) => item.session.id)).toEqual(['active-root', 'done-with-open']);
    expect(model.selectionWorks[0]?.group.sessions.map((item) => item.session.id)).toEqual(['done-root', 'active-root', 'done-with-open']);

    const workSessionRows = model.rows.filter(
      (row): row is Extract<SessionSidebarRow, { kind: 'session' }> => row.kind === 'session' && row.key.startsWith('activity:work:'),
    );
    expect(workSessionRows.map((row) => [row.node.session.id, row.ownsWork])).toEqual([
      ['active-root', true],
      ['child', false],
      ['done-with-open', true],
      ['nested-open', false],
    ]);
    const workSelections = model.selectionEntries.filter((entry) => entry.scopeKey === 'activity:work');
    expect(workSelections.map((entry) => entry.id)).toEqual(['active-root', 'child', 'done-with-open', 'nested-open']);

    const projectSessionIds = model.rows
      .filter((row): row is Extract<SessionSidebarRow, { kind: 'session' }> => row.kind === 'session' && !row.key.startsWith('activity:work:'))
      .map((row) => row.node.session.id);
    expect(projectSessionIds).toContain('done-root');
    expect(projectSessionIds).toContain('active-root');
    expect(projectSessionIds).toContain('done-with-open');
  });

  test('excludes finished roots from selectionEntries when the worktree group is collapsed in activity:work', () => {
    const group = worktreeGroup('wt', [node(session('done-root', '/wt', 'done')), node(session('open-root', '/wt', 'open'))]);
    const model = build(group, {
      collapsedGroups: new Set(['p:wt']),
    });
    const workSelections = model.selectionEntries.filter((entry) => entry.scopeKey === 'activity:work');
    expect(workSelections.map((entry) => entry.id)).toEqual(['open-root']);
    expect(model.selectionWorks[0]?.group.sessions.map((item) => item.session.id)).toEqual(['done-root', 'open-root']);
  });
});
