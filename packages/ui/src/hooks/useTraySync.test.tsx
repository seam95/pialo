import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { SyncEvent } from '@/lib/pi/events';
import type { Session } from '@/lib/pi/model';
import { CHAT_DRAFT_PROJECT_ID, ensureChatsRootDirectory } from '@/lib/chatDirectories';
import { piClient } from '@/lib/pi/client';
import { useTraySync } from './useTraySync';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { getPinnedSessionKey } from '@/lib/sessionPins';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { applyBackgroundShellEvents } from '@/sync/background-shells';
import { compareSessionsByLifecycleOrder, useSessionOrderingStore } from '@/sync/session-ordering';
import { replaceGlobalSessionStatusById, setSessionParentResolver } from '@/sync/global-session-status';
import {
  applyGlobalBlockingRequestEvents,
  readHostBlockingRequestsSnapshot,
  resetGlobalBlockingRequests,
  setPiPendingQuestions,
} from '@/sync/global-blocking-requests';

const session = (id: string, parentID?: string, directory = '/project', projectID = 'project'): Session => ({
  id, parentID, projectID, directory, title: id, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 },
});

const Harness = () => {
  useTraySync();
  return null;
};

const flush = () => act(async () => {
  jest.advanceTimersByTime(500);
});

const originalHomeInfo = piClient.getFilesystemHomeInfo;
piClient.getFilesystemHomeInfo = async () => ({ home: '/home' });
await ensureChatsRootDirectory();
piClient.getFilesystemHomeInfo = originalHomeInfo;

