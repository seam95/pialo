import type { SessionStateRecord } from '@pialo/contracts';
import { sessionParentId } from '../session-lineage.js';
import { genericNotificationTitle, truncateNotificationText } from './message.js';
import { hasErrorMessage, isJsonObject, isString } from './inputs.js';
import { createNeedsInputTracker, type NeedsInputNotification } from './needs-input.js';
import { buildSessionDeepLinkUrl, resolveReplyTarget } from './session-target.js';
import type { JsonValue, NotificationPayload, StoredSessionMetadata } from './contracts.js';
import { createPushTags, keepNewest, OPEN_PUSH_TAGS_LIMIT, type PushClaim, type PushClaimSnapshot, type PushTagsStore } from './push-tags.js';
import type { createNotificationEmitterRuntime } from './emitter-runtime.js';
import type { createApnsRuntime } from './apns-runtime.js';
import type { createPushRuntime } from './push-runtime.js';
import type { NotificationMessageSettings } from './message.js';
import {
  notificationTexts,
  renderNotificationText,
} from './template-locales.js';

type NotificationKind = 'ready' | 'error' | 'question' | 'permission';
type PushOptions = NonNullable<Parameters<ReturnType<typeof createPushRuntime>['sendPushToAllUiSessions']>[1]>;
type WindowFocusResolver = () => boolean;
type JsonField = JsonValue | undefined;

interface TriggerPushPayload {
  title: string;
  body: string;
  tag: string;
  clear?: JsonValue[];
  data: {
    url: string;
    type: NotificationKind;
    sessionId?: string | undefined;
    sessionName?: string;
    messageId?: string | undefined;
    nid?: JsonValue;
  };
}

interface SessionSummaryForNotification {
  title?: string;
  modelLabel?: string;
}

interface NotificationTriggerSettings extends NotificationMessageSettings {
  locale?: JsonField;
  nativeNotificationsEnabled?: JsonField;
  notifyOnCompletion?: JsonField;
  notifyOnError?: JsonField;
  notifyOnSubagentErrors?: JsonField;
  notifyOnQuestion?: JsonField;
}

export interface NotificationTriggerDependencies {
  readSettingsFromDisk: () => Promise<NotificationTriggerSettings>;
  prepareNotificationLastMessage: typeof import('./message.js').prepareNotificationLastMessage;
  emitDesktopNotification: ReturnType<typeof createNotificationEmitterRuntime>['emitDesktopNotification'];
  broadcastUiNotification: ReturnType<typeof createNotificationEmitterRuntime>['broadcastUiNotification'];
  sendPushToAllUiSessions?: (payload: TriggerPushPayload, options: PushOptions) => PromiseLike<void> | void;
  sendApnsToAllUiSessions?: ReturnType<typeof createApnsRuntime>['sendApnsToAllUiSessions'];
  clearApnsNotifications?: ReturnType<typeof createApnsRuntime>['clearApnsNotifications'] | null;
  onTagsCleared?: (tags: string[]) => void;
  getHostGeneration?: () => number;
  openPushTagsStore?: PushTagsStore | null;
  listSessionDescendants?: ((sessionId: string) => Promise<readonly string[]>) | null;
  isAnyInteractiveClientVisible?: () => boolean;
  isAnyUiVisible?: () => boolean;
  readSessionMetadata?: ((sessionId: string, options?: { signal?: AbortSignal }) => Promise<StoredSessionMetadata | undefined>) | null;
  readSessionSummary?: ((sessionId: string, directory: string) => Promise<SessionSummaryForNotification | null>) | null;
  readLastAssistantReply?: ((directory: string, sessionId: string) => Promise<{ text: string; messageId?: string }>) | null;
  readLastAssistantText?: ((directory: string, sessionId: string, maxLength: number) => Promise<string>) | null;
  getIsWindowFocused?: WindowFocusResolver | null;
}

const jsonField = (value: JsonField | StoredSessionMetadata, key: string): JsonField => isJsonObject(value) ? value[key] : undefined;
const errorMessage = (cause: unknown) => hasErrorMessage(cause) ? cause.message : undefined;
const localeOf = (value: JsonField) => {
  if (jsonField(value, 'trim') != null) throw new TypeError('value?.trim is not a function');
  return isString(value) ? value : undefined;
};

