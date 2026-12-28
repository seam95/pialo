import { prepareVizScripts } from '@pialo/contracts';
import { sandboxStorageMarkup } from '@/lib/sandboxStorage';

import { buildVisualizationBootstrapScript } from './visualizationBridge';
import { LAYER_ORDER } from './visualizationMessages';
import { buildVisualizationCsp } from './visualizationCsp';
import type { VisualizationThemePayload } from './visualizationTheme';
import type { VisualizationShellAssets } from '@/lib/pi/visualize-assets';

export interface VisualizationDocumentInput {
  html: string;
  title: string;
  nonce: string;
  offlineOnly: boolean;
  theme: VisualizationThemePayload;
  shell: VisualizationShellAssets;
  modules?: Record<string, string> | undefined;
}

export interface StandaloneVisualizationDocumentInput {
  exportScriptOrigins?: readonly string[] | undefined;
  html: string;
  title: string;
  theme: VisualizationThemePayload;
  shell: VisualizationShellAssets;
  modules?: Record<string, string> | undefined;
}

const CSS_VARIABLE_NAME = /^--[a-z0-9-]+$/;
const SANITIZED_VALUE = /[;{}<>]/g;

const TAILWIND_THEME_COLORS = new Map<string, string>([
  ['background', '--background'],
  ['foreground', '--foreground'],
  ['muted', '--muted'],
  ['muted-foreground', '--muted-foreground'],
  ['card', '--card'],
  ['card-foreground', '--card-foreground'],
  ['border', '--border'],
  ['primary', '--primary'],
  ['primary-foreground', '--primary-foreground'],
  ['destructive', '--destructive'],
  ['warning', '--warning'],
  ['success', '--success'],
  ['info', '--info'],
  ['code-background', '--code-background'],
  ['code-foreground', '--code-foreground'],
  ['chart-1', '--chart-1'],
  ['chart-2', '--chart-2'],
  ['chart-3', '--chart-3'],
  ['chart-4', '--chart-4'],
  ['chart-5', '--chart-5'],
  ['chart-6', '--chart-6'],
  ['viz-series-1', '--viz-series-1'],
  ['viz-series-2', '--viz-series-2'],
  ['viz-series-3', '--viz-series-3'],
  ['viz-series-4', '--viz-series-4'],
  ['viz-series-5', '--viz-series-5'],
  ['viz-series-6', '--viz-series-6'],
]);

const HTML_ENTITIES = new Map<string, string>([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
]);

const escapeAttribute = (value: string): string => value.replace(/[&<>"]/g, (character) => HTML_ENTITIES.get(character) ?? character);

const escapeScriptText = (value: string): string => value.replace(/</g, '\\u003c');

const escapeInlineScript = (source: string): string => source.replace(/<\/script/gi, '<\\/script');

const themeCss = ({ appearance, variables }: VisualizationThemePayload): string => {
  const declarations = Object.entries(variables)
    .filter(([name]) => CSS_VARIABLE_NAME.test(name))
    .map(([name, value]) => `${name}:${value.replace(SANITIZED_VALUE, '')};`)
    .join('');
  return `${LAYER_ORDER}@layer pialo{:root{color-scheme:${appearance};${declarations}}}`;
};

const TAILWIND_CSS = `@import "tailwindcss";@theme inline{${[...TAILWIND_THEME_COLORS]
  .map(([name, variable]) => `--color-${name}:var(${variable});`)
  .join('')}}`;

const headMeta = (): string => [
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<meta name="referrer" content="no-referrer">',
  '<meta http-equiv="x-dns-prefetch-control" content="off">',
].join('');

const importmap = (modules: Record<string, string> | undefined): string => (
  `<script type="importmap">${escapeScriptText(JSON.stringify({ imports: modules ?? {} }))}</script>`
);

const CHARTS_SPECIFIER = '@pialo/viz/charts';

const chartsImport = (modules: Record<string, string> | undefined): string => (
  modules !== undefined && Object.hasOwn(modules, CHARTS_SPECIFIER)
    ? `<script type="module" data-pialo-charts>import "${CHARTS_SPECIFIER}";</script>`
    : ''
);

export function buildVisualizationDocument(input: VisualizationDocumentInput): string {
  const prepared = prepareVizScripts(input.html, input.offlineOnly);
  const head = [
    headMeta(),
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(buildVisualizationCsp({ offlineOnly: input.offlineOnly }))}">`,
    `<title>${escapeAttribute(input.title)}</title>`,
    importmap(input.modules),
    `<style id="pialo-viz-theme">${themeCss(input.theme)}</style>`,
    `<style id="pialo-viz-shell">${input.shell.css}</style>`,
    `<style type="text/tailwindcss">${TAILWIND_CSS}</style>`,
    sandboxStorageMarkup(),
    `<script data-pialo-bootstrap>${escapeInlineScript(buildVisualizationBootstrapScript({ nonce: input.nonce }))}</script>`,
    `<script data-pialo-tailwind>${escapeInlineScript(input.shell.tailwind)}</script>`,
    `<script type="module" data-pialo-runtime>${escapeInlineScript(input.shell.runtime)}</script>`,
    chartsImport(input.modules),
  ].join('');
  return `<!doctype html><html><head>${head}</head><body>${prepared.ok ? prepared.html : ''}</body></html>`;
}

export function buildStandaloneExportDocument(input: StandaloneVisualizationDocumentInput): string {
  const head = [
    headMeta(),
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(buildVisualizationCsp({ offlineOnly: true, exportScriptOrigins: input.exportScriptOrigins }))}">`,
    `<title>${escapeAttribute(input.title)}</title>`,
    importmap(input.modules),
    `<style id="pialo-viz-theme">${themeCss(input.theme)}</style>`,
    `<style id="pialo-viz-shell">${input.shell.css}</style>`,
    `<style type="text/tailwindcss">${TAILWIND_CSS}</style>`,
    `<script data-pialo-tailwind>${escapeInlineScript(input.shell.tailwind)}</script>`,
    `<script data-pialo-bridge="standalone-host-bridge">${escapeInlineScript(input.shell.bridge)}</script>`,
    `<script type="module" data-pialo-runtime>${escapeInlineScript(input.shell.runtime)}</script>`,
    chartsImport(input.modules),
  ].join('');
  return `<!doctype html><html><head>${head}</head><body>${input.html}</body></html>`;
}
