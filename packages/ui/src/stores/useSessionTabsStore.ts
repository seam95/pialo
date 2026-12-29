import { z } from 'zod';
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

import { createDeferredSafeJSONStorage } from '@/stores/utils/safeStorage';

export type ClosedSessionTab = { sessionId: string; index: number };

interface SessionTabsStore {
  tabIds: string[];
  previewTabId: string | null;
  closedTabs: ClosedSessionTab[];
  scope: string;
  sets: Record<string, SessionTabSet>;
  pinOnOpenIds: string[];

  ensureTab: (sessionId: string, slotIds?: readonly string[]) => void;
  pinTab: (sessionId: string) => void;
  closeTab: (sessionId: string) => void;
  closeTabs: (sessionIds: readonly string[]) => void;
  closeOtherTabs: (sessionId: string) => void;
  reopenClosedTab: (canRestore?: (sessionId: string) => boolean) => string | null;
  reorderTabs: (activeId: string, overId: string) => void;
  removeTabs: (sessionIds: readonly string[]) => void;
  followSessionMove: (sessionId: string, scope: string, scopePrefix: string, seed: () => readonly string[] | null) => void;
  enterScope: (scope: string, seed: () => readonly string[]) => void;
}

type SessionTabSet = { tabIds: string[]; previewTabId: string | null; closedTabs?: ClosedSessionTab[] };

export const GLOBAL_SESSION_TAB_SCOPE = 'global';

const MAX_STORED_SCOPES = 40;
const MAX_CLOSED_TABS = 20;

type PersistedSessionTabs = {
  tabIds: string[];
  previewTabId: string | null;
  closedTabs: ClosedSessionTab[];
  scope: string;
  sets: Record<string, SessionTabSet>;
};

const closedTabSchema = z.object({ sessionId: z.string(), index: z.number() });
const tabSetSchema = z.object({
  tabIds: z.array(z.string()),
  previewTabId: z.string().nullable(),
  closedTabs: z.array(closedTabSchema).optional(),
});
const persistedSchema = z.object({
  tabIds: z.array(z.string()).catch([]),
  previewTabId: z.string().nullable().catch(null),
  closedTabs: z.array(closedTabSchema).catch([]),
  scope: z.string().catch(GLOBAL_SESSION_TAB_SCOPE),
  sets: z.record(z.string(), tabSetSchema).catch({}),
});

const pushClosedTabs = (
  closedTabs: readonly ClosedSessionTab[],
  tabIds: readonly string[],
  closing: ReadonlySet<string>,
): ClosedSessionTab[] => {
  const entries: ClosedSessionTab[] = [];
  for (let index = 0; index < tabIds.length; index += 1) {
    const sessionId = tabIds[index];
    if (sessionId && closing.has(sessionId)) entries.push({ sessionId, index });
  }
  if (entries.length === 0) return [...closedTabs];
  const next = closedTabs.filter((entry) => !closing.has(entry.sessionId));
  next.push(...entries.reverse());
  return next.length > MAX_CLOSED_TABS ? next.slice(next.length - MAX_CLOSED_TABS) : next;
};

const buildTabSet = (
  tabIds: string[],
  previewTabId: string | null,
  closedTabs: ClosedSessionTab[] | undefined,
): SessionTabSet => {
  const entry: SessionTabSet = { tabIds, previewTabId };
  if (closedTabs) entry.closedTabs = closedTabs;
  return entry;
};

const stripClosedTabs = (
  closedTabs: readonly ClosedSessionTab[] | undefined,
  gone: ReadonlySet<string>,
): ClosedSessionTab[] | undefined => {
  if (!closedTabs || closedTabs.length === 0) return undefined;
  const next = closedTabs.filter((entry) => !gone.has(entry.sessionId));
  return next.length === closedTabs.length ? undefined : next;
};


