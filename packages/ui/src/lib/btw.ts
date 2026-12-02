import { permissionModeForNewSession, type PermissionMode } from '@/stores/utils/permissionAutoAccept';
import { useUIStore } from '@/stores/useUIStore';
import type { Message, Part, Session } from '@/lib/pi/model';
import { piClient, type SkillMentions } from '@/lib/pi/client';
import * as sessionActions from '@/sync/session-actions';
import {
  getBtwSessionIDFromMetadata,
  replaceBtwSessionLink,
  withBtwSessionLink,
  withBtwSessionMarker,
  withoutBtwSessionLink,
  withoutBtwSessionMarker,
} from '@/lib/sessionBtwMetadata';
import { useBtwStore } from '@/stores/useBtwStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSelectionStore } from '@/sync/selection-store';
import { getSyncChildStores, registerSessionDirectory } from '@/sync/sync-refs';
import { Binary } from '@/sync/binary';
import type { ContextPartMetadata } from '@/lib/messages/contextParts';
import type { AttachedFile } from '@/stores/types/sessionTypes';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { BTW_BOUNDARY_INSTRUCTION, BTW_PROMOTION_NOTICE } from './btwInstruction';

export class BtwCreateCancelledError extends Error {
  constructor() {
    super('btw session creation cancelled');
    this.name = 'BtwCreateCancelledError';
  }
}

type BtwOperation = { token: symbol; cancelled: boolean; done: Promise<void> };
const btwOperations = new Map<string, BtwOperation>();

export function cancelBtwOperation(parentSessionId: string): void {
  const operation = btwOperations.get(parentSessionId);
  if (operation) operation.cancelled = true;
  const panel = useBtwStore.getState().byParent[parentSessionId];
  if (panel?.creating) {
    useBtwStore.getState().setPanelState(parentSessionId, { cancelRequested: true, pending: false });
  }
}

export function waitForBtwOperation(parentSessionId: string): Promise<void> {
  return btwOperations.get(parentSessionId)?.done ?? Promise.resolve();
}

const isBtwOperationCancelled = (parentSessionId: string, operation: BtwOperation): boolean =>
  btwOperations.get(parentSessionId) !== operation || operation.cancelled;

export const btwPendingComposerKey = (parentSessionId: string): string => `btw-pending:${parentSessionId}`;

export const isBtwPendingComposerKey = (sessionId: string | null | undefined): boolean =>
  Boolean(sessionId?.startsWith('btw-pending:'));

export type StartBtwInput = {
  parentSessionId: string;
  expectedRuntimeKey?: string;
  question: string;
  directory: string;
  providerID: string;
  modelID: string;
  variant?: string | null;
  permissionMode?: PermissionMode;
  attachments?: AttachedFile[];
  additionalParts?: Array<{
    text: string;
    attachments?: AttachedFile[];
    synthetic?: boolean;
    metadata?: ContextPartMetadata;
  }>;
  skills?: SkillMentions;
};

export { BTW_BOUNDARY_INSTRUCTION, BTW_PROMOTION_NOTICE } from './btwInstruction';

export const buildBtwSyntheticTexts = (state: {
  isBtwActive: boolean;
  isPromotedBtwSession: boolean;
}): string[] => {
  if (state.isBtwActive) return [BTW_BOUNDARY_INSTRUCTION];
  return state.isPromotedBtwSession ? [BTW_PROMOTION_NOTICE] : [];
};

const btwBoundaryParts = (): Array<{ text: string; synthetic: true }> =>
  [{ text: BTW_BOUNDARY_INSTRUCTION, synthetic: true }];

const IN_FLIGHT_TAIL_LIMIT = 5;
const IN_FLIGHT_TEXT_LIMIT = 2000;
const IN_FLIGHT_INPUT_LIMIT = 300;
const IN_FLIGHT_RESULT_LIMIT = 1000;

const clipEnd = (text: string, limit: number): string =>
  text.length > limit ? `…${text.slice(text.length - limit)}` : text;
const clipStart = (text: string, limit: number): string =>
  text.length > limit ? `${text.slice(0, limit)}…` : text;

