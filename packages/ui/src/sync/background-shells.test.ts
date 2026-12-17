import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetBackgroundSubagents } from './background-subagents';
import type { RunningShell, ShellEnd } from '@/lib/chat/background-shell';
import type { SyncEvent } from '@/lib/pi/events';
import {
  ENDED_SHELLS_MAX,
  applyBackgroundShellEvents,
  applySessionResourcesChanged,
  backgroundCommandRevision,
  backgroundShellRevision,
  directoriesWithRunningShells,
  forgetSessionBackgroundCommands,
  hydrateBackgroundCommands,
  observeBackgroundCommand,
  recoverBackgroundCommands,
  refreshSessionBackgroundCommands,
  replaceDirectoryShells,
  resetBackgroundShells,
  sessionsInTree,
  backgroundShellsOfSessions,
  useBackgroundShellsStore,
  waitForShellSettle,
} from '@/sync/background-shells';
import type { SessionResourcesSnapshot, SessionStateRecord, WireBackgroundCommand } from '@pialo/contracts';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';

const shell = (id: string, sessionID = 'ses_1'): RunningShell => ({
  id,
  sessionID,
  command: `run ${id}`,
  file: `/tmp/${id}.out`,
  startedAt: 1000,
});

const started = (value: RunningShell): SyncEvent => ({ type: 'shell.started', properties: { shell: value } });
const ended = (shellID: string, end: ShellEnd = { kind: 'exited', status: 'exited', exit: 0 }, endedAt = 5000): SyncEvent => (
  { type: 'shell.ended', properties: { shellID, end, endedAt } }
);
const endedIds = () => [...useBackgroundShellsStore.getState().ended.keys()];
// The call that started a command settles while it runs: it went to the background.
const settledInBackground = (shellID: string): SyncEvent => ({
  type: 'message.tool.transition',
  properties: {
    sessionID: 'ses_1',
    messageID: 'msg_1',
    partID: `call_${shellID}`,
    transition: { kind: 'success', output: '', metadata: { status: 'running', shellID }, executed: true, end: 2000 },
  },
});
const isBackground = (shellID: string) => useBackgroundShellsStore.getState().byId.get(shellID)?.background;

const ids = () => [...useBackgroundShellsStore.getState().byId.keys()].sort();
const sessions = () => [...useBackgroundShellsStore.getState().sessionIds].sort();

beforeEach(() => {
  resetBackgroundShells();
  resetBackgroundSubagents();
});

describe('background shell index', () => {
  test('tracks commands per session from start to end', () => {
    applyBackgroundShellEvents('/repo/', [started(shell('sh_1')), started(shell('sh_2', 'ses_2'))]);
    expect(ids()).toEqual(['sh_1', 'sh_2']);
    expect(sessions()).toEqual(['ses_1', 'ses_2']);
    expect(useBackgroundShellsStore.getState().byId.get('sh_1')?.directory).toBe('/repo');
    expect(directoriesWithRunningShells()).toEqual(['/repo']);

    applyBackgroundShellEvents('/repo', [ended('sh_1')]);
    expect(sessions()).toEqual(['ses_2']);
  });

  test('a repeated start or an unknown end publishes nothing', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    const before = useBackgroundShellsStore.getState();
    applyBackgroundShellEvents('/repo', [started(shell('sh_1')), ended('sh_9'), { type: 'session.idle', properties: { sessionID: 'ses_1' } }]);
    expect(useBackgroundShellsStore.getState()).toBe(before);
  });

  test('a list replaces its own directory only', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    applyBackgroundShellEvents('/other', [started(shell('sh_2', 'ses_2'))]);
    replaceDirectoryShells('/repo', [shell('sh_3')], backgroundShellRevision());
    expect(ids()).toEqual(['sh_2', 'sh_3']);
  });

  test('events that arrive while a list is read win over the list', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_old'))]);
    const since = backgroundShellRevision();
    // While the read is in flight: one command starts, the listed one ends.
    applyBackgroundShellEvents('/repo', [started(shell('sh_new')), ended('sh_listed')]);
    replaceDirectoryShells('/repo', [shell('sh_listed')], since);
    expect(ids()).toEqual(['sh_new']);
  });

});

