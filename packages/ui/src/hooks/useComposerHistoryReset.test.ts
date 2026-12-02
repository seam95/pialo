import { describe, expect, test } from 'bun:test';
import { history, undo } from '@codemirror/commands';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { useComposerHistoryReset } from './useComposerHistoryReset';

describe('useComposerHistoryReset', () => {
  test('clears undo history on resetKey transitions while preserving undo for subsequent edits', async () => {
    const dom = new Window({ url: 'http://localhost/' });
    const originals = new Map<string, PropertyDescriptor | undefined>();
    const globals = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      Text: dom.Text,
      MutationObserver: dom.MutationObserver,
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(globals)) {
      originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }

    const compartment = new Compartment();
    const editorHost = document.createElement('div');
    const reactHost = document.createElement('div');
    document.body.append(editorHost, reactHost);

    const view = new EditorView({
      parent: editorHost,
      state: EditorState.create({
        doc: 'initial',
        extensions: [compartment.of(history())],
      }),
    });

    const Probe = ({ resetKey }: { resetKey: string }) => {
      useComposerHistoryReset(view, compartment, resetKey);
      return null;
    };

    const root = createRoot(reactHost);
    try {
      await act(async () => {
        root.render(React.createElement(Probe, { resetKey: 'session-1' }));
      });

      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'draft one' } });
      expect(view.state.doc.toString()).toBe('draft one');

      await act(async () => {
        root.render(React.createElement(Probe, { resetKey: 'session-2' }));
      });

      expect(undo(view)).toBe(false);
      expect(view.state.doc.toString()).toBe('draft one');

      view.dispatch({ changes: { from: view.state.doc.length, to: view.state.doc.length, insert: ' next' } });
      expect(view.state.doc.toString()).toBe('draft one next');
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe('draft one');
    } finally {
      await act(async () => root.unmount());
      view.destroy();
      await dom.happyDOM.abort();
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
});
