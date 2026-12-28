import { SUPPORTED_VIZ_MODULES, needsVizScriptOrigin, VIZ_MODULE_ASSET, VIZ_MODULE_SPECIFIER, type SupportedVizModule } from '@pialo/contracts';
import { fetchBypassingRuntimeBridge, runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeKey } from '@/lib/runtime-switch';

export interface VisualizationShellAssets {
  css: string;
  runtime: string;
  tailwind: string;
  bridge: string;
}

const SHELL_FILES: ReadonlyMap<keyof VisualizationShellAssets, string> = new Map([
  ['css', 'shell.css'],
  ['runtime', 'shell-runtime.js'],
  ['tailwind', 'tailwind-browser.js'],
  ['bridge', 'standalone-host-bridge.js'],
]);

const MODULE_PREFIX = '@pialo/viz/';
const SUPPORTED_MODULE_NAMES: readonly string[] = SUPPORTED_VIZ_MODULES;

const isSupportedVizModule = (name: string): name is SupportedVizModule => SUPPORTED_MODULE_NAMES.includes(name);

export const vizModuleOf = (specifier: string): SupportedVizModule | null => {
  if (!VIZ_MODULE_SPECIFIER.test(specifier)) return null;
  const name = specifier.slice(MODULE_PREFIX.length);
  return isSupportedVizModule(name) ? name : null;
};

const shellCache = new Map<string, Promise<VisualizationShellAssets>>();
const moduleCache = new Map<string, Promise<string>>();

const abortError = (): Error => new DOMException('The visualization request was aborted', 'AbortError');

const untilAborted = <Value>(pending: Promise<Value>, signal: AbortSignal): Promise<Value> => {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<Value>((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    pending.finally(() => signal.removeEventListener('abort', onAbort)).then(resolve, reject);
  });
};

const assetPath = (version: string, file: string): string => `/api/viz-assets/${encodeURIComponent(version)}/${file}`;

const fetchText = async (path: string): Promise<string> => {
  const response = await runtimeFetch(path);
  if (!response.ok) throw new Error(`Failed to load ${path}: ${response.status}`);
  return response.text();
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
};

const dataUrlOf = (source: string): string => (
  `data:text/javascript;base64,${bytesToBase64(new TextEncoder().encode(source))}`
);

export async function loadVisualizationScriptDataUrl(
  script: { src: string; integrity: string },
  signal: AbortSignal,
): Promise<string | null> {
  const response = await fetchBypassingRuntimeBridge(script.src, {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', integrity: script.integrity, signal,
  });
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (!response.ok || !/^(?:text|application)\/(?:x-)?(?:java|ecma)script\b/i.test(response.headers.get('content-type') ?? '')) return null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (needsVizScriptOrigin(new TextDecoder().decode(bytes))) return null;
  return size ? `data:text/javascript;base64,${bytesToBase64(bytes)}` : null;
}

export async function loadVisualizationShellAssets(version: string, signal?: AbortSignal): Promise<VisualizationShellAssets> {
  const cacheKey = `${getRuntimeKey()}::${version}`;
  let pending = shellCache.get(cacheKey);
  if (!pending) {
    const files = [...SHELL_FILES.values()];
    pending = Promise.all(files.map((file) => fetchText(assetPath(version, file))))
      .then((contents) => {
        const [css = '', runtime = '', tailwind = '', bridge = ''] = contents;
        return { css, runtime, tailwind, bridge };
      });
    shellCache.set(cacheKey, pending);
    pending.catch(() => {
      if (shellCache.get(cacheKey) === pending) shellCache.delete(cacheKey);
    });
  }
  return signal ? untilAborted(pending, signal) : pending;
}

export async function loadVisualizationModuleDataUrls(
  version: string,
  specifiers: readonly string[],
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const urls: Record<string, string> = {};
  if (specifiers.length === 0) return urls;
  const modules = new Map<string, SupportedVizModule>();
  for (const specifier of specifiers) {
    const vizModule = vizModuleOf(specifier);
    if (vizModule === null) throw new Error(`Unsupported visualization module: ${specifier}`);
    modules.set(specifier, vizModule);
  }
  const runtimeKey = getRuntimeKey();
  await Promise.all([...modules].map(async ([specifier, vizModule]) => {
    const cacheKey = `${runtimeKey}::${version}::${specifier}`;
    let pending = moduleCache.get(cacheKey);
    if (!pending) {
      pending = fetchText(assetPath(version, `${VIZ_MODULE_ASSET[vizModule]}.js`)).then(dataUrlOf);
      moduleCache.set(cacheKey, pending);
      pending.catch(() => {
        if (moduleCache.get(cacheKey) === pending) moduleCache.delete(cacheKey);
      });
    }
    urls[specifier] = signal ? await untilAborted(pending, signal) : await pending;
  }));
  return urls;
}