describe('ended commands', () => {
  test('an exit keeps the command with its status, exit code and end time', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1')), settledInBackground('sh_1')]);
    applyBackgroundShellEvents('/repo', [ended('sh_1', { kind: 'exited', status: 'exited', exit: 2 }, 7000)]);
    expect(useBackgroundShellsStore.getState().ended.get('sh_1')).toEqual({
      ...shell('sh_1'), directory: '/repo', background: true, source: 'shell', status: 'exited', exit: 2, endedAt: 7000,
    });
  });

  test('a running command removed is stopped; an exited one removed later stays exited', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_stop')), started(shell('sh_done'))]);
    applyBackgroundShellEvents('/repo', [
      ended('sh_stop', { kind: 'removed' }),
      ended('sh_done', { kind: 'exited', status: 'timeout' }),
      ended('sh_done', { kind: 'removed' }),
    ]);
    const { ended: byId } = useBackgroundShellsStore.getState();
    expect(byId.get('sh_stop')?.status).toBe('stopped');
    expect(byId.get('sh_done')?.status).toBe('timeout');
    expect(byId.get('sh_done')?.exit).toBeUndefined();
  });

  test('after a stop note, the kill that ends the command reads as stopped; an exit with a code does not', () => {
    const note = (shellID: string): SyncEvent => ({
      type: 'message.updated',
      properties: { info: { id: `msg_${shellID}`, sessionID: 'ses_1', role: 'synthetic', text: 'stopped', metadata: { pialoShellCancellation: { shellID } }, time: { created: 3000 } } },
    });
    applyBackgroundShellEvents('/repo', [started(shell('sh_killed')), started(shell('sh_survived'))]);
    applyBackgroundShellEvents('/repo', [
      note('sh_killed'),
      note('sh_survived'),
      // the host reports the kill as an exit without a code, before the removal.
      ended('sh_killed', { kind: 'exited', status: 'exited' }),
      ended('sh_killed', { kind: 'removed' }),
      ended('sh_survived', { kind: 'exited', status: 'exited', exit: 0 }),
    ]);
    const { ended: byId } = useBackgroundShellsStore.getState();
    expect(byId.get('sh_killed')?.status).toBe('stopped');
    expect(byId.get('sh_survived')?.status).toBe('exited');
  });

  test('without a stop note, an exit without a code stays an exit', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    applyBackgroundShellEvents('/repo', [ended('sh_1', { kind: 'exited', status: 'exited' })]);
    expect(useBackgroundShellsStore.getState().ended.get('sh_1')?.status).toBe('exited');
  });

  test('a command a list no longer has ended without a known status', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_gap'))]);
    replaceDirectoryShells('/repo', [], backgroundShellRevision());
    expect(useBackgroundShellsStore.getState().ended.get('sh_gap')?.status).toBe('unknown');
  });

  test('an end the index never saw running records nothing', () => {
    applyBackgroundShellEvents('/repo', [ended('sh_unknown')]);
    expect(endedIds()).toEqual([]);
  });

  test('only the latest ends are kept, and a runtime switch forgets them', () => {
    const count = ENDED_SHELLS_MAX + 5;
    const ids = Array.from({ length: count }, (_, index) => `sh_${index}`);
    applyBackgroundShellEvents('/repo', ids.map((id) => started(shell(id))));
    applyBackgroundShellEvents('/repo', ids.map((id, index) => ended(id, undefined, index)));
    expect(endedIds()).toEqual(ids.slice(5));
    resetBackgroundShells();
    expect(endedIds()).toEqual([]);
  });
});

describe('commands of a session tree', () => {
  const parents = new Map<string, string>([
    ['ses_child', 'ses_root'],
    ['ses_grandchild', 'ses_child'],
    ['ses_other_child', 'ses_other'],
    ['ses_loop_a', 'ses_loop_b'],
    ['ses_loop_b', 'ses_loop_a'],
  ]);
  const parentOf = (id: string) => parents.get(id);

  test('a session and its subagents at any depth, nothing else', () => {
    const candidates = ['ses_root', 'ses_grandchild', 'ses_child', 'ses_other_child', 'ses_unknown'];
    expect(sessionsInTree(candidates, 'ses_root', parentOf)).toEqual(['ses_child', 'ses_grandchild', 'ses_root']);
  });

  test('a parent cycle ends instead of looping', () => {
    expect(sessionsInTree(['ses_loop_a'], 'ses_root', parentOf)).toEqual([]);
  });

  test('background commands of the chosen sessions, oldest first', () => {
    applyBackgroundShellEvents('/repo', [
      started({ ...shell('sh_late', 'ses_child'), startedAt: 3000 }),
      started({ ...shell('sh_early', 'ses_root'), startedAt: 1000 }),
      started({ ...shell('sh_foreign', 'ses_other'), startedAt: 2000 }),
      started({ ...shell('sh_waited', 'ses_root'), startedAt: 1500 }),
      settledInBackground('sh_late'),
      settledInBackground('sh_early'),
      settledInBackground('sh_foreign'),
    ]);
    const picked = backgroundShellsOfSessions(useBackgroundShellsStore.getState().byId, new Set(['ses_root', 'ses_child']));
    expect(picked.map((item) => item.id)).toEqual(['sh_early', 'sh_late']);
  });
});

