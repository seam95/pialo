import type { Application } from '../shared/http-contracts.js';
import type { JsonObject } from '../shared/json-values.js';
import { settingsSurfaceOf } from './settings-files.js';

export interface SettingsRouteDependencies<Settings, SettingsResponse extends object> {
  formatSettingsResponse: (settings: Settings) => SettingsResponse;
  takeSetAsideSettingsFiles?: () => string[];
  onSettingsPersisted?: (settings: SettingsResponse) => void;
  readSettingsFromDiskMigrated: (
    options?: { surface?: ReturnType<typeof settingsSurfaceOf> },
  ) => Promise<Settings>;
  persistSettings: (
    update: JsonObject,
    options?: { surface?: ReturnType<typeof settingsSurfaceOf> },
  ) => Promise<SettingsResponse>;
}

export function registerSettingsRoutes<Settings, SettingsResponse extends object>(
  app: Application,
  dependencies: SettingsRouteDependencies<Settings, SettingsResponse>,
): void {
  app.get('/api/config/settings', async (req, res) => {
    try {
      const settings = await dependencies.readSettingsFromDiskMigrated({
        surface: settingsSurfaceOf(req),
      });
      const response = dependencies.formatSettingsResponse(settings);
      const setAsideSettingsFiles = dependencies.takeSetAsideSettingsFiles?.() ?? [];
      res.json(setAsideSettingsFiles.length > 0 ? { ...response, setAsideSettingsFiles } : response);
    } catch (error) {
      console.error('Failed to read settings:', error);
      res.status(500).json({ error: 'Failed to read settings' });
    }
  });

  app.put<JsonObject | null | undefined>('/api/config/settings', async (req, res) => {
    try {
      const updated = await dependencies.persistSettings(req.body ?? {}, {
        surface: settingsSurfaceOf(req),
      });
      dependencies.onSettingsPersisted?.(updated);
      res.json(updated);
    } catch (error) {
      console.error('[API:PUT /api/config/settings] Failed to save settings:', error);
      res.status(500).json({ error: 'Failed to save settings' });
    }
  });
}
