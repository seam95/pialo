import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ProjectEntry } from '@/lib/api/types';
import type { ProjectIdentitySaveData } from '@/components/sections/projects/useProjectIdentityForm';

describe('ProjectEditDialog', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  let restoreStores = () => {};

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      HTMLInputElement: dom.HTMLInputElement,
      DocumentFragment: dom.DocumentFragment,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      fetch: async () => new Response(JSON.stringify({ home: '/home/test' }), { status: 200 }),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    const mounted = root;
    if (mounted) await act(async () => { mounted.unmount(); });
    root = undefined;
    restoreStores();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const project: ProjectEntry = {
    id: 'alpha',
    path: '/repo/alpha',
    label: 'Alpha',
    icon: 'folder',
    color: '#3b82f6',
    defaultModel: 'anthropic/claude-sonnet-4',
    defaultVariant: 'high',
  };

  const renderDialog = async (options: {
    onSave?: (data: ProjectIdentitySaveData) => void;
    onOpenChange?: (open: boolean) => void;
  } = {}) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { ProjectEditDialog } = await import('./ProjectEditDialog');

    const initialUI = useUIStore.getState();
    restoreStores = () => useUIStore.setState(initialUI, true);

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <ProjectEditDialog
              open
              project={project}
              onOpenChange={options.onOpenChange ?? (() => undefined)}
              onSave={options.onSave ?? (() => undefined)}
            />
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
  };

  const buttonByText = (text: string): HTMLButtonElement => {
    const found = Array.from(document.querySelectorAll('button')).find((entry) => entry.textContent?.trim() === text);
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };

  test('renders identity fields without settings tabs and preserves defaultModel/defaultVariant on save', async () => {
    const saved: ProjectIdentitySaveData[] = [];
    const openChanges: boolean[] = [];
    await renderDialog({
      onSave: (data) => { saved.push(data); },
      onOpenChange: (open) => { openChanges.push(open); },
    });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(dialog?.textContent).toContain('/repo/alpha');

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Name"]');
    if (!input) throw new Error('Missing Name input');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing value setter');

    await act(async () => {
      setValue.call(input, 'Alpha Renamed');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { buttonByText('Save').click(); });

    expect(saved).toEqual([{
      label: 'Alpha Renamed',
      icon: 'folder',
      color: '#3b82f6',
      iconBackground: null,
      defaultModel: 'anthropic/claude-sonnet-4',
      defaultVariant: 'high',
    }]);
    expect(openChanges).toEqual([false]);
  });

  test('Cancel closes dialog without calling onSave', async () => {
    const saved: ProjectIdentitySaveData[] = [];
    const openChanges: boolean[] = [];
    await renderDialog({
      onSave: (data) => { saved.push(data); },
      onOpenChange: (open) => { openChanges.push(open); },
    });

    await act(async () => { buttonByText('Cancel').click(); });
    expect(saved).toEqual([]);
    expect(openChanges).toEqual([false]);
  });

  test('Full project settings link selects the project, closes the modal, and opens Projects settings', async () => {
    const openChanges: boolean[] = [];
    await renderDialog({
      onOpenChange: (open) => { openChanges.push(open); },
    });

    const { useUIStore } = await import('@/stores/useUIStore');
    await act(async () => { buttonByText('Full project settings').click(); });

    expect(openChanges).toEqual([false]);
    expect(useUIStore.getState().settingsProjectsSelectedId).toBe('alpha');
    expect(useUIStore.getState().isSettingsDialogOpen).toBe(true);
    expect(useUIStore.getState().settingsJumpRequest).toEqual({ page: 'projects', itemId: null });
  });
});
