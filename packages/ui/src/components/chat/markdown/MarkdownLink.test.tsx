import { afterAll, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent, navigator: browser.navigator,
  localStorage: browser.localStorage, sessionStorage: browser.sessionStorage,
  HTMLElement: browser.HTMLElement, HTMLAnchorElement: browser.HTMLAnchorElement,
  Element: browser.Element, Node: browser.Node, Text: browser.Text,
  SVGElement: browser.SVGElement, customElements: browser.customElements,
  MutationObserver: browser.MutationObserver, DOMParser: browser.DOMParser,
  XMLSerializer: browser.XMLSerializer, IntersectionObserver: browser.IntersectionObserver,
  ResizeObserver: browser.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true,
});
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('/api/fs/stat')) return Response.json({ exists: true });
  if (url.includes('/api/location')) return Response.json({ directory: '/repo', project: { directory: '/repo' } });
  return Response.json([]);
};

const { MarkdownContent } = await import('../MarkdownRendererImpl');
const { I18nProvider } = await import('@/lib/i18n');
const { buildCommandHref } = await import('@/lib/messages/inlineMessageLinks');
const { useUIStore } = await import('@/stores/useUIStore');
const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
afterAll(async () => {
  await act(() => root.unmount());
  browser.happyDOM.abort();
  globalThis.fetch = realFetch;
});

test('local href clicks prevent browser navigation and open decoded files through MarkdownLink', async () => {
  for (const [href, path] of [
    ['docs/%E4%B8%AD%E6%96%87.md', '/repo/docs/中文.md'],
    ['docs/a%20%20b.md', '/repo/docs/a  b.md'],
    ['report.md', '/repo/report.md'],
    ['%20%20report.md', '/repo/  report.md'],
    ['report.md%20%20', '/repo/report.md  '],
    ['docs/a%3Cb.md', '/repo/docs/a<b.md'],
    ['docs/a%3Eb.md', '/repo/docs/a>b.md'],
    ['docs/a%3A%2F%2Fb.md', '/repo/docs/a:/b.md'],
    ['docs/50%2525off.md', '/repo/docs/50%25off.md'],
  ]) {
    await act(() => root.render(<I18nProvider>
      <MarkdownContent content={`[Open file](${href})`} directory="/repo" mode="static" />
    </I18nProvider>));
    const link = host.querySelector('a');
    if (!link) throw new Error(`Missing rendered link for ${href}`);
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    await act(() => { link.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    expect(useUIStore.getState().pendingFileFocusPath).toBe(path);
    const panel = useUIStore.getState().contextPanelByDirectory['/repo'];
    expect(panel.tabs.find((tab) => tab.id === panel.activeTabId)?.targetPath).toBe(path);
  }
});

test('mail links open through the external channel instead of navigating the app', async () => {
  const open = spyOn(browser, 'open').mockImplementation(() => null);
  try {
    await act(() => root.render(<I18nProvider>
      <MarkdownContent content={'[Email us](mailto:user@example.test?subject=Hello)'} directory="/repo" mode="static" />
    </I18nProvider>));
    const link = host.querySelector('a');
    if (!link) throw new Error('Missing rendered mail link');
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    await act(() => { link.dispatchEvent(click); });

    expect(click.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]?.[0]).toBe('mailto:user@example.test?subject=Hello');
  } finally {
    open.mockRestore();
  }
});

test('desktop file download links save through the runtime files API', async () => {
  const downloaded: string[] = [];
  Object.defineProperty(browser, '__PIALO_RUNTIME_APIS__', {
    configurable: true,
    value: {
      runtime: { isDesktop: true },
      files: { downloadFile: async (target: string) => { downloaded.push(target); } },
    },
  });
  try {
    await act(() => root.render(<I18nProvider>
      <MarkdownContent content={'[Download](/api/fs/raw?path=%2Frepo%2Ffile.txt&download=true)'} directory="/repo" mode="static" />
    </I18nProvider>));
    const link = host.querySelector('a');
    if (!link) throw new Error('Missing rendered download link');
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    await act(() => { link.dispatchEvent(click); });

    expect(click.defaultPrevented).toBe(true);
    expect(downloaded).toEqual(['/repo/file.txt']);
  } finally {
    Reflect.deleteProperty(browser, '__PIALO_RUNTIME_APIS__');
  }
});

test('a command link renders as inert marked text', async () => {
  await act(() => root.render(<I18nProvider>
    <MarkdownContent content={`[/btw](${buildCommandHref('btw')}) explain this`} directory="/repo" mode="static" />
  </I18nProvider>));

  expect(host.querySelector('a')).toBeNull();
  expect(host.textContent).toBe('/btw explain this');
});

test('a malformed anchor fragment does not throw and stays in the page', async () => {
  await act(() => root.render(<I18nProvider>
    <MarkdownContent content={'[Jump](#100%)'} directory="/repo" mode="static" />
  </I18nProvider>));
  const link = host.querySelector('a');
  if (!link) throw new Error('Missing rendered anchor');
  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  await act(() => { link.dispatchEvent(click); });

  expect(click.defaultPrevented).toBe(true);
});
