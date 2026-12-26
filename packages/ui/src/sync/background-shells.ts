import { useCallback } from 'react';
import { create } from 'zustand';
import { readBackgroundShellIDFromMetadata, readShellCancellation, type RunningShell, type ShellEnd } from '@/lib/chat/background-shell';
import type { SessionResourcesSnapshot, SessionStateRecord, WireBackgroundCommand } from '@pialo/contracts';
import type { SyncEvent } from '@/lib/pi/events';
import { normalizeProjectPath } from '@/lib/projectResolution';
import { isSubagentChildSession } from '@/lib/chat/subagentList';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useBackgroundImagesStore } from './background-images';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import {
  applyBackgroundSubagentResources,
  useBackgroundSubagentsStore,
} from './background-subagents';


export type TrackedShellSource = 'shell' | 'background_command';

export type TrackedShell = RunningShell & {
  directory: string;
  background: boolean;
  source: TrackedShellSource;
};

type EndedShellStatus = 'exited' | 'timeout' | 'killed' | 'stopped' | 'failed' | 'unknown';

type EndedShell = TrackedShell & {
  status: EndedShellStatus;
  exit?: number;
  endedAt: number;
};

type BackgroundShellsState = {
  generation: number;
  byId: ReadonlyMap<string, TrackedShell>;
  sessionIds: ReadonlySet<string>;
  ended: ReadonlyMap<string, EndedShell>;
};

const EMPTY_SESSION_IDS: ReadonlySet<string> = new Set();
export const ENDED_SHELLS_MAX = 200;

export const useBackgroundShellsStore = create<BackgroundShellsState>(() => ({
  generation: 0,
  byId: new Map(),
  sessionIds: EMPTY_SESSION_IDS,
  ended: new Map(),
}));

const normalizeDirectory = (directory: string): string => normalizeProjectPath(directory) ?? directory;

let revision = 0;
const touchedAt = new Map<string, number>();
const MAX_TOUCHED = 500;

const touch = (shellID: string): void => {
  revision += 1;
  touchedAt.delete(shellID);
  touchedAt.set(shellID, revision);
  if (touchedAt.size > MAX_TOUCHED) {
    const oldest = touchedAt.keys().next().value;
    if (oldest !== undefined) touchedAt.delete(oldest);
  }
};

const touchedSince = (shellID: string, since: number): boolean => (touchedAt.get(shellID) ?? 0) > since;

const settledInBackground = new Set<string>();
const forgottenCommandSessions = new Set<string>();
const resourceRevisionBySession = new Map<string, number>();
let resourceRevision = 0;

const rememberSettledInBackground = (shellID: string): void => {
  settledInBackground.add(shellID);
  if (settledInBackground.size > MAX_TOUCHED) {
    const oldest = settledInBackground.values().next().value;
    if (oldest !== undefined) settledInBackground.delete(oldest);
  }
};

const backgroundedShellID = (payload: SyncEvent): string | undefined => {
  if (payload.type !== 'message.tool.transition') return undefined;
  const { transition } = payload.properties;
  if (transition.kind !== 'success' || transition.metadata?.shellID === undefined) return undefined;
  return readBackgroundShellIDFromMetadata(transition.metadata);
};

const sessionIdsOf = (byId: ReadonlyMap<string, TrackedShell>, previous: ReadonlySet<string>): ReadonlySet<string> => {
  const next = new Set<string>();
  for (const shell of byId.values()) next.add(shell.sessionID);
  const same = next.size === previous.size && [...next].every((id) => previous.has(id));
  return same ? previous : next;
};

const publish = (byId: Map<string, TrackedShell>, ended: ReadonlyMap<string, EndedShell> | null): void => {
  const state = useBackgroundShellsStore.getState();
  useBackgroundShellsStore.setState({ byId, sessionIds: sessionIdsOf(byId, state.sessionIds), ended: ended ?? state.ended });
};

const stopNoted = new Set<string>();

const rememberStopNoted = (shellID: string): void => {
  stopNoted.add(shellID);
  if (stopNoted.size > MAX_TOUCHED) {
    const oldest = stopNoted.values().next().value;
    if (oldest !== undefined) stopNoted.delete(oldest);
  }
};

const endedFrom = (shell: TrackedShell, end: ShellEnd | null, endedAt: number): EndedShell => {
  if (end === null) return { ...shell, status: 'unknown', endedAt };
  if (end.kind === 'removed' || (end.exit === undefined && stopNoted.has(shell.id))) return { ...shell, status: 'stopped', endedAt };
  return end.exit === undefined
    ? { ...shell, status: end.status, endedAt }
    : { ...shell, status: end.status, exit: end.exit, endedAt };
};

