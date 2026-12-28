import React from 'react';
import { toast } from '@/components/ui';
import { copyTextToClipboard } from '@/lib/clipboard';
import { isDesktopLocalOriginActive, isDesktopShell, openDesktopPath, openDesktopProjectInApp } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { DEFAULT_OPEN_IN_APP_ID, OPEN_IN_APPS } from '@/lib/openInApps';
import { useOpenInAppsStore, type OpenInAppOption } from '@/stores/useOpenInAppsStore';

export const useOpenInApp = (directory: string) => {
  const { t } = useI18n();
  const selectedAppId = useOpenInAppsStore((state) => state.selectedAppId);
  const availableApps = useOpenInAppsStore((state) => state.availableApps);
  const isCacheStale = useOpenInAppsStore((state) => state.isCacheStale);
  const isScanning = useOpenInAppsStore((state) => state.isScanning);
  const initialize = useOpenInAppsStore((state) => state.initialize);
  const loadInstalledApps = useOpenInAppsStore((state) => state.loadInstalledApps);
  const selectApp = useOpenInAppsStore((state) => state.selectApp);

  React.useEffect(() => {
    initialize();
  }, [initialize]);

  const isDesktopLocal = isDesktopShell() && isDesktopLocalOriginActive();

  const selectedApp = React.useMemo(() => {
    return availableApps.find((app) => app.id === selectedAppId)
      ?? availableApps.find((app) => app.id === DEFAULT_OPEN_IN_APP_ID)
      ?? availableApps[0]
      ?? OPEN_IN_APPS[0];
  }, [availableApps, selectedAppId]);

  const visible = isDesktopLocal && Boolean(directory) && availableApps.length > 0;

  const handleOpen = React.useCallback(async (app: OpenInAppOption) => {
    if (!directory) {
      return;
    }
    const opened = await openDesktopProjectInApp(directory, app.id, app.appName);
    if (!opened) {
      await openDesktopPath(directory, app.appName);
    }
  }, [directory]);

  const handleSelect = React.useCallback(async (app: OpenInAppOption) => {
    const persisted = selectApp(app.id);
    await handleOpen(app);
    await persisted;
  }, [handleOpen, selectApp]);

  const handleCopyPath = React.useCallback(async () => {
    if (!directory) {
      return;
    }
    const result = await copyTextToClipboard(directory);
    if (!result.ok) {
      return;
    }
    toast.success(t('openInApp.toast.pathCopied'));
  }, [directory, t]);

  const menuProps = React.useMemo(() => ({
    availableApps,
    selectedAppId: selectedApp.id,
    onSelect: (app: OpenInAppOption) => { void handleSelect(app); },
    onCopyPath: () => { void handleCopyPath(); },
    onRefresh: isCacheStale ? () => { void loadInstalledApps(true); } : undefined,
  }), [availableApps, handleCopyPath, handleSelect, isCacheStale, loadInstalledApps, selectedApp.id]);

  const openSelected = React.useCallback(() => {
    void handleOpen(selectedApp);
  }, [handleOpen, selectedApp]);

  return { visible, selectedApp, isScanning, openSelected, menuProps };
};