describe('Dock badge with the macOS menu bar disabled', () => {
  let dom: Window;
  let root: Root;
  const counts: number[] = [];
  const unreadLists: { id: string; title: string; directory: string }[][] = [];
  let listenerCount = 0;
  let intervalCount = 0;
  const invoke = async (command: string, args?: { dockBadgeCount?: number; dockUnreadSessions?: { id: string; title: string; directory: string }[] }) => {
    if (command === 'desktop_tray_actions_ready') return null;
    expect(command).toBe('desktop_tray_update');
    if (args?.dockBadgeCount !== undefined) counts.push(args.dockBadgeCount);
    if (args?.dockUnreadSessions) unreadLists.push(args.dockUnreadSessions);
    return null;
  };
  const listen = async () => { listenerCount += 1; return () => {}; };
  const intervals = () => { intervalCount += 1; return 1; };
  let clock = 1;
  const patchSession = (id: string, patch: (session: Session) => Session) => useGlobalSessionsStore.setState((state) => ({
    activeSessions: state.activeSessions.map((item) => (item.id === id ? patch(item) : item)),
  }));
  // A turn ends: the host stamps `time.updated` and records an unread completion.
  const finishTurn = (id: string) => patchSession(id, (item) => ({
    ...item,
    time: { ...item.time, idle: ++clock },
    completion: { completionId: `completion:${clock}`, outcome: 'succeeded', unread: true },
  }));
  // The user reads the turn: the host acknowledges the completion.
  const view = (id: string) => patchSession(id, (item) => (
    item.completion ? { ...item, completion: { ...item.completion, unread: false } } : item
  ));
  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    jest.useFakeTimers();
    Object.assign(dom, {
      __PIALO_PLATFORM__: 'darwin',
      __PIALO_ELECTRON__: { runtime: 'electron', trayEnabled: false },
      __PIALO_DESKTOP__: { invoke, listen },
      setInterval: intervals,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
    Object.assign(globalThis, {
      window: dom, document: dom.document, navigator: dom.navigator,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    useProjectsStore.setState({ projects: [{ id: 'project', path: '/project' }] });
    useGlobalSessionsStore.setState({ activeSessions: [session('root'), session('child', 'root')] });
    useSessionDisplayStore.setState({ showChatsSection: true, showPinnedSection: true, showWorkSection: true });
    counts.length = 0;
    unreadLists.length = 0;
    listenerCount = 0;
    intervalCount = 0;
    root = createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useProjectsStore.setState({ projects: [] });
    jest.useRealTimers();
    await dom.happyDOM.close();
  });

  test('counts only chats the sidebar lists, so every count can be cleared', async () => {
    useGlobalSessionsStore.setState({
      activeSessions: [
        session('root'),
        session('elsewhere', undefined, '/tmp/eval-run'),
        { ...session('btw-fork'), metadata: { pialo: { kind: 'btw', originalSessionID: 'root' } } },
        { ...session('archived'), time: { created: 1, updated: 1, archived: 5 } },
      ],
    });
    for (const id of ['root', 'elsewhere', 'btw-fork', 'archived']) finishTurn(id);
    await act(async () => root.render(<Harness />));
    expect(counts).toEqual([1]);
    expect(unreadLists.at(-1)).toEqual([{ id: 'root', title: 'root', directory: '/project' }]);
    // Removing the project takes its sessions out of the sidebar and the count.
    useProjectsStore.setState({ projects: [] });
    await flush();
    expect(counts).toEqual([1, 0]);
  });

  test('counts a chat while the Chats section is shown', async () => {
    useProjectsStore.setState({ projects: [{ id: 'moved-chat', path: '/tmp/chats' }] });
    // Pinned and in work, it still has no row elsewhere: those zones leave chats out.
    useGlobalSessionsStore.setState({
      activeSessions: [{
        ...session('chat', undefined, '/tmp/chats', CHAT_DRAFT_PROJECT_ID),
        metadata: { pialo: { pinned: { at: 1 }, work: { state: 'open' } } },
      }],
    });
    useSessionDisplayStore.setState({ showChatsSection: false });
    finishTurn('chat');
    await act(async () => root.render(<Harness />));
    expect(counts).toEqual([0]);
    useSessionDisplayStore.setState({ showChatsSection: true });
    await flush();
    expect(counts).toEqual([0, 1]);
  });

  test('never counts an unregistered destination through the Pinned or In work zones', async () => {
    useGlobalSessionsStore.setState({
      activeSessions: [
        { ...session('in-work', undefined, '/tmp/eval-run'), metadata: { pialo: { work: { state: 'open' } } } },
        { ...session('pinned', undefined, '/tmp/eval-run'), metadata: { pialo: { pinned: { at: 1 } } } },
      ],
    });
    useSessionDisplayStore.setState({ showPinnedSection: false, showWorkSection: false });
    finishTurn('in-work');
    finishTurn('pinned');
    await act(async () => root.render(<Harness />));
    expect(counts).toEqual([0]);
    useSessionDisplayStore.setState({ showPinnedSection: true });
    await flush();
    expect(counts).toEqual([0]);
    useSessionDisplayStore.setState({ showWorkSection: true });
    await flush();
    expect(counts).toEqual([0]);
    // Turning the work feature off hides the In work zone too.
    await flush();
    expect(counts).toEqual([0]);
  });

  test('publishes unread chats without tray timers', async () => {
    await act(async () => root.render(<Harness />));
    expect(counts).toEqual([0]);
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0, 1]);
    view('root');
    await flush();
    expect(counts).toEqual([0, 1, 0]);
    expect(intervalCount).toBe(0);
    expect(listenerCount).toBe(1);
  });

  test('never counts a subtask and reconciles global session membership', async () => {
    finishTurn('child');
    await act(async () => root.render(<Harness />));
    expect(counts).toEqual([0]);
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0, 1]);
    useGlobalSessionsStore.setState({ activeSessions: [] });
    await flush();
    expect(counts).toEqual([0, 1, 0]);
  });

  test('counts a session idling on background work only when that work ends', async () => {
    const started: SyncEvent = {
      type: 'shell.started',
      properties: { shell: { id: 'sh_1', sessionID: 'root', command: 'sleep 300', file: '/tmp/sh_1.out', startedAt: 1 } },
    };
    const ended: SyncEvent = { type: 'shell.ended', properties: { shellID: 'sh_1', end: { kind: 'exited', status: 'exited', exit: 0 }, endedAt: 2 } };
    await act(async () => root.render(<Harness />));

    applyBackgroundShellEvents('/project', [started]);
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0]);
    applyBackgroundShellEvents('/project', [ended]);
    await flush();
    expect(counts).toEqual([0, 1]);

    view('root');
    await flush();
    setSessionParentResolver((id) => (id === 'child' ? 'root' : undefined));
    replaceGlobalSessionStatusById(new Map([['child', { directory: '/project', status: { type: 'busy' } }]]));
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0, 1, 0]);
    replaceGlobalSessionStatusById(new Map());
    await flush();
    expect(counts).toEqual([0, 1, 0, 1]);
    setSessionParentResolver(() => undefined);
  });

  test('coalesces unread updates and cancels pending updates on unmount', async () => {
    await act(async () => root.render(<Harness />));
    finishTurn('root');
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0, 1]);
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0, 1]);
    view('root');
    await act(async () => root.unmount());
    await flush();
    expect(counts).toEqual([0, 1]);
    finishTurn('root');
    await flush();
    expect(counts).toEqual([0, 1]);
  });

  test('counts all unread chats at startup, beyond the tray menu limit', async () => {
    const sessions = Array.from({ length: 25 }, (_, index) => session(`root-${index}`));
    useGlobalSessionsStore.setState({ activeSessions: sessions });
    for (const item of sessions) finishTurn(item.id);
    await act(async () => root.render(<Harness />));
    expect(counts).toEqual([25]);
    expect(unreadLists.at(-1)?.map((item) => item.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `root-${24 - index}`),
    );
  });

  test('keeps the dock unread list in snapshots with the tray enabled too', async () => {
    Object.assign(dom, { __PIALO_ELECTRON__: { runtime: 'electron', trayEnabled: true } });
    finishTurn('root');
    await act(async () => root.render(<Harness />));
    expect(unreadLists.at(-1)).toEqual([{ id: 'root', title: 'root', directory: '/project' }]);
    expect(counts.at(-1)).toBe(1);
  });

  test('does not publish desktop state outside Electron', async () => {
    Object.assign(dom, { __PIALO_ELECTRON__: undefined });
    await act(async () => root.render(<Harness />));
    finishTurn('root');
    await flush();
    expect(counts).toEqual([]);
    expect(intervalCount).toBe(0);
    expect(listenerCount).toBe(0);
  });
});