const withEnded = (ended: ReadonlyMap<string, EndedShell>, added: readonly EndedShell[]): ReadonlyMap<string, EndedShell> => {
  const next = new Map(ended);
  for (const shell of added) {
    next.delete(shell.id);
    next.set(shell.id, shell);
  }
  for (const id of next.keys()) {
    if (next.size <= ENDED_SHELLS_MAX) break;
    next.delete(id);
  }
  return next;
};

const sameShell = (left: TrackedShell | undefined, right: TrackedShell): boolean => (
  left !== undefined
  && left.directory === right.directory
  && left.sessionID === right.sessionID
  && left.command === right.command
  && left.file === right.file
  && left.startedAt === right.startedAt
  && left.background === right.background
  && left.source === right.source
);

type SettleOutcome = 'background' | 'ended';
type SettleWaiter = { resolve: (outcome: SettleOutcome) => void; reject: (error: Error) => void };
type ShellSettleWait = { settled: Promise<SettleOutcome>; cancel: () => void };
const settleWaiters = new Map<string, SettleWaiter>();


export const waitForShellSettle = (shellID: string, timeoutMs: number): ShellSettleWait => {
  settleWaiters.get(shellID)?.reject(new Error('Replaced by a newer wait for the same command.'));
  let cancel = (): void => {};
  const settled = new Promise<SettleOutcome>((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      if (settleWaiters.get(shellID) === waiter) settleWaiters.delete(shellID);
      settle();
    };
    const waiter: SettleWaiter = {
      resolve: (outcome) => finish(() => resolve(outcome)),
      reject: (error) => finish(() => reject(error)),
    };
    const timer = setTimeout(() => waiter.reject(new Error('The command did not move to the background in time.')), timeoutMs);
    settleWaiters.set(shellID, waiter);
    cancel = () => waiter.reject(new Error('Cancelled.'));
  });
  return { settled, cancel };
};

export const applyBackgroundShellEvents = (rawDirectory: string, payloads: readonly SyncEvent[]): void => {
  let draft: Map<string, TrackedShell> | null = null;
  const ended: EndedShell[] = [];
  const settled: Array<[string, SettleOutcome]> = [];
  const current = (): ReadonlyMap<string, TrackedShell> => draft ?? useBackgroundShellsStore.getState().byId;
  for (const payload of payloads) {
    if (payload.type === 'shell.started') {
      const { id } = payload.properties.shell;
      const background = current().get(id)?.background ?? settledInBackground.has(id);
      const shell: TrackedShell = {
        ...payload.properties.shell,
        directory: normalizeDirectory(rawDirectory),
        background,
        source: 'shell',
      };
      touch(shell.id);
      if (sameShell(current().get(shell.id), shell)) continue;
      draft ??= new Map(current());
      draft.set(shell.id, shell);
      continue;
    }
    if (payload.type === 'shell.ended') {
      const { shellID, end, endedAt } = payload.properties;
      touch(shellID);
      settledInBackground.delete(shellID);
      if (settleWaiters.has(shellID)) settled.push([shellID, 'ended']);
      const tracked = current().get(shellID);
      if (!tracked) continue;
      draft ??= new Map(current());
      draft.delete(shellID);
      ended.push(endedFrom(tracked, end, endedAt));
      stopNoted.delete(shellID);
      continue;
    }
    if (payload.type === 'message.updated') {
      const stopped = readShellCancellation(payload.properties.info);
      if (stopped) stopped.shellIDs.forEach(rememberStopNoted);
      continue;
    }
    const backgroundedID = backgroundedShellID(payload);
    if (backgroundedID === undefined) continue;
    if (settleWaiters.has(backgroundedID)) settled.push([backgroundedID, 'background']);
    const tracked = current().get(backgroundedID);
    if (!tracked) {
      rememberSettledInBackground(backgroundedID);
      continue;
    }
    if (tracked.background) continue;
    draft ??= new Map(current());
    draft.set(backgroundedID, { ...tracked, background: true });
  }
  if (draft) publish(draft, ended.length > 0 ? withEnded(useBackgroundShellsStore.getState().ended, ended) : null);
  for (const [shellID, outcome] of settled) settleWaiters.get(shellID)?.resolve(outcome);
};