// external: https://github.com/anomalyco/host/tree/v2.3.0/packages/core/src/session Forks omit unfinished steps to avoid unanswered tool calls; the side question receives a text snapshot.
export const buildBtwInFlightNote = (
  records: ReadonlyArray<{ info: Message; parts: readonly Part[] }>,
): string | null => {
  const texts: string[] = [];
  const calls: string[] = [];
  const running = records
    .filter(({ info }) => info.role === 'assistant' && info.time.completed === undefined)
    .sort((a, b) => a.info.time.created - b.info.time.created);
  for (const { parts } of running) {
    for (const part of parts) {
      if (part.type === 'text' && part.text.trim()) texts.push(part.text.trim());
      if (part.type === 'tool') {
        const input = JSON.stringify(part.state.input ?? {});
        calls.push(`- ${part.tool} (${part.state.status})${input === '{}' ? '' : `: ${clipStart(input, IN_FLIGHT_INPUT_LIMIT)}`}`);
        const result = part.state.status === 'completed' ? part.state.output
          : part.state.status === 'error' ? part.state.error
            : '';
        if (result.trim()) calls.push(`  Result: ${clipEnd(result.trim(), IN_FLIGHT_RESULT_LIMIT)}`);
      }
    }
  }
  if (texts.length === 0 && calls.length === 0) return null;
  return [
    'When this btw session started, the main thread was in the middle of a step that is not in the inherited history. A snapshot of that step follows. It is reference only, and the main thread may have moved on since.',
    ...(texts.length > 0 ? ['Text written so far:', clipEnd(texts.join('\n\n'), IN_FLIGHT_TEXT_LIMIT)] : []),
    ...(calls.length > 0 ? ['Tool calls in that step, with their status at that moment:', ...calls] : []),
  ].join('\n');
};

export const btwSessionTitle = (question: string): string => `btw: ${question}`;

function insertForkIntoDirectoryStore(session: Session, directory: string): void {
  // external: https://github.com/anomalyco/host/tree/v2.3.0/packages/core/src/session Forks publish no session.created event, so the normalized directory store needs an explicit insert.
  const store = getSyncChildStores().getChild(directory);
  if (!store) return;
  const current = store.getState();
  const sessions = [...current.session];
  const searchResult = Binary.search(sessions, session.id, (s) => s.id);
  if (!searchResult.found) {
    sessions.splice(searchResult.index, 0, session);
    store.setState({ session: sessions });
  }
}

export async function preparePendingBtwSend(
  parentSessionId: string,
  expectedRuntimeKey: string,
  prepare: () => Promise<void>,
): Promise<symbol | null> {
  if (getRuntimeKey() !== expectedRuntimeKey) return null;
  const panels = useBtwStore.getState();
  const owner = panels.byParent[parentSessionId];
  if (owner?.creating || owner?.pendingSend) return null;
  const token = Symbol('btw-send');
  panels.setPanelState(parentSessionId, { pendingSend: token });
  try {
    await prepare();
  } catch (error) {
    if (useBtwStore.getState().byParent[parentSessionId]?.pendingSend === token) {
      panels.setPanelState(parentSessionId, { pendingSend: undefined });
    }
    throw error;
  }
  if (useBtwStore.getState().byParent[parentSessionId]?.pendingSend !== token) return null;
  if (getRuntimeKey() !== expectedRuntimeKey) {
    panels.clearPanelState(parentSessionId);
    return null;
  }
  return token;
}

