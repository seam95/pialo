import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import type { SessionGroup, SessionNode } from '../types';
import type { ProjectSection } from '../projects/sessionProjectRender';
import { buildSidebarWorkIndex, findWorkFolderId } from './sidebarWorks';
import { pickWorkSessionToOpen } from './workActions';

// SAFETY: works read only ids, forks and metadata.
const session = (id: string, extra: Partial<Session> = {}): Session => ({ id, title: id, directory: '/repo', time: { created: 1, updated: 1 }, ...extra } as Session);
const node = (id: string, children: SessionNode[] = [], extra: Partial<Session> = {}): SessionNode => ({ session: session(id, extra), children, worktree: null });
const group = (id: string, sessions: SessionNode[], worktree: boolean): SessionGroup => ({
  id, label: id, branch: worktree ? id : null, description: null, isMain: !worktree, directory: `/${id}`,
  worktree: worktree ? { path: `/${id}`, projectDirectory: '/repo', branch: id, label: id } : null,
  sessions,
});

const section: ProjectSection = {
  project: { id: 'p', normalizedPath: '/repo' },
  groups: [
    group('main', [node('root', [node('review')]), node('lonely')], false),
    group('wt', [node('w1'), node('w2')], true),
    group('empty-wt', [], true),
  ],
};

describe('sidebar works', () => {
  test('a root session with what nests under it is one work, a worktree with all its sessions another', () => {
    const index = buildSidebarWorkIndex([section]);
    expect(index.bySessionId.get('review')?.key).toBe('session:root');
    expect(index.bySessionId.get('w2')?.key).toBe('p:wt');
    expect(index.groupWorks.map((ref) => ref.key)).toEqual(['p:wt', 'p:empty-wt']);
  });

  test('with session rows enabled, non-empty worktree sessions are standalone refs that inherit folder membership', () => {
    const index = buildSidebarWorkIndex([section], true);
    const w1Ref = index.bySessionId.get('w1');
    expect(w1Ref?.kind).toBe('session');
    expect(w1Ref?.key).toBe('session:w1');
    expect(index.bySessionId.get('w2')?.key).toBe('session:w2');
    expect(index.groupWorks.map((ref) => ref.key)).toEqual(['p:wt', 'p:empty-wt']);

    const folders = new Map([['worktree:/wt', { folderId: 'folder-1', projectId: 'p' }]]);
    if (!w1Ref) throw new Error('Expected w1 ref');
    expect(findWorkFolderId(w1Ref, folders)).toBe('folder-1');
  });

  test('a click opens the latest session that is not a fork, else the latest, else nothing', () => {
    // SAFETY: only the fork's source id is read.
    const fork = node('fork', [], { fork: { sessionID: 'x' } as Session['fork'] });
    expect(pickWorkSessionToOpen([fork, node('work')])?.id).toBe('work');
    expect(pickWorkSessionToOpen([fork])?.id).toBe('fork');
    expect(pickWorkSessionToOpen([])).toBeNull();
  });
});
