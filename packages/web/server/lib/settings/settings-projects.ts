import { isRecord, isString } from '../shared/object-guards.js';
import type { SettingsDocument } from './settings-helpers.js';

interface ProjectRecord {
  id: string;
  path: string;
  addedAt?: SettingsDocument[string];
  lastOpenedAt?: SettingsDocument[string];
  iconImage?: SettingsDocument[string];
}

const isProjectRecord = (value: SettingsDocument[string]): value is ProjectRecord => (
  isRecord(value) && isString(value.id) && value.id.length > 0 && isString(value.path) && value.path.length > 0
);

const isTimestamp = (value: SettingsDocument[string]): value is number => typeof value === 'number' && Number.isFinite(value);

const iconUpdatedAtOf = (icon: SettingsDocument[string]): number | null => (
  isRecord(icon) && isTimestamp(icon.updatedAt) ? icon.updatedAt : null
);

const mergeProjectEntry = (stored: ProjectRecord | undefined, incoming: ProjectRecord): ProjectRecord => {
  if (!stored) return incoming;
  const merged: ProjectRecord = { ...stored, ...incoming };
  if (isTimestamp(stored.addedAt)) {
    merged.addedAt = stored.addedAt;
  }
  if (isTimestamp(stored.lastOpenedAt)) {
    merged.lastOpenedAt = isTimestamp(incoming.lastOpenedAt)
      ? Math.max(stored.lastOpenedAt, incoming.lastOpenedAt)
      : stored.lastOpenedAt;
  }
  const storedIconUpdatedAt = iconUpdatedAtOf(stored.iconImage);
  const incomingIconUpdatedAt = iconUpdatedAtOf(incoming.iconImage);
  if (incoming.iconImage === undefined && stored.iconImage !== undefined) {
    merged.iconImage = stored.iconImage;
  } else if (storedIconUpdatedAt !== null && incomingIconUpdatedAt !== null && storedIconUpdatedAt > incomingIconUpdatedAt) {
    merged.iconImage = stored.iconImage;
  }
  return merged;
};

export const mergePersistedProjects = (
  current: SettingsDocument,
  next: SettingsDocument,
  changes: SettingsDocument,
  removedProjectIds?: readonly string[],
): void => {
  if (!Array.isArray(changes.projects) || !Array.isArray(current.projects)) return;

  const removedIds = new Set((removedProjectIds ?? []).filter((id) => isString(id) && id.length > 0));
  const stored: ProjectRecord[] = [];
  for (const entry of current.projects) {
    if (isProjectRecord(entry)) stored.push(entry);
  }
  const incoming: ProjectRecord[] = [];
  for (const entry of changes.projects) {
    if (isProjectRecord(entry)) incoming.push(entry);
  }
  const storedById = new Map<string, ProjectRecord>();
  const storedByPath = new Map<string, ProjectRecord>();
  for (const entry of stored) {
    storedById.set(entry.id, entry);
    storedByPath.set(entry.path, entry);
  }

  const result = incoming.map((entry) => (
    mergeProjectEntry(storedByPath.get(entry.path) ?? storedById.get(entry.id), entry)
  ));
  const presentIds = new Set(result.map((entry) => entry.id));
  const presentPaths = new Set(result.map((entry) => entry.path));

  for (let index = 0; index < stored.length; index += 1) {
    const entry = stored[index];
    if (!entry || presentIds.has(entry.id) || presentPaths.has(entry.path)) continue;
    if (removedIds.has(entry.id)) continue;
    let insertAfter = -1;
    for (let prevIndex = 0; prevIndex < index; prevIndex += 1) {
      const candidate = stored[prevIndex];
      if (!candidate) continue;
      const position = result.findIndex((item) => item.id === candidate.id || item.path === candidate.path);
      if (position > insertAfter) insertAfter = position;
    }
    result.splice(insertAfter + 1, 0, entry);
    presentIds.add(entry.id);
    presentPaths.add(entry.path);
  }

  next.projects = result;
};
