import React from 'react';

import { toast } from '@/components/ui';
import { saveFile } from '@/components/chat/message/parts/saveFile';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { pictureActionPlan, savedPictureName } from '@/lib/pictureActions';

type PictureSource = {
  key: string;
  bytes: Blob | undefined;
  load: (() => Promise<Blob>) | null;
  filename: string | undefined;
  mimeType: string | undefined;
};

export type PictureActions = { download: (() => void) | null; share: (() => void) | null; shareSheetOpen: () => boolean };

export function usePictureActions({ key, bytes, load, filename, mimeType }: PictureSource): PictureActions {
  const { t } = useI18n();
  const { isMobile, isTablet } = useDeviceInfo();
  const name = savedPictureName(filename, bytes?.type || mimeType || '');
  const available = Boolean(bytes || load);
  const plan = available ? pictureActionPlan({ handheld: isMobile || isTablet }) : { download: null, share: null };
  const [prepared, setPrepared] = React.useState<{ key: string; file: File } | null>(null);
  const shareSheetOpenRef = React.useRef(false);
  const shareSheetOpen = React.useCallback(() => shareSheetOpenRef.current, []);
  const preparingRef = React.useRef<{ key: string; promise: Promise<File> } | null>(null);

  const fileFromBytes = React.useMemo(() => (bytes ? new File([bytes], name, { type: bytes.type || mimeType || '' }) : null), [bytes, mimeType, name]);
  const shareFile = fileFromBytes ?? (prepared?.key === key ? prepared.file : null);

  const prepare = React.useCallback((): Promise<File> | null => {
    if (fileFromBytes) return Promise.resolve(fileFromBytes);
    if (!load) return null;
    if (preparingRef.current?.key === key) return preparingRef.current.promise;
    const promise = load().then((blob) => {
      const file = new File([blob], name, { type: blob.type || mimeType || '' });
      setPrepared({ key, file });
      return file;
    });
    preparingRef.current = { key, promise };
    promise.catch(() => {
      if (preparingRef.current?.promise === promise) preparingRef.current = null;
    });
    return promise;
  }, [fileFromBytes, key, load, mimeType, name]);

  React.useEffect(() => {
    if (plan.share && !shareFile) void prepare()?.catch(() => undefined);
  }, [plan.share, prepare, shareFile]);

  const download = React.useMemo(() => {
    if (!plan.download) return null;
    return () => {
      void (async () => {
        const file = await prepare();
        if (!file) return;
        await saveFile(file);
      })().catch(() => toast.error(t('chat.image.downloadFailed')));
    };
  }, [plan.download, prepare, t]);

  const share = React.useMemo(() => {
    if (!plan.share) return null;
    return () => {
      if (!shareFile) {
        void prepare()?.then(() => toast.info(t('chat.imageViewer.share.ready')), () => toast.error(t('chat.imageViewer.share.failed')));
        return;
      }
      shareSheetOpenRef.current = true;
      void (async () => {
        try {
          await navigator.share({ files: [shareFile] });
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'AbortError')) toast.error(t('chat.imageViewer.share.failed'));
        } finally {
          shareSheetOpenRef.current = false;
        }
      })();
    };
  }, [plan.share, prepare, shareFile, t]);

  return { download, share, shareSheetOpen };
}