export async function startBtwSession(input: StartBtwInput): Promise<Session> {
  const { setPanelState } = useBtwStore.getState();
  if (useBtwStore.getState().byParent[input.parentSessionId]?.creating) {
    throw new Error('btw session creation already in progress');
  }
  const expectedRuntimeKey = input.expectedRuntimeKey ?? getRuntimeKey();
  if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  const operation: BtwOperation = { token: Symbol('btw-create'), cancelled: false, done };
  btwOperations.set(input.parentSessionId, operation);
  const checkCancelled = () => {
    if (isBtwOperationCancelled(input.parentSessionId, operation)) throw new BtwCreateCancelledError();
  };
  if (useBtwStore.getState().byParent[input.parentSessionId]?.cancelRequested) {
    useBtwStore.getState().clearPanelState(input.parentSessionId);
  }
  setPanelState(input.parentSessionId, { creating: true });
  try {
    await sessionActions.waitForConnectionOrThrow();
    checkCancelled();
    if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
    // external: https://github.com/anomalyco/host/tree/v2.3.0/packages/core/src/session Fork at HEAD copies settled records only; unfinished work reaches the first question as fresh server-read text.
    const parentTail = await piClient.getSessionMessages(input.parentSessionId, { limit: IN_FLIGHT_TAIL_LIMIT }, input.directory);
    checkCancelled();
    if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
    const inFlightNote = buildBtwInFlightNote(parentTail.items);
    const tree = await piClient.getSessionTree(input.parentSessionId, input.directory);
    checkCancelled();
    if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
    const entryId = tree.safeForkEntryId === undefined ? tree.leafId : tree.safeForkEntryId;
    if (!entryId) throw new sessionActions.NothingToForkError();
    const forked = await piClient.forkSession(input.parentSessionId, { entryId, directory: input.directory });

    const sessionDirectory = forked.directory || input.directory;
    try {
      checkCancelled();
      if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
      registerSessionDirectory(forked.id, sessionDirectory);
      const selections = useSelectionStore.getState();
      selections.saveSessionModelSelection(forked.id, input.providerID, input.modelID);
      const permissionMode = permissionModeForNewSession(
        input.permissionMode,
        false,
        useUIStore.getState().permissionDefaultMode,
      );
      if (permissionMode !== undefined) {
        const { usePermissionStore } = await import('@/stores/permissionStore');
        if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
        const write = usePermissionStore.getState().setSessionMode(forked.id, permissionMode);
        if (input.permissionMode !== undefined) await write;
        else await write.catch((error) => console.warn('Failed to apply the default permission mode to the btw fork:', error));
        if (getRuntimeKey() !== expectedRuntimeKey) throw new Error('runtime changed');
      }
      const newestCloned = await piClient.getSessionMessages(forked.id, { limit: 1 }, sessionDirectory);
      const boundaryMessageID = newestCloned.items[newestCloned.items.length - 1]?.info.id ?? null;

      const marked = await sessionActions.patchSessionMetadata(forked.id, sessionDirectory, (metadata) =>
        withBtwSessionMarker(metadata, input.parentSessionId, boundaryMessageID), expectedRuntimeKey);
      insertForkIntoDirectoryStore(marked, sessionDirectory);
      void sessionActions.updateSessionTitle(forked.id, btwSessionTitle(input.question), {
        directory: sessionDirectory,
        expectedRuntimeKey,
      }).catch(() => undefined);

      checkCancelled();
      let previousBtwSessionId: string | null = null;
      await sessionActions.patchSessionMetadata(input.parentSessionId, input.directory, (metadata) => {
        const existing = getBtwSessionIDFromMetadata(metadata);
        previousBtwSessionId = existing && existing !== forked.id ? existing : null;
        return withBtwSessionLink(metadata, forked.id);
      }, expectedRuntimeKey);

      try {
        checkCancelled();
        await useSessionUIStore.getState().sendMessage(
          input.question,
          input.providerID,
          input.modelID,
          input.attachments ?? [],
          [
            ...btwBoundaryParts(),
            ...(inFlightNote ? [{ text: inFlightNote, synthetic: true }] : []),
            ...(input.additionalParts ?? []),
          ],
          input.variant ?? undefined,
          'normal',
          {
            target: { runtimeKey: expectedRuntimeKey, sessionId: forked.id, directory: sessionDirectory },
            sessionId: forked.id,
            directory: sessionDirectory,
            displayText: input.question,
            skills: input.skills,
          },
        );
        checkCancelled();
      } catch (error) {
        await sessionActions.patchSessionMetadata(input.parentSessionId, input.directory, (metadata) =>
          replaceBtwSessionLink(metadata, forked.id, previousBtwSessionId), expectedRuntimeKey).catch(() => undefined);
        throw error;
      }
      if (previousBtwSessionId) {
        void sessionActions.deleteSession(previousBtwSessionId, { expectedRuntimeKey }).catch(() => undefined);
      }
    } catch (error) {
      await sessionActions.deleteSession(forked.id, { expectedRuntimeKey }).catch(() => undefined);
      throw error;
    }
    return forked;
  } finally {
    const ownsOperation = btwOperations.get(input.parentSessionId) === operation;
    if (ownsOperation) btwOperations.delete(input.parentSessionId);
    if (ownsOperation && getRuntimeKey() === expectedRuntimeKey) {
      if (operation.cancelled) useBtwStore.getState().clearPanelState(input.parentSessionId);
      else setPanelState(input.parentSessionId, { creating: false });
    }
    resolveDone();
  }
}

