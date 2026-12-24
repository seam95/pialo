import { AsyncLocalStorage } from 'node:async_hooks';

import type { AgentSession, PromptOptions } from '@earendil-works/pi-coding-agent';
import type {
  ImageContent,
  PromptDisplay,
  QueueLane,
  QueuedMessageContent,
  RemovedQueuedMessage,
  SessionCompletion,
  SessionQueueContent,
  SessionQueueState,
  SessionEventPayload,
} from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { PiSessionEntry, SessionLifecycle, TrackedQueuedMessage } from './session-lifecycle.js';
import { admitRun } from './session-lifecycle.js';
import { ACCEPTED_ANSWER_STOP_GRACE_MS } from './tool-responses.js';
import { completionFor } from './session-state.js';
import { deferred } from '../shared/deferred.js';
import { startPromptCapture, withQueuedPrompt, type TurnOrigin } from './prompt-display.js';
import { noteManagedUserInterjection } from './managed-interjections.js';

const acceptedAnswerGrace = (tasks: readonly Promise<void>[]): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(resolve, ACCEPTED_ANSWER_STOP_GRACE_MS);
  timer.unref?.();
  void Promise.allSettled(tasks).then(() => {
    clearTimeout(timer);
    resolve();
  });
});

function laneTexts(entry: PiSessionEntry, kind: QueueLane): readonly string[] {
  return kind === 'steering'
    ? entry.session.getSteeringMessages()
    : entry.session.getFollowUpMessages();
}

function synchronizeLane(entry: PiSessionEntry, kind: QueueLane, texts: readonly string[]): void {
  const current = entry.queuedMessages[kind];
  if (texts.length >= current.length) {
    entry.queuedMessages[kind] = texts.map((text, index) => {
      const tracked = current[index];
      return tracked ? { ...tracked, text } : { id: entry.nextQueuedMessageId++, text };
    });
    return;
  }
  const reconciled: TrackedQueuedMessage[] = [];
  let currentIndex = current.length - 1;
  for (let textIndex = texts.length - 1; textIndex >= 0; textIndex -= 1) {
    const text = texts[textIndex];
    if (text === undefined) continue;
    while (currentIndex >= 0 && current[currentIndex]?.text !== text) currentIndex -= 1;
    const tracked = currentIndex >= 0 ? current[currentIndex] : undefined;
    reconciled.unshift(tracked ? { ...tracked, text } : { id: entry.nextQueuedMessageId++, text });
    currentIndex -= 1;
  }
  entry.queuedMessages[kind] = reconciled;
}

const queueAdmission = new AsyncLocalStorage<{
  entry: PiSessionEntry;
  lane: QueueLane;
  message: TrackedQueuedMessage;
  index: number;
  replay: boolean;
}>();
const observedInputRunners = new WeakSet<AgentSession['extensionRunner']>();
const pendingQueueBytes = new WeakMap<PiSessionEntry, number>();

function isolateInputHandlers(entry: PiSessionEntry): void {
  const runner = entry.session.extensionRunner;
  if (observedInputRunners.has(runner)) return;
  observedInputRunners.add(runner);
  const emitInput = runner.emitInput.bind(runner);
  runner.emitInput = async (...args) => {
    const admission = queueAdmission.getStore();
    if (admission?.entry === entry && admission.replay) return { action: 'continue' };
    const result = await queueAdmission.exit(() => emitInput(...args));
    if (admission?.entry === entry && result.action === 'transform' && result.images) {
      admission.message.images = [...result.images];
    }
    return result;
  };
}

export function applyQueueUpdate(
  entry: PiSessionEntry,
  steering: readonly string[],
  followUp: readonly string[],
): void {
  const changed = !sameLane(entry.queuedMessages.steering, steering)
    || !sameLane(entry.queuedMessages.followUp, followUp);
  const admission = queueAdmission.getStore();
  const texts = admission?.lane === 'steering' ? steering : followUp;
  const trackAppend = admission?.entry === entry && admission.index < 0
    && texts.length === entry.queuedMessages[admission.lane].length + 1;
  synchronizeLane(entry, 'steering', steering);
  synchronizeLane(entry, 'followUp', followUp);
  if (trackAppend) {
    admission.index = texts.length - 1;
    entry.queuedMessages[admission.lane][admission.index] = { ...admission.message, text: texts[admission.index] ?? admission.message.text };
  }
  if (changed) entry.queueRevision += 1;
}

function sameLane(current: readonly TrackedQueuedMessage[], texts: readonly string[]): boolean {
  if (current.length !== texts.length) return false;
  return current.every((message, index) => message.text === texts[index]);
}

