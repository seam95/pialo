import { ensureChatsRootDirectory } from '@/lib/chatDirectories';
import { piClient } from '@/lib/pi/client';
import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import {
  buildActiveSessionNode,
  buildSidebarSessionProjection,
  getDescendantIds,
  holdSessionOrder,
  nestedSessionIdsOf,
  partitionSidebarSessions,
  projectSidebarActiveSessions,
  projectSidebarCollection,
} from './sessionCollection';

const session = (id: string, directory: string | null): Session => {
  // SAFETY: Sidebar projection reads only id, directory, and time from session fixtures.
  return {
    id,
    directory,
    time: { created: 1, updated: 1 },
  } as Session;
};

describe('projectSidebarActiveSessions', () => {
  test('admits project descendants but not sibling prefixes or differently cased host paths', () => {
    expect(projectSidebarActiveSessions({
      globalActiveSessions: [session('child', '/Kept/subdir'), session('sibling', '/Kept-other'), session('case', '/kept')],
      liveSessions: [], knownDirectories: new Set(['/Kept']),
    }).map(entry => entry.id)).toEqual(['child']);
  });
  test('keeps global precedence and order, then appends missing live sessions', () => {
    const global = [session('global-b', '/workspace/b'), session('global-a', '/workspace/a')];
    const live = [session('global-a', '/workspace/a'), session('live-c', '/workspace/c')];

    expect(projectSidebarActiveSessions({
      globalActiveSessions: global,
      liveSessions: live,
      knownDirectories: new Set(['/workspace/a', '/workspace/b', '/workspace/c']),
    }).map((entry) => entry.id)).toEqual(['global-b', 'global-a', 'live-c']);
  });

  test('hides missing or unknown directories for web when no projects are registered', () => {
    const sessions = [session('unknown', '/workspace/unknown'), session('empty', null)];

    expect(projectSidebarActiveSessions({
      globalActiveSessions: sessions,
      liveSessions: [],
      knownDirectories: new Set(),
    }).map((entry) => entry.id)).toEqual([]);
  });

  test('hides unknown active full-app records without removing raw input records', () => {
    const restored = { ...session('restored', '/deleted/worktrees/feature'), time: { created: 1, updated: 1 } };

    expect(projectSidebarActiveSessions({
      globalActiveSessions: [restored],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/known']),
    }).map((entry) => entry.id)).toEqual([]);
    expect(restored.id).toBe('restored');
  });

  test('keeps a subsession in an unknown folder under a parent it shows, and only there', () => {
    const parent = session('parent', '/workspace/known');
    const worker = { ...session('worker', '/removed/worktree'), parentID: 'parent' };
    const grandchild = { ...session('grandchild', '/removed/worktree'), parentID: 'worker' };
    const stray = { ...session('stray', '/removed/worktree'), parentID: 'unlisted' };
    const input = {
      globalActiveSessions: [parent, worker, grandchild, stray, session('root', '/removed/worktree')],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/known']),
    };
    expect(projectSidebarActiveSessions(input).map((entry) => entry.id)).toEqual(['parent', 'worker', 'grandchild']);
    expect(buildSidebarSessionProjection({ ...input, pinnedSessionIds: new Set(), sessionOrderRanks: new Map() })
      .childrenMap.get('parent')?.map((entry) => entry.id)).toEqual(['worker']);
  });

  test('hides archived sessions in unregistered directories too', () => {
    const archived = session('archived', '/workspace/unknown');
    archived.time.archived = 1;

    expect(projectSidebarActiveSessions({
      globalActiveSessions: [archived],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/known']),
    }).map((entry) => entry.id)).toEqual([]);
  });

  test('does not replace a filtered global record with a live duplicate', () => {
    expect(projectSidebarActiveSessions({
      globalActiveSessions: [session('same', '/workspace/unknown')],
      liveSessions: [session('same', '/workspace/known')],
      knownDirectories: new Set(['/workspace/known']),
    })).toEqual([]);
  });

  test('iterates and checks known directories once per distinct directory across many sessions', () => {
    let iteratorCalls = 0;
    let hasCalls = 0;
    class CountingSet extends Set<string> {
      override [Symbol.iterator](): SetIterator<string> {
        iteratorCalls += 1;
        return super[Symbol.iterator]();
      }
      override has(value: string): boolean {
        hasCalls += 1;
        return super.has(value);
      }
    }
    const knownDirectories = new CountingSet(['/workspace/root', '/workspace/other']);
    const globalActiveSessions = Array.from({ length: 50 }, (_, index) => (
      session(`s-${index}`, '/workspace/root/nested')
    ));

    const result = projectSidebarActiveSessions({
      globalActiveSessions,
      liveSessions: [],
      knownDirectories,
    });

    expect(result).toHaveLength(50);
    expect(iteratorCalls).toBe(1);
    expect(hasCalls).toBe(1);
  });
});

