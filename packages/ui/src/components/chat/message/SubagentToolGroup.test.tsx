import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { ToolPart as ToolPartType } from '@/lib/pi/model';

const dom = new Window({ url: 'http://subagent-group.test', width: 1280, height: 800 });
const GLOBAL_NAMES = [
  'window', 'document', 'location', 'navigator', 'localStorage', 'HTMLElement', 'HTMLButtonElement',
  'Element', 'Node', 'Text', 'SVGElement', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent',
  'KeyboardEvent', 'DOMRect', 'MutationObserver', 'ResizeObserver', 'getComputedStyle',
  'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
] as const;

const savedGlobals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const [name, value] of Object.entries({
  window: dom, document: dom.document, location: dom.location, navigator: dom.navigator,
  localStorage: dom.localStorage, HTMLElement: dom.HTMLElement, HTMLButtonElement: dom.HTMLButtonElement,
  Element: dom.Element, Node: dom.Node, Text: dom.Text, SVGElement: dom.SVGElement,
  Event: dom.Event, CustomEvent: dom.CustomEvent, MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent ?? dom.MouseEvent, KeyboardEvent: dom.KeyboardEvent,
  DOMRect: dom.DOMRect, MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { SyncProvider } = await import('@/sync/sync-context');
const { SubagentToolGroup } = await import('./SubagentToolGroup');

const makeSubagentTool = (id: string, status: 'pending' | 'running' | 'completed' | 'error', description: string): ToolPartType => ({
  id,
  sessionID: 'ses_parent',
  messageID: 'msg_1',
  type: 'tool',
  callID: id,
  tool: 'agent',
  state: status === 'completed'
    ? { status: 'completed', input: { role: 'Explore', description }, output: 'Done', time: { start: 1, end: 2 } }
    : status === 'error'
      ? { status: 'error', input: { role: 'Explore', description }, error: 'Boom', time: { start: 1, end: 2 } }
      : status === 'running'
        ? { status: 'running', input: { role: 'Explore', description }, time: { start: 1 } }
        : { status: 'pending', input: { role: 'Explore', description }, raw: '' },
});

describe('SubagentToolGroup', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  afterAll(async () => {
    await dom.happyDOM.close();
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const renderGroup = async (parts: ToolPartType[]) => {
    await act(async () => {
      root.render(
        <SyncProvider sdk={{}} directory="/repo">
          <I18nProvider>
            <TooltipProvider>
              <SubagentToolGroup
                parts={parts}
                groupId="grp-1"
                expandedTools={new Set()}
                onToggleTool={() => undefined}
                isMobile={false}
                alwaysShowActions={false}
                onShowPopup={() => undefined}
              />
            </TooltipProvider>
          </I18nProvider>
        </SyncProvider>,
      );
    });
  };

  test('starts collapsed when all subagents completed and toggles open on click', async () => {
    await renderGroup([
      makeSubagentTool('t1', 'completed', 'Inspect auth'),
      makeSubagentTool('t2', 'completed', 'Inspect billing'),
    ]);

    const trigger = host.querySelector<HTMLButtonElement>('[data-subagent-tool-group="grp-1"] > button[aria-expanded]');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(trigger?.textContent).toContain('2 subagents');

    await act(async () => { trigger?.click(); });
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('Inspect auth');
    expect(host.textContent).toContain('Inspect billing');
  });

  test('starts expanded when any subagent is running or failed', async () => {
    await renderGroup([
      makeSubagentTool('t1', 'completed', 'Inspect auth'),
      makeSubagentTool('t2', 'running', 'Inspect routes'),
      makeSubagentTool('t3', 'error', 'Inspect cache'),
    ]);

    const trigger = host.querySelector<HTMLButtonElement>('[data-subagent-tool-group="grp-1"] > button[aria-expanded]');
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger?.textContent).toContain('1 running');
    expect(trigger?.textContent).toContain('1 failed');
    expect(host.textContent).toContain('Inspect routes');
    expect(host.textContent).toContain('Inspect cache');
  });
});
