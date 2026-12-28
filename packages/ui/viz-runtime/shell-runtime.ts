import { computePosition, flip, offset, shift } from '@floating-ui/dom';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  ExternalLink,
  Info,
  Minus,
  Plus,
  Search,
  X,
  createElement as createLucideElement,
  type IconNode,
} from 'lucide';

const LUCIDE_ICONS: ReadonlyMap<string, IconNode> = new Map([
  ['check', Check],
  ['chevron-down', ChevronDown],
  ['chevron-left', ChevronLeft],
  ['chevron-right', ChevronRight],
  ['circle-alert', CircleAlert],
  ['copy', Copy],
  ['external-link', ExternalLink],
  ['info', Info],
  ['minus', Minus],
  ['plus', Plus],
  ['search', Search],
  ['x', X],
]);

const CAROUSEL_READY = 'data-viz-carousel-ready';
const TOOLTIP_CLASS = 'viz-tooltip';
const TOOLTIP_OFFSET = 6;
const VIEWPORT_PADDING = 8;

interface ShellListeners {
  onDocument<K extends keyof DocumentEventMap>(type: K, handler: (event: DocumentEventMap[K]) => void, capture?: boolean): void;
  onWindow<K extends keyof WindowEventMap>(type: K, handler: (event: WindowEventMap[K]) => void, capture?: boolean): void;
}

const elementOf = (win: Window & typeof globalThis, target: EventTarget | null): Element | null => {
  if (target === null) return null;
  if (!(target instanceof win.Element)) return null;
  return target;
};

const iconOf = (name: string): SVGElement | null => {
  const node = LUCIDE_ICONS.get(name);
  if (!node) return null;
  const icon = createLucideElement(node, { class: 'viz-icon', 'aria-hidden': 'true' });
  icon.setAttribute('data-lucide', name);
  return icon;
};

const replaceIconPlaceholders = (win: Window & typeof globalThis, scope: ParentNode): void => {
  const self = scope instanceof win.Element && scope.hasAttribute('data-lucide') ? [scope] : [];
  for (const placeholder of [...self, ...scope.querySelectorAll('[data-lucide]')]) {
    if (placeholder instanceof win.SVGElement) continue;
    const icon = iconOf(placeholder.getAttribute('data-lucide') ?? '');
    if (icon) placeholder.replaceWith(icon);
  }
};

const keepPopoverInsideViewport = (win: Window & typeof globalThis, target: Element): void => {
  let candidate: Element | null = target;
  while (candidate !== null && candidate !== candidate.ownerDocument.body) {
    const style = win.getComputedStyle(candidate);
    if (style.position === 'absolute' || style.position === 'fixed') {
      const box = candidate.getBoundingClientRect();
      const width = candidate.ownerDocument.documentElement.clientWidth;
      let shiftX = 0;
      if (box.width > 0 && box.width <= width) {
        if (box.right > width) shiftX = width - box.right - VIEWPORT_PADDING;
        if (box.left + shiftX < VIEWPORT_PADDING) shiftX = VIEWPORT_PADDING - box.left;
      }
      const shiftY = box.top < 0 ? -box.top : 0;
      if (candidate instanceof win.HTMLElement && (shiftX !== 0 || shiftY !== 0)) {
        candidate.style.translate = `${shiftX}px ${shiftY}px`;
      }
      return;
    }
    candidate = candidate.parentElement;
  }
};

