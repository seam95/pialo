import React from 'react';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/icon/Icon';
import {
  cancelPasskeyCeremony,
  defaultPasskeyStatus,
  fetchPasskeyStatus,
  fetchStoredPasskeys,
  getPasskeySupportState,
  isPasskeyCeremonyAbort,
  registerCurrentDevicePasskey,
  renameStoredPasskey,
  resetAllAuth,
  revokeStoredPasskey,
  type PasskeyStatus,
  type StoredPasskey,
} from '@/lib/passkeys';
import {
  SettingsFieldRow,
  SettingsInlineConfirm,
  SettingsSection,
  SettingsSkeletonBlock,
} from '@/components/sections/shared/SettingsSection';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache';

const PASSKEYS_CACHE_KEY = 'general:passkeys';

interface CachedPasskeysState {
  supportsPasskeys: boolean;
  status: PasskeyStatus;
  passkeys: StoredPasskey[];
}

const formatTimestamp = (timestamp: number | null, neverUsedText: string) => {
  if (!timestamp || !Number.isFinite(timestamp)) {
    return neverUsedText;
  }

  return new Intl.DateTimeFormat(getCurrentIntlLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp);
};

export const PasskeySettings: React.FC = () => {
  const { t } = useI18n();
  const cache = useSettingsDataCache();
  const cached = cache?.get<CachedPasskeysState>(PASSKEYS_CACHE_KEY);
  const [supportsPasskeys, setSupportsPasskeys] = React.useState(() => cached?.supportsPasskeys ?? false);
  const [isLoading, setIsLoading] = React.useState(() => cached === undefined);
  const [isRegistering, setIsRegistering] = React.useState(false);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = React.useState(false);
  const [isResetting, setIsResetting] = React.useState(false);
  const restoreResetFocusRef = React.useRef(false);
  const focusResetOnRestore = React.useCallback((node: HTMLButtonElement | null) => {
    if (node && restoreResetFocusRef.current) {
      restoreResetFocusRef.current = false;
      node.focus({ preventScroll: true });
    }
  }, []);
  const focusRenameInput = React.useCallback((node: HTMLInputElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  const [isRenaming, setIsRenaming] = React.useState(false);
  const renameCancelledRef = React.useRef(false);
  const renameSubmittingRef = React.useRef(false);
  const [passkeys, setPasskeys] = React.useState<StoredPasskey[]>(() => cached?.passkeys ?? []);
  const [status, setStatus] = React.useState<PasskeyStatus>(() => cached?.status ?? defaultPasskeyStatus);
  const [errorMessage, setErrorMessage] = React.useState('');
  const supportState = React.useMemo(() => getPasskeySupportState(), []);
  const stateRef = React.useRef<CachedPasskeysState>({
    supportsPasskeys: cached?.supportsPasskeys ?? false,
    status: cached?.status ?? defaultPasskeyStatus,
    passkeys: cached?.passkeys ?? [],
  });
  stateRef.current = { supportsPasskeys, status, passkeys };

  const patchCache = React.useCallback((patch: Partial<CachedPasskeysState>) => {
    if (!cache) return;
    const next: CachedPasskeysState = { ...stateRef.current, ...patch };
    stateRef.current = next;
    cache.set(PASSKEYS_CACHE_KEY, next);
  }, [cache]);

  const loadPasskeys = React.useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setIsLoading(true);
    setErrorMessage('');

    try {
      const nextPasskeys = await fetchStoredPasskeys();
      setPasskeys(nextPasskeys);
      patchCache({ passkeys: nextPasskeys });
    } catch (error) {
      const message = error instanceof Error ? error.message : t('settings.pialo.passkeys.toast.loadFailed');
      setErrorMessage(message);
    } finally {
      setIsLoading(false);
    }
  }, [patchCache, t]);

  React.useEffect(() => {
    let cancelled = false;
    const hasCached = cache?.get<CachedPasskeysState>(PASSKEYS_CACHE_KEY) !== undefined;

    void (async () => {
      let supported = false;
      try {
        if (!supportState.supported) {
          if (!cancelled) {
            setSupportsPasskeys(false);
            patchCache({ supportsPasskeys: false });
            setIsLoading(false);
          }
          return;
        }
        supported = true;
        if (!cancelled) {
          setSupportsPasskeys(true);
        }
      } catch {
        if (!cancelled) {
          setSupportsPasskeys(false);
        }
      }

      if (!cancelled) {
        const nextStatus = await fetchPasskeyStatus();
        if (cancelled) return;
        setStatus(nextStatus);
        if (!nextStatus.enabled) {
          setPasskeys([]);
          patchCache({ supportsPasskeys: supported, status: nextStatus, passkeys: [] });
          setIsLoading(false);
          return;
        }
        patchCache({ supportsPasskeys: supported, status: nextStatus });
        await loadPasskeys({ silent: hasCached });
      }
    })();

    return () => {
      cancelled = true;
      cancelPasskeyCeremony();
    };
  }, [cache, loadPasskeys, patchCache, supportState.supported]);

  const handleRegisterPasskey = React.useCallback(async () => {
    if (!status.enabled) {
      const message = t('settings.pialo.passkeys.toast.enableUiPasswordFirst');
      setErrorMessage(message);
      toast.message(message);
      return;
    }

    if (!supportsPasskeys) {
      setErrorMessage(supportState.reason);
      toast.message(supportState.reason);
      return;
    }

    if (isRegistering) {
      cancelPasskeyCeremony();
      setIsRegistering(false);
      return;
    }

    setErrorMessage('');
    setIsRegistering(true);

    try {
      await registerCurrentDevicePasskey();
      const nextStatus = await fetchPasskeyStatus();
      setStatus(nextStatus);
      patchCache({ status: nextStatus });
      await loadPasskeys({ silent: true });
      toast.success(t('settings.pialo.passkeys.toast.added'));
    } catch (error) {
      if (isPasskeyCeremonyAbort(error)) {
        toast.message(t('settings.pialo.passkeys.toast.setupCanceled'));
        return;
      }

      const message = error instanceof Error ? error.message : t('settings.pialo.passkeys.toast.addFailed');
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setIsRegistering(false);
    }
  }, [isRegistering, loadPasskeys, patchCache, status.enabled, supportState.reason, supportsPasskeys, t]);

  const handleRevokePasskey = React.useCallback(async (id: string) => {
    setRevokingId(id);
    setErrorMessage('');

    try {
      await revokeStoredPasskey(id);
      const nextStatus = await fetchPasskeyStatus();
      setStatus(nextStatus);
      patchCache({ status: nextStatus });
      await loadPasskeys({ silent: true });
      toast.success(t('settings.pialo.passkeys.toast.removed'));
    } catch (error) {
      const message = error instanceof Error ? error.message : t('settings.pialo.passkeys.toast.removeFailed');
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setRevokingId(null);
    }
  }, [loadPasskeys, patchCache, t]);

  const startRenamePasskey = React.useCallback((passkey: StoredPasskey) => {
    renameCancelledRef.current = false;
    setRenameDraft(passkey.customLabel ?? '');
    setRenamingId(passkey.id);
  }, []);

  const cancelRenamePasskey = React.useCallback(() => {
    renameCancelledRef.current = true;
    setRenameDraft('');
    setRenamingId(null);
  }, []);

  const submitRenamePasskey = React.useCallback(async (passkey: StoredPasskey) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    if (renameSubmittingRef.current) {
      return;
    }
    if (renameDraft.trim() === (passkey.customLabel ?? '')) {
      setRenamingId((current) => (current === passkey.id ? null : current));
      return;
    }

    renameSubmittingRef.current = true;
    setIsRenaming(true);
    setErrorMessage('');

    try {
      const updated = await renameStoredPasskey(passkey.id, renameDraft);
      if (updated) {
        const nextPasskeys = stateRef.current.passkeys.map((item) => (item.id === passkey.id ? updated : item));
        setPasskeys(nextPasskeys);
        patchCache({ passkeys: nextPasskeys });
      } else {
        await loadPasskeys({ silent: true });
      }
      setRenamingId((current) => (current === passkey.id ? null : current));
      toast.success(t('settings.pialo.passkeys.toast.renamed'));
    } catch (error) {
      const message = error instanceof Error ? error.message : t('settings.pialo.passkeys.toast.renameFailed');
      setErrorMessage(message);
      toast.error(message);
    } finally {
      renameSubmittingRef.current = false;
      setIsRenaming(false);
    }
  }, [loadPasskeys, patchCache, renameDraft, t]);

  const handleResetAllAuth = React.useCallback(async () => {
    setIsResetting(true);
    setErrorMessage('');

    try {
      await resetAllAuth();
      window.location.reload();
    } catch (error) {
      const message = error instanceof Error ? error.message : t('settings.pialo.passkeys.toast.clearAuthFailed');
      setErrorMessage(message);
      toast.error(message);
      setIsResetting(false);
    }
  }, [t]);

  return (
    <SettingsSection title={t('settings.pialo.passkeys.title')}>
      <div className="space-y-2">
        {confirmingReset ? (
          <SettingsInlineConfirm
            className="py-1"
            message={t('settings.pialo.passkeys.resetConfirm.message')}
            cancelLabel={t('settings.common.actions.cancel')}
            confirmLabel={t('settings.pialo.passkeys.actions.signOutEverywhere')}
            busy={isLoading || isRegistering || isResetting}
            busyLabel={t('settings.pialo.passkeys.actions.signingOut')}
            onCancel={() => {
              restoreResetFocusRef.current = true;
              setConfirmingReset(false);
            }}
            onConfirm={() => void handleResetAllAuth()}
          />
        ) : (
          <SettingsFieldRow label={t('settings.pialo.passkeys.field.currentDevice')}>
            <Button
              type="button"
              variant={isRegistering ? 'secondary' : 'outline'}
              size="xs"
              onClick={() => void handleRegisterPasskey()}
              disabled={isLoading || isResetting}
              className="!font-normal"
            >
              {isRegistering ? t('settings.pialo.passkeys.actions.cancelSetup') : t('settings.pialo.passkeys.actions.add')}
            </Button>
            <Button
              ref={focusResetOnRestore}
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setConfirmingReset(true)}
              disabled={isLoading || isRegistering || isResetting}
              className="!font-normal text-muted-foreground hover:text-foreground"
            >
              {isResetting ? t('settings.pialo.passkeys.actions.signingOut') : t('settings.pialo.passkeys.actions.signOutEverywhere')}
            </Button>
          </SettingsFieldRow>
        )}

        {!status.enabled && (
          <p className="typography-meta text-muted-foreground">
            {t('settings.pialo.passkeys.state.uiPasswordRequired')}
          </p>
        )}

        {status.enabled && !supportsPasskeys && (
          <p className="typography-meta text-muted-foreground">
            {supportState.reason}
          </p>
        )}

        {isLoading ? (
          <div className="flex items-center justify-between gap-4 py-0.5" aria-busy="true">
            <SettingsSkeletonBlock className="h-4 w-40" />
            <SettingsSkeletonBlock className="h-4 w-28" />
          </div>
        ) : passkeys.length === 0 ? (
          <p className="typography-meta text-muted-foreground">{t('settings.pialo.passkeys.state.noneSaved')}</p>
        ) : (
          <div className="space-y-1 pt-1">
            {passkeys.map((passkey) => {
              const isEditingPasskey = renamingId === passkey.id;
              return (
                <SettingsFieldRow
                  key={passkey.id}
                  label={isEditingPasskey ? (
                    <Input
                      ref={focusRenameInput}
                      value={renameDraft}
                      placeholder={passkey.label}
                      inputSize="compact"
                      maxLength={120}
                      disabled={isRenaming}
                      aria-label={t('settings.pialo.passkeys.actions.rename')}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onBlur={() => void submitRenamePasskey(passkey)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          event.currentTarget.blur();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          cancelRenamePasskey();
                        }
                      }}
                    />
                  ) : (
                    <span title={passkey.label}>{passkey.label}</span>
                  )}
                  alignEnd={false}
                  controlClassName="justify-between sm:flex-1"
                >
                  <span className="typography-meta text-muted-foreground truncate">
                    {passkey.lastUsedAt
                      ? t('settings.pialo.passkeys.item.lastUsed', {
                          time: formatTimestamp(passkey.lastUsedAt, t('settings.pialo.passkeys.time.neverUsed')),
                        })
                      : t('settings.pialo.passkeys.item.added', {
                          time: formatTimestamp(passkey.createdAt, t('settings.pialo.passkeys.time.neverUsed')),
                        })}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    {!isEditingPasskey && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => startRenamePasskey(passkey)}
                        disabled={isRenaming}
                        aria-label={t('settings.pialo.passkeys.actions.rename')}
                        title={t('settings.pialo.passkeys.actions.rename')}
                        className="!font-normal text-muted-foreground hover:text-foreground"
                      >
                        <Icon name="pencil" className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => void handleRevokePasskey(passkey.id)}
                      disabled={revokingId === passkey.id}
                      className="!font-normal text-muted-foreground hover:text-foreground"
                    >
                      {revokingId === passkey.id ? t('settings.pialo.passkeys.actions.removing') : t('settings.common.actions.delete')}
                    </Button>
                  </div>
                </SettingsFieldRow>
              );
            })}
          </div>
        )}
      </div>

      {errorMessage && (
        <div className="mt-1 py-1.5">
          <p className="typography-meta text-[var(--status-error)]">{errorMessage}</p>
        </div>
      )}
    </SettingsSection>
  );
};
