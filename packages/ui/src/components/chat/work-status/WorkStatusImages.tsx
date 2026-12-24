import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { loadMessageImageBlob } from '@/components/chat/markdown/markdownImageAssets';
import type { PopupImageSource, ToolPopupContent } from '@/components/chat/message/types';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';
import { useProtectedImageBytes } from '@/hooks/useProtectedImageBytes';
import { stripKeyProps, useStripVisibility } from '@/hooks/useStripVisibility';
import { useThumbnailBitmap } from '@/hooks/useThumbnailBitmap';
import { useI18n } from '@/lib/i18n';
import { fetchPiImageBlob } from '@/lib/pi/image-url';
import { requestMessageFocus } from '@/lib/router/messageFocus';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import type { SessionImageItem } from './sessionImages';
import { WorkStatusTouchContext } from './touchContext';
import { WorkStatusHoverToggleIcon, WorkStatusRow } from './WorkStatusPrimitives';

const THUMBNAIL_SIDE = 128;

const loadViewer = () => import('../message/ToolOutputDialog').then((module) => module.default);

const toGalleryItem = (
  item: SessionImageItem,
  directory: string | null,
  sessionId: string,
): PopupImageSource => {
  if (item.sourceKind === 'pi') {
    return {
      url: item.url,
      filename: item.filename,
      mimeType: item.mimeType,
      protected: true,
      load: () => fetchPiImageBlob(item.url),
    };
  }
  if (item.sourceKind === 'local-markdown') {
    return {
      url: item.url,
      filename: item.filename,
      mimeType: item.mimeType,
      protected: true,
      load: (signal?: AbortSignal) => loadMessageImageBlob({
        source: item.localSource ?? item.url,
        directory: directory ?? '',
        sessionId,
        messageId: item.messageId,
        signal: signal ?? new AbortController().signal,
      }),
    };
  }
  return {
    url: item.url,
    filename: item.filename,
    mimeType: item.mimeType,
  };
};

const SessionImageThumbnail: React.FC<{ item: PopupImageSource }> = ({ item }) => {
  const protectedLoad = item.protected && item.load ? item.load : undefined;
  const { blob, failed } = useProtectedImageBytes(protectedLoad);
  const source = React.useMemo(
    () => (protectedLoad
      ? { url: item.url, blob, waitsForBytes: true, unavailable: failed }
      : { url: item.url }),
    [blob, failed, item.url, protectedLoad],
  );
  const { canvasRef, status } = useThumbnailBitmap(source, true, THUMBNAIL_SIDE);
  if (status === 'failed') {
    return <Icon name="image" className="size-5 text-muted-foreground" />;
  }
  return (
    <canvas
      ref={canvasRef}
      width={0}
      height={0}
      aria-hidden
      className="block size-full! object-cover"
    />
  );
};

export const WorkStatusImages: React.FC<{
  items: readonly SessionImageItem[];
  sessionId: string;
  directory: string | null;
}> = ({ items, sessionId, directory }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const leave = useLeaveWorkStatus();
  const { rootRef, watch, visible } = useStripVisibility('0px');
  const [openedSessionId, setOpenedSessionId] = React.useState<string | null>(null);
  const expanded = openedSessionId === sessionId;
  const [popup, setPopup] = React.useState<ToolPopupContent | null>(null);
  const discardPopup = React.useCallback(() => {
    setPopup(null);
  }, []);
  const Viewer = useOnDemandComponent(Boolean(popup), loadViewer, discardPopup);

  const galleryItems = React.useMemo(
    () => items.map((item) => toGalleryItem(item, directory, sessionId)),
    [directory, items, sessionId],
  );

  const handleOpenChange = React.useCallback((open: boolean) => {
    setPopup((current) => (current ? { ...current, open } : null));
  }, []);

  const handleOpenChangeComplete = React.useCallback((open: boolean) => {
    if (!open) setPopup(null);
  }, []);

  return (
    <>
      <WorkStatusRow
        icon={touch ? 'image' : undefined}
        leading={touch ? undefined : <WorkStatusHoverToggleIcon icon="image" expanded={expanded} trigger="row" />}
        value={touch ? (
          <Icon
            name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        ) : undefined}
        expanded={expanded}
        onClick={() => setOpenedSessionId(expanded ? null : sessionId)}
        label={`${t('chat.workStatus.images.section')} · ${items.length}`}
      />
      {expanded && items.length > 0 ? (
        <div className="@container mx-2 my-1">
          <div
            ref={rootRef}
            className="grid max-h-[100cqi] grid-cols-3 gap-1 overflow-y-auto overscroll-contain @[17rem]:max-h-[calc(75cqi-1px)] @[17rem]:grid-cols-4"
          >
            {items.map((item, index) => {
              const galleryItem = galleryItems[index];
              if (!galleryItem) return null;
              const label = galleryItem.filename || t('chat.imageViewer.untitled', { number: index + 1 });
              return (
                <ContextMenu key={item.id}>
                  <ContextMenuTrigger
                    render={<button type="button" />}
                    ref={watch}
                    {...stripKeyProps(item.id)}
                    aria-label={label}
                    title={label}
                    className="tr-tile flex aspect-square min-w-0 items-center justify-center overflow-clip rounded-md hover:opacity-80 focus-visible:opacity-80"
                    onClick={() => setPopup({
                      open: true,
                      title: label,
                      content: '',
                      image: { ...galleryItem, gallery: galleryItems, index },
                    })}
                  >
                    {visible.has(item.id) ? <SessionImageThumbnail item={galleryItem} /> : null}
                  </ContextMenuTrigger>
                  <ContextMenuContent data-work-status-popup>
                    <ContextMenuItem onClick={() => {
                      requestMessageFocus(sessionId, item.messageId);
                      leave?.();
                    }}>
                      {t('chat.workStatus.pinned.reveal')}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </div>
        </div>
      ) : null}
      {Viewer && popup ? (
        <Viewer
          popup={popup}
          isMobile={touch}
          onOpenChange={handleOpenChange}
          onOpenChangeComplete={handleOpenChangeComplete}
        />
      ) : null}
    </>
  );
};
