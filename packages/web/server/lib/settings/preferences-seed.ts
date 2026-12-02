import type fsModule from 'node:fs/promises';
import path from 'node:path';
import { withFileLock } from './file-lock.js';

export interface SeedPreferencesOptions<InstanceSettings, PreferenceFields> {
  settingsFilePath: string;
  fsPromises: Pick<typeof fsModule, 'mkdir' | 'open' | 'stat' | 'unlink'> & Partial<Pick<typeof fsModule, 'readFile'>>;
  writeQueue: { run: <Result>(task: () => Promise<Result>) => Promise<Result> };
  readPreferenceFields: () => Promise<{ status: string }>;
  readInstanceSettingsFromDisk: () => Promise<InstanceSettings>;
  seedPreferencesFrom: (instance: InstanceSettings, now: number) => PreferenceFields;
  writePreferencesToDisk: (fields: PreferenceFields) => Promise<void>;
}

export const seedMissingPreferencesLocked = async <InstanceSettings, PreferenceFields>({
  settingsFilePath,
  fsPromises,
  writeQueue,
  readPreferenceFields,
  readInstanceSettingsFromDisk,
  seedPreferencesFrom,
  writePreferencesToDisk,
}: SeedPreferencesOptions<InstanceSettings, PreferenceFields>): Promise<void> => {
  const lockPath = path.join(path.dirname(settingsFilePath), '.settings-write.lock');
  await writeQueue.run(async () => {
    await fsPromises.mkdir(path.dirname(settingsFilePath), { recursive: true, mode: 0o700 }).catch(() => undefined);
    await withFileLock(lockPath, async () => {
      const latestPreferences = await readPreferenceFields();
      if (latestPreferences.status !== 'missing') return;
      const latestInstance = await readInstanceSettingsFromDisk();
      await writePreferencesToDisk(seedPreferencesFrom(latestInstance, Date.now()));
    }, { fsPromises });
  });
};
