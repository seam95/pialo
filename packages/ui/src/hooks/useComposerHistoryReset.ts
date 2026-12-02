import * as React from 'react';
import { history } from '@codemirror/commands';
import type { Compartment } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

const lastResetKeyByView = new WeakMap<EditorView, string | undefined>();

export const useComposerHistoryReset = (
  view: EditorView | null,
  compartment: Compartment,
  resetKey: string | undefined,
): void => {
  React.useEffect(() => {
    if (!view) return;
    if (!lastResetKeyByView.has(view)) {
      lastResetKeyByView.set(view, resetKey);
      return;
    }
    if (lastResetKeyByView.get(view) === resetKey) return;
    lastResetKeyByView.set(view, resetKey);
    view.dispatch({ effects: compartment.reconfigure([]) });
    view.dispatch({ effects: compartment.reconfigure(history()) });
  }, [compartment, resetKey, view]);
};
