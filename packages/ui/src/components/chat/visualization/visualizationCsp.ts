const CDN_SOURCES = [
  'https://esm.sh',
  'https://cdn.jsdelivr.net',
  'https://cdnjs.cloudflare.com',
  'https://unpkg.com',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://fonts.bunny.net',
];

export interface VisualizationCspOptions {
  offlineOnly: boolean;
}

const withRemote = (directive: string, offlineOnly: boolean): string => (
  offlineOnly ? directive : `${directive} ${CDN_SOURCES.join(' ')}`
);

export function buildVisualizationCsp({ offlineOnly }: VisualizationCspOptions): string {
  const evalSources = offlineOnly ? '' : "'unsafe-eval' 'wasm-unsafe-eval' ";
  return [
    "default-src 'none'",
    withRemote(`script-src 'unsafe-inline' blob: data: ${evalSources}`.trimEnd(), offlineOnly),
    withRemote("style-src 'unsafe-inline' blob: data:", offlineOnly),
    withRemote('img-src blob: data:', offlineOnly),
    withRemote('font-src blob: data:', offlineOnly),
    'media-src blob: data:',
    'worker-src blob:',
    'connect-src blob: data:',
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
