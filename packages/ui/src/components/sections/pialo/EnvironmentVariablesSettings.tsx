import React from 'react';
import { toast } from '@/components/ui';
import { SettingsSection, SETTINGS_HELPER_CLASS } from '@/components/sections/shared/SettingsSection';
import { EnvironmentVariablesEditor } from '@/components/sections/shared/EnvironmentVariablesEditor';
import { fetchUserEnvironment, updateUserEnvironment, type EnvironmentVariablesPatch } from '@/lib/environmentApi';
import { reportSettingsSaveState } from '@/lib/persistence';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';
import { useI18n } from '@/lib/i18n';

const USER_ENV_CACHE_KEY = 'general:user-env';

type LoadState =
  | { state: 'loading' }
  | { state: 'ready'; names: string[] }
  | { state: 'failed' };

export const EnvironmentVariablesSettings: React.FC = () => {
  const { t } = useI18n();
  const cache = useSettingsDataCache();
  const [load, setLoad] = React.useState<LoadState>(() => {
    const cached = cache?.get<string[]>(USER_ENV_CACHE_KEY);
    return cached !== undefined ? { state: 'ready', names: cached } : { state: 'loading' };
  });
  const [changed, setChanged] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    fetchUserEnvironment()
      .then((environment) => {
        if (cancelled) return;
        cache?.set(USER_ENV_CACHE_KEY, environment.names);
        setLoad({ state: 'ready', names: environment.names });
      })
      .catch(() => {
        if (cancelled) return;
        setLoad((current) => (current.state === 'ready' ? current : { state: 'failed' }));
      });
    return () => {
      cancelled = true;
    };
  }, [cache]);

  const save = React.useCallback(async (patch: EnvironmentVariablesPatch): Promise<boolean> => {
    reportSettingsSaveState('saving');
    try {
      const environment = await updateUserEnvironment(patch);
      cache?.set(USER_ENV_CACHE_KEY, environment.names);
      setLoad({ state: 'ready', names: environment.names });
      setChanged(true);
      reportSettingsSaveState('saved');
      return true;
    } catch {
      reportSettingsSaveState('error');
      toast.error(t('settings.environment.editor.saveFailed'));
      return false;
    }
  }, [cache, t]);

  return (
    <SettingsSection
      title={t('settings.environment.user.title')}
      info={t('settings.environment.user.info')}
      settingsItem="general.environment-variables"
    >
      <div className="space-y-3">
        {load.state === 'failed' ? (
          <p className="typography-meta text-[var(--status-error)]">{t('settings.environment.editor.loadFailed')}</p>
        ) : (
          <EnvironmentVariablesEditor
            names={load.state === 'ready' ? load.names : []}
            disabled={load.state !== 'ready'}
            onSet={(name, value) => save({ [name]: value })}
            onRemove={(name) => save({ [name]: null })}
          />
        )}
        {changed ? (
          <p className={SETTINGS_HELPER_CLASS}>{t('settings.environment.user.restartNote')}</p>
        ) : null}
      </div>
    </SettingsSection>
  );
};
