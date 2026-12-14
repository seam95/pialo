import React, { act } from 'react';
import { Window } from 'happy-dom';
import { describe, expect, mock, test } from 'bun:test';

const compactedSessions: string[] = [];
const timelineOpenCalls: boolean[] = [];

mock.module('@/lib/pi/client', () => ({
  piClient: { compactSession: async (sessionId: string) => { compactedSessions.push(sessionId); } },
}));
mock.module('@/stores/useUIStore', () => ({
  useUIStore: { getState: () => ({ setTimelineDialogOpen: (open: boolean) => { timelineOpenCalls.push(open); } }) },
}));

const { createRoot } = await import('react-dom/client');
const { useComposerCompletions } = await import('./useComposerCompletions');

type Dependencies = Parameters<typeof useComposerCompletions>[0];

// SAFETY: the hook only reads these dependency fields; the doubles stand in for the hooks that own them.
const asDependencies = (value: unknown): Dependencies => value as Dependencies;

interface EditorDouble {
  value: string;
  selection: { start: number; end: number };
}

const pickCommand = async (text: string, name: string, editor: EditorDouble | null = null) => {
  const win = new Window({ url: 'http://localhost' });
  const values = { window: win, document: win.document, navigator: win.navigator, localStorage: win.localStorage, Element: win.Element, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });

  const messages: string[] = [];
  const autocompleteUpdates: { value: string; cursor: number }[] = [];
  const closeAutocomplete = mock(() => {});
  const dependencies = asDependencies({
    editorState: {
      composerRef: {
        current: editor
          ? {
            getValue: () => editor.value,
            getSelection: () => editor.selection,
            replaceRange: (from: number, to: number, insert: string, caret: number) => {
              editor.value = `${editor.value.slice(0, from)}${insert}${editor.value.slice(to)}`;
              editor.selection = { start: caret, end: caret };
            },
            focus: () => {},
          }
          : null,
      },
    },
    autocompleteState: {
      completingMentionRef: { current: false },
      closeAutocomplete,
      openAutocomplete: () => {},
      autocompleteQuery: '',
    },
    draftText: {
      confirmedMentionsRef: { current: new Set<string>() },
      composerText: { get: () => text },
      setMessage: (value: string) => { messages.push(value); },
      currentChatDraftIdentityRef: { current: null },
    },
    i18n: { t: (key: string) => key },
    mentionPaths: { toMentionPath: () => '' },
    language: { rememberSessionMentions: () => {} },
    editorActions: {
      updateAutocompleteState: (value: string, cursor: number) => { autocompleteUpdates.push({ value, cursor }); },
    },
    sessionScope: { currentSessionId: 'ses_1' },
    sendHandlers: { handleSubmitRef: { current: async () => {} } },
  });

  const container = document.createElement('div');
  const root = createRoot(container);
  const Host = () => {
    const completions = useComposerCompletions(dependencies);
    return (
      <button type="button" onClick={() => completions.handleCommandSelect({ id: name, name, source: 'builtin' })}>
        pick
      </button>
    );
  };

  try {
    await act(async () => root.render(<Host />));
    await act(async () => container.querySelector('button')?.click());
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }

  return { messages, autocompleteUpdates, closeAutocomplete };
};

describe('handleCommandSelect', () => {
  test('compacting clears the search word from the draft instead of leaving it behind', async () => {
    const calls = await pickCommand('/com', 'compact');

    expect(compactedSessions).toEqual(['ses_1']);
    expect(calls.messages).toEqual(['']);
    expect(calls.autocompleteUpdates).toEqual([{ value: '', cursor: 0 }]);
    expect(calls.closeAutocomplete).toHaveBeenCalled();
  });

  test('a command picked while the IME still owns the draft inserts into the live document', async () => {
    const calls = await pickCommand('', 'model', { value: '/mod', selection: { start: 4, end: 4 } });

    expect(calls.messages).toEqual([]);
    expect(calls.autocompleteUpdates).toEqual([{ value: '/model ', cursor: 7 }]);
    expect(calls.closeAutocomplete).toHaveBeenCalled();
  });

  test('the timeline command clears its search word too', async () => {
    const calls = await pickCommand('/tr', 'tree');

    expect(timelineOpenCalls).toEqual([true]);
    expect(calls.messages).toEqual(['']);
    expect(calls.autocompleteUpdates).toEqual([{ value: '', cursor: 0 }]);
  });

  test('file, session, and emoji picks focus the editor before editing in a single synchronous transaction', async () => {
    const win = new Window({ url: 'http://localhost' });
    const values = { window: win, document: win.document, navigator: win.navigator, localStorage: win.localStorage, Element: win.Element, IS_REACT_ACT_ENVIRONMENT: true };
    const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });

    const events: string[] = [];
    const editor = {
      value: '@src',
      selection: { start: 4, end: 4 },
      getValue: () => editor.value,
      getSelection: () => editor.selection,
      replaceRange: (from: number, to: number, insert: string, caret?: number) => {
        events.push(`replace:${insert}`);
        editor.value = `${editor.value.slice(0, from)}${insert}${editor.value.slice(to)}`;
        const next = caret ?? from + insert.length;
        editor.selection = { start: next, end: next };
      },
      focus: () => { events.push('focus'); },
    };
    const setMessageCalls: string[] = [];
    const dependencies = asDependencies({
      editorState: { composerRef: { current: editor } },
      autocompleteState: {
        completingMentionRef: { current: false },
        closeAutocomplete: () => { events.push('close'); },
        openAutocomplete: () => {},
        autocompleteQuery: 'smi',
      },
      draftText: {
        confirmedMentionsRef: { current: new Set<string>() },
        composerText: { get: () => editor.value },
        setMessage: (value: string) => { setMessageCalls.push(value); },
        currentChatDraftIdentityRef: { current: null },
      },
      i18n: { t: (key: string) => key },
      mentionPaths: { toMentionPath: () => 'src/app.ts' },
      language: { rememberSessionMentions: () => {} },
      editorActions: { updateAutocompleteState: () => {} },
      sessionScope: { currentSessionId: 'ses_1' },
      sendHandlers: { handleSubmitRef: { current: async () => {} } },
    });

    const container = document.createElement('div');
    const root = createRoot(container);
    let actions: ReturnType<typeof useComposerCompletions> | undefined;
    const Host = () => {
      actions = useComposerCompletions(dependencies);
      return null;
    };

    try {
      await act(async () => root.render(<Host />));
      actions!.handleFileSelect({ name: 'app.ts', path: '/repo/src/app.ts', relativePath: 'src/app.ts' });
      expect(events).toEqual(['focus', 'replace:@src/app.ts ', 'close']);
      expect(editor.value).toBe('@src/app.ts ');

      events.length = 0;
      editor.value = 'hi :smi';
      editor.selection = { start: 7, end: 7 };
      actions!.handleEmojiSelect('😊');
      expect(events).toEqual(['close', 'focus', 'replace:😊 ']);
      expect(editor.value).toBe('hi 😊 ');
      expect(editor.selection).toEqual({ start: 6, end: 6 });
      expect(setMessageCalls).toEqual([]);
    } finally {
      await act(async () => root.unmount());
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
      await win.happyDOM.close();
    }
  });
});