// #4698: the tray drops "Allow always" when a permission carries no save
// patterns, so every approval source has to carry the flag. The cross-directory
// index feeds the tray from two inputs — live events and the host seed — and the
// seed is the one that arrives already parsed.
describe('tray approvals carry whether a permission can be remembered', () => {
  const previousProjects = useProjectsStore.getState().projects;
  let dom: Window;
  let root: Root;
  const snapshots: Array<{ approvals?: Array<{ id: string; canSave: boolean }> }> = [];
  const invoke = async (command: string, args?: { approvals?: Array<{ id: string; canSave: boolean }> }) => {
    if (command === 'desktop_tray_update') snapshots.push(args as never);
    return null;
  };
  const listen = async () => () => {};
  const canSaveById = () => Object.fromEntries(
    (snapshots.at(-1)?.approvals ?? []).map((a) => [a.id, a.canSave]),
  );

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    jest.useFakeTimers();
    Object.assign(dom, {
      __PIALO_PLATFORM__: 'darwin',
      __PIALO_ELECTRON__: { runtime: 'electron', trayEnabled: true },
      __PIALO_DESKTOP__: { invoke, listen },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    });
    Object.assign(globalThis, {
      window: dom, document: dom.document, navigator: dom.navigator,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    resetGlobalBlockingRequests();
    useProjectsStore.setState({ projects: [{ id: 'repo', path: '/repo' }, { id: 'unopened', path: '/unopened' }] });
    useGlobalSessionsStore.setState({ activeSessions: [session('root')] });
    snapshots.length = 0;
    root = createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    resetGlobalBlockingRequests();
    useProjectsStore.setState({ projects: previousProjects });
    jest.useRealTimers();
    await dom.happyDOM.close();
  });

  test('a live ask keeps its save patterns through to the tray', async () => {
    await act(async () => root.render(<Harness />));
    applyGlobalBlockingRequestEvents('/repo', [
      { type: 'permission.asked', properties: { id: 'live-save', sessionID: 'root', action: 'bash', resources: ['git status'], save: ['git *'] } },
      { type: 'permission.asked', properties: { id: 'live-once', sessionID: 'root', action: 'bash', resources: ['rm -rf tmp'] } },
    ]);
    await flush();

    expect(canSaveById()).toEqual({ 'live-save': true, 'live-once': false });
  });

  test('a seeded ask does too, so an unopened directory does not lose the option', async () => {
    await act(async () => root.render(<Harness />));
    await readHostBlockingRequestsSnapshot(async () => ({
      sessions: {},
      pending: { root: {
        permissions: [
          { id: 'seed-save', sessionID: 'root', action: 'bash', resources: ['git status'], save: ['git *'] },
          { id: 'seed-once', sessionID: 'root', action: 'bash', resources: ['rm -rf tmp'] },
        ],
        forms: [],
      } },
      serverTime: 0,
    }), () => '/unopened');
    await flush();

    expect(canSaveById()).toEqual({ 'seed-save': true, 'seed-once': false });
  });

  test('shows an the host form until it settles', async () => {
    await act(async () => root.render(<Harness />));
    applyGlobalBlockingRequestEvents('/repo', [{
      type: 'form.created',
      properties: { form: { id: 'form-1', sessionID: 'root', title: 'Choose a service', fields: [{ key: 'confirm', type: 'boolean' }] } },
    }]);
    await flush();
    expect(canSaveById()).toEqual({ 'form-1': false });

    applyGlobalBlockingRequestEvents('/repo', [{ type: 'form.settled', properties: { sessionID: 'root', formID: 'form-1' } }]);
    await flush();
    expect(canSaveById()).toEqual({});
  });
});

