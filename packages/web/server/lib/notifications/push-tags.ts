import type { createApnsRuntime } from './apns-runtime.js';
import type { JsonValue } from './contracts.js';
import { hasErrorMessage, isJsonObject, isNumber, isString } from './inputs.js';

export interface PushClaim {
  sessionId: string;
  cause: JsonValue;
  native: boolean;
  nid: JsonValue;
  skipTurnStart?: boolean;
}

interface PushTagsState {
  open: [JsonValue, PushClaim][];
  cleared: [JsonValue, JsonValue][];
}

export interface PushTagsStore {
  read: () => Promise<JsonValue>;
  write: (state: PushTagsState) => Promise<void>;
}

export interface PushClaimSnapshot {
  tag: JsonValue;
  claim: PushClaim;
}

export const OPEN_PUSH_TAGS_LIMIT = 500;
const RECENTLY_CLEARED_TAGS_LIMIT = 20;

export const keepNewest = <Key, Value>(map: Map<Key, Value>, limit: number) => {
  while (map.size > limit) {
    const oldest = map.keys().next();
    if (!oldest.done) map.delete(oldest.value);
  }
};

const isJsonArray = (value: JsonValue | undefined): value is JsonValue[] => Array.isArray(value);

const savedTagPair = (value: JsonValue) => {
  if (isJsonArray(value) || isString(value)) return value;
  const description = value === null ? 'object null'
    : isNumber(value) ? `number ${value}`
      : value === true || value === false ? 'boolean' : 'object';
  throw new TypeError(`${description} is not iterable (cannot read property Symbol(Symbol.iterator))`);
};

