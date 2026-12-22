import { create } from 'zustand';
import type { SyncEvent } from '@/lib/pi/events';
import { normalizeProjectPath } from '@/lib/projectResolution';
import type { FormRequest, PermissionRequest } from '@/lib/pi/model';
import type { HostSessionStatusSnapshot } from '@/lib/chat/session-status';

export type BlockingPermissionRequest = Pick<PermissionRequest, 'id' | 'sessionID' | 'action' | 'resources' | 'save'>;
export type BlockingFormRequest = Pick<FormRequest, 'id' | 'sessionID' | 'title'>;

export type BlockingPiQuestion = {
  id: string;
  sessionID: string;
  title: string;
};

export type BlockingDialogRequest = {
  id: string;
  sessionID: string;
};

type PendingBlockingRequests = {
  directory: string;
  permissions: readonly BlockingPermissionRequest[];
  forms: readonly BlockingFormRequest[];
  questions: readonly BlockingPiQuestion[];
  dialogs: readonly BlockingDialogRequest[];
};

type GlobalBlockingRequestsState = {
  bySession: ReadonlyMap<string, PendingBlockingRequests>;
};

export type BlockingRequestKinds = { hasPermission: boolean; hasForm: boolean };

const EMPTY: readonly never[] = [];
type BlockingRequestSettlement = Extract<SyncEvent, { type: 'permission.replied' | 'form.settled' | 'session.deleted' }>;
const snapshotObservers = new Set<(event: BlockingRequestSettlement) => void>();

const recordSettlement = (event: BlockingRequestSettlement): void => {
  for (const observe of snapshotObservers) observe(event);
};

export const useGlobalBlockingRequestsStore = create<GlobalBlockingRequestsState>(() => ({
  bySession: new Map(),
}));

export const resetGlobalBlockingRequests = (): void => {
  snapshotObservers.clear();
  useGlobalBlockingRequestsStore.setState({ bySession: new Map() });
};

const normalizeDirectory = (directory: string): string => normalizeProjectPath(directory) ?? directory;

const toBlockingPermission = ({ id, sessionID, action, resources, save }: PermissionRequest): BlockingPermissionRequest => (
  { id, sessionID, action, resources, save }
);
const toBlockingForm = ({ id, sessionID, title }: FormRequest): BlockingFormRequest => ({ id, sessionID, title });

const upsertRequest = <T extends { id: string }>(list: readonly T[], request: T): readonly T[] | null => {
  const index = list.findIndex((entry) => entry.id === request.id);
  if (index === -1) return [...list, request];
  if (JSON.stringify(list[index]) === JSON.stringify(request)) return null;
  const next = [...list];
  next[index] = request;
  return next;
};

const withoutRequest = <T extends { id: string }>(list: readonly T[], requestId: string | undefined): readonly T[] | null => {
  if (!requestId) return list.length === 0 ? null : EMPTY;
  const next = list.filter((entry) => entry.id !== requestId);
  return next.length === list.length ? null : next;
};

type Draft = Map<string, PendingBlockingRequests>;

type BlockingRequest =
  | { kind: 'permission'; request: BlockingPermissionRequest }
  | { kind: 'form'; request: BlockingFormRequest };

class Reducer {
  private draft: Draft | null = null;

  constructor(private readonly state: GlobalBlockingRequestsState) {}

  current(sessionId: string): PendingBlockingRequests | undefined {
    return (this.draft ?? this.state.bySession).get(sessionId);
  }

  write(sessionId: string, entry: PendingBlockingRequests): void {
    this.draft ??= new Map(this.state.bySession);
    if (entry.permissions.length === 0 && entry.forms.length === 0 && entry.questions.length === 0 && entry.dialogs.length === 0) this.draft.delete(sessionId);
    else this.draft.set(sessionId, entry);
  }

  ask(directory: string, sessionId: string, request: BlockingRequest): void {
    const existing = this.current(sessionId) ?? { directory, permissions: EMPTY, forms: EMPTY, questions: EMPTY, dialogs: EMPTY };
    const permissions = request.kind === 'permission' ? upsertRequest(existing.permissions, request.request) : null;
    const forms = request.kind === 'form' ? upsertRequest(existing.forms, request.request) : null;
    if (!permissions && !forms && existing.directory === directory) return;
    this.write(sessionId, {
      directory,
      permissions: permissions ?? existing.permissions,
      forms: forms ?? existing.forms,
      questions: existing.questions,
      dialogs: existing.dialogs,
    });
  }

