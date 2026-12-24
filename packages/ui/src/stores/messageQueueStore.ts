import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { z } from 'zod';
import type { QueueLane, QueuedMessageContent, SessionQueueContent, SessionQueueState } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import { createInputHistoryIdentity, createInputHistorySubmission, useInputHistoryStore } from './useInputHistoryStore';
import { createDeferredSafeJSONStorage } from './utils/safeStorage';
import type { AttachedFile } from './types/sessionTypes';
import { createContextPart, readContextPart, type ContextPartMetadata } from '@/lib/messages/contextParts';
import { updateDesktopSettings } from '@/lib/persistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { normalizePath } from '@/lib/pathNormalization';
import { attachmentBasename, attachmentReferencePath } from '@/lib/attachmentIdentity';
import { toServerFileUrl } from '@/components/chat/composer/attachments/filePaths';

export type FollowUpBehavior = 'steer' | 'queue';

const DEFAULT_FOLLOW_UP_BEHAVIOR: FollowUpBehavior = 'queue';

const isFollowUpBehavior = (value: unknown): value is FollowUpBehavior => (
    value === 'steer' || value === 'queue'
);

const normalizeFollowUpBehavior = (
    value: unknown,
    legacyQueueModeEnabled?: boolean | null,
): FollowUpBehavior => {
    if (value === 'immediate') return 'steer';
    if (isFollowUpBehavior(value)) return value;
    if (legacyQueueModeEnabled === false) return 'steer';
    if (legacyQueueModeEnabled === true) return 'queue';
    return DEFAULT_FOLLOW_UP_BEHAVIOR;
};

export interface QueuedMessageSendConfig {
    providerID: string;
    modelID: string;
    variant?: string;
}

export interface QueuedMessageGoal {
    objective?: string;
    tokenBudget: number | null;
}

export type QueuedContextPart =
    | {
        kind: 'context';
        text: string;
        metadata: ContextPartMetadata;
        instructions?: string;
    }
    | {
        kind: 'instruction';
        text: string;
    }
    | { kind: 'synthetic'; text: string; id?: string };

export interface QueuedMessage {
    id: string;
    content: string;
    text: string;
    modelText?: string;
    lane?: QueueLane;
    submitted?: true;
    attachments?: AttachedFile[];
    context?: QueuedContextPart[];
    contextPreview?: string;
    createdAt: number;
    sendConfig?: QueuedMessageSendConfig;
    goal?: QueuedMessageGoal;
    scheduledTask?: z.infer<typeof scheduledTaskSchema>;
    action?: 'compact';
    restoredLocally?: true;
}

interface QueuedMessageInput {
    content: string;
    text?: string;
    lane?: QueueLane;
    attachments?: AttachedFile[];
    context?: QueuedContextPart[];
    sendConfig?: QueuedMessageSendConfig;
    goal?: QueuedMessageGoal;
    action?: 'compact';
}

export type MessageQueueTarget = {
    runtimeKey: string;
    directory: string;
    sessionId: string;
};

const MAX_QUEUE_TARGETS = 50;
const MAX_MESSAGES_PER_QUEUE = 20;

const scheduledTaskSchema = z.object({
    projectId: z.string().min(1),
    taskId: z.string().min(1),
});

export const createMessageQueueTarget = (
    sessionId: string,
    directory: string | null | undefined,
    runtimeKey: string = getRuntimeKey(),
): MessageQueueTarget | null => {
    const normalizedDirectory = normalizePath(directory);
    if (!runtimeKey || !normalizedDirectory || !sessionId) return null;
    return { runtimeKey, directory: normalizedDirectory, sessionId };
};

export const getMessageQueueKey = (target: MessageQueueTarget): string =>
    `${target.runtimeKey}\n${target.directory}\n${target.sessionId}`;

export const parseMessageQueueKey = (key: string): MessageQueueTarget | null => {
    const [runtimeKey, directory, ...sessionParts] = key.split('\n');
    return createMessageQueueTarget(sessionParts.join('\n'), directory, runtimeKey);
};

const withoutKey = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
    const { [key]: _removed, ...rest } = record;
    void _removed;
    return rest;
};

