import { normalizeThemeId } from '@pialo/contracts';
import { isString } from '../shared/object-guards.js';
import type { SettingsDocument } from './settings-helpers.js';

type MergePersistedSettings = (current: SettingsDocument, changes: SettingsDocument) => SettingsDocument;

export const migrateThemePreferences = async (
  settings: SettingsDocument,
  mergePersistedSettings: MergePersistedSettings,
) => {
  const rawThemeId = isString(settings.themeId) ? settings.themeId.trim() : '';
  const themeId = rawThemeId ? normalizeThemeId(rawThemeId) : '';
  const themeVariant = isString(settings.themeVariant) ? settings.themeVariant.trim() : '';

  const rawLightThemeId = isString(settings.lightThemeId) ? settings.lightThemeId.trim() : '';
  const rawDarkThemeId = isString(settings.darkThemeId) ? settings.darkThemeId.trim() : '';
  const normalizedLightThemeId = rawLightThemeId ? normalizeThemeId(rawLightThemeId) : '';
  const normalizedDarkThemeId = rawDarkThemeId ? normalizeThemeId(rawDarkThemeId) : '';
  const hasLight = normalizedLightThemeId.length > 0;
  const hasDark = normalizedDarkThemeId.length > 0;

  if (hasLight && hasDark) {
    if (normalizedLightThemeId === settings.lightThemeId && normalizedDarkThemeId === settings.darkThemeId) {
      return { settings, changed: false };
    }
    const merged = mergePersistedSettings(settings, {
      ...settings,
      lightThemeId: normalizedLightThemeId,
      darkThemeId: normalizedDarkThemeId,
    });
    return { settings: merged, changed: true };
  }

  const defaultLight = 'pialo-light';
  const defaultDark = 'pialo-dark';

  let nextLightThemeId = hasLight ? normalizedLightThemeId : undefined;
  let nextDarkThemeId = hasDark ? normalizedDarkThemeId : undefined;

  if (!hasLight) {
    if (themeId && themeVariant === 'light') {
      nextLightThemeId = themeId;
    } else {
      nextLightThemeId = defaultLight;
    }
  }

  if (!hasDark) {
    if (themeId && themeVariant === 'dark') {
      nextDarkThemeId = themeId;
    } else {
      nextDarkThemeId = defaultDark;
    }
  }

  const changes = { ...settings };
  if (nextLightThemeId) changes.lightThemeId = nextLightThemeId;
  if (nextDarkThemeId) changes.darkThemeId = nextDarkThemeId;
  const merged = mergePersistedSettings(settings, changes);

  return { settings: merged, changed: true };
};
