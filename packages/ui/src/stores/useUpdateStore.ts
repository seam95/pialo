import { create } from 'zustand';
import { z } from 'zod';
import type { UpdateInfo, UpdateProgress } from '@/lib/desktop';
import type { DesktopUpdateDownloaded, DesktopUpdateTransfer } from '@/lib/desktopUpdates';
import { getDeviceInfo } from '@/lib/device';
import {
  checkForDesktopUpdates,
  downloadDesktopUpdate,
  restartToApplyUpdate,
  isDesktopLocalOriginActive,
  isElectronShell,
  isWebRuntime,
} from '@/lib/desktop';
import { formatMessage, useI18nStore } from '@/lib/i18n/store';
import { getUpdateInstallErrorMessage } from '@/lib/updateInstallError';
import { getUpdateCheckErrorMessage } from '@/lib/updateCheckError';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { isCapacitorApp } from '@/lib/platform';

declare const __APP_VERSION__: string | undefined;

type UpdateState = {
  checking: boolean;
  available: boolean;
  downloading: boolean;
  downloaded: boolean;
  installing: boolean;
  info: UpdateInfo | null;
  progress: UpdateProgress | null;
  error: string | null;
  runtimeType: 'desktop' | 'web' | 'mobile' | null;
  lastChecked: number | null;
  nextCheckInSec: number | null;
};

interface UpdateStore extends UpdateState {
  checkForUpdates: () => Promise<number | null>;
  downloadUpdate: () => Promise<void>;
  restartToUpdate: () => Promise<void>;
  applyBackgroundTransfer: (transfer: DesktopUpdateTransfer) => void;
  markBackgroundDownloaded: (release: DesktopUpdateDownloaded) => void;
  dismiss: () => void;
  reset: () => void;
}

type ClientRuntime = 'desktop' | 'web' | 'mobile';

function detectDeviceClass(): 'mobile' | 'tablet' | 'desktop' | 'unknown' {
  if (typeof window === 'undefined') return 'unknown';
  try {
    const { deviceType } = getDeviceInfo();
    return deviceType;
  } catch {
    return 'unknown';
  }
}

function detectArch(): 'arm64' | 'x64' | 'unknown' {
  const electronArch = typeof window !== 'undefined'
    ? window.__PIALO_ELECTRON__?.arch?.toLowerCase?.()
    : undefined;
  if (electronArch === 'arm64' || electronArch === 'aarch64') return 'arm64';
  if (electronArch === 'x64' || electronArch === 'amd64' || electronArch === 'x86_64') return 'x64';

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { userAgentData?: { architecture?: string } }).userAgentData : undefined;
  const fromUAData = nav?.architecture?.toLowerCase?.();
  if (fromUAData === 'arm' || fromUAData === 'arm64' || fromUAData === 'aarch64') return 'arm64';
  if (fromUAData === 'x86' || fromUAData === 'x64' || fromUAData === 'amd64') return 'x64';

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  if (ua.includes('aarch64') || ua.includes('arm64') || ua.includes('armv')) return 'arm64';
  if (ua.includes('x86_64') || ua.includes('x64') || ua.includes('amd64') || ua.includes('win64')) return 'x64';
  return 'unknown';
}

function detectPlatform(): 'macos' | 'windows' | 'linux' | 'web' {
  if (typeof navigator === 'undefined') return 'web';
  const platform = (navigator.platform || '').toLowerCase();
  if (platform.includes('mac')) return 'macos';
  if (platform.includes('win')) return 'windows';
  if (platform.includes('linux')) return 'linux';
  return 'web';
}

function mapRuntimeParams(runtime: ClientRuntime): URLSearchParams {
  const params = new URLSearchParams();
  params.set('deviceClass', detectDeviceClass());
  params.set('arch', detectArch());
  params.set('platform', detectPlatform());
  if (runtime === 'desktop') {
    params.set('appType', 'desktop-electron');
    params.set('instanceMode', isDesktopLocalOriginActive() ? 'local' : 'remote');
    return params;
  }

  if (runtime === 'mobile') {
    params.set('appType', 'mobile-capacitor');
    params.set('instanceMode', 'remote');
    return params;
  }

  params.set('appType', 'web');
  params.set('instanceMode', 'unknown');
  return params;
}

