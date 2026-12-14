import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { useInputStore } from '@/sync/input-store';
import {
  readPendingPartsForSend,
  takeOwnPendingParts,
  useHeldQueuedSendStore,
} from '@/stores/useHeldQueuedSendStore';
import { useHeldQueuedSendRestore } from './useHeldQueuedSendRestore';

let dom: Window;
let host: HTMLDivElement;
let root: Root;
const globals = new Map<string, PropertyDescriptor | undefined>();

function Probe({ draftKey, mailboxTarget }: { draftKey: string | null; mailboxTarget: string | null }) {
  useHeldQueuedSendRestore(draftKey, mailboxTarget);
  return null;
}

beforeEach(() => {
  dom = new Window({ url: 'http://localhost' });
  const values = {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(values)) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  useInputStore.getState().setPendingSyntheticParts(null, null);
  useHeldQueuedSendStore.setState({ held: {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useInputStore.getState().setPendingSyntheticParts(null, null);
  useHeldQueuedSendStore.setState({ held: {} });
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  globals.clear();
  await dom.happyDOM.close();
});

describe('useHeldQueuedSendRestore', () => {
  test('delivers held synthetic context when its draft opens, reclaims it on draft switch, and returns it when switching back', async () => {
    const recovered = { id: 'msg_ctx_1', text: 'failed conflict context', synthetic: true };
    const fresh = { text: 'untagged fresh note', synthetic: true };
    useHeldQueuedSendStore.getState().hold('draft_a', { synthetic: [recovered] });
    useInputStore.getState().setPendingSyntheticParts([fresh], null);

    await act(async () => root.render(<Probe draftKey="draft_b" mailboxTarget={null} />));
    expect(useInputStore.getState().getPendingSyntheticParts(null)).toEqual([fresh]);

    await act(async () => root.render(<Probe draftKey="draft_a" mailboxTarget={null} />));
    expect(useInputStore.getState().getPendingSyntheticParts(null)).toEqual([fresh, recovered]);
    expect(useHeldQueuedSendStore.getState().held['draft_a']).toBeUndefined();

    await act(async () => root.render(<Probe draftKey="draft_b" mailboxTarget={null} />));
    expect(useInputStore.getState().getPendingSyntheticParts(null)).toEqual([fresh]);
    expect(useHeldQueuedSendStore.getState().held['draft_a']?.synthetic).toEqual([recovered]);

    await act(async () => root.render(<Probe draftKey="draft_a" mailboxTarget={null} />));
    expect(useInputStore.getState().getPendingSyntheticParts(null)).toEqual([fresh, recovered]);
  });

  test('readPendingPartsForSend and takeOwnPendingParts capture held parts even before the restore effect flushes', () => {
    const heldPart = { id: 'msg_ctx_held', text: 'held before effect', synthetic: true };
    const slotPart = { text: 'already in slot', synthetic: true };
    useHeldQueuedSendStore.getState().hold('draft_a', { synthetic: [heldPart] });
    useInputStore.getState().setPendingSyntheticParts([slotPart], null);

    const snapshot = readPendingPartsForSend(null, 'draft_a');
    expect(snapshot).toEqual([slotPart, heldPart]);

    const taken = takeOwnPendingParts(
      snapshot,
      useInputStore.getState().consumePendingSyntheticParts(null, snapshot),
      'draft_a',
    );
    expect(taken).toEqual([slotPart, heldPart]);
    expect(useInputStore.getState().getPendingSyntheticParts(null)).toBeNull();
    expect(useHeldQueuedSendStore.getState().held['draft_a']).toBeUndefined();
  });
});
