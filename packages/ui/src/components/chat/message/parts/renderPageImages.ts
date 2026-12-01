const LOCAL_IMAGE_RE = /(["'`])((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])(?:(?!\1)[^<>\n])*?\.(?:png|jpe?g|gif|webp))\1|url\(\s*((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])[^"'`<>()\s]*?\.(?:png|jpe?g|gif|webp))\s*\)/gi

export function renderPageImageSources(html: string): string[] {
  const sources = new Set<string>()
  for (const match of html.matchAll(LOCAL_IMAGE_RE)) {
    const source = match[2] ?? match[3]
    if (source) sources.add(source)
  }
  return [...sources]
}

export function inlineRenderPageImages(html: string, images: ReadonlyMap<string, string>): string {
  return html.replace(LOCAL_IMAGE_RE, (match: string, quote: string | undefined, quoted: string | undefined, bare: string | undefined) => {
    const url = images.get(quoted ?? bare ?? '')
    if (!url) return match
    return quote ? `${quote}${url}${quote}` : `url(${url})`
  })
}

export const RENDER_PAGE_IMAGE_DEADLINE_MS = 30_000;

export type RenderPageImageLoader = (
  signal: AbortSignal,
  onImage: (source: string, url: string) => void,
) => Promise<void>;

export type RenderPageImagesResult = {
  images: Map<string, string>;
  timedOut: boolean;
  aborted: boolean;
};

export async function collectRenderPageImages({ load, signal, deadlineMs = RENDER_PAGE_IMAGE_DEADLINE_MS }: {
  load: RenderPageImageLoader;
  signal?: AbortSignal;
  deadlineMs?: number;
}): Promise<RenderPageImagesResult> {
  const images = new Map<string, string>();
  if (signal?.aborted) return { images, timedOut: false, aborted: true };

  const work = new AbortController();
  let finished = false;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      work.abort();
      resolve();
    }, deadlineMs);
  });
  const stopped = new Promise<void>((resolve) => {
    signal?.addEventListener('abort', () => {
      work.abort();
      resolve();
    }, { once: true });
  });

  try {
    await Promise.race([
      load(work.signal, (source, url) => {
        if (!finished) images.set(source, url);
      }).catch(() => undefined),
      deadline,
      stopped,
    ]);
  } finally {
    finished = true;
    if (timer !== undefined) clearTimeout(timer);
    work.abort();
  }

  return { images, timedOut, aborted: signal?.aborted === true };
}
