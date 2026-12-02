import type { SettingsDocument } from './settings-helpers.js';
import type { SettingsWriteQueue } from './settings-write-queue.js';

export interface SettingsMigratedReaderDependencies {
  queue: SettingsWriteQueue;
  read: () => Promise<SettingsDocument>;
  migrate: (current: SettingsDocument) => { settings: SettingsDocument; changed: boolean } | Promise<{ settings: SettingsDocument; changed: boolean }>;
  persist: (settings: SettingsDocument, changedKeys: string[]) => Promise<void>;
}

const changedDocumentKeys = (before: SettingsDocument, after: SettingsDocument): string[] => {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const key of keys) {
    const hadBefore = Object.prototype.hasOwnProperty.call(before, key);
    const hasAfter = Object.prototype.hasOwnProperty.call(after, key);
    if (hadBefore !== hasAfter || JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changed.push(key);
    }
  }
  return changed;
};

export const createSettingsMigratedReader = ({
  queue,
  read,
  migrate,
  persist,
}: SettingsMigratedReaderDependencies) => async () => {
  const current = await read();
  const migrated = await migrate(current);
  if (!migrated.changed) {
    return migrated.settings;
  }
  return queue.run(async () => {
    const latest = await read();
    const nextMigrated = await migrate(latest);
    if (nextMigrated.changed) {
      const changedKeys = changedDocumentKeys(latest, nextMigrated.settings);
      if (changedKeys.length > 0) {
        await persist(nextMigrated.settings, changedKeys);
      }
    }
    return nextMigrated.settings;
  });
};
