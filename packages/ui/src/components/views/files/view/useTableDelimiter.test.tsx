import { afterAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, Event: browser.Event,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { useTableDelimiter } = await import('./useTableDelimiter');

const Probe = ({ content, filePath }: { content: string; filePath: string }) => {
  const { delimiter, setDelimiter } = useTableDelimiter(content, filePath);
  return <button type="button" onClick={() => setDelimiter('|')}>{`${filePath}:${delimiter}`}</button>;
};

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);

afterAll(async () => {
  await act(() => root.unmount());
  browser.happyDOM.abort();
});

const buttonText = () => host.querySelector('button')?.textContent;

test('detects the delimiter from content and allows an override', async () => {
  await act(() => root.render(<Probe content={'a;b\nc;d'} filePath="table.csv" />));
  expect(buttonText()).toBe('table.csv:;');

  await act(() => { host.querySelector('button')?.dispatchEvent(new Event('click', { bubbles: true })); });
  expect(buttonText()).toBe('table.csv:|');
});

test('falls back to the extension and clears the override when the file changes', async () => {
  await act(() => root.render(<Probe content={''} filePath="table.tsv" />));
  expect(buttonText()).toBe('table.tsv:\t');

  await act(() => { host.querySelector('button')?.dispatchEvent(new Event('click', { bubbles: true })); });
  expect(buttonText()).toBe('table.tsv:|');

  await act(() => root.render(<Probe content={'a,b\nc,d'} filePath="table.csv" />));
  expect(buttonText()).toBe('table.csv:,');
});
