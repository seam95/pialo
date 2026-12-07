import React from 'react';
import type { ExtractedVisualizationRef } from '@pialo/contracts';
import type { HighlightResult } from 'streamdown';
import type { Theme } from '@/types/theme';
import type { ToolPopupContent } from '../message/types';
import type { MarkdownCodePlugin } from './streamdownCode';

export type FileReferenceSource = 'path' | 'href';

export interface MermaidControls {
  download?: boolean;
  copy?: boolean;
  showPanZoomControls?: boolean;
  toolbarSlot?: HTMLElement | null;
}

export interface MarkdownVisualizationBinding {
  nonce: string;
  sessionId?: string;
  entryId?: string;
  messageId?: string;
  readOnly: boolean;
  isStreaming: boolean;
}

export interface MarkdownPresentation {
  directory: string;
  fileReferences: boolean;
  fileNavigation: boolean;
  settled: boolean;
  loopbackPreview: boolean;
  purpose?: 'copy' | 'image';
  svgFences: boolean;
  settledReply: { sessionId: string; messageId: string } | null;
  visualization: MarkdownVisualizationBinding | null;
  exportVisualizationRefs: readonly ExtractedVisualizationRef[];
  disableLinkSafety?: boolean;
  tableWidthScope?: string;
  theme: Theme;
  mermaidControls: MermaidControls;
  onShowPopup?: (content: ToolPopupContent) => void;
  onExportCode?: (source: string, language: string) => void;
  preparedHighlights?: ReadonlyMap<string, ReadonlyMap<string, HighlightResult>>;
  confirmFile: (source: string, inputKind?: FileReferenceSource) => Promise<string | null>;
  code: MarkdownCodePlugin;
}

export interface MarkdownVisualizationRef {
  refIndex: number;
}

export const MarkdownVisualizationRefContext = React.createContext<MarkdownVisualizationRef | null>(null);

export const MarkdownSvgFailureContext = React.createContext<(() => void) | null>(null);

export const MarkdownPresentationContext = React.createContext<MarkdownPresentation | null>(null);
export function useMarkdownPresentation(): MarkdownPresentation {
  const value = React.useContext(MarkdownPresentationContext);
  if (!value) throw new Error('Markdown components require MarkdownContent');
  return value;
}
