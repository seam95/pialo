import { z } from 'zod';
import type { VisualizationMode, VisualizationResolveResponse } from '@pialo/contracts';

import { runtimeFetch, type RuntimeFetchOptions } from '@/lib/runtime-fetch';

export interface ResolveVisualizationParams {
  sessionId: string;
  directory: string;
  entryId: string;
  refIndex: number;
  path: string;
  signal?: AbortSignal;
}

export interface PreviewVisualizationParams {
  sessionId: string;
  directory: string;
  refIndex: number;
  path: string;
  title?: string | undefined;
  mode?: VisualizationMode | undefined;
  signal?: AbortSignal;
}

const hiddenImageSchema = z.object({
  src: z.string(),
  reason: z.string(),
});

const readySchema = z.object({
  status: z.literal('ready'),
  html: z.string(),
  title: z.string(),
  mode: z.enum(['regular', 'wide']),
  sourcePath: z.string(),
  snapshotId: z.string(),
  offlineOnly: z.boolean(),
  vizAssetsVersion: z.string(),
  hiddenImages: z.array(hiddenImageSchema).optional(),
});

const noticeSchema = z.object({
  status: z.enum(['missing', 'invalid', 'disabled']),
  reason: z.string(),
});

const responseSchema = z.discriminatedUnion('status', [readySchema, noticeSchema]);
const errorSchema = z.object({ error: z.string().optional() });

const errorFor = async (response: Response): Promise<Error> => {
  const body: unknown = await response.json().catch(() => null);
  const parsed = errorSchema.safeParse(body);
  const message = parsed.success ? parsed.data.error : undefined;
  return new Error(message ?? `Failed to resolve the visualization: ${response.status}`);
};

interface VisualizationRequest {
  directory: string;
  refIndex: number;
  path: string;
  entryId?: string;
  title?: string;
  mode?: VisualizationMode;
}

const postVisualization = async (
  sessionId: string,
  endpoint: 'resolve' | 'preview',
  body: VisualizationRequest,
  signal: AbortSignal | undefined,
): Promise<VisualizationResolveResponse> => {
  const init: RuntimeFetchOptions = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
  if (signal) init.signal = signal;
  const response = await runtimeFetch(
    `/api/pialo/sessions/${encodeURIComponent(sessionId)}/visualizations/${endpoint}`,
    init,
  );
  if (!response.ok) throw await errorFor(response);
  const parsed = responseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error('The visualization answer had an unexpected shape');
  return parsed.data;
};

export async function resolveVisualization({
  sessionId,
  directory,
  entryId,
  refIndex,
  path,
  signal,
}: ResolveVisualizationParams): Promise<VisualizationResolveResponse> {
  return postVisualization(sessionId, 'resolve', { directory, entryId, refIndex, path }, signal);
}

export async function previewVisualization({
  sessionId,
  directory,
  refIndex,
  path,
  title,
  mode,
  signal,
}: PreviewVisualizationParams): Promise<VisualizationResolveResponse> {
  const body: VisualizationRequest = { directory, refIndex, path };
  if (title !== undefined && title.length > 0) body.title = title;
  if (mode !== undefined) body.mode = mode;
  return postVisualization(sessionId, 'preview', body, signal);
}