export const replaceDirectoryShells = (rawDirectory: string, shells: readonly RunningShell[], since: number): void => {
  const directory = normalizeDirectory(rawDirectory);
  const state = useBackgroundShellsStore.getState();
  let draft: Map<string, TrackedShell> | null = null;
  const ended: EndedShell[] = [];
  const listed = new Set(shells.map((shell) => shell.id));
  for (const [id, shell] of state.byId) {
    if (shell.directory !== directory || listed.has(id) || touchedSince(id, since)) continue;
    draft ??= new Map(state.byId);
    draft.delete(id);
    ended.push(endedFrom(shell, null, Date.now()));
  }
  for (const listedShell of shells) {
    if (touchedSince(listedShell.id, since)) continue;
    const existing = state.byId.get(listedShell.id);
    const shell: TrackedShell = {
      ...listedShell,
      directory,
      background: existing?.background ?? true,
      source: existing?.source ?? 'shell',
    };
    if (sameShell(state.byId.get(shell.id), shell)) continue;
    draft ??= new Map(state.byId);
    draft.set(shell.id, shell);
  }
  if (draft) publish(draft, ended.length > 0 ? withEnded(state.ended, ended) : null);
  for (const shell of ended) settleWaiters.get(shell.id)?.resolve('ended');
};

export const backgroundShellRevision = (): number => revision;

export const directoriesWithRunningShells = (): string[] => {
  const directories = new Set<string>();
  for (const shell of useBackgroundShellsStore.getState().byId.values()) directories.add(shell.directory);
  return [...directories];
};

export const hasRunningShell = (sessionId: string): boolean => (
  useBackgroundShellsStore.getState().sessionIds.has(sessionId)
);

export const resetBackgroundShells = (): void => {
  revision = 0;
  touchedAt.clear();
  settledInBackground.clear();
  stopNoted.clear();
  resourceRevisionBySession.clear();
  forgottenCommandSessions.clear();
  for (const waiter of [...settleWaiters.values()]) waiter.reject(new Error('The runtime changed.'));
  useBackgroundShellsStore.setState((state) => ({ generation: state.generation + 1, byId: new Map(), sessionIds: EMPTY_SESSION_IDS, ended: new Map() }));
};

export const sessionsInTree = (
  sessionIds: Iterable<string>,
  rootId: string,
  parentOf: (sessionId: string) => string | undefined,
): string[] => {
  const inTree: string[] = [];
  for (const sessionId of sessionIds) {
    const seen = new Set<string>();
    let current: string | undefined = sessionId;
    while (current !== undefined && !seen.has(current)) {
      if (current === rootId) {
        inTree.push(sessionId);
        break;
      }
      seen.add(current);
      current = parentOf(current);
    }
  }
  return inTree.sort();
};

export const backgroundShellsOfSessions = (
  byId: ReadonlyMap<string, TrackedShell>,
  sessionIds: ReadonlySet<string>,
): TrackedShell[] => {
  const shells: TrackedShell[] = [];
  for (const shell of byId.values()) {
    if (shell.background && sessionIds.has(shell.sessionID)) shells.push(shell);
  }
  return shells.sort((left, right) => left.startedAt - right.startedAt || left.id.localeCompare(right.id));
};

export type BackgroundTaskEntry = {
  id: string;
  kind: 'background_command' | 'shell' | 'image';
  ownerSessionId: string;
  command: string;
  description?: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  startedAt: number;
  endedAt?: number;
  directory?: string;
};

export type BackgroundTaskSnapshots = {
  shellsById?: ReadonlyMap<string, TrackedShell>;
  shellSessionIds?: ReadonlySet<string>;
  endedShells?: ReadonlyMap<string, EndedShell>;
  imagesById?: ReadonlyMap<string, { id: string; sessionID: string; path: string; model?: string; startedAt: number }>;
  imageSessionIds?: ReadonlySet<string>;
  entityById?: ReadonlyMap<string, { id: string; parentID?: string | null; kind?: string | null }>;
};

