import * as React from 'react';
import type { HighlightToken } from 'streamdown';

import { codeLineHtml } from '@/components/chat/markdown/codeBlockHtml';

export const useSettledCodeLines = (
  codeRef: React.RefObject<HTMLElement | null>,
  lines: HighlightToken[][],
  enabled: boolean,
): void => {
  const previous = React.useRef<HighlightToken[][] | null>(null);

  React.useLayoutEffect(() => {
    if (!enabled) {
      previous.current = null;
      return;
    }
    const element = codeRef.current;
    const last = previous.current;
    previous.current = lines;
    if (!element || !last) return;

    for (let index = 0; index < lines.length; index += 1) {
      if (last[index] === lines[index]) continue;
      const html = codeLineHtml(lines[index]);
      const existing = element.children[index];
      if (existing) existing.outerHTML = html;
      else element.insertAdjacentHTML('beforeend', html);
    }
    while (element.children.length > lines.length) {
      element.lastElementChild?.remove();
    }
  }, [codeRef, enabled, lines]);
};