export const useSessionTabsStore = create<SessionTabsStore>()(
  devtools(
    persist(
      (set, get) => ({
        tabIds: [],
        previewTabId: null,
        closedTabs: [],
        scope: GLOBAL_SESSION_TAB_SCOPE,
        sets: {},
        pinOnOpenIds: [],

        ensureTab: (sessionId, slotIds) => {
          if (!sessionId) return;
          const { tabIds, previewTabId, pinOnOpenIds } = get();
          const pinned = pinOnOpenIds.includes(sessionId);
          const nextPinOnOpenIds = pinned ? pinOnOpenIds.filter((id) => id !== sessionId) : pinOnOpenIds;
          if (tabIds.includes(sessionId)) {
            if (pinned) set({ previewTabId: previewTabId === sessionId ? null : previewTabId, pinOnOpenIds: nextPinOnOpenIds });
            return;
          }
          const currentPreview = previewTabId && tabIds.includes(previewTabId) ? previewTabId : null;

          const slot = slotIds && slotIds.length > 0 ? new Set(slotIds) : null;
          const slotIndex = slot ? tabIds.findIndex((id) => slot.has(id)) : -1;
          if (slot && slotIndex >= 0) {
            const next = tabIds.flatMap((id, index) => (index === slotIndex ? [sessionId] : slot.has(id) ? [] : [id]));
            const slotWasPreview = currentPreview !== null && slot.has(currentPreview);
            set({
              tabIds: next,
              previewTabId: slotWasPreview ? (pinned ? null : sessionId) : currentPreview,
              pinOnOpenIds: nextPinOnOpenIds,
            });
            return;
          }

          if (pinned) {
            set({
              tabIds: [...tabIds, sessionId],
              previewTabId: currentPreview,
              pinOnOpenIds: nextPinOnOpenIds,
            });
            return;
          }

          if (currentPreview) {
            set({ tabIds: tabIds.map((id) => (id === currentPreview ? sessionId : id)), previewTabId: sessionId });
            return;
          }
          set({ tabIds: [...tabIds, sessionId], previewTabId: sessionId });
        },

        pinTab: (sessionId) => {
          if (!sessionId) return;
          const { tabIds, previewTabId, pinOnOpenIds } = get();
          if (tabIds.includes(sessionId)) {
            if (previewTabId !== sessionId) return;
            set({ tabIds, previewTabId: null });
            return;
          }
          if (pinOnOpenIds.includes(sessionId)) return;
          set({ pinOnOpenIds: [...pinOnOpenIds, sessionId] });
        },

        closeTab: (sessionId) => {
          get().closeTabs([sessionId]);
        },

        closeTabs: (sessionIds) => {
          if (sessionIds.length === 0) return;
          const { tabIds, previewTabId, closedTabs } = get();
          const requested = new Set(sessionIds);
          const nextTabIds = tabIds.filter((id) => !requested.has(id));
          if (nextTabIds.length === tabIds.length) return;
          set({
            tabIds: nextTabIds,
            previewTabId: previewTabId && requested.has(previewTabId) ? null : previewTabId,
            closedTabs: pushClosedTabs(closedTabs, tabIds, requested),
          });
        },

        closeOtherTabs: (sessionId) => {
          const { tabIds } = get();
          if (!tabIds.includes(sessionId) || tabIds.length <= 1) return;
          get().closeTabs(tabIds.filter((id) => id !== sessionId));
        },

        reopenClosedTab: (canRestore) => {
          const { tabIds, closedTabs } = get();
          if (closedTabs.length === 0) return null;
          const open = new Set(tabIds);
          let chosenIndex = -1;
          let chosen: ClosedSessionTab | null = null;
          const skipped: ClosedSessionTab[] = [];
          for (let index = closedTabs.length - 1; index >= 0; index -= 1) {
            const entry = closedTabs[index];
            if (!entry || open.has(entry.sessionId)) continue;
            if (canRestore && !canRestore(entry.sessionId)) {
              skipped.unshift(entry);
              continue;
            }
            chosenIndex = index;
            chosen = entry;
            break;
          }
          const nextClosedTabs = chosenIndex === -1
            ? skipped
            : [...closedTabs.slice(0, chosenIndex), ...skipped];
          if (!chosen) {
            if (nextClosedTabs.length !== closedTabs.length) set({ closedTabs: nextClosedTabs });
            return null;
          }
          const insertAt = Math.max(0, Math.min(chosen.index, tabIds.length));
          const nextTabIds = [...tabIds];
          nextTabIds.splice(insertAt, 0, chosen.sessionId);
          set({ tabIds: nextTabIds, closedTabs: nextClosedTabs });
          return chosen.sessionId;
        },

        reorderTabs: (activeId, overId) => {
          const { tabIds, previewTabId } = get();
          const from = tabIds.indexOf(activeId);
          const to = tabIds.indexOf(overId);
          if (from < 0 || to < 0 || from === to) return;
          const next = [...tabIds];
          next.splice(to, 0, ...next.splice(from, 1));
          const nextPreview = previewTabId === activeId ? null : previewTabId;
          set({ tabIds: next, previewTabId: nextPreview });
        },

        removeTabs: (sessionIds) => {
          if (sessionIds.length === 0) return;
          const gone = new Set(sessionIds);
          const without = (tabSet: SessionTabSet): SessionTabSet | null => {
            const next = tabSet.tabIds.filter((id) => !gone.has(id));
            const nextClosed = stripClosedTabs(tabSet.closedTabs, gone);
            if (next.length === tabSet.tabIds.length && !nextClosed) return null;
            return {
              tabIds: next,
              previewTabId: tabSet.previewTabId && gone.has(tabSet.previewTabId) ? null : tabSet.previewTabId,
              closedTabs: nextClosed ?? tabSet.closedTabs,
            };
          };
          const { tabIds, previewTabId, closedTabs, sets } = get();
          const shown = without({ tabIds, previewTabId, closedTabs });
          let nextSets: Record<string, SessionTabSet> | null = null;
          for (const [scope, tabSet] of Object.entries(sets)) {
            const next = without(tabSet);
            if (!next) continue;
            nextSets ??= { ...sets };
            nextSets[scope] = next;
          }
          if (!shown && !nextSets) return;
          set({
            tabIds: shown?.tabIds ?? tabIds,
            previewTabId: shown ? shown.previewTabId : previewTabId,
            closedTabs: shown?.closedTabs ?? closedTabs,
            sets: nextSets ?? sets,
          });
        },

        followSessionMove: (sessionId, scope, scopePrefix, seed) => {
          const { scope: shownScope, tabIds, previewTabId, closedTabs, sets } = get();
          const all = new Map<string, SessionTabSet>(Object.entries(sets));
          all.set(shownScope, { tabIds, previewTabId, closedTabs });
          const next = new Map<string, SessionTabSet>();
          for (const [key, tabSet] of all) {
            if (key === scope || !key.startsWith(scopePrefix) || !tabSet.tabIds.includes(sessionId)) continue;
            next.set(
              key,
              buildTabSet(
                tabSet.tabIds.filter((id) => id !== sessionId),
                tabSet.previewTabId === sessionId ? null : tabSet.previewTabId,
                tabSet.closedTabs,
              ),
            );
          }
          if (next.size === 0) return;
          const existingTarget = all.get(scope);
          const seeded = existingTarget ? null : seed();
          const target = existingTarget ?? (seeded ? { tabIds: [...new Set(seeded)], previewTabId: null } : null);
          if (target) {
            next.set(
              scope,
              target.tabIds.includes(sessionId)
                ? target
                : buildTabSet([...target.tabIds, sessionId], target.previewTabId, target.closedTabs),
            );
          }
          const shown = next.get(shownScope);
          next.delete(shownScope);
          set({
            tabIds: shown?.tabIds ?? tabIds,
            previewTabId: shown ? shown.previewTabId : previewTabId,
            closedTabs: shown?.closedTabs ?? closedTabs,
            sets: { ...sets, ...Object.fromEntries(next) },
          });
        },

        enterScope: (scope, seed) => {
          const { scope: shownScope, tabIds, previewTabId, closedTabs, sets } = get();
          if (scope === shownScope) return;
          const { [scope]: stored, ...others } = sets;
          const kept = Object.entries({ ...others, [shownScope]: { tabIds, previewTabId, closedTabs } });
          const nextSets = Object.fromEntries(kept.slice(Math.max(0, kept.length - MAX_STORED_SCOPES)));
          const next = stored ?? { tabIds: [...new Set(seed())], previewTabId: null, closedTabs: [] };
          set({
            scope,
            tabIds: next.tabIds,
            previewTabId: next.previewTabId,
            closedTabs: next.closedTabs ?? [],
            sets: nextSets,
          });
        },
      }),
      {
        name: 'pialo.session-tabs-store',
        version: 1,
        storage: createDeferredSafeJSONStorage<PersistedSessionTabs>(),
        partialize: (state) => ({
          tabIds: state.tabIds,
          previewTabId: state.previewTabId,
          closedTabs: state.closedTabs,
          scope: state.scope,
          sets: state.sets,
        }),
        migrate: (persisted): PersistedSessionTabs => persistedSchema.parse(persisted ?? {}),
      },
    ),
  ),
);