describe('projectSidebarCollection', () => {
  test('returns the same structural projection for unchanged inputs without module caching', () => {
    const globalActiveSessions = [session('a', '/workspace/a'), session('b', '/workspace/b')];
    const input = {
      globalActiveSessions,
      liveSessions: [],
      knownDirectories: new Set(['/workspace/a', '/workspace/b']),
    };

    const beforeSelection = projectSidebarCollection(input);
    const afterSelection = projectSidebarCollection(input);

    expect(afterSelection).toEqual(beforeSelection);
  });

  test('rebuilds when a structural session collection input changes', () => {
    const input = {
      globalActiveSessions: [session('a', '/workspace/a')],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/a']),
    };

    const before = projectSidebarCollection(input);
    const after = projectSidebarCollection({
      ...input,
      globalActiveSessions: [session('a', '/workspace/a'), session('b', '/workspace/a')],
    });

    expect(after).not.toBe(before);
    expect(after.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  test('keeps managed Chats in a dedicated projection and out of project ownership', () => {
    const managed = session('managed', '/home/.config/pialo/chats/2026-08-24/session-managed');
    const project = session('project', '/workspace/a');
    const projects = projectSidebarCollection({
      globalActiveSessions: [managed, project],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/a']),
    });

    expect(projects.map((entry) => entry.id)).toEqual(['project']);
    expect(partitionSidebarSessions([managed, project]).chatSessions.map((entry) => entry.id)).toEqual(['managed']);
  });

  test("keeps a managed Chat's subsession in an unknown folder under that Chat", () => {
    const chat = session('chat', '/home/.config/pialo/chats/2026-08-24/session-chat');
    const worker = { ...session('worker', '/removed/worktree'), parentID: 'chat' };
    const input = { globalActiveSessions: [chat, worker], liveSessions: [], knownDirectories: new Set(['/workspace/a']) };
    expect(projectSidebarCollection(input).map((entry) => entry.id)).toEqual(['worker']);
    expect(buildSidebarSessionProjection({ ...input, pinnedSessionIds: new Set(), sessionOrderRanks: new Map() })
      .childrenMap.get('chat')?.map((entry) => entry.id)).toEqual(['worker']);
  });

  test('keeps a canonical managed chat visible when the server root uses different home casing', () => {
    const managed = session('canonical-chat', '/HOME/.config/pialo/chats/day/session-a');
    const project = session('project', '/workspace/a');
    const projection = buildSidebarSessionProjection({
      globalActiveSessions: [managed, project], liveSessions: [],
      knownDirectories: new Set(['/workspace/a']),
      pinnedSessionIds: new Set(), sessionOrderRanks: new Map(),
    });
    expect(projection.chatSessions.map(entry => entry.id)).toEqual(['canonical-chat']);
    expect(projection.projectSessions.map(entry => entry.id)).toEqual(['project']);
    expect(projection.orderedSessions.map(entry => entry.id)).toContain('canonical-chat');
  });

  test('excludes a /btw fork before project ownership and restores it when the marker is removed', () => {
    const fork = {
      ...session('fork', '/home/.config/pialo/chats/2026-08-24/session-fork'),
      metadata: { pialo: { kind: 'btw', originalSessionID: 'parent' } },
    };
    const project = session('project', '/workspace/a');
    const input = {
      liveSessions: [],
      knownDirectories: new Set(['/workspace/a']),
    };

    expect(projectSidebarCollection({ ...input, globalActiveSessions: [fork, project] }).map((entry) => entry.id)).toEqual(['project']);
    expect(partitionSidebarSessions([fork]).chatSessions).toEqual([]);

    const promoted = {
      ...fork,
      metadata: { pialo: {} },
    };
    expect(partitionSidebarSessions([promoted]).chatSessions.map((entry) => entry.id)).toEqual(['fork']);
  });

  test('keeps workflow agents in the hierarchy, where their requests count for the parent', () => {
    const parent = { ...session('parent', '/workspace/a'), time: { created: 1, updated: 1 } };
    const subagent = { ...session('subagent', '/workspace/a'), parentID: 'parent', time: { created: 2, updated: 2 } };
    const agent = {
      ...session('workflow-agent', '/workspace/a'),
      parentID: 'parent',
      time: { created: 3, updated: 3 },
      metadata: { pialo: { kind: 'workflow-agent' } },
    };

    const projection = buildSidebarSessionProjection({
      globalActiveSessions: [parent, subagent, agent],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/a']),
      pinnedSessionIds: new Set(),
      sessionOrderRanks: new Map(),
    });

    // Their rows are left out where rows are listed (`listedChildren`).
    expect(projection.childrenMap.get('parent')?.map((entry) => entry.id).sort()).toEqual(['subagent', 'workflow-agent']);
  });

  test('keeps a ranked managed root and its active child in the Chats hierarchy', () => {
    const managedRoot = { ...session('managed-root', '/home/.config/pialo/chats/2026-08-24/session-root'), time: { created: 1, updated: 1 } };
    const managedChild = {
      ...session('managed-child', '/home/.config/pialo/chats/2026-08-24/session-root'),
      parentID: 'managed-root',
      time: { created: 2, updated: 2 },
    };
    const projectRoot = { ...session('project-root', '/workspace/a'), time: { created: 3, updated: 3 } };

    const projection = buildSidebarSessionProjection({
      globalActiveSessions: [projectRoot, managedRoot, managedChild],
      liveSessions: [],
      knownDirectories: new Set(['/workspace/a']),
      pinnedSessionIds: new Set(),
      sessionOrderRanks: new Map([['managed-root', 10]]),
    });

    expect(projection.projectSessions.map((entry) => entry.id)).toEqual(['project-root']);
    expect(projection.chatSessions.map((entry) => entry.id)).toEqual(['managed-root', 'managed-child']);
    expect(projection.orderedSessions.map((entry) => entry.id)).toEqual(['managed-root', 'managed-child', 'project-root']);
    expect(projection.childrenMap.get('managed-root')?.map((entry) => entry.id)).toEqual(['managed-child']);
  });

});

describe('holdSessionOrder', () => {
  const listed = (...ids: string[]): Session[] => ids.map((id) => session(id, '/workspace'));
  const idsOf = (sessions: readonly Session[]): string[] => sessions.map((entry) => entry.id);

  test('restores the order the reader saw when a fresh ranking arrives', () => {
    expect(idsOf(holdSessionOrder(listed('b', 'a', 'c'), ['a', 'b']))).toEqual(['a', 'b', 'c']);
  });

  test('leaves a session that appeared after the freeze in its own slot', () => {
    expect(idsOf(holdSessionOrder(listed('new', 'b', 'a'), ['a', 'b']))).toEqual(['new', 'a', 'b']);
  });

  test('ignores ids that left the list and keeps the rest of the order', () => {
    expect(idsOf(holdSessionOrder(listed('b', 'c'), ['a', 'b']))).toEqual(['b', 'c']);
    expect(idsOf(holdSessionOrder(listed('b', 'a'), []))).toEqual(['b', 'a']);
  });
});

describe('getDescendantIds', () => {
  test('returns a depth-first subtree without exposing session entities', () => {
    const childA = session('child-a', '/workspace/a');
    const grandchild = session('grandchild', '/workspace/a');
    const childB = session('child-b', '/workspace/a');
    const childrenMap = new Map([
      ['root', [childA, childB]],
      ['child-a', [grandchild]],
    ]);

    expect(getDescendantIds(childrenMap, 'root'))
      .toEqual(['child-a', 'grandchild', 'child-b']);
  });

  test('cuts a parent cycle with deterministic unique descendants and excludes the root', () => {
    const childA = session('a', '/workspace/a');
    const childB = session('b', '/workspace/a');
    const childC = session('c', '/workspace/a');
    const childrenMap = new Map([
      ['root', [childA]],
      ['a', [childB, childC]],
      ['b', [childA]],
    ]);

    expect(getDescendantIds(childrenMap, 'root')).toEqual(['a', 'b', 'c']);
    expect(new Set(getDescendantIds(childrenMap, 'root')).size).toBe(3);
  });
});

describe('buildActiveSessionNode', () => {
  const archived = (id: string): Session => ({ ...session(id, '/workspace'), time: { created: 1, updated: 1, archived: 2 } });

  test('nests every active descendant so archive reaches grandchildren', () => {
    const child = session('child', '/workspace');
    const grandchild = session('grandchild', '/workspace');
    const childrenMap = new Map([
      ['root', [child]],
      ['child', [grandchild]],
    ]);

    const node = buildActiveSessionNode(childrenMap, session('root', '/workspace'));

    expect(node.children.map((entry) => entry.session.id)).toEqual(['child']);
    expect(node.children[0]?.children.map((entry) => entry.session.id)).toEqual(['grandchild']);
    expect(node.worktree).toBeNull();
  });

  test('cuts archived children at every depth', () => {
    const activeChild = session('active-child', '/workspace');
    const archivedChild = archived('archived-child');
    const archivedGrandchild = archived('archived-grandchild');
    const childrenMap = new Map([
      ['root', [activeChild, archivedChild]],
      ['active-child', [archivedGrandchild]],
      ['archived-child', [session('hidden-leaf', '/workspace')]],
    ]);

    const node = buildActiveSessionNode(childrenMap, session('root', '/workspace'));

    expect(node.children.map((entry) => entry.session.id)).toEqual(['active-child']);
    expect(node.children[0]?.children).toEqual([]);
  });

  test('stops on a parent cycle', () => {
    const a = session('a', '/workspace');
    const root = session('root', '/workspace');
    const childrenMap = new Map([
      ['root', [a]],
      ['a', [root]],
    ]);

    const node = buildActiveSessionNode(childrenMap, root);

    expect(node.children.map((entry) => entry.session.id)).toEqual(['a']);
    expect(node.children[0]?.children).toEqual([]);
  });
});

const originalHomeInfo = piClient.getFilesystemHomeInfo;
piClient.getFilesystemHomeInfo = async () => ({
  home: '/home',
  canonicalChatsRoot: '/HOME/.config/pialo/chats',
  canonicalLegacyChatsRoot: '/HOME/.config/pialo/chats',
});
await ensureChatsRootDirectory();
piClient.getFilesystemHomeInfo = originalHomeInfo;

describe('nestedSessionIdsOf', () => {
  test('keeps active subsession visible at root when its parent is archived', () => {
    const child = session('child', '/workspace');
    // SAFETY: the nesting helper only reads id from each child fixture.
    const activeChild = { ...child, parentID: 'archived-parent' } as Session;
    const childrenMap = new Map([['archived-parent', [activeChild]]]);

    expect(nestedSessionIdsOf(childrenMap, new Set(['child']))).toEqual(new Set());
    expect(nestedSessionIdsOf(childrenMap, new Set(['child', 'archived-parent']))).toEqual(new Set(['child']));
  });
});