describe('background or waited for', () => {
  test('a command the turn waits for is tracked, but not as background', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    expect(isBackground('sh_1')).toBe(false);
    // The turn still counts it as running work.
    expect(sessions()).toEqual(['ses_1']);
  });

  test('its call settling while it runs moves it to the background, once', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    applyBackgroundShellEvents('/repo', [settledInBackground('sh_1')]);
    expect(isBackground('sh_1')).toBe(true);
    const before = useBackgroundShellsStore.getState();
    applyBackgroundShellEvents('/repo', [settledInBackground('sh_1'), started(shell('sh_1'))]);
    expect(useBackgroundShellsStore.getState()).toBe(before);
  });

  test('a call that settles with its result does not', () => {
    applyBackgroundShellEvents('/repo', [
      started(shell('sh_1')),
      {
        type: 'message.tool.transition',
        properties: {
          sessionID: 'ses_1', messageID: 'msg_1', partID: 'call_1',
          transition: { kind: 'success', output: 'done', metadata: { shellID: 'sh_1', exit: 0 }, executed: true, end: 2000 },
        },
      },
    ]);
    expect(isBackground('sh_1')).toBe(false);
  });

  test('a settlement that arrives before the start still counts', () => {
    applyBackgroundShellEvents('/repo', [settledInBackground('sh_1')]);
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    expect(isBackground('sh_1')).toBe(true);
  });

  test('a command first seen in a list counts as background; a known one keeps what its events said', () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_waited'))]);
    replaceDirectoryShells('/repo', [shell('sh_waited'), shell('sh_listed')], backgroundShellRevision());
    expect(isBackground('sh_listed')).toBe(true);
    expect(isBackground('sh_waited')).toBe(false);
  });
});

describe('waiting for a call to settle in the background', () => {
  const outcome = async (settled: Promise<string>): Promise<string> => settled.catch((error: Error) => `rejected: ${error.message}`);

  test('resolves on the call settling, not on the flag a list sets', async () => {
    replaceDirectoryShells('/repo', [shell('sh_1')], backgroundShellRevision());
    expect(isBackground('sh_1')).toBe(true);
    const wait = waitForShellSettle('sh_1', 1000);
    let result: string | undefined;
    void wait.settled.then((value) => { result = value; });
    await Promise.resolve();
    expect(result).toBeUndefined();

    applyBackgroundShellEvents('/repo', [settledInBackground('sh_1')]);
    expect(await wait.settled).toBe('background');
  });

  test('resolves ended when the command ends first', async () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    const wait = waitForShellSettle('sh_1', 1000);
    applyBackgroundShellEvents('/repo', [ended('sh_1')]);
    expect(await wait.settled).toBe('ended');
  });

  test('resolves ended when a list read no longer has the command', async () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    const wait = waitForShellSettle('sh_1', 1000);
    replaceDirectoryShells('/repo', [], backgroundShellRevision());
    expect(await wait.settled).toBe('ended');
  });

  test('a settle and an end in one batch resolve background, with the command already gone from the index', async () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1'))]);
    const wait = waitForShellSettle('sh_1', 1000);
    applyBackgroundShellEvents('/repo', [settledInBackground('sh_1'), ended('sh_1')]);
    expect(await wait.settled).toBe('background');
    expect(ids()).toEqual([]);
  });

  test('rejects after the timeout, on a cancel and on a runtime switch, and a later event changes nothing', async () => {
    applyBackgroundShellEvents('/repo', [started(shell('sh_1')), started(shell('sh_2')), started(shell('sh_3'))]);
    const timedOut = waitForShellSettle('sh_1', 5);
    expect(await outcome(timedOut.settled)).toBe('rejected: The command did not move to the background in time.');
    const cancelled = waitForShellSettle('sh_2', 1000);
    cancelled.cancel();
    expect(await outcome(cancelled.settled)).toBe('rejected: Cancelled.');
    const switched = waitForShellSettle('sh_3', 1000);
    resetBackgroundShells();
    expect(await outcome(switched.settled)).toBe('rejected: The runtime changed.');

    // Nothing is left waiting: the events of a new wait resolve only that wait.
    const next = waitForShellSettle('sh_1', 1000);
    applyBackgroundShellEvents('/repo', [settledInBackground('sh_1'), settledInBackground('sh_2')]);
    expect(await next.settled).toBe('background');
  });
});