const upgradeCarousel = (win: Window & typeof globalThis, carousel: Element): void => {
  if (carousel.hasAttribute(CAROUSEL_READY)) return;
  const doc = carousel.ownerDocument;
  const variants = [...carousel.children].filter((child) => child.hasAttribute('data-variant'));
  if (variants.length === 0) return;
  carousel.setAttribute(CAROUSEL_READY, '');

  const toolbar = doc.createElement('div');
  toolbar.className = 'viz-carousel-nav';
  toolbar.setAttribute('role', 'group');

  const previous = doc.createElement('button');
  previous.type = 'button';
  previous.className = 'viz-carousel-step';
  previous.setAttribute('data-viz-carousel-previous', '');
  previous.setAttribute('aria-label', 'Previous variant');
  const rtl = win.getComputedStyle(carousel).direction === 'rtl';
  const previousIcon = iconOf(rtl ? 'chevron-right' : 'chevron-left');
  if (previousIcon) previous.append(previousIcon);

  const select = doc.createElement('select');
  select.className = 'viz-carousel-select';
  select.setAttribute('aria-label', 'Variant');
  for (const [index, variant] of variants.entries()) {
    const option = doc.createElement('option');
    option.value = String(index);
    option.textContent = variant.getAttribute('data-variant') || `Variant ${index + 1}`;
    select.append(option);
  }

  const next = doc.createElement('button');
  next.type = 'button';
  next.className = 'viz-carousel-step';
  next.setAttribute('data-viz-carousel-next', '');
  next.setAttribute('aria-label', 'Next variant');
  const nextIcon = iconOf(rtl ? 'chevron-left' : 'chevron-right');
  if (nextIcon) next.append(nextIcon);

  toolbar.append(previous, select, next);
  carousel.prepend(toolbar);

  let active = 0;
  const show = (index: number): void => {
    active = Math.min(Math.max(index, 0), variants.length - 1);
    for (const [position, variant] of variants.entries()) variant.toggleAttribute('hidden', position !== active);
    select.value = String(active);
    previous.disabled = active === 0;
    next.disabled = active === variants.length - 1;
  };
  previous.addEventListener('click', () => show(active - 1));
  next.addEventListener('click', () => show(active + 1));
  select.addEventListener('change', () => show(Number.parseInt(select.value, 10)));
  show(0);
};

const upgradeCarousels = (win: Window & typeof globalThis, scope: ParentNode): void => {
  if (scope instanceof win.Element && scope.classList.contains('viz-carousel')) upgradeCarousel(win, scope);
  for (const carousel of scope.querySelectorAll('.viz-carousel')) upgradeCarousel(win, carousel);
};

const upgradeTable = (win: Window & typeof globalThis, table: Element): void => {
  if (table.closest('.tr-table') !== null) return;
  const wrapper = table.ownerDocument.createElement('div');
  wrapper.className = 'tr-table';
  table.before(wrapper);
  wrapper.append(table);
};

const upgradeTables = (win: Window & typeof globalThis, scope: ParentNode): void => {
  if (scope instanceof win.Element && scope.localName === 'table') upgradeTable(win, scope);
  for (const table of scope.querySelectorAll('table')) upgradeTable(win, table);
};

const isDisabledTab = (tab: Element): boolean => tab.matches(':disabled, [disabled], [aria-disabled="true"]');

const activateTab = (win: Window & typeof globalThis, tab: Element, focus: boolean): void => {
  if (isDisabledTab(tab)) return;
  const list = tab.closest('[role="tablist"]');
  if (!list) return;
  const doc = tab.ownerDocument;
  for (const item of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const selected = item === tab;
    item.setAttribute('aria-selected', selected ? 'true' : 'false');
    item.setAttribute('tabindex', selected ? '0' : '-1');
    item.toggleAttribute('data-active', selected);
    const controls = item.getAttribute('aria-controls');
    const panel = controls === null ? null : doc.getElementById(controls);
    if (panel) panel.toggleAttribute('hidden', !selected);
  }
  if (focus && tab instanceof win.HTMLElement) tab.focus();
};

