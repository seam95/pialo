import type { MarkdownPresentation } from './MarkdownPresentationContext';

export const drawsInRenderer = (
  language: string,
  _purpose: MarkdownPresentation['purpose'],
): boolean => language === 'mermaid';
