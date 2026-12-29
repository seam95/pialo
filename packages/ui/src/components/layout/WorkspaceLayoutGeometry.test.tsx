import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { computeWorkspaceLayoutMode } from '@/lib/workspace/layoutMode';
import { WorkspacePaneSizer } from './WorkspacePaneSizer';
import { Sidebar } from './Sidebar';
import { MaximizedQuickComposer } from './MaximizedQuickComposer';
import { WorkStatusInlineHost } from './MainLayout';
import { setWorkStatusColumn, useRightSlotStore } from './rightSlot';
import { WORK_STATUS_COLUMN_WIDTH } from '@/components/chat/work-status/useWorkStatusVisibility';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { useInputStore } from '@/sync/input-store';
import { useMessageQueueStore } from '@/stores/messageQueueStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { clearChatDraft, createChatDraftIdentity, readChatDraft, writeChatDraft } from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { SyncRuntimeContext } from '@/sync/sync-runtime-context';
import { ChildStoreManager } from '@/sync/child-store';
import { I18nProvider } from '@/lib/i18n';

function installHappyDom() {
  const dom = new Window();
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLDivElement', 'HTMLFormElement', 'HTMLInputElement', 'Element', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.document });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: dom.navigator });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, writable: true, value: dom.HTMLElement });
  Object.defineProperty(globalThis, 'HTMLDivElement', { configurable: true, writable: true, value: dom.HTMLDivElement });
  Object.defineProperty(globalThis, 'HTMLFormElement', { configurable: true, writable: true, value: dom.HTMLFormElement });
  Object.defineProperty(globalThis, 'HTMLInputElement', { configurable: true, writable: true, value: dom.HTMLInputElement });
  Object.defineProperty(globalThis, 'Element', { configurable: true, writable: true, value: dom.Element });
  Object.defineProperty(globalThis, 'Event', { configurable: true, writable: true, value: dom.Event });
  Object.defineProperty(globalThis, 'KeyboardEvent', { configurable: true, writable: true, value: dom.KeyboardEvent });
  Object.defineProperty(globalThis, 'MouseEvent', { configurable: true, writable: true, value: dom.MouseEvent });
  Object.defineProperty(globalThis, 'PointerEvent', { configurable: true, writable: true, value: dom.PointerEvent ?? dom.MouseEvent });
  Object.defineProperty(globalThis, 'Node', { configurable: true, writable: true, value: dom.Node });
  Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, writable: true, value: dom.getComputedStyle.bind(dom) });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: dom.requestAnimationFrame.bind(dom) });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, writable: true, value: dom.cancelAnimationFrame.bind(dom) });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, writable: true, value: true });
  return {
    dom,
    restore: () => {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
      void dom.happyDOM.abort();
    },
  };
}

describe('workspace narrow window protection', () => {
  test('folds left sidebar before entering single-view at 800 px Electron minimum width', () => {
    expect(computeWorkspaceLayoutMode({
      viewportWidth: 800,
      workspaceWidth: 520,
      isSidebarOpen: true,
      sidebarFoldedForExpandedZone: false,
      rightToolsOpen: true,
    })).toEqual({ shouldFoldSidebar: true, narrowSingleView: false });

    expect(computeWorkspaceLayoutMode({
      viewportWidth: 800,
      workspaceWidth: 650,
      isSidebarOpen: false,
      sidebarFoldedForExpandedZone: true,
      rightToolsOpen: true,
    })).toEqual({ shouldFoldSidebar: false, narrowSingleView: true });
  });

  test('switches to single-view when viewport width is <= 780 px', () => {
    expect(computeWorkspaceLayoutMode({
      viewportWidth: 780,
      workspaceWidth: 780,
      isSidebarOpen: false,
      sidebarFoldedForExpandedZone: false,
      rightToolsOpen: false,
    })).toEqual({ shouldFoldSidebar: false, narrowSingleView: true });

    expect(computeWorkspaceLayoutMode({
      viewportWidth: 1440,
      workspaceWidth: 1160,
      isSidebarOpen: true,
      sidebarFoldedForExpandedZone: false,
      rightToolsOpen: true,
    })).toEqual({ shouldFoldSidebar: false, narrowSingleView: false });
  });
});