const backgroundCommand = (
  id: string,
  overrides: Partial<WireBackgroundCommand> = {},
): WireBackgroundCommand => ({
  id,
  command: `run ${id}`,
  status: 'running',
  startedAt: 1000,
  truncated: false,
  directory: '/repo',
  ...overrides,
});

const commandResources = (
  sessionId: string,
  backgroundCommands: WireBackgroundCommand[],
): SessionResourcesSnapshot => ({ sessionId, subagents: [], backgroundCommands });

const stateRecord = (sessionId: string, backgroundWork = true): SessionStateRecord => ({
  sessionId,
  directory: '/repo',
  lastActivityAt: 1,
  state: {
    execution: 'idle',
    runId: null,
    needsInput: null,
    completion: null,
    completionUnread: false,
    queuedCount: 0,
    backgroundWork,
  },
});

const backgroundCommandIds = () => [...useBackgroundShellsStore.getState().byId.values()]
  .filter((entry) => entry.source === 'background_command')
  .map((entry) => entry.id)
  .sort();

describe('background commands from resources', () => {
  test('a silent command appears on the first snapshot with its own directory', () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_silent')]));
    expect(backgroundCommandIds()).toEqual(['bg_silent']);
    expect(useBackgroundShellsStore.getState().byId.get('bg_silent')).toMatchObject({
      sessionID: 'ses_1',
      directory: '/repo',
      background: true,
      source: 'background_command',
    });
  });

  test('an old host without a command directory takes the session directory', () => {
    const { directory: _omitted, ...withoutDirectory } = backgroundCommand('bg_old');
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [withoutDirectory]), '/repo');
    expect(useBackgroundShellsStore.getState().byId.get('bg_old')?.directory).toBe('/repo');
  });

  test('a command the snapshot no longer lists ends as unknown', () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_gap')]));
    applySessionResourcesChanged('ses_1', commandResources('ses_1', []));
    expect(backgroundCommandIds()).toEqual([]);
    expect(useBackgroundShellsStore.getState().ended.get('bg_gap')?.status).toBe('unknown');
  });

  test('an ended command keeps its status, exit code and end time', () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [
      backgroundCommand('bg_exited'),
      backgroundCommand('bg_failed'),
      backgroundCommand('bg_stopped'),
    ]));
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [
      backgroundCommand('bg_exited', { status: 'exited', exitCode: 0, endedAt: 2000 }),
      backgroundCommand('bg_failed', { status: 'failed', exitCode: 2, endedAt: 3000 }),
      backgroundCommand('bg_stopped', { status: 'stopped', endedAt: 4000 }),
    ]));
    const ended = useBackgroundShellsStore.getState().ended;
    expect(ended.get('bg_exited')).toMatchObject({ status: 'exited', exit: 0, endedAt: 2000 });
    expect(ended.get('bg_failed')).toMatchObject({ status: 'failed', exit: 2, endedAt: 3000 });
    expect(ended.get('bg_stopped')).toMatchObject({ status: 'stopped', endedAt: 4000 });
  });

  test('a session deletion drops its commands and ignores a late snapshot', () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_deleted')]));
    forgetSessionBackgroundCommands('ses_1');
    expect(backgroundCommandIds()).toEqual([]);
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_late')]));
    expect(backgroundCommandIds()).toEqual([]);
  });

  test('a snapshot that resolves after a push does not overwrite it', async () => {
    let release: () => void = () => undefined;
    let markStarted: () => void = () => undefined;
    const readStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const pending = hydrateBackgroundCommands([stateRecord('ses_1')], () => new Promise<SessionResourcesSnapshot>((resolve) => {
      release = () => resolve(commandResources('ses_1', [backgroundCommand('bg_read')]));
      markStarted();
    }));
    await readStarted;
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_pushed')]));
    release();
    await pending;
    expect(backgroundCommandIds()).toEqual(['bg_pushed']);
  });

  test('one session failing keeps the other results', async () => {
    await hydrateBackgroundCommands(
      [stateRecord('ses_1'), stateRecord('ses_2')],
      (sessionId) => (
        sessionId === 'ses_1'
          ? Promise.reject(new Error('offline'))
          : Promise.resolve(commandResources('ses_2', [backgroundCommand('bg_two')]))
      ),
    );
    expect(backgroundCommandIds()).toEqual(['bg_two']);
  });

  test('a reconnect reads the state list and only the sessions with background work', async () => {
    const reads: string[] = [];
    await recoverBackgroundCommands(
      async () => ({ records: [stateRecord('ses_1', true), stateRecord('ses_2', false)] }),
      async (sessionId) => {
        reads.push(sessionId);
        return commandResources(sessionId, [backgroundCommand(`bg_${sessionId}`)]);
      },
    );
    expect(reads).toEqual(['ses_1']);
    expect(backgroundCommandIds()).toEqual(['bg_ses_1']);
  });

  test('a command already in the index is read again even when its session no longer reports background work', async () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_known')]));
    const reads: string[] = [];
    await recoverBackgroundCommands(
      async () => ({ records: [stateRecord('ses_1', false)] }),
      async (sessionId) => {
        reads.push(sessionId);
        return commandResources(sessionId, [backgroundCommand('bg_known')]);
      },
    );
    expect(reads).toEqual(['ses_1']);
    expect(backgroundCommandIds()).toEqual(['bg_known']);
  });

  test('the revision moves with every applied snapshot', () => {
    const before = backgroundCommandRevision('ses_1');
    applySessionResourcesChanged('ses_1', commandResources('ses_1', []));
    expect(backgroundCommandRevision('ses_1')).toBeGreaterThan(before);
  });
});


