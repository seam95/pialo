import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import {
  groupExpansionKey,
  groupPreviewAllKey,
  turnDeepExpansionKey,
} from '../lib/turns/timelineRows';
import { useTurnExpansion } from './useTurnExpansion';

type ExpansionApi = ReturnType<typeof useTurnExpansion>;

describe('useTurnExpansion', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let latest: ExpansionApi | null = null;
  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'IS_REACT_ACT_ENVIRONMENT'];
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const Harness = ({ mode, sessionKey = 'session-a' }: { mode: string; sessionKey?: string }) => {
    latest = useTurnExpansion(mode, sessionKey);
    return null;
  };

  beforeEach(async () => {
    windowInstance = new Window();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  });

  afterEach(async () => {
    latest = null;
    try {
      await act(async () => root.unmount());
    } finally {
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  test('a default-expanded turn collapses on the first toggle', async () => {
    await act(async () => root.render(<Harness mode="collapsed-test-default" />));
    if (!latest) throw new Error('Missing expansion API');

    await act(async () => latest!.toggleTurnActivity('turn-1', true));
    expect(latest!.turnExpansion.get('turn-1')).toBe(false);

    await act(async () => latest!.toggleTurnActivity('turn-1', false));
    expect(latest!.turnExpansion.get('turn-1')).toBe(true);
  });

  test('changing the activity mode clears manual expansion', async () => {
    await act(async () => root.render(<Harness mode="collapsed-test-clear" />));
    if (!latest) throw new Error('Missing expansion API');

    await act(async () => latest!.toggleTurnActivity('turn-2', true));
    expect(latest!.turnExpansion.get('turn-2')).toBe(false);

    await act(async () => root.render(<Harness mode="summary-test-clear" />));
    expect(latest!.turnExpansion.size).toBe(0);
  });

  test('alt-expand sets deep expansion, overrides closed groups, keeps independent choices, and clears deep on close', async () => {
    await act(async () => root.render(<Harness mode="standard-deep" sessionKey="s-deep" />));
    const closedGroup = groupExpansionKey('turn-d', 'g-closed');
    const openedGroup = groupExpansionKey('turn-d', 'g-open');
    const laterClosedGroup = groupExpansionKey('turn-d', 'g-later');

    await act(async () => latest!.toggleTurnActivity(closedGroup, true));
    await act(async () => latest!.toggleTurnActivity(openedGroup, false));
    const closedPreview = groupPreviewAllKey('turn-d', 'g-live');
    await act(async () => latest!.toggleTurnActivity(closedPreview, true));
    expect(latest!.turnExpansion.get(closedGroup)).toBe(false);
    expect(latest!.turnExpansion.get(closedPreview)).toBe(false);
    expect(latest!.turnExpansion.get(openedGroup)).toBe(true);

    await act(async () => latest!.toggleTurnActivity('turn-d', false, { deep: true }));
    expect(latest!.turnExpansion.get('turn-d')).toBe(true);
    expect(latest!.turnExpansion.get(turnDeepExpansionKey('turn-d'))).toBe(true);
    expect(latest!.turnExpansion.has(closedGroup)).toBe(false);
    expect(latest!.turnExpansion.has(closedPreview)).toBe(false);
    expect(latest!.turnExpansion.get(openedGroup)).toBe(true);

    await act(async () => latest!.toggleTurnActivity(laterClosedGroup, true));
    expect(latest!.turnExpansion.get(laterClosedGroup)).toBe(false);

    await act(async () => latest!.toggleTurnActivity('turn-d', true));
    expect(latest!.turnExpansion.get('turn-d')).toBe(false);
    expect(latest!.turnExpansion.has(turnDeepExpansionKey('turn-d'))).toBe(false);
    expect(latest!.turnExpansion.get(openedGroup)).toBe(true);
    expect(latest!.turnExpansion.get(laterClosedGroup)).toBe(false);
  });

  test('alt-click on a normally expanded turn enters deep expansion before closing', async () => {
    await act(async () => root.render(<Harness mode="standard-deep-open" sessionKey="s-deep-open" />));
    const closedGroup = groupExpansionKey('turn-o', 'g1');
    await act(async () => latest!.toggleTurnActivity('turn-o', false));
    await act(async () => latest!.toggleTurnActivity(closedGroup, true));
    await act(async () => latest!.toggleTurnActivity('turn-o', true, { deep: true }));
    expect(latest!.turnExpansion.get('turn-o')).toBe(true);
    expect(latest!.turnExpansion.get(turnDeepExpansionKey('turn-o'))).toBe(true);
    expect(latest!.turnExpansion.has(closedGroup)).toBe(false);
  });

  test('tracks group and preview-all keys independently per session and restores on revisit', async () => {
    await act(async () => root.render(<Harness mode="standard-sessions" sessionKey="session-1" />));
    const previewKey = groupPreviewAllKey('turn-1', 'm1:read-1');
    const groupKey = groupExpansionKey('turn-1', 'm1:read-1');

    await act(async () => latest!.toggleTurnActivity(previewKey, false));
    await act(async () => latest!.toggleTurnActivity(groupKey, true));
    expect(latest!.turnExpansion.get(previewKey)).toBe(true);
    expect(latest!.turnExpansion.get(groupKey)).toBe(false);

    await act(async () => root.render(<Harness mode="standard-sessions" sessionKey="session-2" />));
    expect(latest!.turnExpansion.size).toBe(0);
    await act(async () => latest!.toggleTurnActivity(groupKey, false));
    expect(latest!.turnExpansion.get(groupKey)).toBe(true);

    await act(async () => root.render(<Harness mode="standard-sessions" sessionKey="session-1" />));
    expect(latest!.turnExpansion.get(previewKey)).toBe(true);
    expect(latest!.turnExpansion.get(groupKey)).toBe(false);
  });
});
