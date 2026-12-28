import * as React from 'react';

import { isDesktopLocalOriginActive, isDesktopShell } from '@/lib/desktop';
import {
  getRendererDiagnosticsSettings,
  type RendererDiagnosticsSettings,
} from '@/lib/desktopRendererDiagnostics';
import { useI18n } from '@/lib/i18n';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

const RENDERER_DIAGNOSTICS_CACHE_KEY = 'general:renderer-diagnostics';

export type RendererDiagnosticsSettingsState = {
  available: boolean;
  settings: RendererDiagnosticsSettings | null;
  error: string | null;
  setSettings: React.Dispatch<React.SetStateAction<RendererDiagnosticsSettings | null>>;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
};

export const useRendererDiagnosticsSettings = (): RendererDiagnosticsSettingsState => {
  const { t } = useI18n();
  const cache = useSettingsDataCache();
  const [available, setAvailable] = React.useState(() => isDesktopShell() && isDesktopLocalOriginActive());
  const [settings, setSettingsState] = React.useState<RendererDiagnosticsSettings | null>(() => (
    isDesktopShell() && isDesktopLocalOriginActive()
      ? (cache?.get<RendererDiagnosticsSettings>(RENDERER_DIAGNOSTICS_CACHE_KEY) ?? null)
      : null
  ));
  const [error, setError] = React.useState<string | null>(null);

  const settingsRef = React.useRef(settings);
  settingsRef.current = settings;

  const setSettings = React.useCallback<React.Dispatch<React.SetStateAction<RendererDiagnosticsSettings | null>>>((value) => {
    const next = typeof value === 'function' ? value(settingsRef.current) : value;
    settingsRef.current = next;
    if (cache) {
      if (next === null) cache.delete(RENDERER_DIAGNOSTICS_CACHE_KEY);
      else cache.set(RENDERER_DIAGNOSTICS_CACHE_KEY, next);
    }
    setSettingsState(next);
  }, [cache]);

  const refresh = React.useCallback(async () => {
    const next = await getRendererDiagnosticsSettings();
    if (next !== null) {
      cache?.set(RENDERER_DIAGNOSTICS_CACHE_KEY, next);
      setSettingsState(next);
      setError(null);
      return;
    }
    setError(t('settings.pialo.rendererDiagnostics.error.loadFailed'));
  }, [cache, t]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    const next = isDesktopShell() && isDesktopLocalOriginActive();
    setAvailable(next);
    if (next) return;
    setSettingsState(null);
    setError(null);
  }), []);

  React.useEffect(() => {
    if (available) void refresh();
  }, [available, refresh]);

  return { available, settings, error, setSettings, setError };
};