const laneOf = (message: QueuedMessage): QueueLane => message.lane ?? 'steering';

const isLocalOnlyQueueMessage = (message: QueuedMessage): boolean =>
    Boolean(message.restoredLocally || message.action);

const hostLaneMessages = (queue: readonly QueuedMessage[], lane: QueueLane, submitted = false): QueuedMessage[] =>
    queue.filter((message) => (
        laneOf(message) === lane
        && Boolean(message.submitted) === submitted
        && !isLocalOnlyQueueMessage(message)
    ));

const removeMessageLocally = (
    state: Pick<MessageQueueState, 'queuedMessages'>,
    key: string,
    messageId: string,
): Partial<MessageQueueState> => {
    const remaining = (state.queuedMessages[key] ?? []).filter((message) => message.id !== messageId);
    return remaining.length > 0
        ? { queuedMessages: { ...state.queuedMessages, [key]: remaining } }
        : { queuedMessages: withoutKey(state.queuedMessages, key) };
};

const placeholderFor = (sessionId: string, lane: QueueLane, index: number, text: string, submitted = false): QueuedMessage => {
    const id = submitted ? `pi:${sessionId}:submittedSteering:${index}` : `pi:${sessionId}:${lane}:${index}`;
    const message: QueuedMessage = {
        id,
        content: text,
        text,
        lane,
        createdAt: Date.now(),
    };
    if (submitted) message.submitted = true;
    return message;
};

const reconcileLane = (
    current: readonly QueuedMessage[],
    texts: readonly string[],
    lane: QueueLane,
    sessionId: string,
    submitted = false,
): QueuedMessage[] => {
    const pool = hostLaneMessages(current, lane, submitted);
    const used = new Set<string>();
    return texts.map((text, index) => {
        const match = pool.find((message) => !used.has(message.id) && message.text === text);
        if (!match) return placeholderFor(sessionId, lane, index, text, submitted);
        used.add(match.id);
        const reconciled: QueuedMessage = { ...match, lane };
        if (submitted) reconciled.submitted = true;
        return reconciled;
    });
};

const trimQueues = (queues: Record<string, QueuedMessage[]>): Record<string, QueuedMessage[]> => {
    const keys = Object.keys(queues);
    if (keys.length <= MAX_QUEUE_TARGETS) return queues;
    const sorted = keys.sort((left, right) => (
        (queues[left]?.[0]?.createdAt ?? 0) - (queues[right]?.[0]?.createdAt ?? 0)
    ));
    const next = { ...queues };
    for (const staleKey of sorted.slice(0, keys.length - MAX_QUEUE_TARGETS)) delete next[staleKey];
    return next;
};

interface MessageQueueState {
    queuedMessages: Record<string, QueuedMessage[]>;
    queueRevisions: Record<string, number>;
    queueHasImages: Record<string, boolean>;
    followUpBehavior: FollowUpBehavior;
    sendingIds: Record<string, string[]>;
}

interface ClearQueueOptions {
    requireTextOnly?: boolean;
}

export type WithdrawSteeringResult =
    | { status: 'missing' }
    | { status: 'delivered' }
    | { status: 'withdrawn'; message: QueuedMessage };

export type DeferSteeringResult =
    | { status: 'missing' }
    | { status: 'delivered' }
    | { status: 'deferred' }
    | { status: 'restore'; message: QueuedMessage; error?: Error };