export const sessionTreeBackgroundTasks = (
  rootSessionId: string,
  snapshots?: BackgroundTaskSnapshots,
): BackgroundTaskEntry[] => {
  if (!rootSessionId) return [];
  const entityById = snapshots?.entityById ?? useGlobalSessionsStore.getState().entityById;
  const parentOf = (id: string): string | undefined => {
    const session = entityById.get(id);
    return isSubagentChildSession(session) ? session?.parentID ?? undefined : undefined;
  };
  const shellState = useBackgroundShellsStore.getState();
  const imageState = useBackgroundImagesStore.getState();
  const shellsById = snapshots?.shellsById ?? shellState.byId;
  const endedShells = snapshots?.endedShells ?? shellState.ended;
  const imagesById = snapshots?.imagesById ?? imageState.byId;
  const candidateSessionIds = new Set<string>();
  if (snapshots?.shellSessionIds) {
    for (const id of snapshots.shellSessionIds) candidateSessionIds.add(id);
  } else {
    for (const shell of shellsById.values()) {
      if (shell.background) candidateSessionIds.add(shell.sessionID);
    }
  }
  for (const ended of endedShells.values()) candidateSessionIds.add(ended.sessionID);
  if (snapshots?.imageSessionIds) {
    for (const id of snapshots.imageSessionIds) candidateSessionIds.add(id);
  } else {
    for (const image of imagesById.values()) candidateSessionIds.add(image.sessionID);
  }
  const treeIds = new Set(sessionsInTree(candidateSessionIds, rootSessionId, parentOf));
  if (treeIds.size === 0) return [];

  const entries: BackgroundTaskEntry[] = [];
  for (const shell of shellsById.values()) {
    if (!shell.background || !treeIds.has(shell.sessionID)) continue;
    entries.push({
      id: shell.id,
      kind: shell.source,
      ownerSessionId: shell.sessionID,
      command: shell.command,
      status: 'running',
      startedAt: shell.startedAt,
      directory: shell.directory,
    });
  }
  for (const ended of endedShells.values()) {
    if (!treeIds.has(ended.sessionID)) continue;
    entries.push({
      id: ended.id,
      kind: ended.source,
      ownerSessionId: ended.sessionID,
      command: ended.command,
      status: ended.status === 'failed'
        ? 'failed'
        : ended.status === 'stopped' || ended.status === 'killed'
          ? 'stopped'
          : 'completed',
      startedAt: ended.startedAt,
      endedAt: ended.endedAt,
      directory: ended.directory,
    });
  }
  for (const image of imagesById.values()) {
    if (!treeIds.has(image.sessionID)) continue;
    entries.push({
      id: image.id,
      kind: 'image',
      ownerSessionId: image.sessionID,
      command: image.path,
      description: image.model,
      status: 'running',
      startedAt: image.startedAt,
    });
  }
  return entries.sort((left, right) => right.startedAt - left.startedAt || left.id.localeCompare(right.id));
};

export const useRunningShell = (shellID: string | undefined): TrackedShell | undefined => (
  useBackgroundShellsStore(useCallback((state) => (shellID ? state.byId.get(shellID) : undefined), [shellID]))
);

export const backgroundCommandRevision = (sessionId: string): number => (
  resourceRevisionBySession.get(sessionId) ?? 0
);

export const forgetSessionBackgroundCommands = (sessionId: string): void => {
  forgottenCommandSessions.add(sessionId);
  resourceRevisionBySession.delete(sessionId);
  const state = useBackgroundShellsStore.getState();
  let draft: Map<string, TrackedShell> | null = null;
  for (const [id, shell] of state.byId) {
    if (shell.sessionID !== sessionId || shell.source !== 'background_command') continue;
    draft ??= new Map(state.byId);
    draft.delete(id);
  }
  if (draft) publish(draft, null);
};

export const applySessionResourcesChanged = (
  sessionId: string,
  resources: SessionResourcesSnapshot,
  fallbackDirectory?: string,
): void => {
  if (forgottenCommandSessions.has(sessionId)) return;
  applyBackgroundSubagentResources(sessionId, resources);
  resourceRevisionBySession.set(sessionId, ++resourceRevision);
  updateSessionCommands(sessionId, resources.backgroundCommands, fallbackDirectory);
};

export const observeBackgroundCommand = (
  sessionId: string,
  commandId: string,
  generation: number,
  command: WireBackgroundCommand | null,
): void => {
  const state = useBackgroundShellsStore.getState();
  if (generation !== state.generation || forgottenCommandSessions.has(sessionId)) return;
  const current = state.byId.get(commandId);
  const ended = state.ended.get(commandId);
  if (current && (current.sessionID !== sessionId || current.source !== 'background_command')) return;
  if (ended && (ended.sessionID !== sessionId || ended.status !== 'unknown')) return;
  if (command === null && !current) return;
  if (command && (command.id !== commandId || (command.status === 'running' && (current || ended)))) return;
  updateSessionCommands(sessionId, command ? [command] : [], undefined, commandId);
};

