import * as React from 'react';
import type { HighlightToken } from 'streamdown';

import { codeLineHtml } from '@/components/chat/markdown/codeBlockHtml';

export const useSettledCodeLines = (
  codeRef: React.RefObject<HTMLElement | null>,
  lines: HighlightToken[][],
  enabled: boolean,
): void => {
  const previous = React.useRef<HighlightToken[][] | null>(null);
  const previousHtmlRef = React.useRef<string[]>([]);

  React.useLayoutEffect(() => {
    if (!enabled) {
      previous.current = null;
      previousHtmlRef.current = [];
      return;
    }
    const element = codeRef.current;
    const last = previous.current;
    previous.current = lines;
    if (!element || !last) {
      previousHtmlRef.current = lines.map((line) => codeLineHtml(line));
      return;
    }

    const lastHtml = previousHtmlRef.current;
    for (let index = 0; index < lines.length; index += 1) {
      if (last[index] === lines[index]) continue;
      const html = codeLineHtml(lines[index]);
      const existing = element.children[index];
      if (existing) {
        if (lastHtml[index] !== html) {
          existing.outerHTML = html;
        }
      } else {
        element.insertAdjacentHTML('beforeend', html);
      }
      lastHtml[index] = html;
    }
    while (element.children.length > lines.length) {
      element.lastElementChild?.remove();
    }
    lastHtml.length = lines.length;
  }, [codeRef, enabled, lines]);
};
