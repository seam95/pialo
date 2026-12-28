import { VIZ_CDN_ORIGINS } from '@pialo/contracts';

export interface VisualizationCspOptions {
  offlineOnly: boolean;
  exportScriptOrigins?: readonly string[] | undefined;
}

const withRemote = (directive: string, offlineOnly: boolean): string => (
  offlineOnly ? directive : `${directive} ${VIZ_CDN_ORIGINS.join(' ')}`
);

export function buildVisualizationCsp({ offlineOnly, exportScriptOrigins }: VisualizationCspOptions): string {
  const extra = VIZ_CDN_ORIGINS.filter((origin) => exportScriptOrigins?.includes(origin));
  const evalSources = offlineOnly ? '' : "'unsafe-eval' 'wasm-unsafe-eval' ";
  return [
    "default-src 'none'",
    withRemote(`script-src 'unsafe-inline' blob: data: ${evalSources}`.trimEnd(), offlineOnly) + extra.map((origin) => ` ${origin}`).join(''),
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
