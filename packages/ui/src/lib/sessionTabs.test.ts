import { afterEach, describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { GLOBAL_SESSION_TAB_SCOPE, useSessionTabsStore } from '@/stores/useSessionTabsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import {
  canReopenClosedSessionTab,
  closeSessionTabsAndActivateNeighbour,
  reopenClosedSessionTab,
  selectFinishedSessionTabIds,
  type FinishedSessionTabDeps,
} from './sessionTabs';

const initialSessions = useGlobalSessionsStore.getState();
const initialTabs = useSessionTabsStore.getState();
const initialUI = useSessionUIStore.getState();

const makeSession = (id: string, overrides: Partial<Session> = {}): Session => ({
  id,
  title: id,
  directory: '/workspace',
  projectID: 'project',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  ...overrides,
});

const emptyPending = { permissions: [], forms: [], questions: [], dialogs: [] };

const makeDeps = (sessions: readonly Session[], overrides: Partial<FinishedSessionTabDeps> = {}): FinishedSessionTabDeps => ({
  entityById: new Map(sessions.map((session) => [session.id, session])),
  activeSessionIds: new Set(),
  waitingSubagentIds: new Set(),
  waitingShellIds: new Set(),
  waitingImageIds: new Set(),
  globalBlockingBySession: new Map(),
  ...overrides,
});

afterEach(() => {
  useGlobalSessionsStore.setState(initialSessions);
  useSessionTabsStore.setState(initialTabs);
  useSessionUIStore.setState(initialUI);
});

describe('selectFinishedSessionTabIds', () => {
  test('selects only idle, read tabs with no active background work or pending user prompts', () => {
    const sessions = [
      makeSession('done'),
      makeSession('running'),
      makeSession('parent-with-active-child'),
      makeSession('active-child', { parentID: 'parent-with-active-child' }),
      makeSession('waiting-subagent'),
      makeSession('waiting-shell'),
      makeSession('waiting-image'),
      makeSession('unread-completion', { completion: { completionId: 'c1', outcome: 'succeeded', unread: true } }),
      makeSession('marked-unread', { metadata: { pialo: { markedUnread: { at: 10 } } } }),
      makeSession('pending-perm'),
      makeSession('pending-child-parent'),
      makeSession('pending-child', { parentID: 'pending-child-parent' }),
      makeSession('archived-child-parent'),
      makeSession('archived-child', { parentID: 'archived-child-parent', time: { created: 1, updated: 1, archived: 99 } }),
    ];

    const deps = makeDeps(sessions, {
      activeSessionIds: new Set(['running', 'active-child']),
      waitingSubagentIds: new Set(['waiting-subagent']),
      waitingShellIds: new Set(['waiting-shell']),
      waitingImageIds: new Set(['waiting-image']),
      globalBlockingBySession: new Map([
        ['pending-perm', { ...emptyPending, permissions: [{ id: 'p1' }] }],
        ['pending-child', { ...emptyPending, questions: [{ id: 'q1' }] }],
        ['archived-child', { ...emptyPending, dialogs: [{ id: 'd1' }] }],
      ]),
    });

    const visibleIds = [
      'done',
      'running',
      'parent-with-active-child',
      'waiting-subagent',
      'waiting-shell',
      'waiting-image',
      'unread-completion',
      'marked-unread',
      'pending-perm',
      'pending-child-parent',
      'archived-child-parent',
      'missing-from-store',
    ];

    expect(selectFinishedSessionTabIds(visibleIds, deps)).toEqual(['done', 'archived-child-parent']);
  });

  test('keeps parent tabs whose non-archived descendants have background work or sit deeper than eight levels, while ignoring archived descendants', () => {
    const deepChain = Array.from({ length: 10 }, (_, index) =>
      makeSession(`deep-${index}`, index === 0 ? {} : { parentID: `deep-${index - 1}` }),
    );
    const sessions = [
      ...deepChain,
      makeSession('parent-shell-child'),
      makeSession('shell-child', { parentID: 'parent-shell-child' }),
      makeSession('parent-image-child'),
      makeSession('image-child', { parentID: 'parent-image-child' }),
      makeSession('parent-subagent-child'),
      makeSession('subagent-child', { parentID: 'parent-subagent-child' }),
      makeSession('parent-archived-busy'),
      makeSession('archived-busy', { parentID: 'parent-archived-busy', time: { created: 1, updated: 1, archived: 10 } }),
    ];

    const deps = makeDeps(sessions, {
      activeSessionIds: new Set(['deep-9', 'archived-busy']),
      waitingShellIds: new Set(['shell-child']),
      waitingImageIds: new Set(['image-child']),
      waitingSubagentIds: new Set(['subagent-child']),
    });

    expect(
      selectFinishedSessionTabIds(
        ['deep-0', 'parent-shell-child', 'parent-image-child', 'parent-subagent-child', 'parent-archived-busy'],
        deps,
      ),
    ).toEqual(['parent-archived-busy']);
  });

  test('prefers authoritative complete child store for permissions and forms while preserving global questions and dialogs', () => {
    const doneWithStaleGlobal = makeSession('stale-global', { directory: '/repo-a' });
    const blockedByChildStore = makeSession('child-perm', { directory: '/repo-b' });
    const blockedByQuestion = makeSession('global-question', { directory: '/repo-a' });

    const deps = makeDeps([doneWithStaleGlobal, blockedByChildStore, blockedByQuestion], {
      globalBlockingBySession: new Map([
        ['stale-global', { ...emptyPending, permissions: [{ id: 'old' }] }],
        ['global-question', { ...emptyPending, questions: [{ id: 'q1' }] }],
      ]),
      getChildStoreState: (directory) => {
        if (directory === '/repo-a') {
          return { status: 'complete', permission: {}, form: {} };
        }
        if (directory === '/repo-b') {
          return { status: 'loading', permission: { 'child-perm': [{ id: 'p1' }] }, form: {} };
        }
        return undefined;
      },
    });

    expect(selectFinishedSessionTabIds(['stale-global', 'child-perm', 'global-question'], deps)).toEqual(['stale-global']);
  });
});

