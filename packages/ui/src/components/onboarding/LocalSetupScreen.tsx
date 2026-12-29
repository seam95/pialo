import React from 'react';
import { isDesktopShell, startDesktopWindowDrag } from '@/lib/desktop';
import { Button } from '@/components/ui/button';
import { PialoLogo } from '@/components/ui/PialoLogo';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { cn } from '@/lib/utils';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';

const POLL_INTERVAL_MS = 1200;

type LocalSetupScreenProps = {
  onBack: () => void;
  onLocalReady?: () => void;
  onSwitchToRemote?: () => void;
};

export function LocalSetupScreen({
  onBack,
  onLocalReady,
  onSwitchToRemote,
}: LocalSetupScreenProps) {
  const { t } = useI18n();
  const [isDesktopApp, setIsDesktopApp] = React.useState(false);
  const blink = useWaitingBlink(true);
  const [isChecking, setIsChecking] = React.useState(false);

  React.useEffect(() => {
    setIsDesktopApp(isDesktopShell());
  }, []);

  const handleDragStart = React.useCallback(async (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('.app-region-no-drag')) return;
    if (target.closest('button, a, input, select, textarea, code, summary, details')) return;
    if (event.button !== 0) return;
    if (isDesktopApp) await startDesktopWindowDrag();
  }, [isDesktopApp]);

  const checkLocalServer = React.useCallback(async (): Promise<boolean> => {
    try {
      const response = await runtimeFetch('/health');
      return response.ok;
    } catch {
      return false;
    }
  }, []);

  const announceReady = React.useCallback(() => {
    onLocalReady?.();
  }, [onLocalReady]);

  React.useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (cancelled) return;
      if (await checkLocalServer()) {
        announceReady();
        return;
      }
      if (!cancelled) timer = setTimeout(tick, POLL_INTERVAL_MS);
    };

    timer = setTimeout(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [announceReady, checkLocalServer]);

  const handleManualCheck = React.useCallback(async () => {
    setIsChecking(true);
    try {
      if (await checkLocalServer()) announceReady();
    } finally {
      setIsChecking(false);
    }
  }, [announceReady, checkLocalServer]);

  return (
    <ScrollableOverlay
      outerClassName="h-full bg-transparent"
      className="app-region-drag flex items-center justify-center p-8 cursor-default select-none"
      onMouseDown={handleDragStart}
      disableHorizontal
    >
      <div className="w-full max-w-md">
        <header className="flex flex-col items-center text-center">
          <PialoLogo width={48} height={48} />
          <h1 className="mt-6 typography-greeting text-2xl text-foreground">
            {t('onboarding.localSetup.title')}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t('onboarding.localSetup.description')}
          </p>
        </header>

        <div className="mt-6 text-center">
          <p className="text-sm leading-relaxed text-muted-foreground text-balance">
            {t('onboarding.localSetup.intro')}
          </p>
          <div className="app-region-no-drag mt-3 flex items-center gap-2.5 px-1" role="status" aria-live="polite">
            <span className="relative inline-flex h-2 w-2 shrink-0" aria-hidden>
              <span className={cn('absolute inset-0 rounded-full', blink)} style={{ backgroundColor: 'var(--primary-base)' }} />
            </span>
            <span className="min-w-0 flex-1 text-start text-xs text-muted-foreground">
              <span className="text-foreground">{t('onboarding.localSetup.status.watching')}</span>
              {' · '}
              {t('onboarding.localSetup.status.autoContinue')}
            </span>
            <Button type="button" size="sm" variant="secondary" onClick={handleManualCheck} disabled={isChecking}>
              {isChecking ? t('onboarding.localSetup.actions.checking') : t('onboarding.localSetup.actions.checkNow')}
            </Button>
          </div>
        </div>

        <div className="mt-8 flex items-center justify-between">
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            {t('onboarding.common.actions.back')}
          </Button>
          {onSwitchToRemote ? (
            <Button type="button" variant="ghost" size="sm" onClick={onSwitchToRemote}>
              {t('onboarding.localSetup.actions.connectRemoteServer')}
            </Button>
          ) : null}
        </div>
      </div>
    </ScrollableOverlay>
  );
}