  settle(kind: 'permissions' | 'forms', sessionId: string, requestId: string | undefined): void {
    const existing = this.current(sessionId);
    if (!existing) return;
    const remaining = withoutRequest<{ id: string }>(existing[kind], requestId);
    if (remaining) this.write(sessionId, { ...existing, [kind]: remaining });
  }

  remove(sessionId: string): void {
    const existing = this.current(sessionId);
    if (!existing) return;
    this.write(sessionId, { ...existing, permissions: EMPTY, forms: EMPTY, questions: EMPTY, dialogs: EMPTY });
  }

  setDialogs(sessionId: string, dialogs: readonly BlockingDialogRequest[]): void {
    const existing = this.current(sessionId);
    const previous = existing?.dialogs ?? EMPTY;
    const unchanged = dialogs.length === previous.length
      && dialogs.every((dialog, index) => previous[index]?.id === dialog.id);
    if (unchanged) return;
    this.write(sessionId, {
      directory: existing?.directory ?? '',
      permissions: existing?.permissions ?? EMPTY,
      forms: existing?.forms ?? EMPTY,
      questions: existing?.questions ?? EMPTY,
      dialogs,
    });
  }

  setQuestions(
    directory: string,
    sessionId: string,
    questions: readonly BlockingPiQuestion[],
  ): readonly BlockingPiQuestion[] {
    const existing = this.current(sessionId) ?? {
      directory, permissions: EMPTY, forms: EMPTY, questions: EMPTY, dialogs: EMPTY,
    };
    const merged = questions.map((question) => {
      if (question.title.length > 0) return question;
      const known = existing.questions.find((entry) => entry.id === question.id);
      return known && known.title.length > 0 ? { ...question, title: known.title } : question;
    });
    const unchanged = merged.length === existing.questions.length
      && merged.every((question, index) => {
        const previous = existing.questions[index];
        return previous !== undefined
          && previous.id === question.id
          && previous.title === question.title;
      })
      && existing.directory === directory;
    if (unchanged) return existing.questions;
    this.write(sessionId, { ...existing, directory, questions: merged });
    return existing.questions;
  }

  clearQuestions(sessionId: string): readonly BlockingPiQuestion[] {
    const existing = this.current(sessionId);
    if (!existing || existing.questions.length === 0) return EMPTY;
    this.write(sessionId, { ...existing, questions: EMPTY });
    return existing.questions;
  }

  publish(): void {
    if (this.draft) useGlobalBlockingRequestsStore.setState({ bySession: this.draft });
  }
}

export const applyGlobalBlockingRequestEvents = (rawDirectory: string, payloads: readonly SyncEvent[]): void => {
  if (payloads.length === 0) return;
  const directory = normalizeDirectory(rawDirectory);
  const reducer = new Reducer(useGlobalBlockingRequestsStore.getState());

  for (const payload of payloads) {
    switch (payload.type) {
      case 'permission.asked': {
        const request = payload.properties;
        if (request.sessionID && request.id) reducer.ask(directory, request.sessionID, { kind: 'permission', request: toBlockingPermission(request) });
        continue;
      }
      case 'form.created': {
        const { form } = payload.properties;
        if (form.sessionID && form.id) reducer.ask(directory, form.sessionID, { kind: 'form', request: toBlockingForm(form) });
        continue;
      }
      case 'permission.replied': {
        recordSettlement(payload);
        const { sessionID, requestID } = payload.properties;
        if (sessionID) reducer.settle('permissions', sessionID, requestID);
        continue;
      }
      case 'form.settled': {
        recordSettlement(payload);
        const { sessionID, formID } = payload.properties;
        if (sessionID) reducer.settle('forms', sessionID, formID);
        continue;
      }
      case 'session.deleted': {
        recordSettlement(payload);
        const { sessionID } = payload.properties;
        if (sessionID) reducer.remove(sessionID);
        continue;
      }
      default:
        continue;
    }
  }

  reducer.publish();
};

export const setPiPendingDialogs = (
  sessionId: string,
  dialogs: readonly BlockingDialogRequest[],
): void => {
  const reducer = new Reducer(useGlobalBlockingRequestsStore.getState());
  reducer.setDialogs(sessionId, dialogs);
  reducer.publish();
};

