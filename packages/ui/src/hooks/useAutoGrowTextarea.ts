import React from 'react';

import { scheduleNextFrame } from '@/lib/timing/nextFrame';

interface AutoGrowTextareaOptions {
  minHeight: number;
  maxHeight: number;
}

export const useAutoGrowTextarea = (
  ref: React.RefObject<HTMLTextAreaElement | null>,
  value: string,
  { minHeight, maxHeight }: AutoGrowTextareaOptions,
) => {
  const resize = React.useCallback(() => {
    const textarea = ref.current;
    if (!textarea) return;
    const hadFocus = document.activeElement === textarea;

    textarea.style.height = `${minHeight}px`;
    const contentHeight = textarea.scrollHeight;
    const newHeight = Math.min(Math.max(contentHeight, minHeight), maxHeight);
    textarea.style.height = `${newHeight}px`;
    textarea.style.overflowY = contentHeight > maxHeight ? 'auto' : 'hidden';

    if (contentHeight > maxHeight && !hadFocus) {
      textarea.scrollTop = textarea.scrollHeight;
    }
  }, [maxHeight, minHeight, ref]);

  React.useLayoutEffect(() => {
    resize();
    return scheduleNextFrame(resize);
  }, [resize, value]);

  React.useLayoutEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    let lastWidth = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === lastWidth) return;
      lastWidth = textarea.clientWidth;
      resize();
    });
    observer.observe(textarea);
    return () => {
      observer.disconnect();
    };
  }, [ref, resize]);
};