export const createPushTags = (
  store: PushTagsStore | null,
  clearApnsNotifications: ReturnType<typeof createApnsRuntime>['clearApnsNotifications'] | null,
) => {
  const open = new Map<JsonValue, PushClaim>();
  const recentlyCleared = new Map<JsonValue, JsonValue>();
  const claimedOver = new WeakMap<PushClaim, PushClaim | null>();
  const pending = new Set<string>();
  let lastNotificationId = 0;

  let persistQueued = false;
  let persistChain = Promise.resolve();
  const persist = () => {
    if (!store || persistQueued) return;
    persistQueued = true;
    persistChain = persistChain.then(async () => {
      persistQueued = false;
      try {
        await store.write({ open: [...open], cleared: [...recentlyCleared] });
      } catch (error) {
        console.warn('[Push] failed to save open notification tags:', hasErrorMessage(error) ? error.message : error);
      }
    });
  };

  const restored = store
    ? Promise.resolve()
      .then(() => store.read())
      .then((saved) => {
        if (!isJsonObject(saved)) return;
        const restoredOpen: PushTagsState['open'] = [];
        for (const value of isJsonArray(saved.open) ? saved.open : []) {
          const [tag, entry] = savedTagPair(value);
          if (!tag || !isJsonObject(entry)) continue;
          const sessionId = isString(entry.sessionId) ? entry.sessionId : '';
          if (!sessionId || open.has(tag)) continue;
          restoredOpen.push([tag, {
            sessionId,
            cause: entry.cause ?? null,
            native: entry.native === true,
            nid: entry.nid ?? null,
            skipTurnStart: entry.skipTurnStart === true,
          }]);
        }
        const merged = new Map([...restoredOpen, ...open]);
        open.clear();
        for (const [tag, entry] of merged) open.set(tag, entry);
        keepNewest(open, OPEN_PUSH_TAGS_LIMIT);

        const restoredCleared: PushTagsState['cleared'] = [];
        for (const value of isJsonArray(saved.cleared) ? saved.cleared : []) {
          const [tag, entry] = savedTagPair(value);
          if (tag && entry && !recentlyCleared.has(tag)) restoredCleared.push([tag, entry]);
        }
        const mergedCleared = new Map([...restoredCleared, ...recentlyCleared]);
        recentlyCleared.clear();
        for (const [tag, entry] of mergedCleared) recentlyCleared.set(tag, entry);
        keepNewest(recentlyCleared, RECENTLY_CLEARED_TAGS_LIMIT);
      })
      .catch((error) => {
        console.warn('[Push] failed to read open notification tags:', hasErrorMessage(error) ? error.message : error);
      })
    : Promise.resolve();

  const claimTag = async (tag: string, { sessionId, cause = null }: { sessionId: string; cause?: JsonValue }) => {
    await restored;
    const previous = open.get(tag) ?? null;
    const claim: PushClaim = { sessionId, cause, native: previous?.native === true, nid: previous?.nid ?? null };
    open.delete(tag);
    open.set(tag, claim);
    keepNewest(open, OPEN_PUSH_TAGS_LIMIT);
    claimedOver.set(claim, previous);
    return claim;
  };

  const isCurrent = (tag: string, claim: PushClaim) => open.get(tag) === claim;

  const release = (tag: string, claim: PushClaim) => {
    if (!isCurrent(tag, claim)) return;
    const previous = claimedOver.get(claim);
    open.delete(tag);
    if (previous) open.set(tag, previous);
  };

  const recordDelivery = (claim: PushClaim, native: boolean) => {
    lastNotificationId = Math.max(Date.now(), lastNotificationId + 1);
    claim.nid = String(lastNotificationId);
    claim.native = native;
    claimedOver.delete(claim);
    persist();
  };

  const clear = (tags: JsonValue[], captured?: ReadonlyMap<JsonValue, PushClaim>): JsonValue[] => {
    if (tags.length === 0) return [];
    const removed: JsonValue[] = [];
    const nativeEntries: string[] = [];
    let changed = false;
    for (const tag of tags) {
      const head = open.get(tag);
      const seen = captured?.get(tag);
      if (!head && !seen) continue;
      const delivery = seen ?? head;
      if (!delivery) continue;
      const deliveryId = delivery.nid;
      const replaced = Boolean(head && seen && head !== seen);
      if (!replaced && head) {
        open.delete(tag);
        if (isString(tag)) pending.delete(tag);
        removed.push(tag);
      }
      if (deliveryId != null) {
        const prior = recentlyCleared.get(tag);
        const priorId = isString(prior) ? Number(prior.slice(prior.lastIndexOf('@') + 1)) : Number.NaN;
        const advanced = !Number.isFinite(priorId) || priorId < Number(deliveryId);
        if (advanced) {
          recentlyCleared.delete(tag);
          recentlyCleared.set(tag, `${tag}@${deliveryId}`);
          changed = true;
        }
        if (delivery.native && advanced) nativeEntries.push(`${tag}@${deliveryId}`);
      }
      if (!replaced) continue;
      let current: PushClaim | null | undefined = head;
      while (current) {
        if (current.nid === deliveryId) {
          current.nid = null;
          current.native = false;
        }
        const previous = claimedOver.get(current);
        if (previous && !claimedOver.has(previous) && !previous.nid && !previous.native) claimedOver.set(current, null);
        current = previous;
      }
    }
    if (!changed && removed.length === 0 && nativeEntries.length === 0) return removed;
    keepNewest(recentlyCleared, RECENTLY_CLEARED_TAGS_LIMIT);
    persist();
    if (nativeEntries.length > 0 && clearApnsNotifications) {
      Promise.resolve(clearApnsNotifications({ tags: nativeEntries, badge: pending.size })).catch((error) => {
        console.warn('[APNs] clearing failed:', hasErrorMessage(error) ? error.message : error);
      });
    }
    return removed;
  };

  const snapshotDeliveries = (): PushClaimSnapshot[] => (
    [...open].flatMap(([tag, claim]) => (claim.nid == null ? [] : [{ tag, claim }]))
  );

  return {
    open,
    restored,
    persist,
    claimTag,
    isCurrent,
    release,
    recordDelivery,
    clear,
    snapshotDeliveries,
    clearPendingBadge: () => pending.clear(),
    badgeSize: () => pending.size,
    countBadge: (tag: string) => {
      if (tag.length > 0) pending.add(tag);
      return pending.size;
    },
    clearEntriesForPush: (tag: string, native: boolean) => {
      if (native) recentlyCleared.delete(tag);
      return [...recentlyCleared].filter(([key]) => key !== tag).map(([, entry]) => entry);
    },
  };
};
