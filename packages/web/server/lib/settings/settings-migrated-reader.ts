import type { SettingsDocument } from './settings-helpers.js';
import type { SettingsWriteQueue } from './settings-write-queue.js';

export interface SettingsMigratedReaderDependencies {
  queue: SettingsWriteQueue;
  read: () => Promise<SettingsDocument>;
  migrate: (current: SettingsDocument) => { settings: SettingsDocument; changed: boolean } | Promise<{ settings: SettingsDocument; changed: boolean }>;
  persist: (settings: SettingsDocument) => Promise<void>;
}

export const createSettingsMigratedReader = ({
  queue,
  read,
  migrate,
  persist,
}: SettingsMigratedReaderDependencies) => async () => queue.run(async () => {
  const current = await read();
  const migrated = await migrate(current);
  if (migrated.changed) {
    await persist(migrated.settings);
  }
  return migrated.settings;
});
