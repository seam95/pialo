import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { NotificationSettings } from './NotificationSettings';

describe('subagent error notification toggle', () => {
  const original = useUIStore.getState();
  let dom: Window;
  let root: Root;
  let globals: Map<string, PropertyDescriptor | undefined>;

  const render = async () => {
    await act(async () => {
      root.render(<I18nProvider><NotificationSettings /></I18nProvider>);
    });
  };
  const findRow = () => document.querySelector<HTMLElement>('[data-settings-item="notifications.subagentErrors"]');
  const row = () => {
    const element = findRow();
    if (!element) throw new Error('Expected the subagent error row');
    return element;
  };

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    globals = new Map();
    for (const [name, value] of Object.entries({
      window: dom,
      document: dom.document,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    Reflect.set(dom, '__PIALO_ELECTRON__', { runtime: 'electron' });
    useUIStore.setState({
      nativeNotificationsEnabled: true,
      notifyOnError: false,
      notifyOnSubagentErrors: true,
    });
    root = createRoot(document.body);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useUIStore.setState(original, true);
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.close();
  });

  test('sits under agent errors disabled while errors are off, keeping its remembered value', async () => {
    await render();
    expect(row().getAttribute('aria-pressed')).toBe('true');
    expect(row().getAttribute('aria-disabled')).toBe('true');

    await act(async () => useUIStore.setState({ notifyOnSubagentErrors: false }));
    expect(row().getAttribute('aria-pressed')).toBe('false');
    expect(row().getAttribute('aria-disabled')).toBe('true');

    await act(async () => useUIStore.setState({ notifyOnError: true }));
    expect(row().getAttribute('aria-pressed')).toBe('false');
    expect(row().getAttribute('aria-disabled')).toBeNull();
  });

  test('stays editable with pop-ups off and leaves agent errors and pop-ups unchanged', async () => {
    useUIStore.setState({ nativeNotificationsEnabled: false, notifyOnError: true, notifyOnSubagentErrors: false });
    await render();
    expect(row().getAttribute('aria-pressed')).toBe('false');

    await act(async () => row().click());
    expect(row().getAttribute('aria-pressed')).toBe('true');
    expect(useUIStore.getState().notifyOnSubagentErrors).toBe(true);

    await act(async () => row().click());
    expect(useUIStore.getState().notifyOnSubagentErrors).toBe(false);
    expect(useUIStore.getState().notifyOnError).toBe(true);
    expect(useUIStore.getState().nativeNotificationsEnabled).toBe(false);
  });

  test('keeps completion and question alerts visible but disabled when pop-ups are off', async () => {
    useUIStore.setState({
      nativeNotificationsEnabled: false,
      notifyOnCompletion: true,
      notifyOnQuestion: true,
    });
    await render();

    expect(document.body.textContent).toContain('Turn on notifications above');
    const completion = Array.from(document.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((el) => el.textContent?.includes('Agent completion'));
    const question = Array.from(document.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((el) => el.textContent?.includes('Agent questions'));
    expect(completion?.getAttribute('aria-disabled')).toBe('true');
    expect(completion?.getAttribute('aria-pressed')).toBe('true');
    expect(question?.getAttribute('aria-disabled')).toBe('true');
    expect(question?.getAttribute('aria-pressed')).toBe('true');
  });
});