function synchronizeQueue(entry: PiSessionEntry): void {
  synchronizeLane(entry, 'steering', laneTexts(entry, 'steering'));
  synchronizeLane(entry, 'followUp', laneTexts(entry, 'followUp'));
}

const lanes = ['steering', 'followUp'] as const;

function trackedLane(entry: PiSessionEntry, lane: QueueLane): TrackedQueuedMessage[] {
  const held = entry.heldInputs?.[lane];
  return held ? [...entry.queuedMessages[lane], ...held] : entry.queuedMessages[lane];
}

function hasQueuedImages(entry: PiSessionEntry): boolean {
  return lanes.some((lane) => trackedLane(entry, lane).some((message) => (message.images?.length ?? 0) > 0));
}

export function hasPendingUserSteering(entry: PiSessionEntry): boolean {
  return entry.queuedMessages.steering.some((message) => message.turnOrigin !== 'agent')
    || entry.heldInputs?.steering.some((message) => message.turnOrigin !== 'agent') === true;
}

function queuedContent({ text, images, inputDisplay }: TrackedQueuedMessage): QueuedMessageContent {
  const content: QueuedMessageContent = { text };
  if (images?.length) content.images = [...images];
  if (inputDisplay) content.inputDisplay = inputDisplay;
  return content;
}

function queueContentOf(entry: PiSessionEntry): SessionQueueContent {
  synchronizeQueue(entry);
  return {
    steering: trackedLane(entry, 'steering').map(queuedContent),
    followUp: trackedLane(entry, 'followUp').map(queuedContent),
  };
}

function visibleLane(entry: PiSessionEntry, lane: QueueLane): TrackedQueuedMessage[] {
  return trackedLane(entry, lane).filter((message) => !message.submitted);
}

function submittedSteeringLane(entry: PiSessionEntry): TrackedQueuedMessage[] {
  return trackedLane(entry, 'steering').filter((message) => message.submitted === true);
}

function shownText(message: TrackedQueuedMessage): string {
  return message.inputDisplay?.text ?? message.text;
}

function matchesText(message: TrackedQueuedMessage, text: string): boolean {
  return message.text === text || shownText(message) === text;
}

export function queueStateOf(entry: PiSessionEntry): SessionQueueState {
  synchronizeQueue(entry);
  const state: SessionQueueState = {
    steering: visibleLane(entry, 'steering').map(shownText),
    followUp: trackedLane(entry, 'followUp').map(shownText),
    queueRevision: entry.queueRevision,
  };
  const submittedSteering = submittedSteeringLane(entry).map(shownText);
  if (submittedSteering.length > 0) state.submittedSteering = submittedSteering;
  if (hasQueuedImages(entry)) state.hasImages = true;
  return state;
}

const MAX_SESSION_QUEUE_BYTES = 16 * 1024 * 1024;

function queueBytes(entry: PiSessionEntry): number {
  let bytes = 0;
  for (const kind of lanes) {
    for (const message of trackedLane(entry, kind)) {
      bytes += Buffer.byteLength(JSON.stringify(message), 'utf8');
    }
  }
  return bytes;
}

function assertQueueBudget(entry: PiSessionEntry, text: string, images?: ImageContent[], inputDisplay?: PromptDisplay): number {
  const addition = Buffer.byteLength(
    JSON.stringify({ text, images: images ?? [], inputDisplay }),
    'utf8',
  );
  if (queueBytes(entry) + (pendingQueueBytes.get(entry) ?? 0) + addition > MAX_SESSION_QUEUE_BYTES) {
    throw new PiHostError('INVALID_PARAMS', 'The queued messages exceed the session queue budget');
  }
  return addition;
}

export interface SessionQueueDependencies {
  lifecycle: SessionLifecycle;
  publishState: (entry: PiSessionEntry) => void;
  publishEvent?: (payload: SessionEventPayload) => void;
  claimFirstInputTitle: (session: AgentSession, text: string, display?: PromptDisplay) => Promise<void>;
  startFirstTurnTitle: (session: AgentSession, text: string, isLive: () => boolean) => Promise<void>;
  onUserInputQueued?: ((sessionId: string, lane: QueueLane) => void) | undefined;
  onUserSteeringDrained?: ((sessionId: string) => void) | undefined;
  ensureEntry?: ((sessionId: string) => Promise<PiSessionEntry>) | undefined;
  hasKnownSession?: ((sessionId: string) => boolean) | undefined;
  hasSessionOnDisk?: ((sessionId: string) => Promise<boolean>) | undefined;
}

export interface ScheduledPrompt {
  completion: Promise<SessionCompletion | null>;
  cancelIfOwned: () => Promise<void>;
}

