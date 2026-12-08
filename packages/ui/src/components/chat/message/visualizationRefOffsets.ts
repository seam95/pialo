import { VISUALIZATION_FENCE_LANGUAGE, extractVisualizationRefs } from '@pialo/contracts';
import type { Part } from '@/lib/pi/model';

const visualizationMention = new RegExp(VISUALIZATION_FENCE_LANGUAGE, 'i');

export const mentionsVisualization = (text: string): boolean => visualizationMention.test(text);

export function visualizationRefOffsets(parts: readonly Part[]): Map<string, number> {
  const offsets = new Map<string, number>();
  if (!parts.some((part) => part.type === 'text' && mentionsVisualization(part.text))) return offsets;
  let count = 0;
  for (const part of parts) {
    if (part.type !== 'text') continue;
    offsets.set(part.id, count);
    count += extractVisualizationRefs(part.text).length;
  }
  return offsets;
}

export function visualizationRefsBefore(part: Part, textStart: number): number {
  if (part.type !== 'text' || textStart <= 0) return 0;
  const prefix = part.text.slice(0, textStart);
  return mentionsVisualization(prefix) ? extractVisualizationRefs(prefix).length : 0;
}