export function parseUpdateCheckResponse(data: {
  available?: boolean;
  version?: string;
  currentVersion?: string;
  body?: string;
  releaseUrl?: string;
  downloadUrl?: string;
  nextSuggestedCheckInSec?: number;
  packageManager?: string;
  updateCommand?: string;
  installBlocked?: string;
}): UpdateInfo {
  return {
    available: data.available ?? false,
    version: data.version,
    currentVersion: data.currentVersion ?? 'unknown',
    body: data.body,
    releaseUrl: data.releaseUrl,
    downloadUrl: data.downloadUrl,
    nextSuggestedCheckInSec:
      typeof data.nextSuggestedCheckInSec === 'number' && Number.isFinite(data.nextSuggestedCheckInSec)
        ? data.nextSuggestedCheckInSec
        : undefined,
    packageManager: data.packageManager,
    updateCommand: data.updateCommand,
    installBlocked: data.installBlocked === 'service-manager'
      || data.installBlocked === 'manual-install'
      || data.installBlocked === 'desktop-host'
      ? data.installBlocked
      : undefined,
  };
}

async function checkForWebUpdates(runtime: ClientRuntime, currentVersion?: string): Promise<UpdateInfo | null> {
  try {
    const params = mapRuntimeParams(runtime);
    if (currentVersion) params.set('currentVersion', currentVersion);
    const response = await runtimeFetch(`/api/pialo/update-check?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      priority: 'low',
    });

    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}`);
    }

    return parseUpdateCheckResponse(await response.json());
  } catch (error) {
    console.warn('Failed to check for updates:', error);
    return null;
  }
}

const updateCheckFailure = z.object({ error: z.string().trim().min(1) });