export const setPiPendingQuestions = (
  sessionId: string,
  directory: string,
  questions: readonly BlockingPiQuestion[],
): readonly BlockingPiQuestion[] => {
  const reducer = new Reducer(useGlobalBlockingRequestsStore.getState());
  const previous = reducer.setQuestions(normalizeDirectory(directory), sessionId, questions);
  reducer.publish();
  return previous;
};

export const clearPiPendingQuestions = (sessionId: string): readonly BlockingPiQuestion[] => {
  const reducer = new Reducer(useGlobalBlockingRequestsStore.getState());
  const removed = reducer.clearQuestions(sessionId);
  reducer.publish();
  return removed;
};

export const clearAllPiPendingQuestions = (): readonly { sessionId: string; question: BlockingPiQuestion }[] => {
  const state = useGlobalBlockingRequestsStore.getState();
  const reducer = new Reducer(state);
  const removed: Array<{ sessionId: string; question: BlockingPiQuestion }> = [];
  for (const sessionId of state.bySession.keys()) {
    for (const question of reducer.clearQuestions(sessionId)) removed.push({ sessionId, question });
  }
  reducer.publish();
  return removed;
};

export const clearAllPiPendingDialogs = (): void => {
  const state = useGlobalBlockingRequestsStore.getState();
  const reducer = new Reducer(state);
  for (const sessionId of state.bySession.keys()) reducer.setDialogs(sessionId, EMPTY);
  reducer.publish();
};

export const replacePiPendingQuestions = (
  entries: readonly { sessionId: string; directory: string; questions: readonly BlockingPiQuestion[] }[],
  protectedSessionIds: ReadonlySet<string> = new Set(),
): readonly { sessionId: string; question: BlockingPiQuestion }[] => {
  const state = useGlobalBlockingRequestsStore.getState();
  const reducer = new Reducer(state);
  const removed: Array<{ sessionId: string; question: BlockingPiQuestion }> = [];
  const snapshotSessionIds = new Set(entries.map((entry) => entry.sessionId));
  for (const sessionId of state.bySession.keys()) {
    if (protectedSessionIds.has(sessionId) || snapshotSessionIds.has(sessionId)) continue;
    for (const question of reducer.clearQuestions(sessionId)) removed.push({ sessionId, question });
  }
  for (const entry of entries) {
    if (protectedSessionIds.has(entry.sessionId)) continue;
    const previous = reducer.setQuestions(normalizeDirectory(entry.directory), entry.sessionId, entry.questions);
    for (const question of previous) {
      if (!entry.questions.some((next) => next.id === question.id)) removed.push({ sessionId: entry.sessionId, question });
    }
  }
  reducer.publish();
  return removed;
};

export const readHostBlockingRequestsSnapshot = async (
  read: () => Promise<HostSessionStatusSnapshot | null>,
  resolveDirectory: (sessionId: string) => string | null,
): Promise<HostSessionStatusSnapshot | null> => {
  const settlements = new Map<string, BlockingRequestSettlement[]>();
  const observe = (event: BlockingRequestSettlement): void => {
    const { sessionID } = event.properties;
    if (!sessionID) return;
    const events = settlements.get(sessionID);
    if (events) events.push(event);
    else settlements.set(sessionID, [event]);
  };
  snapshotObservers.add(observe);
  try {
    const snapshot = await read();
    if (!snapshot || !snapshotObservers.has(observe)) return null;
    if (!snapshot.pending) return snapshot;
    const state = useGlobalBlockingRequestsStore.getState();
    const reducer = new Reducer(state);
    for (const [sessionId, pending] of Object.entries(snapshot.pending)) {
      if (state.bySession.has(sessionId)) continue;
      const events = settlements.get(sessionId) ?? EMPTY;
      if (events.some((event) => event.type === 'session.deleted')) continue;
      let permissions: readonly BlockingPermissionRequest[] = pending.permissions;
      let forms: readonly BlockingFormRequest[] = pending.forms;
      for (const event of events) {
        if (event.type === 'permission.replied') {
          permissions = withoutRequest(permissions, event.properties.requestID) ?? permissions;
        } else if (event.type === 'form.settled') {
          forms = withoutRequest(forms, event.properties.formID) ?? forms;
        }
      }
      if (permissions.length === 0 && forms.length === 0) continue;
      const directory = resolveDirectory(sessionId);
      if (!directory) continue;
      reducer.write(sessionId, { directory: normalizeDirectory(directory), permissions, forms, questions: EMPTY, dialogs: EMPTY });
    }
    reducer.publish();
    return snapshot;
  } finally {
    snapshotObservers.delete(observe);
  }
};