interface MessageQueueActions {
    addToQueue: (target: MessageQueueTarget, message: QueuedMessageInput) => Promise<void>;
    removeFromQueue: (target: MessageQueueTarget, messageId: string) => void;
    reorderQueue: (target: MessageQueueTarget, fromId: string, toId: string) => void;
    popToInput: (target: MessageQueueTarget, messageId: string) => Promise<QueuedMessage | null>;
    withdrawSteeringMessage: (target: MessageQueueTarget, messageId: string) => Promise<WithdrawSteeringResult>;
    deferSteeringToFollowUp: (
        target: MessageQueueTarget,
        messageId: string,
        fallbackSendConfig?: QueuedMessageSendConfig,
    ) => Promise<DeferSteeringResult>;
    takeForSend: (target: MessageQueueTarget, messageId?: string) => Promise<QueuedMessage[]>;
    takeQueuedAction: (target: MessageQueueTarget, action: 'compact') => QueuedMessage | null;
    clearQueue: (target: MessageQueueTarget, options?: ClearQueueOptions) => Promise<boolean>;
    forgetQueue: (target: MessageQueueTarget) => void;
    clearAllQueues: () => void;
    markSending: (target: MessageQueueTarget, messageId: string) => void;
    clearSending: (target: MessageQueueTarget, messageId: string) => void;
    getSendableQueue: (target: MessageQueueTarget) => QueuedMessage[];
    followSessionMove: (destination: MessageQueueTarget) => void;
    locateQueuedMessage: (target: MessageQueueTarget, messageId: string) => MessageQueueTarget;
    setFollowUpBehavior: (behavior: FollowUpBehavior) => void;
    getQueueForTarget: (target: MessageQueueTarget) => QueuedMessage[];
    hydrate: () => Promise<void>;
    resync: () => Promise<void>;
    refreshSpaceQueue: (spaceId: string) => Promise<void>;
    applyPiQueueState: (target: MessageQueueTarget, queue: SessionQueueState) => void;
    resetForRuntimeSwitch: (previousRuntimeKey: string | null | undefined) => void;
}

type MessageQueueStore = MessageQueueState & MessageQueueActions;

type PersistedMessageQueueState = {
    followUpBehavior?: FollowUpBehavior;
    queueModeEnabled?: boolean;
};

export const migrateMessageQueueState = (persistedState: unknown): Partial<MessageQueueStore> => {
    const state = (persistedState ?? {}) as PersistedMessageQueueState;
    return {
        followUpBehavior: normalizeFollowUpBehavior(state.followUpBehavior, state.queueModeEnabled ?? null),
    };
};

const dispatchMessage = async (
    target: MessageQueueTarget,
    message: QueuedMessage,
    lane: QueueLane,
): Promise<QueueLane> => {
    const sendConfig = message.sendConfig;
    if (!sendConfig?.providerID || !sendConfig.modelID) {
        throw new Error('A queued message needs a provider and model to be delivered later.');
    }
    const files = (message.attachments ?? []).map((attachment) => ({
        type: 'file' as const,
        mime: attachment.mimeType,
        filename: attachment.filename,
        url: attachment.dataUrl,
        file: attachment.file,
        referencePath: attachmentReferencePath(attachment),
        fileMentions: attachment.fileMentions,
    }));
    const delivery: 'steer' | 'followUp' = lane === 'steering' ? 'steer' : 'followUp';
    const result = await piClient.sendMessage({
        runtimeKey: target.runtimeKey,
        id: target.sessionId,
        providerID: sendConfig.providerID,
        model: {
            providerID: sendConfig.providerID,
            id: sendConfig.modelID,
            ...(sendConfig.variant ? { variant: sendConfig.variant } : {}),
        },
        text: message.text,
        files,
        context: message.context,
        delivery,
        directory: target.directory,
    });
    if (result === 'dropped' && delivery === 'steer') {
        await piClient.sendMessage({
            runtimeKey: target.runtimeKey,
            id: target.sessionId,
            providerID: sendConfig.providerID,
            model: {
                providerID: sendConfig.providerID,
                id: sendConfig.modelID,
                ...(sendConfig.variant ? { variant: sendConfig.variant } : {}),
            },
                text: message.text,
            files,
            context: message.context,
            delivery: 'followUp',
            directory: target.directory,
        });
        return 'followUp';
    }
    return lane;
};

