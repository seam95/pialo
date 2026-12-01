import crypto from 'node:crypto';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

import { createSettingsRuntime } from './settings-runtime.ts';

const directory = process.env.PIALO_SETTINGS_FIXTURE_DIR;
const key = process.env.PIALO_SETTINGS_FIXTURE_KEY;
const value = process.env.PIALO_SETTINGS_FIXTURE_VALUE;

if (!directory || !key || !value) {
  throw new Error('Settings fixture requires PIALO_SETTINGS_FIXTURE_DIR, KEY and VALUE');
}

const runtime = createSettingsRuntime({
  fsPromises,
  path,
  crypto,
  SETTINGS_FILE_PATH: path.join(directory, 'settings.json'),
  sanitizeProjects: (projects) => (Array.isArray(projects) ? projects : []),
  sanitizeSettingsUpdate: (settings) => settings,
  mergePersistedSettings: (current, changes) => ({ ...current, ...changes }),
  normalizeSettingsPaths: (settings) => ({ settings, changed: false }),
  normalizeStringArray: (values) => (Array.isArray(values) ? values.filter((entry) => typeof entry === 'string') : []),
  formatSettingsResponse: (settings) => settings,
  resolveDirectoryCandidate: (entry) => entry,
  normalizeManagedRemoteTunnelHostname: (entry) => entry,
  normalizeManagedRemoteTunnelPresets: (entry) => entry,
  normalizeManagedRemoteTunnelPresetTokens: (entry) => entry,
  syncManagedRemoteTunnelConfigWithPresets: async () => {},
  upsertManagedRemoteTunnelToken: async () => {},
});

for (let index = 0; index < 15; index += 1) {
  await runtime.persistSettings({ [key]: value });
  await new Promise((resolve) => setTimeout(resolve, 2));
}
