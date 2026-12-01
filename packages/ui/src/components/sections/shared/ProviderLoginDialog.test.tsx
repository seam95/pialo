import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ProviderLoginState } from '@pialo/contracts';

const baseLogin: ProviderLoginState = {
  loginId: 'mcplogin_123',
  provider: 'docs',
  method: 'oauth',
  status: 'pending',
  authUrl: 'https://example.test/authorize',
};

describe('ProviderLoginDialog', () => {
  let dom: Window;
  let root: Root | undefined;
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
  });

  afterEach(async () => {
    const mounted = root;
    if (mounted) await act(async () => { mounted.unmount(); });
    root = undefined;
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const render = async (
    login: ProviderLoginState,
    onReply: (value: string) => Promise<void> = async () => {},
  ) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProviderLoginDialog } = await import('./ProviderLoginDialog');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderLoginDialog login={login} onReply={onReply} onCancel={async () => {}} onDismiss={() => {}} />
        </I18nProvider>,
      );
    });
    return container;
  };

  test('renders one input when a host prompt and an MCP redirect exist together', async () => {
    const container = await render({
      ...baseLogin,
      prompt: { type: 'text', message: 'Paste the code' },
    });
    expect(container.querySelectorAll('input')).toHaveLength(1);
  });

  test('renders the redirect field only for an MCP login without a host prompt', async () => {
    const replies: string[] = [];
    const container = await render(baseLogin, async (value) => { replies.push(value); });
    const inputs = container.querySelectorAll('input');
    expect(inputs).toHaveLength(1);
    expect(container.textContent).toContain('https://example.test/authorize');

    const input = container.querySelector<HTMLInputElement>('input');
    if (!input) throw new Error('Missing redirect input');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(input, 'http://localhost/callback?code=abc');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const continueButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Continue');
    if (!continueButton) throw new Error('Missing Continue button');
    await act(async () => { continueButton.click(); });
    expect(replies).toEqual(['http://localhost/callback?code=abc']);
  });

  test('allows blank submission for text prompts and shows connecting copy for api_key login', async () => {
    const replies: string[] = [];
    const container = await render(
      {
        loginId: 'github-copilot:1',
        provider: 'github-copilot',
        method: 'oauth',
        status: 'pending',
        prompt: {
          type: 'text',
          message: 'GitHub Enterprise URL/domain (blank for github.com)',
          placeholder: 'company.ghe.com',
        },
      },
      async (value) => { replies.push(value); },
    );

    const continueButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Continue');
    if (!continueButton) throw new Error('Missing Continue button');
    expect(continueButton.disabled).toBe(false);
    await act(async () => { continueButton.click(); });
    expect(replies).toEqual(['']);

    const apiKeyContainer = await render({
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
    });
    expect(apiKeyContainer.textContent).not.toContain('Waiting for authorization');
  });
});
