import { VIZ_MODULE_SPECIFIER, vizCodeImports, embedVizScripts, prepareVizScripts } from '@pialo/contracts';
import { createTimedAbortController } from '@/lib/timing/withAbortDeadline';
import { loadVisualizationModuleDataUrls, loadVisualizationScriptDataUrl, type VisualizationShellAssets } from '@/lib/pi/visualize-assets';

import { buildStandaloneExportDocument } from './visualizationDocument';
import type { VisualizationThemePayload } from './visualizationTheme';

const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const VIZ_CHART_TAG = /<viz-chart(?=[\s/>])/i;
const CHARTS_SPECIFIER = '@pialo/viz/charts';
const RAW_TEXT_OPEN = /<(?:script|style|textarea)\b/i;
const RAW_TEXT_BLOCK = /<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/iy;
const skipComment = (html: string, open: number): number => {
  const after = open + 4;
  if (html.charAt(after) === '>') return after + 1;
  if (html.charAt(after) === '-' && html.charAt(after + 1) === '>') return after + 2;
  const ends: number[] = [];
  const normal = html.indexOf('-->', after);
  if (normal !== -1) ends.push(normal + 3);
  const bang = html.indexOf('--!>', after);
  if (bang !== -1) ends.push(bang + 4);
  return ends.length === 0 ? html.length : Math.min(...ends);
};

const withoutCommentsOutsideRawText = (html: string): string => {
  let output = '';
  let cursor = 0;
  while (cursor < html.length) {
    const comment = html.indexOf('<!--', cursor);
    const offset = html.slice(cursor).search(RAW_TEXT_OPEN);
    const element = offset === -1 ? -1 : cursor + offset;
    if (comment === -1 && element === -1) {
      output += html.slice(cursor);
      break;
    }
    if (comment !== -1 && (element === -1 || comment < element)) {
      output += html.slice(cursor, comment);
      cursor = skipComment(html, comment);
      continue;
    }
    RAW_TEXT_BLOCK.lastIndex = element;
    const block = RAW_TEXT_BLOCK.exec(html);
    if (block === null) {
      output += html.slice(cursor);
      break;
    }
    const end = element + block[0].length;
    output += html.slice(cursor, end);
    cursor = end;
  }
  return output;
};

export function collectUsedVizSpecifiers(fragment: string): string[] {
  const visible = withoutCommentsOutsideRawText(fragment);
  const specifiers: string[] = [];
  const seen = new Set<string>();
  for (const block of visible.matchAll(SCRIPT_BLOCK)) {
    const attributes = block[1] ?? '';
    if (/\bsrc\s*=/i.test(attributes)) continue;
    for (const { src } of vizCodeImports(block[2] ?? '')) {
      if (seen.has(src) || !VIZ_MODULE_SPECIFIER.test(src)) continue;
      seen.add(src);
      specifiers.push(src);
    }
  }
  if (VIZ_CHART_TAG.test(visible) && !seen.has(CHARTS_SPECIFIER)) specifiers.push(CHARTS_SPECIFIER);
  return specifiers;
}

export interface SelfContainedExportInput {
  html: string;
  title: string;
  theme: VisualizationThemePayload;
  shell: VisualizationShellAssets;
  version: string;
  offlineOnly?: boolean;
  onNetworkRequired?: () => void;
  signal?: AbortSignal | undefined;
}

export async function buildSelfContainedExportDocument(input: SelfContainedExportInput): Promise<string> {
  const plan = prepareVizScripts(input.html, input.offlineOnly ?? true);
  if (!plan.ok) throw new Error(plan.reason);
  const specifiers = collectUsedVizSpecifiers(input.html);
  const modules = await loadVisualizationModuleDataUrls(input.version, specifiers, input.signal);
  const deadline = createTimedAbortController(plan.scripts.length ? 8000 : null, input.signal);
  const dataUrls = await Promise.all(plan.scripts.slice(0, 8).map((script) => (
    loadVisualizationScriptDataUrl(script, deadline.signal).catch(() => null)
  ))).finally(deadline.dispose);
  input.signal?.throwIfAborted();
  const embedded = embedVizScripts(plan, dataUrls);
  if (embedded.origins.length) input.onNetworkRequired?.();
  return buildStandaloneExportDocument({
    html: embedded.html,
    exportScriptOrigins: embedded.origins,
    title: input.title,
    theme: input.theme,
    shell: input.shell,
    modules,
  });
}
