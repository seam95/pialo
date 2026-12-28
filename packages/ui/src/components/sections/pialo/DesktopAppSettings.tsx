import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getDesktopKeepAwake,
  getDesktopLaunchAtLogin,
  getDesktopMinimizeToTray,
  getDesktopServerServiceStatus,
  isDesktopKeepAwakeMode,
  isDesktopLocalOriginActive,
  isDesktopShell,
  restartDesktopApp,
  setDesktopKeepAwake,
  setDesktopKeepServerRunning,
  setDesktopLaunchAtLogin,
  setDesktopMinimizeToTray,
  type DesktopKeepAwakeMode,
  type DesktopServerServiceStatus,
} from '@/lib/desktop';
import { getDesktopAutoUpdate, setDesktopAutoUpdate } from '@/lib/desktopUpdates';
import { useI18n } from '@/lib/i18n';
import { loadDesktopSettings, reportSettingsSaveState, updateDesktopSettings } from '@/lib/persistence';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';
import {
  SettingsSection,
  SettingsCheckboxRow,
  SettingsFieldRow,
  SETTINGS_OPTION_STACK_CLASS,
  SETTINGS_SELECT_ROW_TRIGGER_CLASS,
} from '@/components/sections/shared/SettingsSection';

const DESKTOP_APP_CACHE_KEY = 'general:desktop-app';

interface CachedDesktopAppState {
  launchAtLoginSupported?: boolean;
  launchAtLoginEnabled?: boolean;
  minimizeToTraySupported?: boolean;
  minimizeToTrayEnabled?: boolean;
  keepAwakeSupported?: boolean;
  keepAwakeSupportsPowerSource?: boolean;
  keepAwakeMode?: DesktopKeepAwakeMode;
  serverStatus?: DesktopServerServiceStatus | null;
  autoUpdateSupported?: boolean;
  autoUpdateEnabled?: boolean;
  savedLinuxNativeFrame?: boolean;
}

const SettingsErrorLine: React.FC<{ message: string | null }> = ({ message }) => (
  message ? <p className="typography-micro text-[var(--status-error)]">{message}</p> : null
);