type TraySnapshotForTest = {
  sessions?: Array<{ id: string }>;
  approvals?: Array<{ id: string; sessionTitle?: string }>;
  dockBadgeCount?: number;
};

// The tray is a short recent-work list, so it names the sessions the sidebar
// can show. A session whose directory belongs to no configured project (an
// eval run in /tmp, say) has no row there; it must not take a tray slot or a
// place in the dock badge, which the user could never clear.
describe('Tray sessions follow the configured projects', () => {
  let dom: Window;
  let root: Root;
  const snapshots: TraySnapshotForTest[] = [];
  const invoke = async (command: string, args?: TraySnapshotForTest) => {
    if (command === 'desktop_tray_update') snapshots.push(args ?? {});
    return null;
  };
  const listen = async () => () => {};
  const lastSnapshot = () => snapshots.at(-1);

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    jest.useFakeTimers();
    Object.assign(dom, {
      __PIALO_PLATFORM__: 'darwin',
      __PIALO_ELECTRON__: { runtime: 'electron', trayEnabled: true },
      __PIALO_DESKTOP__: { invoke, listen },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    });
    Object.assign(globalThis, {
      window: dom, document: dom.document, navigator: dom.navigator,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    resetGlobalBlockingRequests();
    useProjectsStore.setState({ projects: [{ id: 'project', path: '/project' }] });
    useGlobalSessionsStore.setState({
      activeSessions: [
        session('in-project'),
        session('elsewhere', undefined, '/tmp/eval-run'),
      ],
    });
    useSessionDisplayStore.setState({ showChatsSection: true, showPinnedSection: true, showWorkSection: true });
    snapshots.length = 0;
    root = createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    resetGlobalBlockingRequests();
    useProjectsStore.setState({ projects: [] });
    useSessionUIStore.setState({ availableWorktreesByProject: new Map() });
    jest.useRealTimers();
    await dom.happyDOM.close();
  });

  test('lists a project session but not one from an unconfigured directory', async () => {
    // Both finished a turn nobody has viewed yet; only the listed one counts.
    useGlobalSessionsStore.setState((state) => ({
      activeSessions: state.activeSessions.map((item) => ({
        ...item,
        time: { ...item.time, idle: 2 },
        completion: { completionId: 'completion:turn', outcome: 'succeeded', unread: true },
      })),
    }));
    await act(async () => root.render(<Harness />));
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual(['in-project']);
    expect(lastSnapshot()?.dockBadgeCount).toBe(1);
  });

  test('keeps a managed chat even when the Chats section is hidden', async () => {
    useGlobalSessionsStore.setState({
      activeSessions: [
        session('chat', undefined, '/home/.config/pialo/chats/2026-10-26/session-1', CHAT_DRAFT_PROJECT_ID),
        session('elsewhere', undefined, '/tmp/eval-run'),
      ],
    });
    await act(async () => root.render(<Harness />));
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual(['chat']);
    useSessionDisplayStore.setState({ showChatsSection: false });
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual(['chat']);
  });

  test('keeps a session inside a configured project worktree', async () => {
    // Managed worktrees live outside the project root, so only the worktree
    // map can resolve this directory; a path under /project would pass on the
    // project-prefix rule alone and pin nothing.
    useSessionUIStore.setState({
      availableWorktreesByProject: new Map([
        ['/project', [{ path: '/host-worktrees/run-1', projectDirectory: '/project', branch: 'run-1', label: 'run-1' }]],
      ]),
    });
    useGlobalSessionsStore.setState({
      activeSessions: [
        session('in-worktree', undefined, '/host-worktrees/run-1'),
        session('elsewhere', undefined, '/tmp/eval-run'),
      ],
    });
    await act(async () => root.render(<Harness />));
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual(['in-worktree']);
  });

  test('hides in-work and pinned sessions until their destination is registered', async () => {
    useGlobalSessionsStore.setState({
      activeSessions: [
        { ...session('in-work', undefined, '/tmp/removed'), metadata: { pialo: { work: { state: 'open' } } } },
        session('pinned', undefined, '/tmp/removed-too'),
        session('elsewhere', undefined, '/tmp/eval-run'),
      ],
    });
    const pinKey = getPinnedSessionKey(getRuntimeKey(), '/tmp/removed-too', 'pinned');
    useSessionPinnedStore.setState({ ids: new Set(pinKey ? [pinKey] : []) });
    await act(async () => root.render(<Harness />));
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual([]);
    // Hidden sections cannot admit an unregistered destination either.
    useSessionDisplayStore.setState({ showPinnedSection: false, showWorkSection: false });
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual([]);
    useSessionPinnedStore.setState({ ids: new Set() });
  });

  test('drops a /btw fork, which the sidebar never lists', async () => {
    useGlobalSessionsStore.setState({
      activeSessions: [
        session('in-project'),
        { ...session('btw-fork'), metadata: { pialo: { kind: 'btw', originalSessionID: 'in-project' } } },
      ],
    });
    await act(async () => root.render(<Harness />));
    await flush();
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual(['in-project']);
  });

  test('keeps the first 20 sessions in the same order as a full sort', async () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      ...session(`s${String(index).padStart(2, '0')}`),
      time: { created: 1, updated: 1, idle: index % 5 },
    }));
    useGlobalSessionsStore.setState({ activeSessions: many });
    await act(async () => root.render(<Harness />));
    await flush();

    const rankById = useSessionOrderingStore.getState().rankById;
    const expected = many
      .slice()
      .sort((left, right) => compareSessionsByLifecycleOrder(left, right, new Set(), rankById))
      .slice(0, 20)
      .map((item) => item.id);
    expect(lastSnapshot()?.sessions?.map((entry) => entry.id)).toEqual(expected);
  });

  test('a pending question carries its session title into the tray', async () => {
    useGlobalSessionsStore.setState({ activeSessions: [{ ...session('in-project'), title: 'Project chat' }] });
    await act(async () => root.render(<Harness />));
    setPiPendingQuestions('in-project', '/project', [{ id: 'question-1', sessionID: 'in-project', title: 'Pick one' }]);
    await flush();

    const approval = lastSnapshot()?.approvals?.find((entry) => entry.id === 'question-1');
    expect(approval?.sessionTitle).toBe('Project chat');
  });

  test('hides a pending approval from an unregistered session destination', async () => {
    await act(async () => root.render(<Harness />));
    applyGlobalBlockingRequestEvents('/tmp/eval-run', [
      { type: 'permission.asked', properties: { id: 'orphan-ask', sessionID: 'elsewhere', action: 'bash', resources: ['rm -rf tmp'] } },
    ]);
    await flush();
    expect(lastSnapshot()?.approvals?.map((entry) => entry.id)).toEqual([]);
  });
});