export async function checkConnectedServerForUpdates(): Promise<UpdateInfo> {
  const params = mapRuntimeParams('web');
  const response = await runtimeFetch(`/api/pialo/update-check?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = updateCheckFailure.safeParse(payload);
    throw new Error(failure.success ? failure.data.error : `Server responded with ${response.status}`);
  }
  return parseUpdateCheckResponse(payload ?? {});
}

function detectRuntimeType(): 'desktop' | 'web' | 'mobile' | null {
  if (isCapacitorApp()) {
    return 'mobile';
  }
  if (isElectronShell()) {
    return 'desktop';
  }
  if (isWebRuntime()) return 'web';
  return null;
}

const initialState: UpdateState = {
  checking: false,
  available: false,
  downloading: false,
  downloaded: false,
  installing: false,
  info: null,
  progress: null,
  error: null,
  runtimeType: null,
  lastChecked: null,
  nextCheckInSec: null,
};

export const useUpdateStore = create<UpdateStore>()((set, get) => ({
  ...initialState,

  checkForUpdates: async () => {
    const runtime = detectRuntimeType();
    if (!runtime) return null;

    set({ checking: true, error: null, runtimeType: runtime });

    try {
      let info: UpdateInfo | null = null;
      let suggestedSec: number | null = null;

      if (runtime === 'desktop') {
        const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined;
        const [desktopResult, apiResult] = await Promise.allSettled([
          checkForDesktopUpdates(),
          checkForWebUpdates('desktop', appVersion),
        ]);
        const desktopInfo = desktopResult.status === 'fulfilled' ? desktopResult.value : null;
        if (desktopResult.status === 'rejected') throw desktopResult.reason;
        if (!desktopInfo) {
          throw new Error(formatMessage(useI18nStore.getState().dictionary, 'updateDialog.error.restartUnavailable'));
        }
        suggestedSec = apiResult.status === 'fulfilled'
          ? (apiResult.value?.nextSuggestedCheckInSec ?? null)
          : null;
        const previousVersion = get().info?.version ?? null;
        const offeredVersion = desktopInfo.version ?? null;
        const versionChanged =
          previousVersion !== null &&
          offeredVersion !== null &&
          previousVersion !== offeredVersion;
        set({
          checking: false,
          available: desktopInfo.available,
          info: desktopInfo,
          lastChecked: Date.now(),
          nextCheckInSec: suggestedSec,
          ...(!desktopInfo.available || versionChanged
            ? { downloaded: false, progress: null }
            : {}),
        });

        return suggestedSec;
      } else if (runtime === 'web') {
        info = await checkForWebUpdates('web');
        suggestedSec = info?.nextSuggestedCheckInSec ?? null;
      } else if (runtime === 'mobile') {
        const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined;
        info = await checkForWebUpdates('mobile', appVersion);
        suggestedSec = info?.nextSuggestedCheckInSec ?? null;
      }

      set({
        checking: false,
        available: info?.available ?? false,
        info: info,
        lastChecked: Date.now(),
        nextCheckInSec: suggestedSec,
      });
      return suggestedSec;
    } catch (error) {
      set({
        checking: false,
        error: error instanceof Error ? getUpdateCheckErrorMessage(error) : 'Failed to check for updates',
      });
      return null;
    }
  },

  downloadUpdate: async () => {
    const { available, runtimeType, downloading, info } = get();

    if (runtimeType !== 'desktop' || !available || downloading || info?.installBlocked === 'manual-install') {
      return;
    }

    set({ downloading: true, error: null, progress: null });

    try {
      const desktopInfo = await checkForDesktopUpdates();
      if (!desktopInfo?.available) {
        throw new Error('Update detected, but desktop package is not ready yet. Retry in a moment.');
      }

      set((state) => ({
        info: state.info
          ? {
            ...state.info,
            ...desktopInfo,
            body: state.info.body || desktopInfo.body,
            available: state.info.available,
          }
          : desktopInfo,
      }));

      if (desktopInfo.installBlocked === 'manual-install') {
        set({ downloading: false, downloaded: false, progress: null });
        return;
      }

      const ok = await downloadDesktopUpdate((progress) => {
        if (get().info?.version === desktopInfo.version && get().available) set({ progress });
      });
      if (!ok) {
        throw new Error('Desktop update only works on Local instance');
      }
      const stillOffered = get().available && get().info?.version === desktopInfo.version;
      set({ downloading: false, downloaded: stillOffered, ...(stillOffered ? {} : { progress: null }) });
    } catch (error) {
      set({
        downloading: false,
        error: error instanceof Error ? error.message : 'Failed to download update',
      });
    }
  },

  restartToUpdate: async () => {
    const { downloaded, installing, runtimeType } = get();

    if (runtimeType !== 'desktop' || !downloaded || installing) {
      return;
    }

    set({ error: null, installing: true });

    try {
      const ok = await restartToApplyUpdate();
      if (!ok) {
        throw new Error(formatMessage(useI18nStore.getState().dictionary, 'updateDialog.error.restartUnavailable'));
      }
    } catch (error) {
      set({ installing: false, error: getUpdateInstallErrorMessage(error instanceof Error ? error : new Error(String(error))) });
    }
  },

  applyBackgroundTransfer: (transfer) => {
    const { available, info } = get();
    if (!available || info?.version !== transfer.version) return;
    if (transfer.status === 'downloading') {
      if (transfer.progress) {
        set({ downloading: true, error: null, progress: transfer.progress });
      } else {
        set({ downloading: true, error: null });
      }
    } else if (transfer.status === 'ready') {
      set({ downloading: false, downloaded: true });
    } else {
      set({ downloading: false });
    }
  },

  markBackgroundDownloaded: (release) => {
    const { available, info } = get();
    if (!available || info?.version !== release.version) return;
    set({ downloading: false, downloaded: true });
  },

  dismiss: () => {
    set({ available: false, downloaded: false, installing: false, info: null });
  },

  reset: () => {
    set(initialState);
  },
}));