export interface SessionQueue {
  holdInputs: (entry: PiSessionEntry) => void;
  resumeInputs: (entry: PiSessionEntry, isCurrent: () => boolean) => Promise<void>;
  heldQueueState: (entry: PiSessionEntry) => SessionQueueState | undefined;
  prompt: (sessionId: string, text: string, images?: ImageContent[], inputDisplay?: PromptDisplay, options?: Pick<PromptOptions, 'expandPromptTemplates'> & { expectedLeafId?: string | null; turnOrigin?: TurnOrigin }) => Promise<{ accepted: true }>;
  steer: (
    sessionId: string,
    text: string,
    images?: ImageContent[],
    inputDisplay?: PromptDisplay,
    submitted?: true,
    turnOrigin?: TurnOrigin,
  ) => Promise<{ accepted: true; disposition: 'queued' | 'dropped' }>;
  followUp: (
    sessionId: string,
    text: string,
    images?: ImageContent[],
    inputDisplay?: PromptDisplay,
    turnOrigin?: TurnOrigin,
  ) => Promise<{
    accepted: true;
    disposition: 'handled' | 'queued';
    queueRevision?: number;
    queuedIndex?: number;
    text: string;
  }>;
  clear: (sessionId: string, requireTextOnly?: boolean) => SessionQueueContent;
  startScheduledPrompt: (sessionId: string, text: string, signal: AbortSignal, prepare?: () => Promise<void>) => Promise<ScheduledPrompt | null>;
  startPlanExecutionTurn: (
    sessionId: string,
    text: string,
    expectedLeafId: string,
    hooks: { authorize: () => void; rollback: () => void; onStarted?: () => void },
  ) => Promise<{ started: true }>;
  remove: (
    sessionId: string,
    kind: QueueLane,
    index: number,
    expected?: { queueRevision?: number; expectedText?: string; submitted?: boolean },
  ) => Promise<RemovedQueuedMessage>;
  abort: (sessionId: string, restoreQueue?: boolean, entry?: PiSessionEntry) => Promise<SessionQueueContent | undefined>;
}

