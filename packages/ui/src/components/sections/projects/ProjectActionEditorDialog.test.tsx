import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';
import { I18nProvider } from '@/lib/i18n';
import type { ProjectActionEditorTarget } from './ProjectActionEditorDialog';

async function renderEditor(options?: {
  target?: ProjectActionEditorTarget;
  desktop?: boolean;
}) {
  const browser = new Window({ url: 'http://localhost' });
  const globals = {
    window: browser, document: browser.document, navigator: browser.navigator,
    localStorage: browser.localStorage, sessionStorage: browser.sessionStorage,
    fetch: Object.assign(async () => Response.json({ home: '/home/test', chatsRoot: '/home/test/chats', instances: [] }), globalThis.fetch),
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
    Event: browser.Event, CustomEvent: browser.CustomEvent, MouseEvent: browser.MouseEvent, HTMLInputElement: browser.HTMLInputElement,
    HTMLButtonElement: browser.HTMLButtonElement, MutationObserver: browser.MutationObserver,
    ResizeObserver: browser.ResizeObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), IS_REACT_ACT_ENVIRONMENT: true,
  };
  const descriptors = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const prevElectron = Object.getOwnPropertyDescriptor(browser, '__PIALO_ELECTRON__');
  if (options?.desktop) {
    Object.assign(browser, { __PIALO_ELECTRON__: { runtime: 'electron' } });
  }
  Object.assign(globalThis, globals);
  const host = document.createElement('div');
  document.body.append(host);
  const { createRoot } = await import('react-dom/client');
  const { useDesktopSshStore } = await import('@/stores/useDesktopSshStore');
  const initialDesktopSsh = useDesktopSshStore.getState();
  if (options?.desktop) {
    useDesktopSshStore.setState({ instances: [], load: async () => undefined });
  }
  const { ProjectActionEditorDialog } = await import('./ProjectActionEditorDialog');
  const root = createRoot(host);
  const target: ProjectActionEditorTarget = options?.target ?? {
    action: { id: 'dev', name: 'Dev', command: 'bun run dev' },
    source: 'personal',
  };
  await act(async () => root.render(<I18nProvider><ProjectActionEditorDialog
    target={target}
    canShare
    onOpenChange={() => undefined}
    onSave={async () => true}
    onDelete={async () => true}
  /></I18nProvider>));
  return {
    close: async () => {
      await act(async () => root.unmount());
      useDesktopSshStore.setState(initialDesktopSsh, true);
      if (prevElectron) Object.defineProperty(browser, '__PIALO_ELECTRON__', prevElectron);
      else Reflect.deleteProperty(browser, '__PIALO_ELECTRON__');
      await browser.happyDOM.close();
      for (const [key, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

const advancedToggle = (): HTMLButtonElement => {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'))
    .find((button) => button.textContent?.includes('Advanced options'));
  if (!found) throw new Error('Missing advanced toggle');
  return found;
};

test('advanced options start collapsed for a basic personal action and expand on click', async () => {
  const { close } = await renderEditor();
  try {
    const toggle = advancedToggle();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[aria-label="Working directory for this action"]')).toBeNull();

    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[aria-label="Working directory for this action"]')).not.toBeNull();
  } finally {
    await close();
  }
});

test('advanced options auto-expand for shared actions, parent runIn, or platform constraints', async () => {
  for (const target of [
    { action: { id: 'dev', name: 'Dev', command: 'bun run dev' }, source: 'shared' as const },
    { action: { id: 'dev', name: 'Dev', command: 'bun run dev', runIn: 'parent' as const }, source: 'personal' as const },
    { action: { id: 'dev', name: 'Dev', command: 'bun run dev', platforms: ['linux' as const] }, source: 'personal' as const },
  ]) {
    const { close } = await renderEditor({ target });
    try {
      expect(advancedToggle().getAttribute('aria-expanded')).toBe('true');
    } finally {
      await close();
    }
  }
});

test('hides desktop SSH forward selector when no SSH forwards exist', async () => {
  const { close } = await renderEditor({
    desktop: true,
    target: {
      action: { id: 'dev', name: 'Dev', command: 'bun run dev', autoOpenUrl: true },
      source: 'personal',
    },
  });
  try {
    expect(document.querySelector('[aria-label="Open desktop SSH forward"]')).toBeNull();
  } finally {
    await close();
  }
});

test('an action without runIn selects the readable current-worktree choice', async () => {
  const { close } = await renderEditor();
  try {
    await act(async () => advancedToggle().click());
    const group = document.querySelector('[aria-label="Working directory for this action"]');
    expect(group).not.toBeNull();
    const selected = group?.querySelector('[aria-pressed="true"], [aria-checked="true"]');
    expect(selected?.textContent).toBe('Current worktree');
    expect(group?.textContent).not.toContain('__project__');
  } finally {
    await close();
  }
});

test('the platform chips start on all platforms and follow each toggled platform', async () => {
  const { close } = await renderEditor();
  try {
    await act(async () => advancedToggle().click());
    const track = document.querySelector('[aria-label="Platforms"]');
    if (!track) throw new Error('Missing platform chips');
    const chips = () => [...track.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];
    const pressed = () => chips().filter((chip) => chip.getAttribute('aria-pressed') === 'true').map((chip) => chip.textContent?.trim());
    const chip = (label: string) => {
      const found = chips().find((item) => item.textContent?.trim() === label);
      if (!found) throw new Error(`Missing "${label}" chip`);
      return found;
    };

    expect(chips().map((item) => item.textContent?.trim())).toEqual(['All', 'macOS', 'Linux', 'Windows']);
    expect(pressed()).toEqual(['All']);

    await act(async () => chip('Linux').click());
    expect(pressed()).toEqual(['Linux']);

    await act(async () => chip('Windows').click());
    expect(pressed()).toEqual(['Linux', 'Windows']);

    await act(async () => chip('Linux').click());
    await act(async () => chip('Windows').click());
    expect(pressed()).toEqual(['All']);
  } finally {
    await close();
  }
});
