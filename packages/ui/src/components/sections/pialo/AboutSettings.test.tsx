import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { useEnterprisePolicyStore } from '@/stores/useEnterprisePolicyStore';

describe('AboutSettings', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root | null = null;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;
  const globalNames = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'MutationObserver',
    'ResizeObserver',
    'localStorage',
    'sessionStorage',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
    'matchMedia',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ];

  beforeEach(() => {
    windowInstance = new Window({ url: 'http://localhost' });
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      CustomEvent: windowInstance.CustomEvent,
      MutationObserver: windowInstance.MutationObserver,
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }),
      getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      },
      cancelAnimationFrame: () => {},
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    useEnterprisePolicyStore.getState().resetForRuntimeSwitch();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root?.unmount());
      root = null;
    }
    host.remove();
    await windowInstance.happyDOM.close();
    for (const [name, descriptor] of globalDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('loads policy once on mount when policy fetch fails and keeps replay tour visible', async () => {
    let policyRequests = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/pialo/enterprise-policy')) {
        policyRequests += 1;
        return new Response(JSON.stringify({ error: 'failed' }), { status: 500 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { AboutSettings } = await import('./AboutSettings');
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ThemeSystemProvider>
            <AboutSettings />
          </ThemeSystemProvider>
        </I18nProvider>,
      );
    });
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(policyRequests).toBe(1);
    expect(useEnterprisePolicyStore.getState().status).toBe('error');
    expect(host.querySelector('[data-settings-item="about.tour"]')).not.toBeNull();
  });
});
