import { VISUALIZATION_FENCE_LANGUAGE, type ExtractedVisualizationRef } from '@pialo/contracts';
import type { Code, Root } from 'mdast';

export interface RemarkVisualizationRefsOptions {
  refs: readonly ExtractedVisualizationRef[];
  nonce: string;
}

let nonceSequence = 0;

export function createVisualizationNonce(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  nonceSequence = (nonceSequence + 1) >>> 0;
  return `${random}${nonceSequence.toString(16).padStart(4, '0')}`;
}

export const visualizationRefAttribute = 'data-pialo-viz';

const fenceBody = (ref: ExtractedVisualizationRef): string => {
  const open = ref.raw.indexOf('\n');
  if (open === -1) return '';
  return ref.raw.slice(open + 1)
    .replace(/\n[ \t]*(?:`{3,}|~{3,})[ \t]*$/, '')
    .replace(/\n$/, '');
};

const hasLiteralModifier = (meta: string | null | undefined): boolean => (
  (meta ?? '').toLowerCase().split(/\s+/).includes('literal')
);

const isVisualizationCode = (node: Root['children'][number]): node is Code => (
  node.type === 'code'
  && (node.lang ?? '').toLowerCase() === VISUALIZATION_FENCE_LANGUAGE
  && !hasLiteralModifier(node.meta)
);

const matchesBody = (node: Code, ref: ExtractedVisualizationRef): boolean => (
  node.value.trim() === fenceBody(ref).trim()
);

const markNode = (node: Code, nonce: string, refIndex: number): void => {
  node.lang = VISUALIZATION_FENCE_LANGUAGE;
  const data = node.data ?? (node.data = {});
  const properties: Record<string, unknown> = data.hProperties ?? (data.hProperties = {});
  properties[visualizationRefAttribute] = `${nonce}:${refIndex}`;
};

export function remarkVisualizationRefs({ refs, nonce }: RemarkVisualizationRefsOptions) {
  return (tree: Root): void => {
    if (refs.length === 0) return;
    const consumed = new Set<number>();
    for (const node of tree.children) {
      if (!isVisualizationCode(node)) continue;
      const start = node.position?.start.offset;
      const byOffset = start === undefined
        ? undefined
        : refs.find((ref) => ref.startOffset === start && matchesBody(node, ref));
      const ref = byOffset ?? refs.find((candidate) => (
        !consumed.has(candidate.refIndex) && matchesBody(node, candidate)
      ));
      if (!ref) continue;
      consumed.add(ref.refIndex);
      markNode(node, nonce, ref.refIndex);
    }
  };
}
