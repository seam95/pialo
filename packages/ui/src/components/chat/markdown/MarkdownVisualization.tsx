import React from 'react';
import { parseVisualizationRefBlock } from '@pialo/contracts';

import { useMarkdownPresentation } from './MarkdownPresentationContext';
import { VisualizationFrame } from '../visualization/VisualizationFrame';
import { MarkdownVisualizationRefContext } from './MarkdownPresentationContext';

export interface MarkdownVisualizationProps {
  code: string;
  meta?: string | undefined;
  isIncomplete: boolean;
}

export function MarkdownVisualization({ code, isIncomplete }: MarkdownVisualizationProps) {
  const presentation = useMarkdownPresentation();
  const binding = React.useContext(MarkdownVisualizationRefContext);
  const ref = React.useMemo(() => parseVisualizationRefBlock(code), [code]);
  const visualization = presentation.visualization;
  if (!ref || !binding || !visualization?.sessionId || !visualization.messageId) return null;
  return (
    <VisualizationFrame
      sessionId={visualization.sessionId}
      directory={presentation.directory}
      messageId={visualization.messageId}
      entryId={visualization.entryId}
      refIndex={binding.refIndex}
      path={ref.path}
      requestedTitle={ref.title}
      requestedMode={ref.mode}
      isIncomplete={isIncomplete}
      isStreaming={visualization.isStreaming}
      readOnly={visualization.readOnly}
    />
  );
}