describe('closeSessionTabsAndActivateNeighbour and reopenClosedSessionTab', () => {
  test('activates the right neighbour, falls back to left, opens draft when all close, and reopens closed tab', () => {
    const sessions = [makeSession('a'), makeSession('b'), makeSession('c')];
    const selected: Array<string | null> = [];
    let draftOpened = 0;

    useGlobalSessionsStore.setState({
      activeSessions: sessions,
      entityById: new Map(sessions.map((session) => [session.id, session])),
    });
    useSessionTabsStore.setState({
      tabIds: ['a', 'b', 'c'],
      previewTabId: null,
      closedTabs: [],
      scope: GLOBAL_SESSION_TAB_SCOPE,
      sets: {},
    });
    useSessionUIStore.setState({
      currentSessionId: 'b',
      setCurrentSession: (id) => {
        selected.push(id);
        useSessionUIStore.setState({ currentSessionId: id });
      },
      openNewSessionDraft: () => {
        draftOpened += 1;
        useSessionUIStore.setState({ currentSessionId: null });
      },
    });

    closeSessionTabsAndActivateNeighbour(['b']);
    expect(useSessionTabsStore.getState().tabIds).toEqual(['a', 'c']);
    expect(selected).toEqual(['c']);

    closeSessionTabsAndActivateNeighbour(['c']);
    expect(useSessionTabsStore.getState().tabIds).toEqual(['a']);
    expect(selected).toEqual(['c', 'a']);

    closeSessionTabsAndActivateNeighbour(['a']);
    expect(useSessionTabsStore.getState().tabIds).toEqual([]);
    expect(draftOpened).toBe(1);

    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    expect(canReopenClosedSessionTab(useSessionTabsStore.getState().closedTabs, useSessionTabsStore.getState().tabIds, sessionsById)).toBe(true);
    expect(reopenClosedSessionTab()).toBe(true);
    expect(useSessionTabsStore.getState().tabIds).toEqual(['a']);
    expect(selected).toEqual(['c', 'a', 'a']);
  });
});
