import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';

let panelEnabled = true;
let expandedContextZone: 'right' | 'bottom' | null = null;

mock.module('@/stores/useUIStore', () => ({
  useUIStore: (selector: (state: unknown) => unknown) =>
    selector({
      workStatusPanelEnabled: panelEnabled,
      expandedContextZone,
    }),
  normalizeContextPanelDirectoryKey: (value: string) => value,
}));

const {
  useWorkStatusVisibility,
  WORK_STATUS_REQUIRED_UPPER_WIDTH,
} = await import('./useWorkStatusVisibility');

let observed: unknown[] = [];
let notify: ((entries: { contentRect: { width: number } }[]) => void) | null = null;

class StubResizeObserver {
  constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
    notify = callback;
  }
  observe(element: unknown) {
    observed.push(element);
  }
  disconnect() {
    notify = null;
  }
}

const installMinimalDom = () => {
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (name: string, value: unknown) => {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  class ElementStub {}
  const documentStub: Record<string, unknown> = {
    nodeType: 9,
    defaultView: globalThis,
    activeElement: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  const container = {
    nodeType: 1,
    tagName: 'DIV',
    nodeName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: documentStub,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  documentStub.documentElement = container;
  documentStub.body = container;
  setGlobal('document', documentStub);
  setGlobal('window', globalThis);
  setGlobal('location', { search: '', protocol: 'http:', hostname: 'localhost' });
  setGlobal('Element', ElementStub);
  setGlobal('HTMLElement', ElementStub);
  setGlobal('HTMLIFrameElement', ElementStub);
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setGlobal('ResizeObserver', StubResizeObserver);
  return {
    container: container as unknown as Element,
    restore: () => {
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
};

const createRowNode = (upperEl: { getBoundingClientRect: () => { width: number } }, hasUpperContainer = true) => ({
  getBoundingClientRect: () => ({ width: hasUpperContainer ? 0 : upperEl.getBoundingClientRect().width }),
  closest: (selector: string) => (hasUpperContainer && selector === '[data-workspace-upper]' ? upperEl : null),
}) as unknown as HTMLDivElement;

const renderVisibility = (isMobile: boolean, upperWidth: number, hasUpperContainer = true) => {
  const dom = installMinimalDom();
  const root: Root = createRoot(dom.container);
  const upperEl = { getBoundingClientRect: () => ({ width: upperWidth }) };
  const rowNode = createRowNode(upperEl, hasUpperContainer);
  const result = { visible: false, fits: false, roomy: false, roomyBesidePanel: false };

  const Probe: React.FC = () => {
    const next = useWorkStatusVisibility({ isMobile });
    result.visible = next.visible;
    result.fits = next.fits;
    result.roomy = next.roomy;
    result.roomyBesidePanel = next.roomyBesidePanel;
    React.useLayoutEffect(() => {
      const { rowRef } = next;
      rowRef(rowNode);
      return () => rowRef(null);
    });
    return null;
  };

  act(() => { root.render(React.createElement(Probe)); });
  return {
    result,
    upperEl,
    rerender: () => { act(() => { root.render(React.createElement(Probe)); }); },
    teardown: () => {
      act(() => { root.unmount(); });
      dom.restore();
    },
  };
};

beforeEach(() => {
  panelEnabled = true;
  expandedContextZone = null;
  observed = [];
  notify = null;
});

afterEach(() => {
  observed = [];
  notify = null;
});

describe('useWorkStatusVisibility', () => {
  test('requires 884 px upper-row width directly without double-subtracting right panel width', () => {
    expect(WORK_STATUS_REQUIRED_UPPER_WIDTH).toBe(884);
    const { result, upperEl, teardown } = renderVisibility(false, 884);
    expect(observed).toEqual([upperEl]);
    expect(result.fits).toBe(true);
    expect(result.visible).toBe(true);
    teardown();
  });

  test('auto-yields below 884 px and returns once upper row recovers', () => {
    const { result, teardown } = renderVisibility(false, 900);
    expect(result.visible).toBe(true);

    act(() => { notify?.([{ contentRect: { width: 883 } }]); });
    expect(result.fits).toBe(false);
    expect(result.visible).toBe(false);

    act(() => { notify?.([{ contentRect: { width: 884 } }]); });
    expect(result.fits).toBe(true);
    expect(result.visible).toBe(true);
    teardown();
  });

  test('stays hidden when explicitly disabled by user even with wide upper row', () => {
    panelEnabled = false;
    const { result, teardown } = renderVisibility(false, 1200);
    expect(result.fits).toBe(true);
    expect(result.visible).toBe(false);
    teardown();
  });

  test('yields when any workspace zone is maximized or on mobile', () => {
    const mobile = renderVisibility(true, 1200);
    expect(mobile.result.fits).toBe(false);
    expect(mobile.result.visible).toBe(false);
    mobile.teardown();

    expandedContextZone = 'right';
    const expanded = renderVisibility(false, 1200);
    expect(expanded.result.fits).toBe(false);
    expect(expanded.result.visible).toBe(false);
    expanded.teardown();
  });

  test('resets measured and fits when the row detaches so reattaching at a new width does not reuse stale state', () => {
    let width = 1200;
    const dom = installMinimalDom();
    const root: Root = createRoot(dom.container);
    const upperEl = { getBoundingClientRect: () => ({ width }) };
    const rowNode = createRowNode(upperEl);
    const snapshots: Array<{ measured: boolean; fits: boolean }> = [];

    const Probe: React.FC<{ attached: boolean }> = ({ attached }) => {
      const next = useWorkStatusVisibility({ isMobile: false });
      snapshots.push({ measured: next.measured, fits: next.fits });
      React.useLayoutEffect(() => {
        if (!attached) {
          next.rowRef(null);
          return undefined;
        }
        next.rowRef(rowNode);
        return () => next.rowRef(null);
      }, [attached, next.rowRef]);
      return null;
    };

    try {
      act(() => { root.render(React.createElement(Probe, { attached: true })); });
      expect(snapshots.at(-1)).toEqual({ measured: true, fits: true });

      act(() => { root.render(React.createElement(Probe, { attached: false })); });
      expect(snapshots.at(-1)).toEqual({ measured: false, fits: false });

      width = 700;
      snapshots.length = 0;
      act(() => { root.render(React.createElement(Probe, { attached: true })); });
      expect(snapshots[0]).toEqual({ measured: false, fits: false });
      expect(snapshots.at(-1)).toEqual({ measured: true, fits: false });
    } finally {
      act(() => { root.unmount(); });
      dom.restore();
    }
  });
});