export const createNotificationTriggerRuntime = (deps: NotificationTriggerDependencies) => {
  const {
    readSettingsFromDisk,
    prepareNotificationLastMessage,
    emitDesktopNotification,
    broadcastUiNotification,
    sendPushToAllUiSessions,
    sendApnsToAllUiSessions,
    clearApnsNotifications = null,
    openPushTagsStore = null,
    listSessionDescendants = null,
    isAnyInteractiveClientVisible,
    isAnyUiVisible = () => false,
    readSessionMetadata = null,
    readSessionSummary = null,
    readLastAssistantReply = null,
    readLastAssistantText = null,
  } = deps;

  const needsInputTracker = createNeedsInputTracker();
  const activeCompletions = new Map<string, string>();
  const runningTurns = new Map<string, string | null>();

  const pushTags = createPushTags(openPushTagsStore, clearApnsNotifications);
  const {
    claimTag: claimPushTag, release: releaseClaim, isCurrent: isClaimCurrent, clearPendingBadge: clearPendingPushBadge,
  } = pushTags;
  const sessionClearedAt = new Map<string, number>();
  const notifiedCompletions = new Map<string, number>();
  const NOTIFIED_COMPLETIONS_LIMIT = 2000;

  const notifyTagsCleared = (tags: JsonValue[]) => {
    const names = tags.filter(isString);
    if (names.length > 0) deps.onTagsCleared?.(names);
  };

  const clearPushTags = (tags: JsonValue[]) => {
    notifyTagsCleared(pushTags.clear(tags));
  };

  const clearDescendantPushNotifications = async (sessionId: string, captured: PushClaimSnapshot[]) => {
    if (!listSessionDescendants || captured.length === 0) return;
    const descendants = await listSessionDescendants(sessionId).catch(() => []);
    if (descendants.length === 0) return;
    const sessions = new Set<string>([sessionId, ...descendants]);
    const selected = new Map<JsonValue, PushClaim>();
    for (const { tag, claim } of captured) {
      if (sessions.has(claim.sessionId)) selected.set(tag, claim);
    }
    if (selected.size === 0) return;
    notifyTagsCleared(pushTags.clear([...selected.keys()], selected));
  };

  const clearSessionPushNotifications = async (
    sessionId: string,
    { turnStart = false, viewed = false, isHostCurrent = (): boolean => true } = {},
  ) => {
    if (!sessionId) return;
    sessionClearedAt.delete(sessionId);
    sessionClearedAt.set(sessionId, Date.now());
    keepNewest(sessionClearedAt, OPEN_PUSH_TAGS_LIMIT);
    await pushTags.restored;
    if (!isHostCurrent()) return;
    const tags = [];
    for (const [tag, open] of pushTags.open) {
      if (open.sessionId !== sessionId) continue;
      if (turnStart && open.skipTurnStart) {
        open.skipTurnStart = false;
        pushTags.persist();
        continue;
      }
      tags.push(tag);
    }
    clearPushTags(tags);
    if (viewed) await clearDescendantPushNotifications(sessionId, pushTags.snapshotDeliveries());
  };

  const genericTitleOf = (payload: TriggerPushPayload) => genericNotificationTitle(payload.data.type);

  const toApnsGenericPayload = (payload: TriggerPushPayload & { phoneBody: string; nid: JsonField }) => {
    const data = payload.data;
    const knownSessionName = data.sessionName?.trim() ?? '';
    const sessionName = knownSessionName || 'Session';
    const phoneBody = payload?.phoneBody ?? '';
    return {
      title: genericTitleOf(payload),
      body: sessionName,
      sealed: phoneBody
        ? { title: knownSessionName || genericTitleOf(payload), body: phoneBody }
        : undefined,
      badge: pushTags.countBadge(payload.tag),
      tag: payload?.tag,
      data: {
        sessionId: data.sessionId,
        messageId: data.messageId,
        tag: payload?.tag,
        nid: payload?.nid,
        clear: payload?.clear?.join(','),
      },
    };
  };

  const phoneBodyOf = (prefix: string, text: string) => {
    const detail = truncateNotificationText((text ?? '').trim());
    if (!detail) return '';
    return prefix ? `${prefix}: ${detail}` : detail;
  };

  const fanoutPush = ({ phoneBody, claim, ...pushPayload }: TriggerPushPayload & { phoneBody: string; claim?: PushClaim }, options: PushOptions) => {
    const tag = pushPayload.tag ?? '';
    if (options.isCurrent?.() === false || (claim && !isClaimCurrent(tag, claim))) return Promise.resolve();
    const isCurrent = () => options.isCurrent?.() !== false && (!claim || isClaimCurrent(tag, claim));
    const deliveryOptions = { ...options, isCurrent };
    const interactiveVisible = isAnyInteractiveClientVisible?.() === true;
    const clear = pushTags.clearEntriesForPush(tag, !interactiveVisible);
    const payload = clear.length > 0 ? { ...pushPayload, clear } : pushPayload;
    if (claim) pushTags.recordDelivery(claim, !interactiveVisible);
    return Promise.all([
      Promise.resolve(sendPushToAllUiSessions?.(claim ? { ...payload, data: { ...payload.data, nid: claim.nid } } : payload, deliveryOptions)).catch((error) => {
        console.warn('[Push] web-push fanout failed:', errorMessage(error) ?? error);
      }),
      interactiveVisible
        ? Promise.resolve()
        : Promise.resolve(sendApnsToAllUiSessions?.(toApnsGenericPayload({ ...payload, phoneBody, nid: claim?.nid }), deliveryOptions)).then(async () => {
            if (claim?.nid && !isCurrent()) await clearApnsNotifications?.({ tags: [`${tag}@${claim.nid}`], badge: pushTags.badgeSize() });
          }).catch((error) => {
            console.warn('[APNs] fanout failed:', errorMessage(error) ?? error);
          }),
    ]);
  };

  const showInOpenClients = (payload: NotificationPayload) => {
    if (payload.requireHidden && isAnyUiVisible()) return;
    const desktopNotificationDelivered = emitDesktopNotification(payload);
    broadcastUiNotification(payload, { desktopNotificationDelivered });
  };

  let getIsWindowFocused = deps.getIsWindowFocused ?? null;

  const setGetIsWindowFocused = (cb: WindowFocusResolver | null | undefined) => {
    getIsWindowFocused = cb ?? null;
  };

  const readTargetMetadata = readSessionMetadata
    ? (sessionId: string) => readSessionMetadata(sessionId, { signal: AbortSignal.timeout(2000) })
    : null;

  const isSubtask = async (sessionId: string) => {
    if (!readSessionMetadata) return false;
    try {
      const metadata = await readSessionMetadata(sessionId);
      return sessionParentId({ metadata }) !== null;
    } catch {
      return false;
    }
  };

  const readSessionContext = async (record: SessionStateRecord, { includeReply = true } = {}) => {
    const summary = await readSessionSummary?.(record.sessionId, record.directory).catch(() => null) ?? null;
    let lastMessage = '';
    let messageId: string | undefined;
    if (includeReply) {
      if (readLastAssistantReply) {
        const reply = await readLastAssistantReply(record.directory, record.sessionId).catch(() => ({ text: '', messageId: undefined }));
        lastMessage = reply.text;
        messageId = reply.messageId;
      } else if (readLastAssistantText) {
        lastMessage = await readLastAssistantText(record.directory, record.sessionId, 0)
          .catch(() => '');
      }
    }
    return {
      sessionTitle: summary?.title ?? '',
      modelLabel: summary?.modelLabel ?? 'Assistant',
      lastMessage,
      messageId,
    };
  };

  const terminalCompletionSeen = (sessionId: string, completionId: string) => {
    const key = `${sessionId}\0${completionId}`;
    if (notifiedCompletions.has(key)) return true;
    notifiedCompletions.set(key, Date.now());
    keepNewest(notifiedCompletions, NOTIFIED_COMPLETIONS_LIMIT);
    return false;
  };

  const handleCompletion = async (record: SessionStateRecord, isHostCurrent: () => boolean) => {
    const state = record.state;
    if (state.execution === 'running') return;
    const completion = state.completion;
    if (!completion || !state.completionUnread) return;
    if (completion.outcome !== 'succeeded' && completion.outcome !== 'failed') return;
    if (terminalCompletionSeen(record.sessionId, completion.completionId)) return;
    const turnStillCurrent = () => isHostCurrent() && activeCompletions.get(record.sessionId) === completion.completionId;

    const settings = await readSettingsFromDisk();
    if (!turnStillCurrent()) return;
    if (completion.outcome === 'succeeded') {
      if (settings.notifyOnCompletion === false) return;
      if (await isSubtask(record.sessionId)) return;
      if (!turnStillCurrent()) return;
      if (getIsWindowFocused?.()) return;

      const now = Date.now();

      const readyTag = `ready-${record.sessionId}`;
      const claim = await claimPushTag(readyTag, { sessionId: record.sessionId, cause: completion.completionId });
      if (!turnStillCurrent() || (sessionClearedAt.get(record.sessionId) ?? 0) > now) {
        releaseClaim(readyTag, claim);
        return;
      }

      const context = await readSessionContext(record);
      if (!turnStillCurrent()) { releaseClaim(readyTag, claim); return; }
      const texts = notificationTexts(localeOf(settings.locale));
      const titleText = renderNotificationText(texts.readyTitle, { agent_name: 'Assistant' });
      const bodyText = renderNotificationText(texts.readyMessage, { model_name: context.modelLabel });
      const sessionName = context.sessionTitle;
      const reply = await prepareNotificationLastMessage({ message: context.lastMessage, settings }).catch(() => '');
      const replyTarget = await resolveReplyTarget(
        context.messageId,
        readTargetMetadata ? () => readTargetMetadata(record.sessionId) : null,
      );

      if (!isClaimCurrent(readyTag, claim)) return;
      if (!turnStillCurrent()) {
        releaseClaim(readyTag, claim);
        return;
      }

      if (settings.nativeNotificationsEnabled) {
        showInOpenClients({
          title: titleText,
          body: bodyText,
          tag: readyTag,
          kind: 'ready',
          sessionId: record.sessionId,
          messageId: replyTarget,
          directory: record.directory,
          requireHidden: true,
        });
      }

      await fanoutPush(
        {
          title: titleText,
          body: bodyText,
          phoneBody: phoneBodyOf('', reply),
          claim,
          tag: readyTag,
          data: {
            url: buildSessionDeepLinkUrl(record.sessionId, replyTarget),
            sessionId: record.sessionId,
            sessionName,
            messageId: replyTarget,
            type: 'ready',
          },
        },
        { requireNoSse: true, isCurrent: turnStillCurrent },
      );
      return;
    }

    if (settings.notifyOnError === false) return;
    if (settings.notifyOnSubagentErrors !== true && await isSubtask(record.sessionId)) return;
    if (!turnStillCurrent()) return;
    if (getIsWindowFocused?.()) return;

    const now = Date.now();

    const errorTag = `error-${record.sessionId}`;
    const claim = await claimPushTag(errorTag, { sessionId: record.sessionId, cause: completion.completionId });
    if (!turnStillCurrent() || (sessionClearedAt.get(record.sessionId) ?? 0) > now) {
      releaseClaim(errorTag, claim);
      return;
    }

    const context = await readSessionContext(record);
    if (!turnStillCurrent()) { releaseClaim(errorTag, claim); return; }
    const texts = notificationTexts(localeOf(settings.locale));
    const titleText = texts.errorTitle;
    const sessionName = context.sessionTitle;
    const errorText = await prepareNotificationLastMessage({ message: context.lastMessage, settings }).catch(() => '');
    const bodyText = errorText || texts.errorBody;
    const replyTarget = await resolveReplyTarget(
      context.messageId,
      readTargetMetadata ? () => readTargetMetadata(record.sessionId) : null,
    );

    if (!isClaimCurrent(errorTag, claim)) return;
    if (!turnStillCurrent()) {
      releaseClaim(errorTag, claim);
      return;
    }

    if (settings.nativeNotificationsEnabled) {
      showInOpenClients({
        title: titleText,
        body: bodyText,
        tag: errorTag,
        kind: 'error',
        sessionId: record.sessionId,
        messageId: replyTarget,
        directory: record.directory,
        requireHidden: true,
      });
    }

    await fanoutPush(
      {
        title: titleText,
        body: bodyText,
        phoneBody: phoneBodyOf('Error', errorText),
        claim,
        tag: errorTag,
        data: {
          url: buildSessionDeepLinkUrl(record.sessionId, replyTarget),
          sessionId: record.sessionId,
          sessionName,
          messageId: replyTarget,
          type: 'error',
        },
      },
      { requireNoSse: true, isCurrent: turnStillCurrent },
    );
  };

  const notifyNeedsInput = async (
    record: SessionStateRecord,
    notification: NeedsInputNotification,
    epoch: number,
    isHostCurrent: () => boolean,
  ) => {
    const isCurrent = () => isHostCurrent() && needsInputTracker.isCurrent(
      record.sessionId,
      notification.interactionId,
      epoch,
    );
    if (!isCurrent()) return;
    const settings = await readSettingsFromDisk();
    if (!isCurrent()) return;
    if (settings.notifyOnQuestion === false) return;
    if (getIsWindowFocused?.()) return;

    const tag = notification.tag;
    const claim = await claimPushTag(tag, { sessionId: record.sessionId });
    if (!isCurrent()) {
      releaseClaim(tag, claim);
      return;
    }
    const context = await readSessionContext(record, { includeReply: false });
    if (!isCurrent()) {
      releaseClaim(tag, claim);
      return;
    }
    const texts = notificationTexts(localeOf(settings.locale));
    const titleText = notification.kind === 'permission' ? texts.permissionTitle : texts.questionTitle;
    const defaultBody = notification.kind === 'permission' ? texts.permissionBody : texts.questionBody;
    const bodyText = notification.detail.trim() || defaultBody;
    const sessionName = context.sessionTitle;

    if (!isCurrent()) {
      releaseClaim(tag, claim);
      return;
    }
    if (settings.nativeNotificationsEnabled) {
      showInOpenClients({
        title: titleText,
        body: bodyText,
        tag,
        kind: notification.kind,
        sessionId: record.sessionId,
        directory: record.directory,
        requireHidden: true,
      });
    }

    await fanoutPush(
      {
        title: titleText,
        body: bodyText,
        phoneBody: bodyText,
        claim,
        tag,
        data: {
          url: buildSessionDeepLinkUrl(record.sessionId),
          sessionId: record.sessionId,
          sessionName,
          type: notification.kind,
        },
      },
      { requireNoSse: true, isCurrent },
    );
  };

  const handleSessionState = async (record: SessionStateRecord) => {
    const { sessionId, state } = record;
    const generation = deps.getHostGeneration?.();
    const isHostCurrent = () => deps.getHostGeneration?.() === generation;
    const inputChange = needsInputTracker.reconcile(sessionId, state.needsInput);
    if (inputChange.clearTags.length > 0) clearPushTags(inputChange.clearTags);
    if (state.execution === 'idle' && state.completionUnread && state.completion) {
      activeCompletions.set(sessionId, state.completion.completionId);
      keepNewest(activeCompletions, OPEN_PUSH_TAGS_LIMIT);
    } else {
      activeCompletions.delete(sessionId);
    }
    if (state.execution === 'running') {
      const newTurn = runningTurns.get(sessionId) !== state.runId;
      runningTurns.set(sessionId, state.runId);
      keepNewest(runningTurns, OPEN_PUSH_TAGS_LIMIT);
      if (newTurn) await clearSessionPushNotifications(sessionId, { turnStart: true, isHostCurrent });
    } else {
      runningTurns.delete(sessionId);
    }
    if (state.completion && !state.completionUnread) {
      await pushTags.restored;
      if (!isHostCurrent()) return;
      clearPushTags([`ready-${sessionId}`, `error-${sessionId}`].filter((tag) => pushTags.open.get(tag)?.cause === state.completion?.completionId));
    }
    if (inputChange.notify) {
      await notifyNeedsInput(record, inputChange.notify, inputChange.epoch, isHostCurrent)
        .catch((error) => {
          console.warn('[Notification] needs-input notification failed:', errorMessage(error) ?? error);
        });
    }
    await handleCompletion(record, isHostCurrent);
  };

  const invalidateSession = (sessionId: string) => {
    activeCompletions.delete(sessionId);
    runningTurns.delete(sessionId);
    clearPushTags(needsInputTracker.reconcile(sessionId, null).clearTags);
    void clearSessionPushNotifications(sessionId);
  };

  return {
    handleSessionState,
    invalidateSession,
    setGetIsWindowFocused,
    clearPendingPushBadge,
    clearSessionPushNotifications,
  };
};
