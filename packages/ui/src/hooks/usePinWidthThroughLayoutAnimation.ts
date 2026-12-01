import * as React from 'react';

import {
  cancelWhenLayoutSettled,
  onLayoutAnimationStart,
  onWidthDragStart,
  runWhenLayoutSettled,
} from '@/lib/layoutAnimation';

const LEFT_SIDEBAR = '[data-left-sidebar]';
const WIDTH_PANEL = '[data-context-panel][data-zone-axis="width"]';

const inlineWidth = (element: Element | null): number | null => {
  if (!element) return null;
  const inline = element instanceof HTMLElement ? element.style.width : '';
  const parsed = inline.endsWith('px') ? Number.parseFloat(inline) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : element.getBoundingClientRect().width;
};

export const usePinWidthThroughLayoutAnimation = (): React.RefCallback<HTMLElement> => {
  const nodeRef = React.useRef<HTMLElement | null>(null);
  const pinnedRef = React.useRef(false);
  const observerRef = React.useRef<MutationObserver | null>(null);
  const previousWidthsRef = React.useRef({ left: 0, right: 0 });

  const release = React.useCallback(() => {
    const node = nodeRef.current;
    if (node && pinnedRef.current) {
      node.style.width = '';
      node.style.left = '';
      node.style.right = '';
    }
    pinnedRef.current = false;
    observerRef.current?.disconnect();
    observerRef.current = null;
  }, []);

  const pin = React.useCallback(() => {
    const node = nodeRef.current;
    const container = node?.parentElement;
    const view = node?.ownerDocument.defaultView;
    if (!node || !container || !view) return;
    const leftWidth = inlineWidth(node.ownerDocument.querySelector(LEFT_SIDEBAR));
    const rightWidth = inlineWidth(node.ownerDocument.querySelector(WIDTH_PANEL));
    if (leftWidth === null || rightWidth === null) return;
    const containerWidth = container.clientWidth;
    if (containerWidth <= 0) return;
    const finalWidth = Math.max(0, containerWidth - leftWidth - rightWidth);
    const column = node.querySelector('.chat-message-column');
    const cap = column ? Number.parseFloat(view.getComputedStyle(column).maxWidth) : Number.NaN;
    if (Number.isFinite(cap) && node.getBoundingClientRect().width >= cap && finalWidth >= cap) return;
    if (node.ownerDocument.documentElement.dataset.chatWidth === 'full') return;

    const previous = previousWidthsRef.current;
    const leftMoved = Math.abs(leftWidth - previous.left) > 0.5;
    const rightMoved = Math.abs(rightWidth - previous.right) > 0.5;
    previousWidthsRef.current = { left: leftWidth, right: rightWidth };

    node.style.width = `${finalWidth}px`;
    if (leftMoved && !rightMoved) {
      node.style.left = 'auto';
      node.style.right = '0';
    } else {
      node.style.left = '0';
      node.style.right = 'auto';
    }
    pinnedRef.current = true;
  }, []);

  React.useEffect(() => {
    const stopStart = onLayoutAnimationStart(() => {
      const node = nodeRef.current;
      if (!node) return;
      const scope = node.closest('[data-chat-area]') ?? node.parentElement;
      if (!scope) return;
      previousWidthsRef.current = {
        left: inlineWidth(node.ownerDocument.querySelector(LEFT_SIDEBAR)) ?? 0,
        right: inlineWidth(node.ownerDocument.querySelector(WIDTH_PANEL)) ?? 0,
      };
      pin();
      observerRef.current?.disconnect();
      const observer = new MutationObserver(() => pin());
      observer.observe(scope, { subtree: true, attributes: true, attributeFilter: ['style'] });
      observerRef.current = observer;
      runWhenLayoutSettled(release);
    });
    const stopDrag = onWidthDragStart(release);
    return () => {
      stopStart();
      stopDrag();
      cancelWhenLayoutSettled(release);
      release();
    };
  }, [pin, release]);

  return React.useCallback((node: HTMLElement | null) => {
    nodeRef.current = node;
  }, []);
};
