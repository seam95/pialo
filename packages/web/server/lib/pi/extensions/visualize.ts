import type { TurnEndEvent } from '@earendil-works/pi-coding-agent';

import { isRecord, isString } from '../../shared/object-guards.js';
import type { VisualizeNetworkPolicy } from '../../security/visualize-policy.js';
import type { VisualizationCaptureInput, VisualizationStore } from '../../visualize/store.js';

export const VISUALIZE_EXTENSION_NAME = 'pialo-visualize';

export const VISUALIZE_SECTION = 'pialo-visualize';

export const VISUALIZE_SKILL_NAME = 'visualize';

export interface VisualizeStartEvent {
  systemPromptOptions: {
    sections: Record<string, string>;
    skills?: Array<{ name: string }> | undefined;
  };
}

export interface VisualizeExtensionApi {
  on(event: 'before_agent_start', handler: (event: VisualizeStartEvent) => Promise<void>): void;
  on(event: 'turn_end', handler: (event: TurnEndEvent) => Promise<void>): void;
}

export interface VisualizeExtensionDependencies {
  sessionId: string;
  directory: string;
  skillDir: string;
  store: Pick<VisualizationStore, 'ensureSessionWorkDir' | 'captureTurnSnapshots'>;
  isEnabled: () => boolean;
  networkPolicy: () => VisualizeNetworkPolicy;
  log?: { warn: (message: string, error?: Error) => void } | undefined;
}

const contentBlocksOf = (message: TurnEndEvent['message']): VisualizationCaptureInput['messages'][number]['content'] => {
  if (!('content' in message) || !Array.isArray(message.content)) return [];
  return message.content.flatMap((part) => (
    isRecord(part) && part.type === 'text' && isString(part.text) ? [{ type: 'text' as const, text: part.text }] : []
  ));
};

export const visualizeGuidance = (input: {
  sessionVizDir: string;
  skillDir: string;
  offlineOnly: boolean;
}): string => [
  'When a picture answers the question better than prose (a chart, a diagram, a dashboard, a UI prototype, a simulation), build a local HTML fragment and point at it from the reply.',
  `1. Write one fragment per view into ${input.sessionVizDir}, for example \`${input.sessionVizDir}/latency.html\`. Use the normal file tools, and on a later turn edit that file instead of writing it again. The directory is flat and stays the same for the whole session.`,
  '2. Send body markup only: no `<!doctype>`, `<html>`, `<head>` or `<body>`. Inline the styles and scripts the view needs. Plain HTML, inline SVG, `<canvas>` and Tailwind utility classes all work.',
  `3. Use the theme instead of fixed colors: \`var(--viz-series-1)\` through \`var(--viz-series-6)\` for series, and \`currentColor\` for text, so light and dark mode both read well. The shell runtime adds tooltips (\`[data-tooltip]\`), tabs (\`.nav[role="tablist"]\` with \`[role="tab"]\` buttons), variant carousels (\`.viz-carousel\` with \`[data-variant]\` children) and Lucide icons (\`[data-lucide]\`).`,
  `4. The frame is offline by contract: ${input.offlineOnly ? 'offline mode is on, so it loads nothing from the internet — keep every asset inside the fragment or a bundled module.' : 'network requests, sockets and form posts are blocked, so keep the data inside the fragment.'} Reference local images by absolute path; the host inlines them.`,
  `5. Validate the file before replying: \`node ${input.skillDir}/scripts/check-viz.mjs --check ${input.sessionVizDir}/<file>.html\`. Fix every error it reports and run it again until it passes.`,
  '6. Reference the file as the last block of the reply, at the top level (never inside a list, a quote or another code block):',
  '```pialo-visualize',
  '{"path":"/absolute/path/to/latency.html","title":"Short title","mode":"wide"}',
  '```',
  '`path` is absolute. `title` is optional. `mode` is `"regular"` (the default) or `"wide"` for timelines, dashboards and side-by-side comparisons.',
  'The file is snapshotted when the turn ends, so an earlier reply keeps the version it referenced. Write a new file when an existing view should change meaning.',
].join('\n');

export const createVisualizeExtension = (dependencies: VisualizeExtensionDependencies) => (
  pi: VisualizeExtensionApi,
): void => {
  const log = dependencies.log ?? {
    warn: (message: string, error?: Error) => console.warn(`[pi-visualize] ${message}`, error ?? ''),
  };

  pi.on('before_agent_start', async (event): Promise<void> => {
    const options = event.systemPromptOptions;
    if (!dependencies.isEnabled()) {
      delete options.sections[VISUALIZE_SECTION];
      options.skills = (options.skills ?? []).filter((skill) => skill.name !== VISUALIZE_SKILL_NAME);
      return;
    }
    try {
      const sessionVizDir = await dependencies.store.ensureSessionWorkDir(dependencies.sessionId);
      options.sections[VISUALIZE_SECTION] = visualizeGuidance({
        sessionVizDir,
        skillDir: dependencies.skillDir,
        offlineOnly: dependencies.networkPolicy().offlineOnly,
      });
    } catch (error) {
      log.warn(`could not prepare the visualization directory for ${dependencies.sessionId}`, error instanceof Error ? error : undefined);
    }
  });

  pi.on('turn_end', async (event): Promise<void> => {
    if (!dependencies.isEnabled()) return;
    try {
      await dependencies.store.captureTurnSnapshots({
        sessionId: dependencies.sessionId,
        directory: dependencies.directory,
        messages: [{ entryId: event.messageEntryId, content: contentBlocksOf(event.message) }],
      });
    } catch (error) {
      log.warn(`could not capture the visualizations of ${dependencies.sessionId}`, error instanceof Error ? error : undefined);
    }
  });
};