function updateSessionCommands(
  sessionId: string,
  commands: readonly WireBackgroundCommand[],
  fallbackDirectory?: string,
  onlyId?: string,
): void {
  const state = useBackgroundShellsStore.getState();
  let draft: Map<string, TrackedShell> | null = null;
  const ended: EndedShell[] = [];
  let retained: Map<string, EndedShell> | undefined;
  const listed = new Set(commands.map((command) => command.id));
  for (const [id, shell] of state.byId) {
    if (onlyId !== undefined && id !== onlyId) continue;
    if (shell.sessionID !== sessionId || shell.source !== 'background_command' || listed.has(id)) continue;
    draft ??= new Map(state.byId);
    draft.delete(id);
    ended.push({ ...shell, status: 'unknown', endedAt: Date.now() });
  }
  for (const command of commands) {
    const existing = (draft ?? state.byId).get(command.id);
    const sessionDirectory = useGlobalSessionsStore.getState().entityById.get(sessionId)?.directory;
    const directory = normalizeDirectory(
      command.directory ?? fallbackDirectory ?? sessionDirectory ?? existing?.directory ?? '',
    );
    if (command.status === 'running') {
      const previous = state.ended.get(command.id);
      if (previous) {
        if (previous.status !== 'unknown') continue;
        retained ??= new Map(state.ended);
        retained.delete(command.id);
      }
      const shell: TrackedShell = {
        id: command.id,
        sessionID: sessionId,
        command: command.command,
        file: '',
        startedAt: command.startedAt,
        directory,
        background: true,
        source: 'background_command',
      };
      if (existing && sameShell(existing, shell)) continue;
      draft ??= new Map(state.byId);
      draft.set(command.id, shell);
      continue;
    }
    if (existing && existing.source !== 'background_command') continue;
    if (existing) {
      draft ??= new Map(state.byId);
      draft.delete(command.id);
    }
    const tracked = existing ?? {
      id: command.id,
      sessionID: sessionId,
      command: command.command,
      file: '',
      startedAt: command.startedAt,
      directory,
      background: true,
      source: 'background_command' as const,
    };
    ended.push({
      ...tracked,
      status: command.status === 'failed' ? 'failed' : command.status === 'stopped' ? 'stopped' : 'exited',
      ...(command.exitCode === undefined ? {} : { exit: command.exitCode }),
      endedAt: command.endedAt ?? Date.now(),
    });
  }
  if (draft || ended.length > 0) {
    const history = retained ?? state.ended;
    publish(draft ?? new Map(state.byId), ended.length > 0 ? withEnded(history, ended) : history);
  }
}

type BackgroundCommandReader = (sessionId: string) => Promise<SessionResourcesSnapshot>;

export const refreshSessionBackgroundCommands = async (
  sessionId: string,
  readResources: BackgroundCommandReader,
  recovery?: { directory: string | undefined },
): Promise<void> => {
  if (forgottenCommandSessions.has(sessionId)) return;
  const generationAtStart = useBackgroundShellsStore.getState().generation;
  const revisionAtStart = backgroundCommandRevision(sessionId);
  let snapshot: SessionResourcesSnapshot | undefined;
  try {
    snapshot = await runBackgroundNetworkTask(() => readResources(sessionId), recovery ? 'normal' : 'active-session');
  } catch {
    return;
  }
  if (snapshot === undefined || snapshot.sessionId !== sessionId) return;
  if (useBackgroundShellsStore.getState().generation !== generationAtStart) return;
  if (backgroundCommandRevision(sessionId) !== revisionAtStart) return;
  applySessionResourcesChanged(sessionId, snapshot, recovery?.directory);
};

const recoverFromRecords = async (
  records: readonly SessionStateRecord[],
  readResources: BackgroundCommandReader,
): Promise<void> => {
  const directoryOf = new Map(records.map((record) => [record.sessionId, record.directory]));
  const sessionIds = new Set<string>();
  for (const record of records) {
    if (record.state.backgroundWork) sessionIds.add(record.sessionId);
  }
  for (const shell of useBackgroundShellsStore.getState().byId.values()) {
    if (shell.source === 'background_command') sessionIds.add(shell.sessionID);
  }
  for (const sessionId of useBackgroundSubagentsStore.getState().sessionIds) {
    sessionIds.add(sessionId);
  }
  await Promise.all([...sessionIds].map((sessionId) => (
    refreshSessionBackgroundCommands(sessionId, readResources, { directory: directoryOf.get(sessionId) })
  )));
};

export const hydrateBackgroundCommands = (
  records: readonly SessionStateRecord[],
  readResources: BackgroundCommandReader,
): Promise<void> => recoverFromRecords(records, readResources);

export const recoverBackgroundCommands = async (
  readStateList: () => Promise<{ records: readonly SessionStateRecord[] }>,
  readResources: BackgroundCommandReader,
): Promise<void> => {
  const stateList = await runBackgroundNetworkTask(readStateList);
  if (stateList === undefined) return;
  await recoverFromRecords(stateList.records, readResources);
};