const mountTabs = (win: Window & typeof globalThis, listeners: ShellListeners): void => {
  listeners.onDocument('click', (event) => {
    const target = elementOf(win, event.target);
    if (!target) return;
    const tab = target.closest('[role="tab"]');
    if (!tab) return;
    event.preventDefault();
    activateTab(win, tab, false);
  });

  listeners.onDocument('keydown', (event) => {
    if (event.defaultPrevented || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const target = elementOf(win, event.target);
    const tab = target?.closest('[role="tab"]');
    if (!tab) return;
    const list = tab.closest('[role="tablist"]');
    if (!list) return;
    const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
    const index = tabs.findIndex((item) => item === tab);
    if (index < 0) return;
    const explicitDirection = list.closest('[dir]')?.getAttribute('dir') ?? win.document.documentElement.getAttribute('dir');
    const rtl = win.getComputedStyle(list).direction === 'rtl' || (explicitDirection ?? 'ltr').toLowerCase() === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const step = event.key === forward || event.key === 'Home' ? 1 : -1;
    let next = index + step;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    while (tabs[next] && isDisabledTab(tabs[next])) next += step;
    event.preventDefault();
    activateTab(win, tabs[next] ?? tab, true);
  });
};

const mountTooltips = (win: Window & typeof globalThis, listeners: ShellListeners): (() => void) => {
  const doc = win.document;
  let active: { trigger: Element; tooltip: HTMLElement } | null = null;

  const hide = (): void => {
    active?.tooltip.remove();
    active = null;
  };

  const show = (trigger: Element): void => {
    if (active?.trigger === trigger) return;
    hide();
    const text = trigger.getAttribute('data-tooltip') ?? '';
    if (text === '') return;
    const tooltip = doc.createElement('div');
    tooltip.className = TOOLTIP_CLASS;
    tooltip.setAttribute('role', 'tooltip');
    tooltip.textContent = text;
    doc.body.append(tooltip);
    active = { trigger, tooltip };
    computePosition(trigger, tooltip, {
      placement: 'top',
      strategy: 'fixed',
      middleware: [offset(TOOLTIP_OFFSET), flip({ padding: VIEWPORT_PADDING }), shift({ padding: VIEWPORT_PADDING })],
    })
      .then(({ x, y }) => {
        tooltip.style.left = `${Math.round(x)}px`;
        tooltip.style.top = `${Math.round(y)}px`;
        keepPopoverInsideViewport(win, tooltip);
      })
      .catch(() => undefined);
  };

  const triggerOf = (target: EventTarget | null): Element | null => elementOf(win, target)?.closest('[data-tooltip]') ?? null;

  listeners.onDocument('mouseover', (event) => {
    const trigger = triggerOf(event.target);
    if (!trigger) return;
    show(trigger);
  });
  listeners.onDocument('mouseout', (event) => {
    const trigger = active?.trigger;
    if (!trigger) return;
    const related = elementOf(win, event.relatedTarget);
    if (related && trigger.contains(related)) return;
    hide();
  });
  listeners.onDocument('focusin', (event) => {
    const trigger = triggerOf(event.target);
    if (!trigger) return;
    show(trigger);
  });
  listeners.onDocument('focusout', () => hide());
  listeners.onDocument('keydown', (event) => {
    if (event.key === 'Escape' && active) hide();
  });
  listeners.onWindow('scroll', () => hide(), true);

  return hide;
};

export function mountVisualizationShell(doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => undefined;
  const cleanups: Array<() => void> = [];
  const listeners: ShellListeners = {
    onDocument: <K extends keyof DocumentEventMap>(type: K, handler: (event: DocumentEventMap[K]) => void, capture = false) => {
      doc.addEventListener(type, handler, capture);
      cleanups.push(() => doc.removeEventListener(type, handler, capture));
    },
    onWindow: <K extends keyof WindowEventMap>(type: K, handler: (event: WindowEventMap[K]) => void, capture = false) => {
      win.addEventListener(type, handler, capture);
      cleanups.push(() => win.removeEventListener(type, handler, capture));
    },
  };

  replaceIconPlaceholders(win, doc);
  upgradeCarousels(win, doc);
  upgradeTables(win, doc);
  mountTabs(win, listeners);
  const hideTooltip = mountTooltips(win, listeners);

  const observer = new win.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof win.Element)) continue;
        replaceIconPlaceholders(win, node);
        upgradeCarousels(win, node);
        upgradeTables(win, node);
      }
    }
  });
  if (doc.documentElement) observer.observe(doc.documentElement, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
    hideTooltip();
    for (const cleanup of cleanups) cleanup();
  };
}

if (Object.hasOwn(globalThis, 'document')) mountVisualizationShell(globalThis.document);
