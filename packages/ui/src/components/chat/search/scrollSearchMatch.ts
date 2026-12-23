import { rangesInElement } from './chatSearchHighlight';

const SCROLLABLE_OVERFLOW = /(auto|scroll)/;
const EDGE_MARGIN_PX = 12;

const canScrollY = (element: HTMLElement): boolean => (
  element.scrollHeight > element.clientHeight && SCROLLABLE_OVERFLOW.test(getComputedStyle(element).overflowY)
);

const canScrollX = (element: HTMLElement): boolean => (
  element.scrollWidth > element.clientWidth && SCROLLABLE_OVERFLOW.test(getComputedStyle(element).overflowX)
);

const scrollAxis = (box: HTMLElement, axis: 'scrollTop' | 'scrollLeft', distance: number): boolean => {
  if (Math.abs(distance) <= 1) return false;
  const before = box[axis];
  box[axis] += distance;
  return Math.abs(box[axis] - before) > 0.5;
};

const middleOf = (rect: DOMRect): number => rect.top + rect.height / 2;

const centerXOf = (rect: DOMRect): number => rect.left + rect.width / 2;

const isCutOffSideways = (box: HTMLElement, rect: DOMRect): boolean => {
  const left = box.getBoundingClientRect().left + box.clientLeft;
  return rect.left < left - 1 || rect.right > left + box.clientWidth + 1;
};

const visibleMiddle = (scrollNode: HTMLElement): number => {
  const bounds = scrollNode.getBoundingClientRect();
  const composer = scrollNode.closest('[data-composer-bound]')?.querySelector('[data-composer-slot="floating"]')?.getBoundingClientRect();
  const top = bounds.top + EDGE_MARGIN_PX;
  const bottom = (composer ? Math.min(bounds.bottom, composer.top) : bounds.bottom) - EDGE_MARGIN_PX;
  return (top + bottom) / 2;
};

export const scrollSearchRangeIntoView = (scrollNode: HTMLElement, range: Range): boolean => {
  let moved = false;
  for (let box = range.startContainer.parentElement; box && box !== scrollNode && scrollNode.contains(box); box = box.parentElement) {
    if (canScrollY(box)) {
      moved = scrollAxis(box, 'scrollTop', middleOf(range.getBoundingClientRect()) - middleOf(box.getBoundingClientRect())) || moved;
    }
    const rect = range.getBoundingClientRect();
    if (canScrollX(box) && isCutOffSideways(box, rect)) {
      moved = scrollAxis(box, 'scrollLeft', centerXOf(rect) - centerXOf(box.getBoundingClientRect())) || moved;
    }
  }
  return scrollAxis(scrollNode, 'scrollTop', middleOf(range.getBoundingClientRect()) - visibleMiddle(scrollNode)) || moved;
};

export const revealSearchMatchInMessage = (scrollNode: HTMLElement, messageId: string, query: string): Range | null => {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return null;
  const selector = `[data-message-id="${CSS.escape(messageId)}"]`;
  for (const element of scrollNode.querySelectorAll<HTMLElement>(selector)) {
    const [first] = rangesInElement(element, terms);
    if (!first) continue;
    scrollSearchRangeIntoView(scrollNode, first);
    return first;
  }
  return null;
};