const sessionRecord = {
  id: 'ses_1',
  projectID: 'project',
  directory: '/repo',
  title: 'review',
  cost: 0,
  tokens: { input: 0, output: 0 },
  time: { created: 1, updated: 1 },
};

describe('live resource fallbacks', () => {
  afterEach(() => {
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
  });

  test('a live push without a command directory falls back to the session directory', () => {
    useGlobalSessionsStore.getState().upsertSessions([sessionRecord]);
    const { directory: _omitted, ...withoutDirectory } = backgroundCommand('bg_live');
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [withoutDirectory]));
    expect(useBackgroundShellsStore.getState().byId.get('bg_live')?.directory).toBe('/repo');
  });

  test('a terminal command seen for the first time is kept as ended', () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [
      backgroundCommand('bg_done', { status: 'exited', exitCode: 0, endedAt: 2000 }),
    ]), '/repo');
    expect(backgroundCommandIds()).toEqual([]);
    expect(useBackgroundShellsStore.getState().ended.get('bg_done')).toMatchObject({
      status: 'exited',
      exit: 0,
      endedAt: 2000,
    });
  });

  test('a missing log cannot hide a later running snapshot or replace a confirmed exit', () => {
    const command = backgroundCommand('bg_live');
    const snapshot = commandResources('ses_1', [command]);
    const { generation } = useBackgroundShellsStore.getState();
    applySessionResourcesChanged('ses_1', snapshot);
    observeBackgroundCommand('ses_1', command.id, generation, null);
    expect(backgroundCommandIds()).toEqual([]);
    applySessionResourcesChanged('ses_1', snapshot);
    expect(backgroundCommandIds()).toEqual([command.id]);
    expect(useBackgroundShellsStore.getState().ended.has(command.id)).toBe(false);
    observeBackgroundCommand('ses_1', command.id, generation, { ...command, status: 'failed', exitCode: 3 });
    applySessionResourcesChanged('ses_1', snapshot);
    expect(backgroundCommandIds()).toEqual([]);
    expect(useBackgroundShellsStore.getState().ended.get(command.id)?.status).toBe('failed');
    resetBackgroundShells();
    observeBackgroundCommand('ses_1', command.id, generation, command);
    expect(backgroundCommandIds()).toEqual([]);
  });

  test('a refresh that started before a terminal push cannot revive the command', async () => {
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [backgroundCommand('bg_live')]), '/repo');
    let release: (snapshot: SessionResourcesSnapshot) => void = () => undefined;
    let markStarted: () => void = () => undefined;
    const readStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const pending = refreshSessionBackgroundCommands('ses_1', () => new Promise((resolve) => {
      release = resolve;
      markStarted();
    }));
    await readStarted;
    applySessionResourcesChanged('ses_1', commandResources('ses_1', [
      backgroundCommand('bg_live', { status: 'exited', endedAt: 2000 }),
    ]), '/repo');
    release(commandResources('ses_1', [backgroundCommand('bg_live')]));
    await pending;
    expect(backgroundCommandIds()).toEqual([]);
    expect(useBackgroundShellsStore.getState().ended.get('bg_live')?.status).toBe('exited');
  });
});
