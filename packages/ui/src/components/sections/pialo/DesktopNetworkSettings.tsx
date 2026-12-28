import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  getDesktopLanAddress,
  isDesktopLocalOriginActive,
  isDesktopShell,
  restartDesktopApp,
} from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { loadDesktopSettings, updateDesktopSettings } from '@/lib/persistence';
import { getRuntimeApiBaseUrl } from '@/lib/runtime-switch';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';
import {
  SettingsSection,
  SettingsCheckboxRow,
  SettingsStackedField,
} from '@/components/sections/shared/SettingsSection';

const DESKTOP_NETWORK_CACHE_KEY = 'remote:desktop-network';

interface CachedDesktopNetworkState {
  savedValue: boolean;
  hasSavedPassword: boolean;
  lanAccessActive: boolean;
  lanAccessBlockedReason: string | null;
  lanAddress?: string | null;
}

export const DesktopNetworkSettings: React.FC = () => {
  const { t } = useI18n();
  const cache = useSettingsDataCache();
  const cached = cache?.get<CachedDesktopNetworkState>(DESKTOP_NETWORK_CACHE_KEY);
  const patchCache = React.useCallback((patch: Partial<CachedDesktopNetworkState>) => {
    if (!cache) return;
    const current = cache.get<CachedDesktopNetworkState>(DESKTOP_NETWORK_CACHE_KEY);
    if (!current) {
      cache.set(DESKTOP_NETWORK_CACHE_KEY, {
        savedValue: false,
        hasSavedPassword: false,
        lanAccessActive: false,
        lanAccessBlockedReason: null,
        ...patch,
      });
      return;
    }
    cache.set(DESKTOP_NETWORK_CACHE_KEY, { ...current, ...patch });
  }, [cache]);
  const isLocalDesktop = isDesktopShell() && isDesktopLocalOriginActive();
  const [savedValue, setSavedValue] = React.useState(() => cached?.savedValue ?? false);
  const [draftValue, setDraftValue] = React.useState(() => cached?.savedValue ?? false);
  const [hasSavedPassword, setHasSavedPassword] = React.useState(() => cached?.hasSavedPassword ?? false);
  const [draftPassword, setDraftPassword] = React.useState('');
  const [removePassword, setRemovePassword] = React.useState(false);
  const [lanAccessActive, setLanAccessActive] = React.useState(() => cached?.lanAccessActive ?? false);
  const [lanAccessBlockedReason, setLanAccessBlockedReason] = React.useState<string | null>(
    () => cached?.lanAccessBlockedReason ?? null,
  );
  const [isLoading, setIsLoading] = React.useState(() => (isLocalDesktop ? cached === undefined : false));
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [lanAddress, setLanAddress] = React.useState<string | null>(() => cached?.lanAddress ?? null);

  React.useEffect(() => {
    if (!isLocalDesktop) {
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

        const enabled = data.desktopLanAccessEnabled === true;
        const nextHasPassword = data.hasDesktopUiPassword === true;
        const nextLanActive = data.desktopLanAccessActive === true;
        const nextBlockedReason = data.desktopLanAccessBlockedReason ?? null;
        setSavedValue(enabled);
        setDraftValue(enabled);
        setHasSavedPassword(nextHasPassword);
        setDraftPassword('');
        setRemovePassword(false);
        setLanAccessActive(nextLanActive);
        setLanAccessBlockedReason(nextBlockedReason);
        patchCache({
          savedValue: enabled,
          hasSavedPassword: nextHasPassword,
          lanAccessActive: nextLanActive,
          lanAccessBlockedReason: nextBlockedReason,
        });
        setError(null);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.loadFailed'));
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
  }, [isLocalDesktop, patchCache, t]);

  React.useEffect(() => {
    if (!isLocalDesktop || !draftValue) {
      setLanAddress(null);
      return;
    }

    let cancelled = false;

    void (async () => {
      const address = await getDesktopLanAddress();
      if (!cancelled) {
        setLanAddress(address);
        patchCache({ lanAddress: address });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [draftValue, isLocalDesktop, patchCache]);

  const nextPassword = draftPassword.trim();
  const passwordDirty = nextPassword.length > 0 || removePassword;
  const isDirty = draftValue !== savedValue || passwordDirty;
  const currentPort = React.useMemo(() => {
    if (typeof window === 'undefined') {
      return null;
    }

    const runtimeApiBaseUrl = getRuntimeApiBaseUrl();
    const portSource = runtimeApiBaseUrl || window.location.href;
    let parsed = 0;
    try {
      parsed = Number(new URL(portSource).port);
    } catch {
      parsed = Number(window.location.port);
    }
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, []);
  const lanUrl = draftValue && lanAccessActive && lanAddress && currentPort ? `http://${lanAddress}:${currentPort}` : null;
  const passwordWillBeSet = nextPassword.length > 0 || (hasSavedPassword && !removePassword);
  const lanRequiresPassword = draftValue && !passwordWillBeSet;
  const lanBlockedByMissingPassword = savedValue && !lanAccessActive && lanAccessBlockedReason === 'missing-password';
  const lanBlockedByEnterprise = lanAccessBlockedReason === 'enterprise-mode';
  const saveDisabled = isLoading || isSaving || !isDirty || lanRequiresPassword;

  const handlePasswordChange = React.useCallback((value: string) => {
    setDraftPassword(value);
    if (value.trim()) {
      setRemovePassword(false);
    }
  }, []);

  const handleRemovePassword = React.useCallback(() => {
    setDraftPassword('');
    setRemovePassword(true);
    setDraftValue(false);
  }, []);

  const handleSaveAndRestart = React.useCallback(async () => {
    setIsSaving(true);
    setError(null);

    try {
      const result = await updateDesktopSettings({
        ...(draftValue !== savedValue ? { desktopLanAccessEnabled: draftValue } : {}),
        ...(passwordDirty ? { desktopUiPassword: nextPassword } : {}),
      });
      if (!result.ok) {
        throw new Error(t('settings.pialo.desktopNetwork.error.saveFailed'));
      }

      setSavedValue(draftValue);
      const nextHasPassword = nextPassword ? true : (removePassword ? false : hasSavedPassword);
      if (nextPassword) {
        setHasSavedPassword(true);
      } else if (removePassword) {
        setHasSavedPassword(false);
      }
      patchCache({
        savedValue: draftValue,
        hasSavedPassword: nextHasPassword,
      });
      setDraftPassword('');
      setRemovePassword(false);

      const restarted = await restartDesktopApp();
      if (!restarted) {
        throw new Error(t('settings.pialo.desktopNetwork.error.savedRestartFailed'));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.saveFailed'));
      setIsSaving(false);
    }
  }, [draftValue, hasSavedPassword, nextPassword, passwordDirty, patchCache, removePassword, savedValue, t]);

  if (!isLocalDesktop) {
    return null;
  }

  return (
    <SettingsSection title={t('settings.layout.general.network.title')} contentClassName="space-y-4">
      <SettingsStackedField
        settingsItem="sessions.desktop-ui-password"
        label={(
          <label htmlFor="desktop-ui-password">
            {t('settings.pialo.desktopPassword.field.password')}
          </label>
        )}
        info={t('settings.pialo.desktopPassword.field.passwordDescription')}
      >
        <Input
          id="desktop-ui-password"
          type="password"
          className="h-8 min-w-0 flex-1"
          value={draftPassword}
          onChange={(event) => handlePasswordChange(event.target.value)}
          placeholder={t(hasSavedPassword && !removePassword
            ? 'settings.pialo.desktopPassword.field.passwordSetPlaceholder'
            : 'settings.pialo.desktopPassword.field.passwordPlaceholder')}
          disabled={isLoading || isSaving}
          required={draftValue && !passwordWillBeSet}
          aria-invalid={lanRequiresPassword}
        />
        {hasSavedPassword && !removePassword ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={handleRemovePassword}
            disabled={isLoading || isSaving}
            className="shrink-0 !font-normal"
          >
            {t('settings.pialo.desktopPassword.actions.removePassword')}
          </Button>
        ) : null}
      </SettingsStackedField>

      <SettingsCheckboxRow
        settingsItem="sessions.desktop-lan-access"
        checked={draftValue && !lanBlockedByEnterprise}
        onChange={setDraftValue}
        disabled={isLoading || isSaving || lanBlockedByEnterprise}
        label={t('settings.pialo.desktopNetwork.field.allowLanAccess')}
        info={t('settings.pialo.desktopNetwork.field.allowLanAccessDescription')}
        description={lanBlockedByEnterprise ? (
          <span className="block">{t('settings.pialo.desktopNetwork.field.enterpriseBlocked')}</span>
        ) : (
          <>
            <span className="block text-[var(--status-warning)]/85">
              {t('settings.pialo.desktopNetwork.field.warning')}
            </span>
            {lanRequiresPassword || lanBlockedByMissingPassword ? (
              <span className="block text-[var(--status-warning)]/85">
                {t('settings.pialo.desktopNetwork.field.passwordRequiredWarning')}
              </span>
            ) : null}
          </>
        )}
        ariaLabel={t('settings.pialo.desktopNetwork.field.allowLanAccessAria')}
      />

      {lanUrl && !lanBlockedByEnterprise ? (
        <p className="typography-meta text-muted-foreground">
          {isDirty && !savedValue
            ? t('settings.pialo.desktopNetwork.hint.openAfterRestart')
            : t('settings.pialo.desktopNetwork.hint.openNow')}
          <span className="font-mono text-foreground">{lanUrl}</span>
        </p>
      ) : null}

      {error ? (
        <p className="typography-micro text-[var(--status-error)]">{error}</p>
      ) : null}

      <Button
        type="button"
        size="xs"
        onClick={handleSaveAndRestart}
        disabled={saveDisabled}
        className="!font-normal"
      >
        {isSaving ? t('settings.common.actions.saving') : t('settings.pialo.desktopNetwork.actions.saveAndRestart')}
      </Button>
    </SettingsSection>
  );
};
