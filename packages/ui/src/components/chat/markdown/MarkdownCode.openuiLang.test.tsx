/**
 * An `openui-lang` fence reaches `MarkdownUiBlock` only through Streamdown's
 * renderers, which Streamdown reaches only from its own code component.
 * `MarkdownCode` overrides that component, so it has to hand the fence back.
 * Missing that hand-over showed the program as code in assistant replies and
 * image exports.
 */
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React from 'react';

const browser = new Window({ url: 'http://localhost/' });
browser.document.write('<!doctype html><html><head></head><body></body></html>');
Object.assign(globalThis, {
  window: browser, document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent,
  navigator: browser.navigator, localStorage: browser.localStorage, sessionStorage: browser.sessionStorage,
  HTMLElement: browser.HTMLElement, HTMLAnchorElement: browser.HTMLAnchorElement, Element: browser.Element,
  Node: browser.Node, Text: browser.Text, SVGElement: browser.SVGElement, customElements: browser.customElements,
  MutationObserver: browser.MutationObserver, DOMParser: browser.DOMParser, XMLSerializer: browser.XMLSerializer,
  IntersectionObserver: browser.IntersectionObserver, ResizeObserver: browser.ResizeObserver,
});
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
void React;

const { drawsInRenderer } = await import('./rendererLanguages');
const { renderMarkdownForExport } = await import('./renderMarkdownForExport');

test('openui-lang is handed to its renderer only where blocks draw', () => {
  expect(drawsInRenderer('openui-lang', true, undefined)).toBe(true);
  expect(drawsInRenderer('openui-lang', false, 'image')).toBe(true);
  expect(drawsInRenderer('openui-lang', false, 'copy')).toBe(false);
  expect(drawsInRenderer('openui-lang', false, undefined)).toBe(false);
  expect(drawsInRenderer('mermaid', false, undefined)).toBe(true);
  expect(drawsInRenderer('typescript', true, 'image')).toBe(false);
});

test('an image export draws an openui-lang fence as a block', async () => {
  const node = await renderMarkdownForExport(
    '```openui-lang\nroot = Stack([items])\nitems = Table(["a", "b"], [["1", "2"]])\n```',
    { purpose: 'image' },
  );
  expect(node.querySelector('[data-tr-ui-block]')).not.toBe(null);
  expect(node.querySelector('[data-streamdown="code-block"]')).toBe(null);
}, 30000);

test('a prompt image export keeps openui-lang as source code instead of rendering a block', async () => {
  const node = await renderMarkdownForExport(
    '```openui-lang\nroot = Stack([items])\nitems = Table(["a", "b"], [["1", "2"]])\n```',
    { purpose: 'image', prompt: true },
  );
  expect(node.querySelector('[data-tr-ui-block]')).toBe(null);
  expect(node.textContent).toContain('root = Stack([items])');
}, 30000);
