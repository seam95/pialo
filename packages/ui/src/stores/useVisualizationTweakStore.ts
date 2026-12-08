import * as React from 'react';
import type { TweakControlDefinition, TweakRegistrationMessage, TweakTargetSnapshot, TweakValue } from '@pialo/contracts';
import { create } from 'zustand';

import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { normalizeColor } from '@/components/chat/visualization/tweakColor';

export const TWEAK_SOFT_CAPACITY = 32;

export interface TweakEntry {
  groups: TweakTargetSnapshot[];
  edits: Readonly<Record<string, TweakValue>>;
  activeVariant: string | null;
  mounted: number;
  usedAt: number;
}

interface TweakStoreState {
  entries: Readonly<Record<string, TweakEntry>>;
  observe: (vizKey: string, runtimeKey?: string) => () => void;
  register: (vizKey: string, registration: TweakRegistrationMessage, runtimeKey?: string) => void;
  update: (vizKey: string, registration: TweakRegistrationMessage, runtimeKey?: string) => void;
  removeGroup: (vizKey: string, groupId: string, runtimeKey?: string) => void;
  setEdit: (vizKey: string, controlId: string, value: TweakValue, runtimeKey?: string) => void;
  clearEdits: (vizKey: string, runtimeKey?: string) => void;
  resetEditsFor: (vizKey: string, controls: readonly TweakControlDefinition[], runtimeKey?: string) => void;
  entryOf: (vizKey: string, runtimeKey?: string) => TweakEntry | null;
  resetForTests: () => void;
}

const SEPARATOR = '\u0000';

const storeKey = (runtimeKey: string, vizKey: string): string => `${runtimeKey}${SEPARATOR}${vizKey}`;

const emptyEntry = (): TweakEntry => ({ groups: [], edits: {}, activeVariant: null, mounted: 0, usedAt: 0 });

const mergeGroups = (current: readonly TweakTargetSnapshot[], incoming: readonly TweakTargetSnapshot[]): TweakTargetSnapshot[] => {
  const next = [...current];
  for (const group of incoming) {
    const index = next.findIndex((candidate) => candidate.groupId === group.groupId);
    if (index === -1) next.push(group);
    else next[index] = group;
  }
  return next;
};

const pruneEdits = (edits: Readonly<Record<string, TweakValue>>, groups: readonly TweakTargetSnapshot[]) => {
  const known = new Set(groups.flatMap((group) => group.controls.map((control) => control.id)));
  const next = Object.fromEntries(Object.entries(edits).filter(([id]) => known.has(id)));
  return Object.keys(next).length === Object.keys(edits).length ? edits : next;
};

export const useVisualizationTweakStore = create<TweakStoreState>()((set, get) => {
  const entriesWith = (key: string, entry: TweakEntry, state: TweakStoreState) => ({
    ...state.entries,
    [key]: entry,
  });

  const touch = (key: string, entry: TweakEntry): TweakEntry => ({ ...entry, usedAt: Date.now() });

  const evict = (entries: Record<string, TweakEntry>, keepKey: string) => {
    const keys = Object.keys(entries);
    if (keys.length <= TWEAK_SOFT_CAPACITY) return entries;
    const removable = keys
      .filter((key) => key !== keepKey && (entries[key]?.mounted ?? 0) === 0)
      .sort((left, right) => (entries[left]?.usedAt ?? 0) - (entries[right]?.usedAt ?? 0));
    if (removable.length === 0) return entries;
    const next = { ...entries };
    for (const key of removable) {
      if (Object.keys(next).length <= TWEAK_SOFT_CAPACITY) break;
      delete next[key];
    }
    return next;
  };

  const write = (key: string, entry: TweakEntry, keepKey: string): void => {
    set((state) => ({ entries: evict(entriesWith(key, touch(key, entry), state), keepKey) }));
  };

  return {
    entries: {},

    observe: (vizKey, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      set((state) => {
        const current = state.entries[key] ?? emptyEntry();
        return { entries: entriesWith(key, { ...current, mounted: current.mounted + 1, usedAt: Date.now() }, state) };
      });
      return () => {
        set((state) => {
          const current = state.entries[key];
          if (current === undefined) return { entries: state.entries };
          return { entries: entriesWith(key, { ...current, mounted: Math.max(0, current.mounted - 1) }, state) };
        });
      };
    },

    register: (vizKey, registration, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      const current = get().entries[key] ?? emptyEntry();
      const groups = mergeGroups(current.groups, registration.targets);
      write(key, {
        ...current,
        groups,
        edits: current.edits,
        activeVariant: registration.activeVariant ?? current.activeVariant,
      }, key);
    },

    update: (vizKey, registration, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      const current = get().entries[key];
      if (current === undefined) return;
      const groups = mergeGroups(current.groups, registration.targets);
      write(key, {
        ...current,
        groups,
        edits: pruneEdits(current.edits, groups),
        activeVariant: registration.activeVariant ?? current.activeVariant,
      }, key);
    },

    removeGroup: (vizKey, groupId, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      const current = get().entries[key];
      if (current === undefined) return;
      const groups = current.groups.filter((group) => group.groupId !== groupId);
      write(key, { ...current, groups, edits: pruneEdits(current.edits, groups) }, key);
    },

    setEdit: (vizKey, controlId, value, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      const current = get().entries[key] ?? emptyEntry();
      write(key, { ...current, edits: { ...current.edits, [controlId]: value } }, key);
    },

    clearEdits: (vizKey, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      const current = get().entries[key];
      if (current === undefined) return;
      write(key, { ...current, edits: {} }, key);
    },

    resetEditsFor: (vizKey, controls, runtimeKey = getRuntimeKey()) => {
      const key = storeKey(runtimeKey, vizKey);
      const current = get().entries[key];
      if (current === undefined) return;
      const next = { ...current.edits };
      let changed = false;
      for (const control of controls) {
        if (!Object.hasOwn(next, control.id)) continue;
        if (next[control.id] === control.value || (control.kind === 'color' && normalizeColor(next[control.id]) === normalizeColor(control.value))) {
          delete next[control.id];
        } else {
          next[control.id] = control.value;
        }
        changed = true;
      }
      if (!changed) return;
      write(key, { ...current, edits: next }, key);
    },

    entryOf: (vizKey, runtimeKey = getRuntimeKey()) => get().entries[storeKey(runtimeKey, vizKey)] ?? null,

    resetForTests: () => set({ entries: {} }),
  };
});

export const useVisualizationTweakEntry = (vizKey: string): TweakEntry | null => {
  const runtimeKey = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey);
  return useVisualizationTweakStore((state) => state.entries[storeKey(runtimeKey, vizKey)] ?? null);
};
