import { z } from 'zod';

import { canUseElectronDesktopIPC, invokeDesktop, isDesktopLocalOriginActive } from '@/lib/desktop';

type DesktopUpdateBridge = {
  listen?: (
    event: string,
    handler: (evt: { payload?: unknown }) => void,
  ) => Promise<() => void>;
};

const getDesktopUpdateBridge = (): DesktopUpdateBridge | null => {
  if (typeof window === 'undefined') return null;
  const candidate = (window as { __PIALO_DESKTOP__?: DesktopUpdateBridge }).__PIALO_DESKTOP__;
  return candidate ?? null;
};

const desktopAutoUpdateStatusSchema = z.object({
  enabled: z.boolean(),
  supported: z.boolean(),
});

export type DesktopAutoUpdateStatus = z.infer<typeof desktopAutoUpdateStatusSchema>;

export const getDesktopAutoUpdate = async (): Promise<DesktopAutoUpdateStatus | null> => {
  if (!canUseElectronDesktopIPC() || !isDesktopLocalOriginActive()) {
    return null;
  }

  try {
    const parsed = desktopAutoUpdateStatusSchema.safeParse(await invokeDesktop('desktop_get_auto_update'));
    return parsed.success ? parsed.data : null;
  } catch (error) {
    console.warn('Failed to get desktop auto-update status', error);
    return null;
  }
};

export const setDesktopAutoUpdate = async (enabled: boolean): Promise<DesktopAutoUpdateStatus | null> => {
  if (!canUseElectronDesktopIPC() || !isDesktopLocalOriginActive()) {
    return null;
  }

  try {
    const parsed = desktopAutoUpdateStatusSchema.safeParse(
      await invokeDesktop('desktop_set_auto_update', { enabled }),
    );
    return parsed.success ? parsed.data : null;
  } catch (error) {
    console.warn('Failed to set desktop auto-update status', error);
    return null;
  }
};

const desktopUpdateTransferSchema = z.object({
  version: z.string().min(1),
  status: z.enum(['downloading', 'ready', 'failed']),
  progress: z.object({
    downloaded: z.number(),
    total: z.number().optional(),
  }).optional(),
});

const desktopUpdateDownloadedSchema = z.object({
  version: z.string().min(1),
  channel: z.string().nullable().optional(),
});

export type DesktopUpdateTransfer = z.infer<typeof desktopUpdateTransferSchema>;
export type DesktopUpdateDownloaded = z.infer<typeof desktopUpdateDownloadedSchema>;

export const listenDesktopUpdateEvents = async ({
  onTransfer,
  onDownloaded,
}: {
  onTransfer: (transfer: DesktopUpdateTransfer) => void;
  onDownloaded: (release: DesktopUpdateDownloaded) => void;
}): Promise<() => void> => {
  const bridge = getDesktopUpdateBridge();
  if (!canUseElectronDesktopIPC() || !bridge?.listen) {
    return () => {};
  }
  const unlistenTransfer = await bridge.listen('pialo:update-transfer', (evt) => {
    const parsed = desktopUpdateTransferSchema.safeParse(evt?.payload);
    if (parsed.success) onTransfer(parsed.data);
  });
  const unlistenDownloaded = await bridge.listen('pialo:update-downloaded', (evt) => {
    const parsed = desktopUpdateDownloadedSchema.safeParse(evt?.payload);
    if (parsed.success) onDownloaded(parsed.data);
  });
  return () => {
    unlistenTransfer();
    unlistenDownloaded();
  };
};