export function createSessionQueue(dependencies: SessionQueueDependencies): SessionQueue {
  const { lifecycle, publishState, claimFirstInputTitle, startFirstTurnTitle } = dependencies;
  const startingScheduled = new Set<PiSessionEntry>();
  const unknownSession = (sessionId: string): PiHostError => new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
  const entryOf = async (sessionId: string): Promise<PiSessionEntry> => (
    dependencies.ensureEntry ? dependencies.ensureEntry(sessionId) : lifecycle.mustGet(sessionId)
  );
  const liveEntryOf = (sessionId: string): PiSessionEntry | undefined => lifecycle.get(sessionId);
  const coldSessionExists = async (sessionId: string): Promise<boolean> => {
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId) !== null) return false;
    if (dependencies.hasKnownSession?.(sessionId) === true) return true;
    return dependencies.hasSessionOnDisk ? dependencies.hasSessionOnDisk(sessionId) : false;
  };
  const publishQueue = (entry: PiSessionEntry): void => {
    dependencies.publishEvent?.({ sessionId: entry.session.sessionId, event: { type: 'queue_update', ...queueStateOf(entry) } });
    publishState(entry);
  };

  const notifyUserInputQueued = (entry: PiSessionEntry, lane: QueueLane, turnOrigin?: TurnOrigin): void => {
    if (turnOrigin === 'agent' || (lane === 'steering' && !hasPendingUserSteering(entry))) return;
    dependencies.onUserInputQueued?.(entry.session.sessionId, lane);
  };

  const notifyIfSteeringDrained = (entry: PiSessionEntry): void => {
    const sessionId = entry.session.sessionId;
    if (lifecycle.get(sessionId) === entry && !hasPendingUserSteering(entry)) dependencies.onUserSteeringDrained?.(sessionId);
  };

  const holdInputs = (entry: PiSessionEntry): void => {
    const held = entry.heldInputs ??= { steering: [], followUp: [] };
    if (entry.session.pendingMessageCount === 0) return;
    synchronizeQueue(entry);
    for (const lane of lanes) {
      held[lane].push(...entry.queuedMessages[lane].map((message): TrackedQueuedMessage => ({ ...message, expanded: true })));
      held[lane].sort((left, right) => left.id - right.id);
    }
    entry.queuedMessages = { steering: [], followUp: [] };
    entry.session.clearQueue();
  };

  const parkInput = (entry: PiSessionEntry, lane: QueueLane, text: string, images?: ImageContent[], inputDisplay?: PromptDisplay, submitted?: true, turnOrigin?: TurnOrigin): number | null => {
    if (!entry.heldInputs) return null;
    if (entry.delegationTransition?.failed()) {
      throw new PiHostError('SESSION_BUSY', 'Retry applying the built-in plugin change in Settings before sending new messages');
    }
    assertQueueBudget(entry, text, images, inputDisplay);
    const queue = entry.heldInputs[lane];
    const message: TrackedQueuedMessage = { id: entry.nextQueuedMessageId++, text };
    if (images) message.images = [...images];
    if (inputDisplay) message.inputDisplay = inputDisplay;
    if (turnOrigin !== undefined) message.turnOrigin = turnOrigin;
    if (submitted) message.submitted = true;
    queue.push(message);
    entry.queueRevision += 1;
    publishQueue(entry);
    return entry.queuedMessages[lane].length + queue.length - 1;
  };
  const requirePromptAdmission = (entry: PiSessionEntry) => {
    if (startingScheduled.has(entry)) throw new PiHostError('SESSION_BUSY', 'A scheduled prompt is starting');
    if (entry.treeNavigationInProgress) throw new PiHostError('SESSION_BUSY', 'The session is navigating its tree');
    admitRun(entry);
  };

  const admitInput = async <Value>(entry: PiSessionEntry, submit: () => Promise<Value>): Promise<Value> => {
    entry.inputAdmissions = (entry.inputAdmissions ?? 0) + 1;
    try {
      return await submit();
    } finally {
      entry.inputAdmissions -= 1;
      if (entry.inputAdmissions === 0) void entry.delegationTransition?.advance();
    }
  };

  const acceptedPrompt = async (
    entry: PiSessionEntry,
    text: string,
    promptImages: ImageContent[] | undefined,
    inputDisplay?: PromptDisplay,
    replayOptions?: Pick<PromptOptions, 'expandPromptTemplates' | 'streamingBehavior'>,
    turnOrigin?: TurnOrigin,
    onStarted?: () => void,
  ): Promise<'started' | 'queued' | 'handled'> => {
    let disposition: 'started' | 'queued' | 'handled' = 'started';
    let accept: () => void = () => {};
    let reject: (cause: unknown) => void = () => {};
    const accepted = new Promise<void>((resolve, rejectPromise) => {
      accept = resolve;
      reject = rejectPromise;
    });
    const options: PromptOptions = { ...replayOptions, preflightResult: (status) => {
      disposition = status;
      if (status === 'started') {
        onStarted?.();
        startPromptCapture(entry.session, inputDisplay, promptImages, turnOrigin);
        accept();
      }
    } };
    if (promptImages !== undefined) options.images = promptImages;
    await admitInput(entry, () => {
      void entry.session.prompt(text, options).then(accept, reject);
      return accepted;
    });
    return disposition;
  };

  const prompt = async (
    sessionId: string,
    text: string,
    images?: ImageContent[],
    inputDisplay?: PromptDisplay,
    options?: Pick<PromptOptions, 'expandPromptTemplates'> & { expectedLeafId?: string | null; turnOrigin?: TurnOrigin },
  ): Promise<{ accepted: true }> => {
    if (text.trim().length === 0) throw new PiHostError('INVALID_PARAMS', 'A prompt needs text');
    const entry = liveEntryOf(sessionId) ?? await entryOf(sessionId);
    const turnOrigin = options?.turnOrigin;
    noteManagedUserInterjection(entry, text, turnOrigin);
    requirePromptAdmission(entry);
    assertQueueBudget(entry, text, images, inputDisplay);
    return admitInput(entry, async () => {
    const assertExpectedBranch = () => {
      if (options?.expectedLeafId === undefined) return;
      const branch = entry.session.sessionManager.getBranch();
      const index = options.expectedLeafId === null ? -1 : branch.findIndex((item) => item.id === options.expectedLeafId);
      if ((options.expectedLeafId !== null && index < 0)
        || branch.slice(index + 1).some((item) => item.type !== 'model_change' && item.type !== 'thinking_level_change' && item.type !== 'session_info')
        || entry.session.isStreaming || entry.session.pendingMessageCount > 0 || entry.heldInputs) {
        throw new PiHostError('SESSION_BUSY', 'The session branch changed before the message could be sent');
      }
    };
    assertExpectedBranch();
    if (options?.expectedLeafId === undefined) {
      entry.cancelledRunId = null;
      entry.webUi.cancelAll();
    }
    if (options?.expectedLeafId === undefined && parkInput(entry, 'followUp', text, images, inputDisplay, undefined, turnOrigin) !== null) {
      notifyUserInputQueued(entry, 'followUp', turnOrigin);
      return { accepted: true };
    }
    await claimFirstInputTitle(entry.session, text, inputDisplay);
    if (options?.expectedLeafId === undefined && parkInput(entry, 'followUp', text, images, inputDisplay, undefined, turnOrigin) !== null) {
      notifyUserInputQueued(entry, 'followUp', turnOrigin);
      return { accepted: true };
    }
    assertExpectedBranch();
    if (options?.expectedLeafId !== undefined) {
      entry.cancelledRunId = null;
      entry.webUi.cancelAll();
    }
    void startFirstTurnTitle(entry.session, text, () => lifecycle.get(sessionId) === entry);
    const disposition = await acceptedPrompt(entry, text, images, inputDisplay,
      options?.expandPromptTemplates === undefined ? undefined : { expandPromptTemplates: options.expandPromptTemplates }, turnOrigin);
    if (options?.expectedLeafId === undefined && disposition === 'queued') notifyUserInputQueued(entry, 'followUp', turnOrigin);
    publishState(entry);
    return { accepted: true as const };
    });
  };

  const queueMessage = async <Value>(
    entry: PiSessionEntry,
    kind: QueueLane,
    text: string,
    images: ImageContent[] | undefined,
    inputDisplay: PromptDisplay | undefined,
    send: () => Promise<Value>,
    { replayId, submitted, replay = false, turnOrigin }: { replayId?: number; submitted?: true | undefined; replay?: boolean; turnOrigin?: TurnOrigin | undefined } = {},
  ): Promise<{ value: Value; index: number }> => {
    const bytes = assertQueueBudget(entry, text, images, inputDisplay);
    const tracked: TrackedQueuedMessage = { id: replayId ?? entry.nextQueuedMessageId++, text };
    if (turnOrigin !== undefined) tracked.turnOrigin = turnOrigin;
    if (images !== undefined) tracked.images = [...images];
    if (inputDisplay) tracked.inputDisplay = inputDisplay;
    if (submitted) tracked.submitted = true;
    const admission = { entry, lane: kind, message: tracked, index: -1, replay };
    isolateInputHandlers(entry);
    pendingQueueBytes.set(entry, (pendingQueueBytes.get(entry) ?? 0) + bytes);
    try {
      const value = await admitInput(entry, async () => {
        const disposition = await queueAdmission.run(admission, () => withQueuedPrompt(entry.session, inputDisplay, images, send, turnOrigin));
        if (entry.heldInputs && replayId === undefined) holdInputs(entry);
        return disposition;
      });
      return { value, index: admission.index };
    } finally {
      pendingQueueBytes.set(entry, (pendingQueueBytes.get(entry) ?? 0) - bytes);
    }
  };

  const steer = async (
    sessionId: string,
    text: string,
    images?: ImageContent[],
    inputDisplay?: PromptDisplay,
    submitted?: true,
    turnOrigin?: TurnOrigin,
  ): Promise<{ accepted: true; disposition: 'queued' | 'dropped' }> => {
    if (text.trim().length === 0) throw new PiHostError('INVALID_PARAMS', 'A message needs text');
    const entry = liveEntryOf(sessionId) ?? await entryOf(sessionId);
    noteManagedUserInterjection(entry, text, turnOrigin);
    requirePromptAdmission(entry);
    entry.webUi.cancelAll();
    if (parkInput(entry, 'steering', text, images, inputDisplay, submitted, turnOrigin) !== null) {
      entry.toolResponses.supersede();
      notifyUserInputQueued(entry, 'steering', turnOrigin);
      return { accepted: true, disposition: 'queued' };
    }
    if (!entry.session.isStreaming) {
      assertQueueBudget(entry, text, images, inputDisplay);
      const accepted = await acceptedPrompt(entry, text, images, inputDisplay, undefined, turnOrigin);
      if (accepted === 'queued') notifyUserInputQueued(entry, 'steering', turnOrigin);
      publishState(entry);
      return { accepted: true, disposition: 'queued' };
    }
    if (submitted) {
      const { value, index } = await queueMessage(entry, 'steering', text, images, inputDisplay, () => (
        acceptedPrompt(entry, text, images, inputDisplay, { streamingBehavior: 'steer' }, turnOrigin)
      ), { submitted, turnOrigin });
      if (index >= 0) entry.toolResponses.supersede();
      if (value !== 'handled') notifyUserInputQueued(entry, 'steering', turnOrigin);
      publishState(entry);
      return { accepted: true, disposition: 'queued' };
    }
    const { value: disposition } = await queueMessage(entry, 'steering', text, images, inputDisplay,
      () => entry.session.steer(text, images), { turnOrigin });
    if (disposition === 'queued') {
      entry.toolResponses.supersede();
      notifyUserInputQueued(entry, 'steering', turnOrigin);
    }
    publishState(entry);
    return { accepted: true, disposition: disposition === 'queued' ? 'queued' : 'dropped' };
  };

  const followUp = async (
    sessionId: string,
    text: string,
    images?: ImageContent[],
    inputDisplay?: PromptDisplay,
    turnOrigin?: TurnOrigin,
  ): Promise<{
    accepted: true;
    disposition: 'handled' | 'queued';
    queueRevision?: number;
    queuedIndex?: number;
    text: string;
  }> => {
    if (text.trim().length === 0) throw new PiHostError('INVALID_PARAMS', 'A message needs text');
    const entry = liveEntryOf(sessionId) ?? await entryOf(sessionId);
    noteManagedUserInterjection(entry, text, turnOrigin);
    requirePromptAdmission(entry);
    const parked = parkInput(entry, 'followUp', text, images, inputDisplay, undefined, turnOrigin);
    if (parked !== null) {
      entry.webUi.cancelAll();
      notifyUserInputQueued(entry, 'followUp', turnOrigin);
      return { accepted: true, disposition: 'queued', queueRevision: entry.queueRevision, queuedIndex: parked, text };
    }
    if (entry.session.isStreaming) {
      const queued = await queueMessage(entry, 'followUp', text, images, inputDisplay, () =>
        entry.session.followUp(text, images), { turnOrigin },
      );
      if (queued.value === 'queued') {
        entry.webUi.cancelAll();
        notifyUserInputQueued(entry, 'followUp', turnOrigin);
      }
      publishState(entry);
      return {
        accepted: true,
        disposition: queued.value === 'queued' ? 'queued' : 'handled',
        queueRevision: entry.queueRevision,
        queuedIndex: queued.index,
        text,
      };
    }
    entry.webUi.cancelAll();
    const accepted = await acceptedPrompt(entry, text, images, inputDisplay, undefined, turnOrigin);
    if (accepted === 'queued') notifyUserInputQueued(entry, 'followUp', turnOrigin);
    publishState(entry);
    return { accepted: true, disposition: 'handled', text };
  };

  const resetQueue = (entry: PiSessionEntry, requireTextOnly = false): SessionQueueContent => {
    const content = queueContentOf(entry);
    if (requireTextOnly) {
      if (trackedLane(entry, 'steering').some((message) => message.submitted)) {
        throw new PiHostError('SESSION_BUSY', 'Wait for the sent message to be delivered before compacting');
      }
      if (hasQueuedImages(entry)) throw new PiHostError('INVALID_PARAMS', 'Cannot restore queued image messages as text');
    }
    entry.session.clearQueue();
    if (content.steering.length > 0 || content.followUp.length > 0) entry.queueRevision += 1;
    entry.queuedMessages.steering = [];
    entry.queuedMessages.followUp = [];
    if (entry.heldInputs) {
      entry.heldInputs.steering.length = 0;
      entry.heldInputs.followUp.length = 0;
      publishQueue(entry);
    } else publishState(entry);
    return content;
  };

  const clear = (sessionId: string, requireTextOnly = false): SessionQueueContent => {
    if (!lifecycle.get(sessionId) && dependencies.hasKnownSession?.(sessionId) === true) return { steering: [], followUp: [] };
    const entry = lifecycle.mustGet(sessionId);
    const content = resetQueue(entry, requireTextOnly);
    if (content.steering.length > 0) notifyIfSteeringDrained(entry);
    return content;
  };

  const remove = async (
    sessionId: string,
    kind: QueueLane,
    index: number,
    expected: { queueRevision?: number; expectedText?: string; submitted?: boolean } = {},
  ): Promise<RemovedQueuedMessage> => {
    const live = lifecycle.get(sessionId);
    if (!live) {
      if (!(await coldSessionExists(sessionId))) throw unknownSession(sessionId);
      if (expected.queueRevision !== undefined && expected.queueRevision !== 0) {
        throw new PiHostError('SESSION_BUSY', 'The queued messages changed before this removal');
      }
      return { removed: null, queue: { steering: [], followUp: [], queueRevision: 0 } };
    }
    const entry = live;
    admitRun(entry);
    synchronizeQueue(live);
    if (expected.queueRevision !== undefined && expected.queueRevision !== live.queueRevision) {
      throw new PiHostError('SESSION_BUSY', 'The queued messages changed before this removal');
    }
    const lane = kind === 'steering' && expected.submitted === true ? submittedSteeringLane(live) : visibleLane(live, kind);
    const expectedText = expected.expectedText;
    const selected = (expectedText === undefined ? undefined : lane.find((message) => matchesText(message, expectedText)))
      ?? lane[index];
    if (selected && expectedText !== undefined && !matchesText(selected, expectedText)) {
      throw new PiHostError('SESSION_BUSY', 'The queued message changed before this removal');
    }
    if (!selected) return { removed: null, queue: queueStateOf(entry) };
    const removed = queuedContent(selected);
    const held = entry.heldInputs?.[kind];
    if (held) {
      const heldIndex = held.indexOf(selected);
      if (heldIndex < 0) throw new PiHostError('SESSION_BUSY', 'The session is restoring queued input');
      held.splice(heldIndex, 1);
      entry.queueRevision += 1;
      if (kind === 'steering') notifyIfSteeringDrained(entry);
      publishQueue(entry);
      return { removed, queue: queueStateOf(entry) };
    }
    const hadUserSteering = hasPendingUserSteering(entry);
    try {
      await replayWithout(entry, selected);
    } finally {
      if (hadUserSteering) notifyIfSteeringDrained(entry);
    }
    publishState(entry);
    return { removed, queue: queueStateOf(entry) };
  };

  const replayWithout = async (entry: PiSessionEntry, selected: TrackedQueuedMessage): Promise<void> => {
    const replay = lanes.flatMap((lane) => entry.queuedMessages[lane]
      .filter((message) => message !== selected)
      .map((message) => ({ lane, message })));
    replay.sort((left, right) => left.message.id - right.message.id);
    resetQueue(entry);
    for (const { lane, message } of replay) {
      const images = message.images ? [...message.images] : undefined;
      if (message.submitted) {
        await queueMessage(entry, lane, message.text, images, message.inputDisplay, () => (
          acceptedPrompt(entry, message.text, images, message.inputDisplay, { expandPromptTemplates: false, streamingBehavior: 'steer' }, message.turnOrigin)
        ), { submitted: true, replay: true, turnOrigin: message.turnOrigin });
      } else if (entry.session.isStreaming) {
        await queueMessage(entry, lane, message.text, images, message.inputDisplay, () => (
          lane === 'steering' ? entry.session.steer(message.text, images) : entry.session.followUp(message.text, images)
        ), { turnOrigin: message.turnOrigin });
      } else {
        await acceptedPrompt(entry, message.text, images, message.inputDisplay, undefined, message.turnOrigin);
      }
    }
    if (!entry.session.isStreaming && entry.session.pendingMessageCount > 0) {
      const parked = resetQueue(entry);
      for (const message of [...parked.steering, ...parked.followUp]) {
        const images = message.images ? [...message.images] : undefined;
        await acceptedPrompt(entry, message.text, images, message.inputDisplay);
      }
    }
  };

  const abort = async (
    sessionId: string,
    restoreQueue = false,
    entry = lifecycle.get(sessionId),
  ): Promise<SessionQueueContent | undefined> => {
    if (!entry) {
      if (!(await coldSessionExists(sessionId))) throw unknownSession(sessionId);
      return restoreQueue ? { steering: [], followUp: [] } : undefined;
    }
    if (entry.session.isStreaming) entry.cancelledRunId = entry.runId;
    const acceptedAnswers = entry.toolResponses.prepareAbort();
    if (acceptedAnswers.length > 0) await acceptedAnswerGrace(acceptedAnswers);
    entry.webUi.cancelAll();
    let restored = restoreQueue ? clear(sessionId) : undefined;
    await entry.session.abort();
    if (restored !== undefined && lifecycle.get(sessionId) === entry) {
      const drainedAgain = clear(sessionId);
      restored = {
        steering: [...restored.steering, ...drainedAgain.steering],
        followUp: [...restored.followUp, ...drainedAgain.followUp],
      };
    }
    publishState(entry);
    return restored;
  };

  const startScheduledPrompt: SessionQueue['startScheduledPrompt'] = async (sessionId, text, signal, prepare) => {
    const entry = liveEntryOf(sessionId) ?? await entryOf(sessionId);
    const ready = () => !entry.heldInputs && !entry.awaitingSettlement && entry.session.isIdle && !entry.session.agent.hasQueuedMessages();
    if (!ready() || startingScheduled.has(entry)) return null;
    startingScheduled.add(entry);
    try {
      signal.throwIfAborted();
      await prepare?.();
      signal.throwIfAborted();
      if (lifecycle.get(sessionId) !== entry) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      if (!ready()) return null;
      admitRun(entry);
      const admission = deferred<boolean>();
      const completed = deferred<SessionCompletion | null>();
      let messages = 0;
      let finished = false;
      const stop = (completion: SessionCompletion | null) => {
        finished = true;
        unsubscribe();
        completed.resolve(completion);
      };
      const unsubscribe = entry.session.subscribe((event) => {
        if (event.type === 'message_start' && event.message.role === 'user' && ++messages > 1) stop(null);
        if (event.type === 'agent_settled') {
          const settlement = messages === 1 ? entry.lastSettlement : null;
          stop(settlement ? completionFor(settlement, entry.runId, event.aborted) : null);
        }
      });
      entry.cancelledRunId = null;
      const admitted = await admitInput(entry, () => {
        const execution = entry.session.prompt(text, {
          preflightResult: (status) => {
            if (status === 'started') startPromptCapture(entry.session, undefined, undefined, 'agent');
            admission.resolve(status === 'started');
          },
        });
        void execution.then(() => admission.resolve(false), admission.reject).finally(() => {
          if (!finished) stop(null);
        });
        return admission.promise;
      });
      if (!admitted) throw new Error('Scheduled prompt was handled without starting a turn');
      return {
        completion: completed.promise,
        cancelIfOwned: async () => {
          if (finished || !entry.session.isStreaming || entry.session.pendingMessageCount > 0 || entry.session.agent.hasQueuedMessages()) return;
          await abort(sessionId, false, entry);
        },
      };
    } finally {
      startingScheduled.delete(entry);
    }
  };

  const resumeInputs: SessionQueue['resumeInputs'] = async (entry, isCurrent) => {
    const held = entry.heldInputs;
    if (!held) return;
    while (isCurrent() && !entry.disposed) {
      const lane = (held.steering[0]?.id ?? Infinity) < (held.followUp[0]?.id ?? Infinity) ? 'steering' : 'followUp';
      const message = held[lane][0];
      if (!message) {
        delete entry.heldInputs;
        publishQueue(entry);
        return;
      }
      if (!entry.session.isStreaming) {
        await claimFirstInputTitle(entry.session, message.text, message.inputDisplay);
        if (!isCurrent() || entry.disposed) return;
        if (held[lane][0] !== message) continue;
      }
      held[lane].shift();
      const images = message.images ? [...message.images] : undefined;
      const expandPromptTemplates = message.expanded !== true;
      try {
        if (entry.session.isStreaming) {
          await queueMessage(entry, lane, message.text, images, message.inputDisplay, () => (
            acceptedPrompt(entry, message.text, images, message.inputDisplay, {
              expandPromptTemplates, streamingBehavior: lane === 'steering' ? 'steer' : 'followUp',
            }, message.turnOrigin)
          ), { replayId: message.id, submitted: message.submitted, turnOrigin: message.turnOrigin });
          if (!isCurrent()) holdInputs(entry);
        } else {
          entry.cancelledRunId = null;
          void startFirstTurnTitle(entry.session, message.text, () => lifecycle.get(entry.session.sessionId) === entry);
          await acceptedPrompt(entry, message.text, images, message.inputDisplay, { expandPromptTemplates }, message.turnOrigin);
        }
      } catch (error) {
        held[lane].unshift(message);
        publishQueue(entry);
        throw error;
      }
    }
  };

  const startPlanExecutionTurn: SessionQueue['startPlanExecutionTurn'] = async (
    sessionId,
    text,
    expectedLeafId,
    hooks,
  ) => {
    const entry = liveEntryOf(sessionId);
    if (!entry || entry.disposed) throw unknownSession(sessionId);
    if (entry.awaitingSettlement || entry.session.isStreaming || entry.session.pendingMessageCount > 0 || entry.heldInputs !== undefined) {
      throw new PiHostError('SESSION_BUSY', 'The session is busy.');
    }
    if (entry.manualCompactionInProgress || entry.piCompactionInProgress || entry.treeNavigationInProgress || entry.delegationTransition) {
      throw new PiHostError('SESSION_BUSY', 'The session is busy.');
    }
    requirePromptAdmission(entry);
    return admitInput(entry, async () => {
      const branch = entry.session.sessionManager.getBranch();
      const leafId = branch.length > 0 ? branch[branch.length - 1]?.id ?? null : null;
      if (leafId !== expectedLeafId) {
        throw new PiHostError('SESSION_CONFLICT', 'The session branch changed before execution started.');
      }
      if (entry.session.isStreaming || entry.session.pendingMessageCount > 0 || entry.heldInputs !== undefined) {
        throw new PiHostError('SESSION_BUSY', 'The session became busy before execution started.');
      }
      entry.cancelledRunId = null;
      entry.webUi.cancelAll();
      hooks.authorize();
      try {
        const disposition = await acceptedPrompt(entry, text, undefined, undefined, { expandPromptTemplates: false }, 'user', hooks.onStarted);
        if (disposition !== 'started') {
          hooks.rollback();
          throw new PiHostError('SESSION_BUSY', 'Execution prompt could not start immediately.');
        }
      } catch (cause) {
        hooks.rollback();
        throw cause;
      }
      publishState(entry);
      return { started: true as const };
    });
  };

  return { prompt, steer, followUp, clear, remove, abort, startScheduledPrompt, startPlanExecutionTurn, holdInputs, heldQueueState: (entry) => entry.heldInputs ? queueStateOf(entry) : undefined, resumeInputs };
}
