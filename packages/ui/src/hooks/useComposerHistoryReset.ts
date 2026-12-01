import * as React from 'react';
import { history } from '@codemirror/commands';
import type { Compartment } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export const useComposerHistoryReset = (
  view: EditorView | null,
  compartment: Compartment,
  resetKey: string | undefined,
): void => {
  React.useEffect(() => {
    view?.dispatch({ effects: compartment.reconfigure(history()) });
  }, [compartment, resetKey, view]);
};