describe('WorkspacePaneSizer', () => {
  let env: ReturnType<typeof installHappyDom>;
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    env = installHappyDom();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    env.restore();
  });

  test('steps 20 px with arrow keys, mirrors RTL, resets on double click, and shows badge only while dragging', async () => {
    const resized: number[] = [];
    let resets = 0;

    await act(async () => {
      root.render(
        <I18nProvider>
          <div dir="ltr">
            <WorkspacePaneSizer
              zone="right"
              currentSize={684}
              minSize={330}
              maxSize={900}
              defaultSize={684}
              onResize={(size) => resized.push(size)}
              onReset={() => { resets += 1; }}
            />
          </div>
        </I18nProvider>,
      );
    });

    const sizer = host.querySelector<HTMLDivElement>('[data-workspace-sizer="right"]');
    if (!sizer) throw new Error('Expected right workspace sizer');
    expect(host.querySelector('[data-workspace-sizer-badge]')).toBeNull();

    await act(async () => {
      sizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(resized.at(-1)).toBe(704);

    await act(async () => {
      sizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(resized.at(-1)).toBe(664);

    await act(async () => {
      sizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(resets).toBe(1);

    await act(async () => {
      root.render(
        <I18nProvider>
          <div dir="rtl">
            <WorkspacePaneSizer
              zone="right"
              currentSize={684}
              minSize={330}
              maxSize={900}
              defaultSize={684}
              onResize={(size) => resized.push(size)}
              onReset={() => { resets += 1; }}
            />
          </div>
        </I18nProvider>,
      );
    });
    const rtlSizer = host.querySelector<HTMLDivElement>('[data-workspace-sizer="right"]');
    if (!rtlSizer) throw new Error('Expected RTL right workspace sizer');
    await act(async () => {
      rtlSizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(resized.at(-1)).toBe(664);
  });

  test('supports Shift double step, Home/End extremes, Enter collapse, and drag-past-half snap collapse', async () => {
    const resized: Array<{ size: number; source?: string }> = [];
    let collapses = 0;

    await act(async () => {
      root.render(
        <I18nProvider>
          <div dir="ltr">
            <WorkspacePaneSizer
              zone="right"
              currentSize={400}
              minSize={330}
              maxSize={800}
              defaultSize={520}
              collapseLabel="Close panel"
              onResize={(size, source) => resized.push({ size, source })}
              onReset={() => undefined}
              onCollapse={() => { collapses += 1; }}
            />
          </div>
        </I18nProvider>,
      );
    });

    const sizer = host.querySelector<HTMLDivElement>('[data-workspace-sizer="right"]');
    if (!sizer) throw new Error('Expected right workspace sizer');

    await act(async () => {
      sizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    });
    expect(resized.at(-1)).toEqual({ size: 440, source: 'keyboard' });

    await act(async () => {
      sizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(resized.at(-1)).toEqual({ size: 330, source: 'keyboard' });

    await act(async () => {
      sizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(resized.at(-1)).toEqual({ size: 800, source: 'keyboard' });

    await act(async () => {
      sizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(collapses).toBe(1);

    const resizeCountBeforeDrag = resized.length;
    const pointer = (type: string, clientX: number) => new PointerEvent(type, { bubbles: true, pointerId: 7, clientX, button: 0 });
    await act(async () => {
      sizer.dispatchEvent(pointer('pointerdown', 600));
    });
    await act(async () => {
      window.dispatchEvent(pointer('pointermove', 850));
    });
    expect(sizer.getAttribute('data-collapse-armed')).toBe('true');
    const armedBadge = host.querySelector<HTMLElement>('[data-workspace-sizer-badge]');
    expect(armedBadge?.textContent).toBe('Close panel');

    await act(async () => {
      window.dispatchEvent(pointer('pointermove', 650));
    });
    expect(sizer.getAttribute('data-collapse-armed')).toBeNull();

    await act(async () => {
      window.dispatchEvent(pointer('pointermove', 860));
    });
    expect(sizer.getAttribute('data-collapse-armed')).toBe('true');

    await act(async () => {
      window.dispatchEvent(pointer('pointerup', 860));
    });
    expect(collapses).toBe(2);
    expect(resized.length).toBe(resizeCountBeforeDrag);
  });
});

describe('MaximizedQuickComposer', () => {
  let env: ReturnType<typeof installHappyDom>;
  let host: HTMLDivElement;
  let root: Root;
  let syncRuntime: React.ComponentProps<typeof SyncRuntimeContext.Provider>['value'];

  beforeEach(() => {
    env = installHappyDom();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    // SAFETY: MaximizedQuickComposer uses useSessionActivity which only reads childStores/runtimeKey.
    syncRuntime = {
      childStores: new ChildStoreManager(),
      runtimeKey: getRuntimeKey(),
      currentDirectory: { get: () => '/repo', subscribe: () => () => {} },
    } as never;
    const draftIdentity = createChatDraftIdentity(getRuntimeKey(), '/repo', null);
    if (draftIdentity) writeChatDraft(draftIdentity, 'hello world', []);
    const busyIdentity = createChatDraftIdentity(getRuntimeKey(), '/repo', 'ses-busy');
    if (busyIdentity) writeChatDraft(busyIdentity, 'hello world', []);
    useInputStore.setState({ pendingInputText: null, attachedFiles: [] });
    useConfigStore.setState({ currentProviderId: 'anthropic', currentModelId: 'claude-sonnet', currentVariant: '' });
    useMessageQueueStore.setState({ followUpBehavior: 'queue' });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    const draftIdentity = createChatDraftIdentity(getRuntimeKey(), '/repo', null);
    if (draftIdentity) clearChatDraft(draftIdentity);
    const busyIdentity = createChatDraftIdentity(getRuntimeKey(), '/repo', 'ses-busy');
    if (busyIdentity) clearChatDraft(busyIdentity);
    env.restore();
  });

  test('keeps typed text even when a background consumer clears pendingInputText, creates session, and clears draft on send', async () => {
    const createSession = mock(async () => ({ id: 'ses-new', directory: '/repo' }));
    const sendMessage = mock(async () => undefined);
    const origCreate = useSessionUIStore.getState().createSession;
    const origSend = useSessionUIStore.getState().sendMessage;
    // SAFETY: test stubs replace only the two session actions invoked by MaximizedQuickComposer.
    useSessionUIStore.setState({ createSession: createSession as never, sendMessage: sendMessage as never });
    let sent = 0;

    try {
      await act(async () => {
        root.render(
          <SyncRuntimeContext.Provider value={syncRuntime}>
            <I18nProvider>
              <MaximizedQuickComposer sessionId={null} directory="/repo" onSent={() => { sent += 1; }} />
            </I18nProvider>
          </SyncRuntimeContext.Provider>,
        );
      });
      const input = host.querySelector<HTMLInputElement>('input');
      const setter = Object.getOwnPropertyDescriptor(env.dom.HTMLInputElement.prototype, 'value')?.set;
      await act(async () => {
        setter?.call(input, 'typed continuously');
        input?.dispatchEvent(new Event('input', { bubbles: true }));
        useInputStore.getState().setPendingInputText(null);
      });
      expect(input?.value).toBe('typed continuously');

      const form = host.querySelector<HTMLFormElement>('[data-maximized-quick-composer="true"]');
      if (!form) throw new Error('Expected quick composer form');
      await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(createSession).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(sent).toBe(1);
      const draftIdentity = createChatDraftIdentity(getRuntimeKey(), '/repo', null);
      expect(readChatDraft(draftIdentity).text).toBe('');
    } finally {
      useSessionUIStore.setState({ createSession: origCreate, sendMessage: origSend });
    }
  });

  test('queues message with (sessionId, directory, runtimeKey) target when session is busy and followUpBehavior is queue', async () => {
    const { useGlobalSessionStatusStore } = await import('@/sync/global-session-status');
    const origAddToQueue = useMessageQueueStore.getState().addToQueue;
    const origSend = useSessionUIStore.getState().sendMessage;
    const origStatuses = useGlobalSessionStatusStore.getState().statusById;
    const queued: Array<{ sessionId: string; directory: string; text: string }> = [];
    const addToQueue = mock(async (target: { sessionId: string; directory: string }, payload: { text?: string }) => {
      queued.push({ sessionId: target.sessionId, directory: target.directory, text: payload.text ?? '' });
    });
    const sendMessage = mock(async () => undefined);
    useMessageQueueStore.setState({ followUpBehavior: 'queue', addToQueue });
    // SAFETY: test stub replaces sendMessage to assert queueing skips direct send.
    useSessionUIStore.setState({ sendMessage: sendMessage as never });
    useGlobalSessionStatusStore.setState({ statusById: new Map([['ses-busy', { status: { type: 'busy' }, directory: '/repo' }]]) });
    let sent = 0;

    try {
      await act(async () => {
        root.render(
          <SyncRuntimeContext.Provider value={syncRuntime}>
            <I18nProvider>
              <MaximizedQuickComposer sessionId="ses-busy" directory="/repo" onSent={() => { sent += 1; }} />
            </I18nProvider>
          </SyncRuntimeContext.Provider>,
        );
      });
      const form = host.querySelector<HTMLFormElement>('[data-maximized-quick-composer="true"]');
      if (!form) throw new Error('Expected quick composer form');
      await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(addToQueue).toHaveBeenCalledTimes(1);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(queued).toEqual([{ sessionId: 'ses-busy', directory: '/repo', text: 'hello world' }]);
      expect(sent).toBe(1);
    } finally {
      useMessageQueueStore.setState({ addToQueue: origAddToQueue });
      useSessionUIStore.setState({ sendMessage: origSend });
      useGlobalSessionStatusStore.setState({ statusById: origStatuses });
    }
  });
});

describe('WorkStatusInlineHost', () => {
  let env: ReturnType<typeof installHappyDom>;
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    env = installHappyDom();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    setWorkStatusColumn(false, false);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    setWorkStatusColumn(false, false);
    env.restore();
  });

  test('expands and collapses with class-based width transition only when animated, and clears host on unmount', async () => {
    await act(async () => {
      root.render(<WorkStatusInlineHost />);
    });

    const slot = host.querySelector<HTMLDivElement>('[data-work-status-inline-host="true"]');
    expect(slot).not.toBeNull();
    expect(useRightSlotStore.getState().workStatusHost).toBe(slot);
    expect(slot?.style.width).toBe('0px');
    expect(slot?.classList.contains('transition-[width]')).toBe(false);

    await act(async () => {
      setWorkStatusColumn(true, true, false);
    });
    expect(slot?.style.width).toBe(`${WORK_STATUS_COLUMN_WIDTH}px`);
    expect(slot?.classList.contains('transition-[width]')).toBe(false);

    await act(async () => {
      setWorkStatusColumn(false, false, true);
    });
    expect(slot?.style.width).toBe('0px');
    expect(slot?.classList.contains('transition-[width]')).toBe(true);
    expect(slot?.classList.contains('motion-reduce:transition-none')).toBe(true);
    expect(slot?.style.transitionProperty).toBe('');

    await act(async () => {
      setWorkStatusColumn(true, true, true);
    });
    expect(slot?.style.width).toBe(`${WORK_STATUS_COLUMN_WIDTH}px`);
    expect(slot?.classList.contains('transition-[width]')).toBe(true);
    expect(slot?.classList.contains('motion-reduce:transition-none')).toBe(true);

    await act(async () => {
      setWorkStatusColumn(false, false, false);
    });
    expect(slot?.style.width).toBe('0px');
    expect(slot?.classList.contains('transition-[width]')).toBe(false);

    await act(async () => {
      root.render(<WorkStatusInlineHost hidden />);
    });
    expect(slot?.classList.contains('hidden')).toBe(true);

    await act(async () => {
      root.unmount();
    });
    expect(useRightSlotStore.getState().workStatusHost).toBeNull();
    root = createRoot(host);
  });
});

describe('Sidebar resize handle alignment', () => {
  let env: ReturnType<typeof installHappyDom>;
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    env = installHappyDom();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    useUIStore.getState().setSidebarWidth(300);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    env.restore();
  });

  test('aligns handle over the inset workspace pane border without clipping it, falls back flush when not inset, and ignores secondary clicks', async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <Sidebar isOpen isMobile={false} insetWorkspacePane>
            <div>content</div>
          </Sidebar>
        </I18nProvider>,
      );
    });

    const sidebar = host.querySelector<HTMLDivElement>('[data-left-sidebar]');
    const aside = host.querySelector<HTMLElement>('aside');
    const handle = host.querySelector<HTMLDivElement>('[role="separator"]');
    if (!sidebar || !aside || !handle) throw new Error('Expected sidebar, aside, and resize handle');

    expect(sidebar.classList.contains('overflow-hidden')).toBe(false);
    expect(sidebar.style.overflowX).toBe('');
    expect(aside.parentElement).not.toBe(sidebar);
    expect(aside.parentElement?.classList.contains('overflow-hidden')).toBe(true);
    expect(aside.parentElement?.style.overflowX).toBe('clip');

    expect(handle.style.insetInlineEnd).toBe('calc(-6px - 0.375rem * var(--padding-scale, 1))');
    expect(handle.style.top).toBe('calc(var(--tr-header-height, 3rem) + var(--radius-lg, 0.75rem))');
    expect(handle.style.bottom).toBe('calc(0.375rem * var(--padding-scale, 1) + var(--radius-lg, 0.75rem))');
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute('aria-valuemin')).toBe('264');
    expect(handle.getAttribute('aria-valuemax')).toBe('500');
    expect(handle.getAttribute('aria-valuenow')).toBe('300');

    const pointer = (type: string, clientX: number, button = 0) => new PointerEvent(type, { bubbles: true, pointerId: 1, clientX, button });
    await act(async () => { handle.dispatchEvent(pointer('pointerdown', 100, 2)); });
    await act(async () => { handle.dispatchEvent(pointer('pointermove', 180, 2)); });
    expect(sidebar.style.width).toBe('300px');

    await act(async () => { handle.dispatchEvent(pointer('pointerdown', 100, 0)); });
    await act(async () => { handle.dispatchEvent(pointer('pointermove', 160, 0)); });
    expect(sidebar.style.width).toBe('360px');
    await act(async () => { handle.dispatchEvent(pointer('pointerup', 160, 0)); });
    expect(useUIStore.getState().sidebarWidth).toBe(360);

    await act(async () => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
    });
    expect(useUIStore.getState().sidebarWidth).toBe(400);

    await act(async () => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(useUIStore.getState().sidebarWidth).toBe(264);

    await act(async () => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(useUIStore.getState().sidebarWidth).toBe(500);

    await act(async () => {
      handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(useUIStore.getState().sidebarWidth).toBe(280);

    await act(async () => {
      root.render(
        <I18nProvider>
          <Sidebar isOpen isMobile={false} insetWorkspacePane={false}>
            <div>content</div>
          </Sidebar>
        </I18nProvider>,
      );
    });

    const flushHandle = host.querySelector<HTMLDivElement>('[role="separator"]');
    if (!flushHandle) throw new Error('Expected flush resize handle');
    expect(flushHandle.style.insetInlineEnd).toBe('-6px');
    expect(flushHandle.style.top).toBe('var(--tr-header-height, 3rem)');
    expect(flushHandle.style.bottom).toBe('0px');

    const peek = {
      state: 'in' as const,
      animationMs: 0,
      overlayRef: { current: null },
      overlayHandlers: {
        onPointerEnter: () => {},
        onPointerLeave: () => {},
        onAnimationEnd: () => {},
      },
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <Sidebar isOpen={false} isMobile={false} insetWorkspacePane peek={peek}>
            <div>content</div>
          </Sidebar>
        </I18nProvider>,
      );
    });

    const peekingAside = host.querySelector<HTMLElement>('aside');
    expect(host.querySelector('[role="separator"]')).toBeNull();
    expect(peekingAside?.parentElement?.classList.contains('overflow-hidden')).toBe(false);
    expect(peekingAside?.parentElement?.style.overflowX).toBe('');
  });
});