export const DesktopAppSettings: React.FC = () => {
  const { t } = useI18n();
  const cache = useSettingsDataCache();
  const cached = cache?.get<CachedDesktopAppState>(DESKTOP_APP_CACHE_KEY);
  const patchCache = React.useCallback((patch: Partial<CachedDesktopAppState>) => {
    if (!cache) return;
    const current = cache.get<CachedDesktopAppState>(DESKTOP_APP_CACHE_KEY);
    cache.set(DESKTOP_APP_CACHE_KEY, { ...current, ...patch });
  }, [cache]);
  const isLocalDesktop = isDesktopShell() && isDesktopLocalOriginActive();
  const isLinuxDesktop = isLocalDesktop
    && typeof window !== 'undefined'
    && window.__PIALO_PLATFORM__ === 'linux';
  const [isLoading, setIsLoading] = React.useState(() => isLinuxDesktop && cached?.savedLinuxNativeFrame === undefined);
  const [isSaving, setIsSaving] = React.useState(false);
  const [launchAtLoginSupported, setLaunchAtLoginSupported] = React.useState(() => cached?.launchAtLoginSupported ?? false);
  const [launchAtLoginEnabled, setLaunchAtLoginEnabled] = React.useState(() => cached?.launchAtLoginEnabled ?? false);
  const [isSavingLaunchAtLogin, setIsSavingLaunchAtLogin] = React.useState(false);
  const [minimizeToTraySupported, setMinimizeToTraySupported] = React.useState(() => cached?.minimizeToTraySupported ?? false);
  const [minimizeToTrayEnabled, setMinimizeToTrayEnabled] = React.useState(() => cached?.minimizeToTrayEnabled ?? false);
  const [isSavingMinimizeToTray, setIsSavingMinimizeToTray] = React.useState(false);
  const [savedLinuxNativeFrame, setSavedLinuxNativeFrame] = React.useState(() => cached?.savedLinuxNativeFrame ?? false);
  const [draftLinuxNativeFrame, setDraftLinuxNativeFrame] = React.useState(() => cached?.savedLinuxNativeFrame ?? false);
  const [keepAwakeSupported, setKeepAwakeSupported] = React.useState(() => cached?.keepAwakeSupported ?? false);
  const [keepAwakeSupportsPowerSource, setKeepAwakeSupportsPowerSource] = React.useState(() => cached?.keepAwakeSupportsPowerSource ?? false);
  const [keepAwakeMode, setKeepAwakeMode] = React.useState<DesktopKeepAwakeMode>(() => cached?.keepAwakeMode ?? 'off');
  const [isSavingKeepAwake, setIsSavingKeepAwake] = React.useState(false);
  const [serverStatus, setServerStatus] = React.useState<DesktopServerServiceStatus | null>(() => cached?.serverStatus ?? null);
  const [isSavingKeepRunning, setIsSavingKeepRunning] = React.useState(false);
  const [autoUpdateSupported, setAutoUpdateSupported] = React.useState(() => cached?.autoUpdateSupported ?? false);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = React.useState(() => cached?.autoUpdateEnabled ?? true);
  const [isSavingAutoUpdate, setIsSavingAutoUpdate] = React.useState(false);
  const [appError, setAppError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isLinuxDesktop) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const data = await loadDesktopSettings();
        if (!data) {
          throw new Error(t('settings.pialo.desktopNetwork.error.loadFailed'));
        }
        if (cancelled) {
          return;
        }
        const linuxNativeFrame = data.desktopLinuxNativeFrame === true;
        setSavedLinuxNativeFrame(linuxNativeFrame);
        setDraftLinuxNativeFrame(linuxNativeFrame);
        patchCache({ savedLinuxNativeFrame: linuxNativeFrame });
        setAppError(null);
      } catch (cause) {
        if (!cancelled) {
          setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.loadFailed'));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isLinuxDesktop, patchCache, t]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setLaunchAtLoginSupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopLaunchAtLogin();
      if (cancelled) {
        return;
      }
      const supported = status?.supported === true;
      const enabled = status?.enabled === true;
      setLaunchAtLoginSupported(supported);
      setLaunchAtLoginEnabled(enabled);
      patchCache({ launchAtLoginSupported: supported, launchAtLoginEnabled: enabled });
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop, patchCache]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setMinimizeToTraySupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopMinimizeToTray();
      if (cancelled) {
        return;
      }
      const supported = status?.supported === true;
      const enabled = status?.enabled === true;
      setMinimizeToTraySupported(supported);
      setMinimizeToTrayEnabled(enabled);
      patchCache({ minimizeToTraySupported: supported, minimizeToTrayEnabled: enabled });
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop, patchCache]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setKeepAwakeSupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopKeepAwake();
      if (cancelled) {
        return;
      }
      const supported = status?.supported === true;
      const supportsPowerSource = status?.supportsPowerSource === true;
      const mode = status?.mode ?? 'off';
      setKeepAwakeSupported(supported);
      setKeepAwakeSupportsPowerSource(supportsPowerSource);
      setKeepAwakeMode(mode);
      patchCache({
        keepAwakeSupported: supported,
        keepAwakeSupportsPowerSource: supportsPowerSource,
        keepAwakeMode: mode,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop, patchCache]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setServerStatus(null);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopServerServiceStatus();
      if (!cancelled) {
        setServerStatus(status);
        patchCache({ serverStatus: status });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop, patchCache]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setAutoUpdateSupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopAutoUpdate();
      if (cancelled) {
        return;
      }
      const supported = status?.supported === true;
      const enabled = status?.enabled !== false;
      setAutoUpdateSupported(supported);
      setAutoUpdateEnabled(enabled);
      patchCache({ autoUpdateSupported: supported, autoUpdateEnabled: enabled });
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop, patchCache]);

  const handleLaunchAtLoginToggle = React.useCallback(async () => {
    if (!launchAtLoginSupported || isSavingLaunchAtLogin) {
      return;
    }

    const nextValue = !launchAtLoginEnabled;
    setLaunchAtLoginEnabled(nextValue);
    setIsSavingLaunchAtLogin(true);
    setAppError(null);

    try {
      const status = await setDesktopLaunchAtLogin(nextValue);
      if (!status?.supported) {
        throw new Error(t('settings.pialo.desktopNetwork.error.launchAtLoginUnsupported'));
      }
      setLaunchAtLoginEnabled(status.enabled);
      patchCache({ launchAtLoginSupported: true, launchAtLoginEnabled: status.enabled });
    } catch (cause) {
      setLaunchAtLoginEnabled(!nextValue);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.launchAtLoginSaveFailed'));
    } finally {
      setIsSavingLaunchAtLogin(false);
    }
  }, [isSavingLaunchAtLogin, launchAtLoginEnabled, launchAtLoginSupported, patchCache, t]);

  const handleMinimizeToTrayToggle = React.useCallback(async () => {
    if (!minimizeToTraySupported || isSavingMinimizeToTray) {
      return;
    }

    const nextValue = !minimizeToTrayEnabled;
    setMinimizeToTrayEnabled(nextValue);
    setIsSavingMinimizeToTray(true);
    setAppError(null);

    try {
      const status = await setDesktopMinimizeToTray(nextValue);
      if (!status) {
        throw new Error(t('settings.pialo.desktopNetwork.error.minimizeToTraySaveFailed'));
      }
      if (!status.supported) {
        throw new Error(t('settings.pialo.desktopNetwork.error.minimizeToTrayUnsupported'));
      }
      setMinimizeToTrayEnabled(status.enabled);
      patchCache({ minimizeToTraySupported: true, minimizeToTrayEnabled: status.enabled });
    } catch (cause) {
      setMinimizeToTrayEnabled(!nextValue);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.minimizeToTraySaveFailed'));
    } finally {
      setIsSavingMinimizeToTray(false);
    }
  }, [isSavingMinimizeToTray, minimizeToTrayEnabled, minimizeToTraySupported, patchCache, t]);

  const keepAwakeOptions = React.useMemo(() => {
    const options: Array<{ value: DesktopKeepAwakeMode; label: string }> = [
      { value: 'off', label: t('settings.mobileApp.keepScreenAwake.option.off') },
      { value: 'working', label: t('settings.mobileApp.keepScreenAwake.option.working') },
    ];
    if (keepAwakeSupportsPowerSource) {
      options.push(
        { value: 'plugged', label: t('settings.pialo.desktopNetwork.option.keepAwakePlugged') },
        { value: 'working-or-plugged', label: t('settings.pialo.desktopNetwork.option.keepAwakeWorkingOrPlugged') },
      );
    }
    options.push({ value: 'always', label: t('settings.mobileApp.keepScreenAwake.option.always') });
    return options;
  }, [keepAwakeSupportsPowerSource, t]);

  const selectedKeepAwakeLabel = keepAwakeOptions.find((option) => option.value === keepAwakeMode)?.label
    ?? t('settings.mobileApp.keepScreenAwake.option.off');

  const handleKeepAwakeChange = React.useCallback(async (rawValue: string) => {
    if (!keepAwakeSupported || isSavingKeepAwake || !isDesktopKeepAwakeMode(rawValue) || rawValue === keepAwakeMode) {
      return;
    }

    const previousMode = keepAwakeMode;
    setKeepAwakeMode(rawValue);
    setIsSavingKeepAwake(true);
    setAppError(null);
    reportSettingsSaveState('saving');

    try {
      const status = await setDesktopKeepAwake(rawValue);
      if (!status) {
        throw new Error(t('settings.pialo.desktopNetwork.error.keepAwakeSaveFailed'));
      }
      if (!status.supported) {
        throw new Error(t('settings.pialo.desktopNetwork.error.keepAwakeUnsupported'));
      }
      setKeepAwakeSupportsPowerSource(status.supportsPowerSource);
      setKeepAwakeMode(status.mode);
      patchCache({
        keepAwakeSupported: true,
        keepAwakeSupportsPowerSource: status.supportsPowerSource,
        keepAwakeMode: status.mode,
      });
      reportSettingsSaveState('saved');
    } catch (cause) {
      setKeepAwakeMode(previousMode);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.keepAwakeSaveFailed'));
      reportSettingsSaveState('error');
    } finally {
      setIsSavingKeepAwake(false);
    }
  }, [isSavingKeepAwake, keepAwakeMode, keepAwakeSupported, patchCache, t]);

  const handleKeepRunningToggle = React.useCallback(async (nextValue: boolean) => {
    if (!serverStatus?.supported || serverStatus.blockedReason !== null || isSavingKeepRunning) {
      return;
    }
    const previous = serverStatus.keepRunning;
    setServerStatus((current) => (current ? { ...current, keepRunning: nextValue } : current));
    setIsSavingKeepRunning(true);
    setAppError(null);
    reportSettingsSaveState('saving');
    try {
      const result = await setDesktopKeepServerRunning(nextValue);
      if (!result) {
        throw new Error(t('settings.pialo.desktopServer.error.saveFailed'));
      }
      const nextStatus = { ...serverStatus, keepRunning: result.keepRunning };
      setServerStatus((current) => (current ? { ...current, keepRunning: result.keepRunning } : current));
      patchCache({ serverStatus: nextStatus });
      reportSettingsSaveState('saved');
    } catch (cause) {
      setServerStatus((current) => (current ? { ...current, keepRunning: previous } : current));
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopServer.error.saveFailed'));
      reportSettingsSaveState('error');
    } finally {
      setIsSavingKeepRunning(false);
    }
  }, [isSavingKeepRunning, patchCache, serverStatus, t]);

  const handleAutoUpdateToggle = React.useCallback(async (nextValue: boolean) => {
    if (!autoUpdateSupported || isSavingAutoUpdate) {
      return;
    }
    const previous = autoUpdateEnabled;
    setAutoUpdateEnabled(nextValue);
    setIsSavingAutoUpdate(true);
    setAppError(null);
    reportSettingsSaveState('saving');
    try {
      const result = await setDesktopAutoUpdate(nextValue);
      if (!result) {
        throw new Error(t('settings.pialo.desktopUpdate.error.saveFailed'));
      }
      setAutoUpdateSupported(result.supported);
      setAutoUpdateEnabled(result.enabled);
      patchCache({ autoUpdateSupported: result.supported, autoUpdateEnabled: result.enabled });
      reportSettingsSaveState('saved');
    } catch (cause) {
      setAutoUpdateEnabled(previous);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopUpdate.error.saveFailed'));
      reportSettingsSaveState('error');
    } finally {
      setIsSavingAutoUpdate(false);
    }
  }, [autoUpdateEnabled, autoUpdateSupported, isSavingAutoUpdate, patchCache, t]);

  const handleSaveAndRestart = React.useCallback(async () => {
    setIsSaving(true);
    setAppError(null);

    try {
      const result = await updateDesktopSettings({ desktopLinuxNativeFrame: draftLinuxNativeFrame });
      if (!result.ok) {
        throw new Error(t('settings.pialo.desktopNetwork.error.saveFailed'));
      }
      setSavedLinuxNativeFrame(draftLinuxNativeFrame);
      patchCache({ savedLinuxNativeFrame: draftLinuxNativeFrame });

      const restarted = await restartDesktopApp();
      if (!restarted) {
        throw new Error(t('settings.pialo.desktopNetwork.error.savedRestartFailed'));
      }
    } catch (cause) {
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.saveFailed'));
      setIsSaving(false);
    }
  }, [draftLinuxNativeFrame, patchCache, t]);

  const showServerSetting = Boolean(serverStatus && (serverStatus.supported || serverStatus.blockedReason === 'appimage'));
  const hasAppSettings = launchAtLoginSupported || isLinuxDesktop || minimizeToTraySupported || keepAwakeSupported || showServerSetting || autoUpdateSupported;

  if (!hasAppSettings) {
    return null;
  }

  return (
    <SettingsSection title={t('settings.layout.general.desktopApp.title')} contentClassName="space-y-3">
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        {launchAtLoginSupported ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-launch-at-login"
            checked={launchAtLoginEnabled}
            onChange={(checked) => {
              if (checked === launchAtLoginEnabled) return;
              void handleLaunchAtLoginToggle();
            }}
            disabled={isSavingLaunchAtLogin}
            label={t('settings.pialo.desktopNetwork.field.launchAtLogin')}
            info={t('settings.pialo.desktopNetwork.field.launchAtLoginDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.launchAtLoginAria')}
          />
        ) : null}

        {minimizeToTraySupported ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-minimize-to-tray"
            checked={minimizeToTrayEnabled}
            onChange={(checked) => {
              if (checked === minimizeToTrayEnabled) return;
              void handleMinimizeToTrayToggle();
            }}
            disabled={isSavingMinimizeToTray}
            label={t('settings.pialo.desktopNetwork.field.minimizeToTray')}
            info={t('settings.pialo.desktopNetwork.field.minimizeToTrayDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.minimizeToTrayAria')}
          />
        ) : null}

        {keepAwakeSupported ? (
          <SettingsFieldRow
            settingsItem="sessions.desktop-keep-awake"
            label={t('settings.pialo.desktopNetwork.field.keepAwake')}
            info={t('settings.pialo.desktopNetwork.field.keepAwakeDescription')}
          >
            <Select
              value={keepAwakeMode}
              onValueChange={(value) => {
                void handleKeepAwakeChange(value);
              }}
              disabled={isSavingKeepAwake}
            >
              <SelectTrigger
                aria-label={t('settings.pialo.desktopNetwork.field.keepAwakeAria')}
                className={SETTINGS_SELECT_ROW_TRIGGER_CLASS}
              >
                <SelectValue>{selectedKeepAwakeLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {keepAwakeOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsFieldRow>
        ) : null}

        {showServerSetting && serverStatus ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-keep-server-running"
            checked={serverStatus.keepRunning}
            onChange={(checked) => {
              if (checked === serverStatus.keepRunning) return;
              void handleKeepRunningToggle(checked);
            }}
            disabled={isSavingKeepRunning || serverStatus.blockedReason !== null}
            label={t('settings.pialo.desktopServer.field.keepRunning')}
            info={t('settings.pialo.desktopServer.field.keepRunningDescription')}
            ariaLabel={t('settings.pialo.desktopServer.field.keepRunningAria')}
          />
        ) : null}

        {autoUpdateSupported ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-auto-update"
            checked={autoUpdateEnabled}
            onChange={(checked) => {
              if (checked === autoUpdateEnabled) return;
              void handleAutoUpdateToggle(checked);
            }}
            disabled={isSavingAutoUpdate}
            label={t('settings.pialo.desktopUpdate.field.autoDownload')}
            info={t('settings.pialo.desktopUpdate.field.autoDownloadDescription')}
            ariaLabel={t('settings.pialo.desktopUpdate.field.autoDownloadAria')}
          />
        ) : null}

        {isLinuxDesktop ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-linux-native-frame"
            checked={draftLinuxNativeFrame}
            onChange={setDraftLinuxNativeFrame}
            disabled={isLoading || isSaving}
            label={t('settings.pialo.desktopNetwork.field.linuxNativeFrame')}
            info={t('settings.pialo.desktopNetwork.field.linuxNativeFrameDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.linuxNativeFrame')}
          />
        ) : null}
      </div>

      {serverStatus?.blockedReason === 'appimage' ? (
        <p className="typography-micro text-muted-foreground">
          {t('settings.pialo.desktopServer.blocked.appimage')}
        </p>
      ) : null}

      <SettingsErrorLine message={appError} />

      {isLinuxDesktop ? (
        <Button
          type="button"
          size="xs"
          onClick={handleSaveAndRestart}
          disabled={isLoading || isSaving || draftLinuxNativeFrame === savedLinuxNativeFrame}
          className="!font-normal"
        >
          {isSaving ? t('settings.common.actions.saving') : t('settings.pialo.desktopNetwork.actions.saveAndRestart')}
        </Button>
      ) : null}
    </SettingsSection>
  );
};
