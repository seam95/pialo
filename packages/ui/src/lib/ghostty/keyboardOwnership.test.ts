import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { CapturedTerminalKeys, isTerminalAltGraphText } from './keyboardOwnership';
import { ShortcutDispatcher } from '@/lib/shortcuts/dispatcher';
import { ShortcutRegistry } from '@/lib/shortcuts/registry';
import { readTerminalSelectionAttachment, registerTerminalSelectionForChat } from '@/lib/addSelectionToChat';

const GLOBAL_NAMES = ['window', 'document', 'Element', 'HTMLElement', 'Event', 'KeyboardEvent'] as const;

describe('terminal keyboard ownership and selection shortcut', () => {
  let dom: Window;
  let saved: Map<string, PropertyDescriptor | undefined>;

  beforeEach(() => {
    dom = new Window({ url: 'http://terminal-shortcut.test' });
    saved = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: dom,
      document: dom.document,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      Event: dom.Event,
      KeyboardEvent: dom.KeyboardEvent,
    });
  });

  afterEach(async () => {
    await dom.happyDOM.close();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('CapturedTerminalKeys consumes prevented presses, repeats, and matching releases only', () => {
    const captured = new CapturedTerminalKeys();
    const press = new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, cancelable: true });
    expect(captured.consumePress(press)).toBe(false);

    press.preventDefault();
    expect(captured.consumePress(press)).toBe(true);
    const repeat = new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, repeat: true, cancelable: true });
    expect(captured.consumePress(repeat)).toBe(true);
    expect(repeat.defaultPrevented).toBe(true);
    expect(captured.consumeRelease('KeyL')).toBe(true);
    expect(captured.consumeRelease('KeyL')).toBe(false);

    const altGraph = { getModifierState: (mod: string) => mod === 'AltGraph', key: '@' };
    expect(isTerminalAltGraphText(altGraph)).toBe(true);
    expect(isTerminalAltGraphText({ getModifierState: () => false, key: 'l' })).toBe(false);
  });

  test('ShortcutDispatcher restricts actionIds and gates sequence start with canStartSequence', () => {
    const registry = new ShortcutRegistry();
    const calls: string[] = [];
    registry.register('toggle_sidebar', () => { calls.push('sidebar'); });
    registry.register('add_selection_to_chat', () => { calls.push('add_selection'); });

    let hasSelection = false;
    const dispatcher = new ShortcutDispatcher({
      registry,
      actionIds: ['add_selection_to_chat'],
      canStartSequence: () => hasSelection,
      getBinding: (actionId) => (actionId === 'add_selection_to_chat' ? 'ctrl+k l' : 'ctrl+b'),
    });

    expect(dispatcher.dispatch(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }))).toBe(false);
    expect(dispatcher.dispatch(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))).toBe(false);
    expect(dispatcher.hasActivePrefix()).toBe(false);

    hasSelection = true;
    expect(dispatcher.dispatch(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))).toBe(true);
    expect(dispatcher.dispatch(new KeyboardEvent('keydown', { key: 'l' }))).toBe(true);
    expect(calls).toEqual(['add_selection']);
  });

  test('readTerminalSelectionAttachment returns handler only when selection is present for target', () => {
    const container = document.createElement('div');
    let attached = 0;
    let selected = false;
    const unregister = registerTerminalSelectionForChat((target) => (
      target === container && selected ? () => { attached += 1; } : null
    ));

    try {
      expect(readTerminalSelectionAttachment(container)).toBeNull();
      selected = true;
      readTerminalSelectionAttachment(container)?.();
      expect(attached).toBe(1);
    } finally {
      unregister();
    }
    expect(readTerminalSelectionAttachment(container)).toBeNull();
  });
});
