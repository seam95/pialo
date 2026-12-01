import type { SettingsDocument } from './settings-helpers.js';
import type { SettingsFileRevision } from './settings-file-state.js';

export const mergeOwnedSettings = (
  disk: SettingsDocument,
  incoming: SettingsDocument,
  ownedKeys: Iterable<string> | null,
): SettingsDocument => {
  if (ownedKeys === null) return incoming;
  const next: SettingsDocument = { ...disk };
  for (const key of ownedKeys) {
    if (Object.prototype.hasOwnProperty.call(incoming, key)) {
      next[key] = incoming[key];
    } else {
      delete next[key];
    }
  }
  return next;
};

export const sameFileRevision = (left: SettingsFileRevision, right: SettingsFileRevision) => (
  left.exists === right.exists && left.hash === right.hash && left.size === right.size
);
