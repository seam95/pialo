import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ModelThinkingValue } from './ModelThinkingPicker';

const providers = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    models: [
      { id: 'claude', modelID: 'claude', providerID: 'openrouter', name: 'Claude Sonnet 4', variants: [{ id: 'high' }, { id: 'low' }] },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    models: [
      { id: 'v4', modelID: 'v4', providerID: 'deepseek', name: 'DeepSeek V4', variants: [{ id: 'medium' }, { id: 'xhigh' }] },
    ],
  },
];

describe('ModelThinkingPicker', () => {
  let dom: Window;
  let root: Root | undefined;
  let host: HTMLDivElement;
  const globals = new Map<string, PropertyDescriptor | undefined>();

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
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(async () => {
    const mounted = root;
    if (mounted) await act(async () => { mounted.unmount(); });
    root = undefined;
    host.remove();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const renderPicker = async (options?: { value?: ModelThinkingValue; level?: string | null }) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ModelThinkingPicker } = await import('./ModelThinkingPicker');

    root = createRoot(host);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ModelThinkingPicker
            providers={providers}
            value={options?.value === undefined ? { providerID: 'openrouter', modelID: 'claude' } : options.value}
            level={options?.level === undefined ? 'high' : options.level}
            defaultLevel={undefined}
            onModelChange={() => undefined}
            onLevelChange={() => undefined}
            emptyModelLabel="Follow global default"
            noneOptionLabel="Follow global default"
            modelLabel="Claude Sonnet 4"
            levelTitle="Thinking level"
            defaultLevelLabel="Model default"
            ariaLabel="Project model"
          />
        </I18nProvider>,
      );
    });
  };

  test('shows the model and its thinking level in one trigger', async () => {
    await renderPicker();
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Project model"]');
    expect(trigger?.textContent).toContain('Claude Sonnet 4');
    expect(trigger?.textContent).toContain('High');
  });

  test('keeps the level the stored role uses even when the model does not offer it', async () => {
    await renderPicker({ level: 'xhigh' });
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Project model"]');
    expect(trigger?.textContent).toContain('Xhigh');
  });

  test('takes the level list from the picked model and falls back when the model is unknown', async () => {
    const { modelThinkingLevels } = await import('./modelThinkingLevels');
    expect(modelThinkingLevels(providers, { providerID: 'deepseek', modelID: 'v4' })).toEqual(['medium', 'xhigh']);
    expect(modelThinkingLevels(providers, { providerID: 'missing', modelID: 'gone' }, ['off', 'high'])).toEqual(['off', 'high']);
    expect(modelThinkingLevels(providers, null, ['off', 'high'])).toEqual(['off', 'high']);
  });
});