export const useMessageQueueStore = create<MessageQueueStore>()(
    persist(
        (set, get) => ({
            queuedMessages: {},
            queueRevisions: {},
            queueHasImages: {},
            followUpBehavior: DEFAULT_FOLLOW_UP_BEHAVIOR,
            sendingIds: {},

            addToQueue: async (target, message) => {
                const key = getMessageQueueKey(target);
                const id = `queued-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
                const isCompactAction = message.action === 'compact';
                const preferredLane: QueueLane = isCompactAction
                    ? 'followUp'
                    : message.lane ?? (get().followUpBehavior === 'steer' ? 'steering' : 'followUp');
                const queuedMessage: QueuedMessage = {
                    id,
                    content: message.content,
                    text: message.text ?? message.content,
                    lane: preferredLane,
                    createdAt: Date.now(),
                    sendConfig: message.sendConfig,
                };
                if (isCompactAction) queuedMessage.action = 'compact';
                if (message.attachments && message.attachments.length > 0) queuedMessage.attachments = message.attachments;
                if (message.context && message.context.length > 0) queuedMessage.context = message.context;
                if (message.goal) queuedMessage.goal = message.goal;

                set((state) => ({
                    queuedMessages: trimQueues({
                        ...state.queuedMessages,
                        [key]: [...(state.queuedMessages[key] ?? []), queuedMessage].slice(-MAX_MESSAGES_PER_QUEUE),
                    }),
                }));

                if (!isCompactAction) {
                    try {
                        const lane = await dispatchMessage(target, queuedMessage, preferredLane);
                        set((state) => ({
                            queuedMessages: {
                                ...state.queuedMessages,
                                [key]: (state.queuedMessages[key] ?? []).map((entry) => (
                                    entry.id === id ? { ...entry, lane } : entry
                                )),
                            },
                        }));
                    } catch (error) {
                        set((state) => removeMessageLocally(state, key, id));
                        throw error;
                    }
                }

                const historyIdentity = createInputHistoryIdentity(target.runtimeKey, target.directory, target.sessionId);
                const historySubmission = createInputHistorySubmission(message.content, message.attachments ?? []);
                if (historyIdentity) {
                    useInputHistoryStore.getState().appendSubmissions(historyIdentity, [historySubmission]);
                }
            },

            removeFromQueue: (target, messageId) => {
                const key = getMessageQueueKey(target);
                const queue = get().queuedMessages[key] ?? [];
                const message = queue.find((entry) => entry.id === messageId);
                if (!message) return;
                const lane = laneOf(message);
                const submitted = lane === 'steering' && message.submitted === true;
                const index = hostLaneMessages(queue, lane, submitted).findIndex((entry) => entry.id === messageId);
                const revision = get().queueRevisions[key];
                set((state) => removeMessageLocally(state, key, messageId));
                if (index < 0) return;
                const expected: NonNullable<Parameters<typeof piClient.removeQueued>[3]> = { expectedText: message.text };
                if (revision !== undefined) expected.queueRevision = revision;
                if (submitted) expected.submitted = true;
                void piClient.removeQueued(target.sessionId, lane, index, expected).catch((error) => {
                    console.warn('[queue] failed to remove a queued message:', error);
                });
            },

            reorderQueue: (target, fromId, toId) => {
                if (fromId === toId) return;
                const key = getMessageQueueKey(target);
                set((state) => {
                    const current = state.queuedMessages[key];
                    if (!current) return {};
                    const fromIndex = current.findIndex((message) => message.id === fromId);
                    const toIndex = current.findIndex((message) => message.id === toId);
                    if (fromIndex < 0 || toIndex < 0) return {};
                    if (laneOf(current[fromIndex]) !== laneOf(current[toIndex])) return {};
                    if (Boolean(current[fromIndex].submitted) !== Boolean(current[toIndex].submitted)) return {};
                    const next = [...current];
                    const [moved] = next.splice(fromIndex, 1);
                    next.splice(toIndex, 0, moved);
                    return { queuedMessages: { ...state.queuedMessages, [key]: next } };
                });
            },

            popToInput: async (target, messageId) => {
                const [message] = await get().takeForSend(target, messageId);
                return message ?? null;
            },

            withdrawSteeringMessage: async (target, messageId) => {
                const key = getMessageQueueKey(target);
                const queue = get().queuedMessages[key] ?? [];
                const message = queue.find((entry) => entry.id === messageId);
                if (!message) return { status: 'missing' };
                if (isLocalOnlyQueueMessage(message)) {
                    set((state) => removeMessageLocally(state, key, messageId));
                    return { status: 'withdrawn', message };
                }
                const lane = laneOf(message);
                const submitted = lane === 'steering' && message.submitted === true;
                const index = hostLaneMessages(queue, lane, submitted).findIndex((entry) => entry.id === messageId);
                if (index < 0) return { status: 'missing' };
                const revision = get().queueRevisions[key];
                const expected: NonNullable<Parameters<typeof piClient.removeQueued>[3]> = { expectedText: message.text };
                if (revision !== undefined) expected.queueRevision = revision;
                if (submitted) expected.submitted = true;
                const result = await piClient.removeQueued(target.sessionId, lane, index, expected);
                get().applyPiQueueState(target, result.queue);
                set((state) => removeMessageLocally(state, key, messageId));
                if (result.removed === null) return { status: 'delivered' };
                return { status: 'withdrawn', message: restoreHostQueueMessage(message, result.removed) };
            },

            deferSteeringToFollowUp: async (target, messageId, fallbackSendConfig) => {
                const withdrawn = await get().withdrawSteeringMessage(target, messageId);
                if (withdrawn.status !== 'withdrawn') return withdrawn;
                const message = withdrawn.message;
                const sendConfig = message.sendConfig ?? fallbackSendConfig;
                if (!sendConfig?.providerID || !sendConfig.modelID) {
                    return { status: 'restore', message };
                }
                const input: QueuedMessageInput = {
                    content: message.content,
                    text: message.text,
                    lane: 'followUp',
                    sendConfig,
                };
                if (message.attachments?.length) input.attachments = message.attachments;
                if (message.context?.length) input.context = message.context;
                if (message.goal) input.goal = message.goal;
                try {
                    await get().addToQueue(target, input);
                    return { status: 'deferred' };
                } catch (error) {
                    const result: DeferSteeringResult = { status: 'restore', message };
                    if (error instanceof Error) result.error = error;
                    return result;
                }
            },

            takeForSend: async (target, messageId) => {
                const key = getMessageQueueKey(target);
                const queue = get().queuedMessages[key] ?? [];
                const taken = queue.filter((message) => (
                    !message.action && (messageId ? message.id === messageId : !message.submitted)
                ));
                if (taken.length === 0) return [];
                const restored = new Map<string, QueuedMessage>();
                let revision = get().queueRevisions[key];
                const partitions: ReadonlyArray<{ lane: QueueLane; submitted: boolean; list: QueuedMessage[] }> = [
                    { lane: 'steering', submitted: true, list: hostLaneMessages(queue, 'steering', true) },
                    { lane: 'steering', submitted: false, list: hostLaneMessages(queue, 'steering', false) },
                    { lane: 'followUp', submitted: false, list: hostLaneMessages(queue, 'followUp', false) },
                ];
                const onHost = new Set(partitions.flatMap((partition) => partition.list));
                const removedIds = new Set(taken.filter((message) => !onHost.has(message)).map((message) => message.id));
                for (const partition of partitions) {
                    const laneTaken = partition.list.filter((message) => taken.some((entry) => entry.id === message.id));
                    for (let index = laneTaken.length - 1; index >= 0; index -= 1) {
                        const message = laneTaken[index];
                        const laneIndex = partition.list.findIndex((entry) => entry.id === message.id);
                        if (laneIndex < 0) continue;
                        const expected: NonNullable<Parameters<typeof piClient.removeQueued>[3]> = { expectedText: message.text };
                        if (revision !== undefined) expected.queueRevision = revision;
                        if (partition.submitted) expected.submitted = true;
                        try {
                            const result = await piClient.removeQueued(target.sessionId, partition.lane, laneIndex, expected);
                            revision = result.queue.queueRevision;
                            if (result.removed?.inputDisplay) restored.set(message.id, restoreHostQueueMessage(message, result.removed));
                        } catch (error) {
                            if (messageId) throw error;
                            console.warn('[queue] failed to take a queued message:', error);
                            continue;
                        }
                        removedIds.add(message.id);
                    }
                }
                set((state) => {
                    const remaining = (state.queuedMessages[key] ?? []).filter((message) => !removedIds.has(message.id));
                    const nextRevisions = revision === undefined
                        ? state.queueRevisions
                        : { ...state.queueRevisions, [key]: Math.max(state.queueRevisions[key] ?? -1, revision) };
                    return {
                        queuedMessages: remaining.length > 0
                            ? { ...state.queuedMessages, [key]: remaining }
                            : withoutKey(state.queuedMessages, key),
                        queueRevisions: nextRevisions,
                    };
                });
                return taken.filter((message) => removedIds.has(message.id)).map((message) => restored.get(message.id) ?? message);
            },

            takeQueuedAction: (target, action) => {
                const key = getMessageQueueKey(target);
                const state = get();
                const queue = state.queuedMessages[key] ?? [];
                if (queue.some((message) => !isLocalOnlyQueueMessage(message))) return null;
                if ((state.sendingIds[key]?.length ?? 0) > 0) return null;
                const match = queue.find((message) => message.action === action);
                if (!match) return null;
                const remaining = queue.filter((message) => message.id !== match.id);
                set((current) => ({
                    queuedMessages: remaining.length > 0
                        ? { ...current.queuedMessages, [key]: remaining }
                        : withoutKey(current.queuedMessages, key),
                    sendingIds: {
                        ...current.sendingIds,
                        [key]: [...(current.sendingIds[key] ?? []), match.id],
                    },
                }));
                return match;
            },

            clearQueue: async (target, options = {}) => {
                const key = getMessageQueueKey(target);
                const before = get();
                if (options.requireTextOnly && before.queueHasImages[key]) return false;
                await piClient.clearSessionQueue(target.sessionId, options.requireTextOnly === true);
                set((state) => {
                    if (state.queueRevisions[key] !== before.queueRevisions[key]) {
                        const cleared = new Set(before.queuedMessages[key]?.filter((message) => message.restoredLocally));
                        const remaining = state.queuedMessages[key]?.filter((message) => !cleared.has(message));
                        return { queuedMessages: remaining?.length ? { ...state.queuedMessages, [key]: remaining } : withoutKey(state.queuedMessages, key) };
                    }
                    return { queuedMessages: withoutKey(state.queuedMessages, key), queueHasImages: withoutKey(state.queueHasImages, key) };
                });
                return true;
            },

            forgetQueue: (target) => {
                const key = getMessageQueueKey(target);
                set((state) => ({
                    queuedMessages: withoutKey(state.queuedMessages, key),
                    queueRevisions: withoutKey(state.queueRevisions, key),
                    queueHasImages: withoutKey(state.queueHasImages, key),
                    sendingIds: withoutKey(state.sendingIds, key),
                }));
            },

            clearAllQueues: () => {
                set({ queuedMessages: {}, queueRevisions: {}, queueHasImages: {}, sendingIds: {} });
            },

            markSending: (target, messageId) => {
                const key = getMessageQueueKey(target);
                set((state) => {
                    const current = state.sendingIds[key] ?? [];
                    if (current.includes(messageId)) return {};
                    return { sendingIds: { ...state.sendingIds, [key]: [...current, messageId] } };
                });
            },

            clearSending: (target, messageId) => {
                const key = getMessageQueueKey(target);
                set((state) => {
                    const current = state.sendingIds[key];
                    if (!current || !current.includes(messageId)) return {};
                    const next = current.filter((id) => id !== messageId);
                    if (next.length === 0) return { sendingIds: withoutKey(state.sendingIds, key) };
                    return { sendingIds: { ...state.sendingIds, [key]: next } };
                });
            },

            getSendableQueue: () => [],

            followSessionMove: (destination) => {
                const destinationKey = getMessageQueueKey(destination);
                set((state) => {
                    const queuedMessages = { ...state.queuedMessages };
                    const queueRevisions = { ...state.queueRevisions };
                    const queueHasImages = { ...state.queueHasImages };
                    const sendingIds = { ...state.sendingIds };
                    let moved = false;
                    for (const key of new Set([...Object.keys(state.queuedMessages), ...Object.keys(state.sendingIds)])) {
                        if (key === destinationKey) continue;
                        const parsed = parseMessageQueueKey(key);
                        if (parsed?.runtimeKey !== destination.runtimeKey || parsed.sessionId !== destination.sessionId) continue;
                        moved = true;
                        const messages = queuedMessages[key] ?? [];
                        delete queuedMessages[key];
                        if (messages.length > 0) {
                            const existing = queuedMessages[destinationKey] ?? [];
                            queuedMessages[destinationKey] = [...existing, ...messages.filter((message) => !existing.some((entry) => entry.id === message.id))];
                        }
                        if (queueRevisions[key] !== undefined) {
                            queueRevisions[destinationKey] = Math.max(queueRevisions[destinationKey] ?? 0, queueRevisions[key]);
                            delete queueRevisions[key];
                        }
                        if (queueHasImages[key]) {
                            queueHasImages[destinationKey] = true;
                            delete queueHasImages[key];
                        }
                        const ids = sendingIds[key] ?? [];
                        delete sendingIds[key];
                        if (ids.length > 0) sendingIds[destinationKey] = [...new Set([...(sendingIds[destinationKey] ?? []), ...ids])];
                    }
                    return moved ? { queuedMessages, queueRevisions, queueHasImages, sendingIds } : {};
                });
            },

            locateQueuedMessage: (target, messageId) => {
                const { queuedMessages, sendingIds } = get();
                for (const key of new Set([...Object.keys(queuedMessages), ...Object.keys(sendingIds)])) {
                    const parsed = parseMessageQueueKey(key);
                    if (parsed?.runtimeKey !== target.runtimeKey || parsed.sessionId !== target.sessionId) continue;
                    if (queuedMessages[key]?.some((message) => message.id === messageId) || sendingIds[key]?.includes(messageId)) return parsed;
                }
                return target;
            },

            setFollowUpBehavior: (behavior) => {
                set({ followUpBehavior: behavior });
                void updateDesktopSettings({ followUpBehavior: behavior });
            },

            getQueueForTarget: (target) => get().queuedMessages[getMessageQueueKey(target)] ?? [],

            hydrate: () => Promise.resolve(),
            resync: () => Promise.resolve(),
            refreshSpaceQueue: () => Promise.resolve(),

            applyPiQueueState: (target, queue) => {
                const key = getMessageQueueKey(target);
                set((state) => {
                    const previousRevision = state.queueRevisions[key] ?? -1;
                    if (queue.queueRevision < previousRevision) return {};
                    const current = state.queuedMessages[key] ?? [];
                    const submittedSteering = reconcileLane(current, queue.submittedSteering ?? [], 'steering', target.sessionId, true);
                    const steering = reconcileLane(current, queue.steering, 'steering', target.sessionId);
                    const followUp = reconcileLane(current, queue.followUp, 'followUp', target.sessionId);
                    const next = [...submittedSteering, ...steering, ...followUp, ...current.filter(isLocalOnlyQueueMessage)];
                    const queuedMessages = next.length > 0
                        ? { ...state.queuedMessages, [key]: next }
                        : withoutKey(state.queuedMessages, key);
                    const queueHasImages = queue.hasImages
                        ? { ...state.queueHasImages, [key]: true }
                        : withoutKey(state.queueHasImages, key);
                    return {
                        queuedMessages,
                        queueHasImages,
                        queueRevisions: { ...state.queueRevisions, [key]: queue.queueRevision },
                    };
                });
            },

            resetForRuntimeSwitch: (previousRuntimeKey) => {
                if (!previousRuntimeKey) return;
                set((state) => {
                    const queuedMessages: Record<string, QueuedMessage[]> = {};
                    const queueRevisions: Record<string, number> = {};
                    const queueHasImages: Record<string, boolean> = {};
                    const sendingIds: Record<string, string[]> = {};
                    for (const [key, queue] of Object.entries(state.queuedMessages)) {
                        if (parseMessageQueueKey(key)?.runtimeKey !== previousRuntimeKey) queuedMessages[key] = queue;
                    }
                    for (const [key, revision] of Object.entries(state.queueRevisions)) {
                        if (parseMessageQueueKey(key)?.runtimeKey !== previousRuntimeKey) queueRevisions[key] = revision;
                    }
                    for (const [key, hasImages] of Object.entries(state.queueHasImages)) {
                        if (parseMessageQueueKey(key)?.runtimeKey !== previousRuntimeKey) queueHasImages[key] = hasImages;
                    }
                    for (const [key, ids] of Object.entries(state.sendingIds)) {
                        if (parseMessageQueueKey(key)?.runtimeKey !== previousRuntimeKey) sendingIds[key] = ids;
                    }
                    return { queuedMessages, queueRevisions, queueHasImages, sendingIds };
                });
            },
        }),
        {
            name: 'pialo.message-queue-store',
            version: 4,
            storage: createDeferredSafeJSONStorage(),
            partialize: (state) => ({ followUpBehavior: state.followUpBehavior }),
            migrate: migrateMessageQueueState,
        },
    ),
);

function restoreHostQueueMessage(queued: QueuedMessage, message: QueuedMessageContent): QueuedMessage {
    const { id } = queued;
    const text = message.inputDisplay?.text ?? message.text;
    const restored: QueuedMessage = { ...queued, content: text, text };
    if (!restored.context?.length) {
        if (message.text !== text && (!text || message.text.endsWith(`\n\n${text}`))) {
            restored.modelText = text ? message.text.slice(0, -(text.length + 2)) : message.text;
        }
        const context = message.inputDisplay?.contextParts?.flatMap((part): QueuedContextPart[] => {
            const payload = readContextPart(part);
            return payload ? [{ kind: 'context', ...createContextPart(payload, part.text) }] : [];
        });
        if (context?.length) restored.context = context;
    }
    if (restored.attachments?.length) return restored;

    const attachments: AttachedFile[] = [];
    (message.images ?? []).forEach(({ data, mimeType }, imageIndex) => {
        const filename = message.inputDisplay?.imageNames?.[imageIndex];
        if (!filename) return;
        try {
            const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
            const file = new File([bytes], filename, { type: mimeType });
            attachments.push({ id: `${id}:image:${imageIndex}`, file, filename, mimeType, size: file.size, source: 'local', dataUrl: `data:${mimeType};base64,${data}` });
        } catch {
            return;
        }
    });
    const mentionsByPath = new Map<string, NonNullable<AttachedFile['fileMentions']>>();
    for (const mention of message.inputDisplay?.fileMentions ?? []) {
        mentionsByPath.set(mention.path, [...(mentionsByPath.get(mention.path) ?? []), mention]);
    }
    for (const [path, fileMentions] of mentionsByPath) {
        const filename = attachmentBasename(path);
        const mimeType = 'text/plain';
        attachments.push({
            id: `${id}:file:${path}`, file: new File([], filename, { type: mimeType }),
            filename, mimeType, size: 0, source: 'server', serverPath: path, dataUrl: toServerFileUrl(path), fileMentions,
        });
    }
    for (const [attachmentIndex, filename] of (message.inputDisplay?.textAttachmentNames ?? []).entries()) {
        const mimeType = 'text/plain';
        const path = message.inputDisplay?.textAttachmentPaths?.[attachmentIndex] ?? undefined;
        attachments.push({
            id: `${id}:text-attachment:${attachmentIndex}`, file: new File([], filename, { type: mimeType }),
            filename, mimeType, size: 0, source: 'local', dataUrl: '', agentPath: path, serverPath: path,
        });
    }
    if (attachments.length) restored.attachments = attachments;
    return restored;
}

export const restoreAbortedQueueToStore = (target: MessageQueueTarget, content: SessionQueueContent): void => {
    const restore = (message: QueuedMessageContent, index: number, lane: QueueLane): QueuedMessage => (
        restoreHostQueueMessage({
            id: `restored:${target.sessionId}:${lane}:${index}`, text: message.text, content: message.text,
            lane, createdAt: Date.now(), restoredLocally: true,
        }, message)
    );
    const messages = [
        ...content.steering.map((message, index) => restore(message, index, 'steering')),
        ...content.followUp.map((message, index) => restore(message, index, 'followUp')),
    ];
    const key = getMessageQueueKey(target);
    useMessageQueueStore.setState((state) => ({
        queuedMessages: messages.length > 0
            ? { ...state.queuedMessages, [key]: messages }
            : withoutKey(state.queuedMessages, key),
        queueHasImages: withoutKey(state.queueHasImages, key),
    }));
};
