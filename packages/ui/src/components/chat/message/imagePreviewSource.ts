import { fetchPiImageBlob, isPiImageRef } from '@/lib/pi/image-url';
import { fetchBypassingRuntimeBridge } from '@/lib/runtime-fetch';
import type { PopupImageSource } from './types';

export type GalleryItem = PopupImageSource;

const MAX_PREVIEW_BYTES = 50 * 1024 * 1024;
const MAX_PREVIEW_PIXELS = 100_000_000;

export const exceedsPreviewLimits = (bytes: Blob | undefined, size?: { width: number; height: number }): boolean => (
  (bytes !== undefined && bytes.size > MAX_PREVIEW_BYTES)
  || (size !== undefined && size.width * size.height > MAX_PREVIEW_PIXELS)
);

export const normalizeGalleryItem = (item: GalleryItem): GalleryItem => {
  if (!isPiImageRef(item.url)) return item;
  return {
    ...item,
    protected: true,
    load: item.load ?? (() => fetchPiImageBlob(item.url)),
  };
};

export function imageLoader(image: GalleryItem | undefined): ((signal?: AbortSignal) => Promise<Blob>) | null {
  if (!image) return null;
  if (image.load) return image.load;
  const { url } = image;
  if (isPiImageRef(url)) return () => fetchPiImageBlob(url);
  if (/^(?:data|blob):/i.test(url)) return (signal) => fetchBypassingRuntimeBridge(url, { signal }).then((response) => response.blob());
  return null;
}
