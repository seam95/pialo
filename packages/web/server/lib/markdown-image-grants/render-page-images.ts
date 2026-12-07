import type { LocalImageInspection } from './inspect-image.js';

export const RENDER_PAGE_IMAGE_BUDGET_BYTES = 25 * 1024 * 1024;

export type PageImageInspection = { source: string } & (
  | LocalImageInspection
  | { status: 'too-heavy'; size: number }
);

const LOCAL_IMAGE_RE = /(["'`])((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])(?:(?!\1)[^<>\n])*?\.(?:png|jpe?g|gif|webp))\1|url\(\s*((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])[^"'`<>()\s]*?\.(?:png|jpe?g|gif|webp))\s*\)/gi;

export const renderPageImageSources = (html: string): string[] => {
  const sources = new Set<string>();
  for (const match of html.matchAll(LOCAL_IMAGE_RE)) sources.add(match[2] ?? match[3] ?? '');
  return [...sources];
};

export const fitRenderPageImages = async (
  html: string,
  inspect: (source: string) => Promise<LocalImageInspection>,
): Promise<{ images: PageImageInspection[]; shownBytes: number; totalBytes: number }> => {
  const images: PageImageInspection[] = [];
  let shownBytes = 0;
  let totalBytes = 0;
  let full = false;
  for (const source of renderPageImageSources(html)) {
    const inspected = await inspect(source);
    if (inspected.status !== 'ready') {
      images.push({ source, ...inspected });
      continue;
    }
    totalBytes += inspected.size;
    full = full || shownBytes + inspected.size > RENDER_PAGE_IMAGE_BUDGET_BYTES;
    if (full) {
      images.push({ source, status: 'too-heavy', size: inspected.size });
      continue;
    }
    shownBytes += inspected.size;
    images.push({ source, ...inspected });
  }
  return { images, shownBytes, totalBytes };
};
