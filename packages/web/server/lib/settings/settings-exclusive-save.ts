import { flattenPreferences, type PreferenceFields, type SettingsSurface } from './settings-files.js';
import type { SettingsDocument } from './settings-helpers.js';
import type { SettingsFileState, SettingsFileRevision } from './settings-file-state.js';
import type { SettingsWriteQueue } from './settings-write-queue.js';
import type { FileLockDependencies } from './file-lock.js';

import { mergeOwnedSettings, sameFileRevision } from './settings-reconciliation.js';
import { withFileLock } from './file-lock.js';

export interface SettingsSaveErrorFields {
  unsavedKeys: string[];
}

export class SettingsSaveError extends Error {
  readonly unsavedKeys: string[];

  constructor(message: string, unsavedKeys: string[]) {
    super(message);
    this.name = 'SettingsSaveError';
    this.unsavedKeys = unsavedKeys;
  }
}

export type PreferencesRead =
  | { status: 'ok'; fields: PreferenceFields; revision: SettingsFileRevision }
  | { status: 'missing'; revision: SettingsFileRevision }
  | { status: 'invalid'; revision: SettingsFileRevision };

export interface ExclusiveSettingsSaveDependencies {
  settingsPath: string;
  preferencesPath: string;
  lockPath: string;
  lockDirectory: string;
  queue: SettingsWriteQueue;
  fileState: SettingsFileState;
  readPreferences: () => Promise<PreferencesRead>;
  serializePreferences: (fields: PreferenceFields) => string;
  seedPreferencesFrom: (settings: SettingsDocument, now: number) => PreferenceFields;
  buildPreferencesFields: (
    previous: PreferenceFields,
    settings: SettingsDocument,
    now: number,
    options: { surface: SettingsSurface | null; changedKeys: string[] | null },
  ) => PreferenceFields;
  legacySettingsDocumentOf: (settings: SettingsDocument, fields: PreferenceFields) => SettingsDocument;
  instancePartOf: (settings: SettingsDocument) => SettingsDocument;
  profilePartOf: (settings: SettingsDocument) => SettingsDocument;
  writeAtomic: (filePath: string, text: string) => Promise<void>;
  isProfileKey?: (key: string) => boolean;
  lockFs: NonNullable<FileLockDependencies['fsPromises']>;
  lockOptions?: Omit<FileLockDependencies, 'fsPromises'>;
  now?: () => number;
  lastGood?: () => SettingsDocument | null;
  rememberGood?: (settings: SettingsDocument) => void;
}

export interface ExclusiveSettingsSaveInput {
  settings: SettingsDocument;
  surface?: SettingsSurface | null;
  changedKeys?: Iterable<string> | null;
  ownedKeys?: Iterable<string> | null | undefined;
}

const normalizeKeys = (keys: Iterable<string> | null | undefined) => (keys ? Array.from(keys) : null);

export const createExclusiveSettingsSave = (dependencies: ExclusiveSettingsSaveDependencies) => {
  const {
    settingsPath,
    preferencesPath,
    lockPath,
    lockDirectory,
    queue,
    fileState,
    readPreferences,
    serializePreferences,
    seedPreferencesFrom,
    buildPreferencesFields,
    legacySettingsDocumentOf,
    instancePartOf,
    profilePartOf,
    writeAtomic,
    isProfileKey = () => false,
    lockFs,
    lockOptions = {},
    now = Date.now,
    lastGood = () => null,
    rememberGood = () => {},
  } = dependencies;

  const save = async (input: ExclusiveSettingsSaveInput) => {
    const changedKeys = normalizeKeys(input.changedKeys);
    const ownedKeys = input.ownedKeys === undefined
      ? changedKeys
      : normalizeKeys(input.ownedKeys);
    const unsavedKeys = changedKeys ?? [];

    return queue.run(async () => {
      await lockFs.mkdir(lockDirectory, { recursive: true, mode: 0o700 }).catch(() => undefined);
      return withFileLock(lockPath, async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const settingsRead = await fileState.read(settingsPath);
        if (settingsRead.status === 'invalid') {
          throw new SettingsSaveError(
            `Settings file is unreadable; unsaved fields: ${unsavedKeys.join(', ') || 'all'}`,
            unsavedKeys,
          );
        }

        const preferences = await readPreferences();
        const disk = settingsRead.status === 'ok' ? settingsRead.document : (lastGood() ?? {});
        const base = preferences.status === 'ok'
          ? { ...instancePartOf(disk), ...flattenPreferences(preferences.fields, input.surface ?? null) }
          : disk;
        const merged = mergeOwnedSettings(base, input.settings, ownedKeys);
        const snapshot = now();

        let nextFields: PreferenceFields | null = null;
        let document: SettingsDocument;
        if (preferences.status === 'ok') {
          nextFields = buildPreferencesFields(preferences.fields, merged, snapshot, {
            surface: input.surface ?? null,
            changedKeys,
          });
          document = legacySettingsDocumentOf(merged, nextFields);
        } else if (preferences.status === 'missing') {
          nextFields = seedPreferencesFrom(merged, snapshot);
          document = legacySettingsDocumentOf(merged, nextFields);
        } else {
          document = { ...instancePartOf(merged), ...profilePartOf(disk) };
        }

        const beforeWrite = await fileState.read(settingsPath);
        if (!sameFileRevision(beforeWrite.revision, settingsRead.revision)) {
          continue;
        }
        const preferencesBeforeWrite = await readPreferences();
        if (!sameFileRevision(preferencesBeforeWrite.revision, preferences.revision)) {
          continue;
        }

        await writeAtomic(settingsPath, JSON.stringify(document, null, 2));
        if (nextFields) {
          await writeAtomic(preferencesPath, serializePreferences(nextFields));
        }
        rememberGood(merged);

        const unsavedProfileKeys = unsavedKeys.filter((key) => isProfileKey(key));
        if (preferences.status === 'invalid' && unsavedProfileKeys.length > 0) {
          throw new SettingsSaveError(
            `Preferences file is unreadable; unsaved fields: ${unsavedProfileKeys.join(', ')}`,
            unsavedProfileKeys,
          );
        }
        return;
      }

      throw new SettingsSaveError(
        `Settings changed on disk while saving; unsaved fields: ${unsavedKeys.join(', ') || 'all'}`,
        unsavedKeys,
      );
      }, { ...lockOptions, fsPromises: lockFs });
    });
  };

  return { save };
};

export type ExclusiveSettingsSave = ReturnType<typeof createExclusiveSettingsSave>;