export function filterBtwTailMessages(
  records: Array<{ info: Message; parts: Part[] }>,
  boundaryMessageID: string | null,
): Array<{ info: Message; parts: Part[] }> {
  if (!boundaryMessageID) return records;
  const boundaryIndex = records.findIndex((record) => record.info.id === boundaryMessageID);
  return boundaryIndex < 0 ? records : records.slice(boundaryIndex + 1);
}

export type BtwSessionRef = {
  parentSessionId: string;
  btwSessionId: string;
  directory: string;
};

const destroyInFlight = new Map<string, Promise<boolean>>();

const destroyOperationKey = (parentSessionId: string): string => `${getRuntimeKey()}\u0000${parentSessionId}`;

export function destroyBtwSession(ref: BtwSessionRef): Promise<boolean> {
  const operationKey = destroyOperationKey(ref.parentSessionId);
  const existing = destroyInFlight.get(operationKey);
  if (existing) return existing;
  if (useBtwStore.getState().byParent[ref.parentSessionId]?.promoting) {
    return Promise.resolve(false);
  }

  const { setPanelState } = useBtwStore.getState();
  setPanelState(ref.parentSessionId, { destroying: true, destroyFailed: false });
  const task = (async () => {
    let completed = false;
    try {
      let removed = false;
      try {
        removed = await sessionActions.deleteSession(ref.btwSessionId);
      } catch {
        removed = false;
      }
      if (!removed) return false;
      const unlinked = await sessionActions.patchSessionMetadata(ref.parentSessionId, ref.directory, (metadata) =>
        withoutBtwSessionLink(metadata, ref.btwSessionId)).then(() => true).catch(() => false);
      if (!unlinked) return false;
      completed = true;
      return true;
    } finally {
      if (completed) {
        useBtwStore.getState().clearPanelState(ref.parentSessionId);
      } else {
        useBtwStore.getState().setPanelState(ref.parentSessionId, { destroyFailed: true });
      }
    }
  })();
  destroyInFlight.set(operationKey, task);
  const release = () => { destroyInFlight.delete(operationKey); };
  void task.then(release, release);
  return task;
}

export async function promoteBtwSession(ref: BtwSessionRef): Promise<void> {
  if (destroyInFlight.has(destroyOperationKey(ref.parentSessionId))) {
    throw new Error('btw is being closed');
  }
  const expectedRuntimeKey = getRuntimeKey();
  useBtwStore.getState().setPanelState(ref.parentSessionId, { promoting: true });
  let originalForkMetadata: Parameters<typeof withoutBtwSessionMarker>[0] | null = null;
  await sessionActions.patchSessionMetadata(ref.btwSessionId, ref.directory, (metadata) => {
    originalForkMetadata = metadata;
    return withoutBtwSessionMarker(metadata);
  }, expectedRuntimeKey);
  try {
    await sessionActions.patchSessionMetadata(ref.parentSessionId, ref.directory, (metadata) =>
      withoutBtwSessionLink(metadata, ref.btwSessionId), expectedRuntimeKey);
  } catch (error) {
    useBtwStore.getState().setPanelState(ref.parentSessionId, { promoting: false });
    const metadataToRestore = originalForkMetadata;
    if (metadataToRestore) {
      await sessionActions.patchSessionMetadata(ref.btwSessionId, ref.directory, () => metadataToRestore, expectedRuntimeKey)
        .catch(() => undefined);
    }
    throw error;
  }
  useBtwStore.getState().clearPanelState(ref.parentSessionId);
  useSessionUIStore.getState().setCurrentSession(ref.btwSessionId);
}
