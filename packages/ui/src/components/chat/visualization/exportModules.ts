import { loadVisualizationModuleDataUrls, type VisualizationShellAssets } from '@/lib/pi/visualize-assets';

import { buildStandaloneExportDocument } from './visualizationDocument';
import type { VisualizationThemePayload } from './visualizationTheme';

export type VizSpecifier = string;

const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const MODULE_ATTRIBUTE = /\btype\s*=\s*["']?module\b/i;
const VIZ_STATIC_IMPORT = /\b(?:import|export)\s+(?:[^"'`]*?\bfrom\s*)?["'](@pialo\/viz\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)["']/g;
const VIZ_DYNAMIC_IMPORT = /\bimport\s*\(\s*["'](@pialo\/viz\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)["']\s*\)/g;

const stripComments = (code: string): string => code
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, '$1');

export function collectUsedVizSpecifiers(fragment: string): VizSpecifier[] {
  const specifiers: VizSpecifier[] = [];
  const seen = new Set<string>();
  for (const block of fragment.matchAll(SCRIPT_BLOCK)) {
    const attributes = block[1] ?? '';
    if (!MODULE_ATTRIBUTE.test(attributes) || /\bsrc\s*=/i.test(attributes)) continue;
    const code = stripComments(block[2] ?? '');
    for (const pattern of [VIZ_STATIC_IMPORT, VIZ_DYNAMIC_IMPORT]) {
      for (const match of code.matchAll(pattern)) {
        const specifier = match[1];
        if (specifier === undefined || seen.has(specifier)) continue;
        seen.add(specifier);
        specifiers.push(specifier);
      }
    }
  }
  return specifiers;
}

export interface SelfContainedExportInput {
  html: string;
  title: string;
  theme: VisualizationThemePayload;
  shell: VisualizationShellAssets;
  version: string;
  signal?: AbortSignal | undefined;
}

export async function buildSelfContainedExportDocument(input: SelfContainedExportInput): Promise<string> {
  const specifiers = collectUsedVizSpecifiers(input.html);
  const modules = await loadVisualizationModuleDataUrls(input.version, specifiers, input.signal);
  return buildStandaloneExportDocument({
    html: input.html,
    title: input.title,
    theme: input.theme,
    shell: input.shell,
    modules,
  });
}
