import type { MarkdownPresentation } from './MarkdownPresentationContext';

export const drawsInRenderer = (
  language: string,
  _purpose: MarkdownPresentation['purpose'],
  verifiedVisualization = false,
): boolean => language === 'mermaid' || verifiedVisualization;
