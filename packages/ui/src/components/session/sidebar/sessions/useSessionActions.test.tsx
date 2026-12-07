import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@/lib/pi/model';
import { PiWsError } from '@/lib/pi/ws-client';
import { recordSessionActionFailure, resetSessionActionFailures } from '@/sync/session-action-failures';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { I18nProvider } from '@/lib/i18n';
import { DeletionScope, SubsessionPolicyChoice, type DeleteSessionConfirmState } from '../shell/ConfirmDialogs';
import { createDeletionFlow, hasSubsessionsToChooseFor } from './sessionSubtreeActions';
import { useSessionActions } from './useSessionActions';
import { installHookTestDom } from '../test-utils/testDom';

const session = (id: string): Session => ({
  id,
  projectID: 'project',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  title: id,
  directory: '/workspace',
  time: { created: 1, updated: 1 },
});

describe('explicit session row behavior', () => {
  test('shares edit and menu state across project and Recent render contexts', async () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    type SharedRowCapture = {
      actions?: ReturnType<typeof useSessionActions>;
      editingId?: string | null;
      editingRowKey?: string | null;
      editTitle?: string;
      menuKey?: string | null;
      setMenuKey?: (key: string | null) => void;
      project?: { editingId: string | null; editTitle: string; menuKey: string | null };
      recent?: { editingId: string | null; editTitle: string; menuKey: string | null };
    };
    const capture: SharedRowCapture = {};
    const RowConsumer = ({ context, editingId, editTitle, menuKey }: {
      context: 'project' | 'recent';
      editingId: string | null;
      editTitle: string;
      menuKey: string | null;
    }) => {
      capture[context] = { editingId, editTitle, menuKey };
      return null;
    };
    const Harness = () => {
      const [editingId, setEditingId] = React.useState<string | null>(null);
      const [editingRowKey, setEditingRowKey] = React.useState<string | null>(null);
      const [editTitle, setEditTitle] = React.useState('');
      const [menuKey, setMenuKey] = React.useState<string | null>(null);
      const [confirmation, setConfirmation] = React.useState<DeleteSessionConfirmState>(null);
      capture.actions = useSessionActions({
        mobileVariant: false,
        allowReselect: false,
        descendantIds: [],
        setDeleteSessionConfirm: setConfirmation,
        deleteSessionConfirm: confirmation,
        editingId,
        setEditingId,
        setEditingRowKey,
        editingSessionId: 'same-session',
        editingOccurrenceKey: 'project:session:same-session',
        editTitle,
        setEditTitle,
      });
      capture.editingId = editingId;
      capture.editingRowKey = editingRowKey;
      capture.editTitle = editTitle;
      capture.menuKey = menuKey;
      capture.setMenuKey = setMenuKey;
      return React.createElement(React.Fragment, null,
        React.createElement(RowConsumer, { context: 'project', editingId, editTitle, menuKey }),
        React.createElement(RowConsumer, { context: 'recent', editingId, editTitle, menuKey }),
      );
    };
    try {
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(Harness))));
      await act(async () => capture.actions!.handleSessionDoubleClick('same-session', 'Shared title'));
      expect(capture.editingId).toBe('same-session');
      expect(capture.editingRowKey).toBe('project:session:same-session');
      expect(capture.editTitle).toBe('Shared title');
      expect(capture.project).toEqual(capture.recent);
      await act(async () => capture.setMenuKey!('recent:active:same-session'));
      expect(capture.menuKey).toBe('recent:active:same-session');
      expect(capture.project).toEqual(capture.recent);
    } finally {
      await act(async () => root.unmount());
      dom.restore();
    }
  });

  test('saving an unchanged row title does not write a manual rename', async () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    const original = useSessionUIStore.getState();
    const calls: Array<{ sessionId: string; title: string }> = [];
    useSessionUIStore.setState({
      updateSessionTitle: async (sessionId, title) => {
        calls.push({ sessionId, title });
      },
    });
    const capture: { actions?: ReturnType<typeof useSessionActions> } = {};
    const Harness = () => {
      const [editingId, setEditingId] = React.useState<string | null>(null);
      const [, setEditingRowKey] = React.useState<string | null>(null);
      const [editTitle, setEditTitle] = React.useState('');
      const [confirmation, setConfirmation] = React.useState<DeleteSessionConfirmState>(null);
      capture.actions = useSessionActions({
        mobileVariant: false,
        allowReselect: false,
        descendantIds: [],
        setDeleteSessionConfirm: setConfirmation,
        deleteSessionConfirm: confirmation,
        editingId,
        setEditingId,
        setEditingRowKey,
        editingSessionId: 'same-session',
        editingOccurrenceKey: 'project:session:same-session',
        editTitle,
        setEditTitle,
      });
      return null;
    };
    try {
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(Harness))));
      await act(async () => capture.actions!.handleSessionDoubleClick('same-session', 'Shared title'));
      await act(async () => { await capture.actions!.handleSaveEdit('Shared title'); });
      expect(calls).toEqual([]);
      await act(async () => capture.actions!.handleSessionDoubleClick('same-session', 'Shared title'));
      await act(async () => { await capture.actions!.handleSaveEdit('Renamed'); });
      expect(calls).toEqual([{ sessionId: 'same-session', title: 'Renamed' }]);
    } finally {
      await act(async () => root.unmount());
      useSessionUIStore.setState({ updateSessionTitle: original.updateSessionTitle });
      dom.restore();
    }
  });

  test('asks before archiving a session with subsessions and archives them together by default', async () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    const original = useSessionUIStore.getState();
    const archivedCalls: string[][] = [];
    useSessionUIStore.setState({
      archiveSessions: async (ids) => {
        archivedCalls.push(ids);
        return { archivedIds: ids, failedIds: [] };
      },
    });
    const descendants = ['child-a', 'child-b'];
    type ConfirmationCapture = {
      actions?: ReturnType<typeof useSessionActions>;
      confirmation?: DeleteSessionConfirmState;
      setConfirmation?: (value: DeleteSessionConfirmState) => void;
    };
    const capture: ConfirmationCapture = {};
    const openReadyFlow = async () => {
      const flow = createDeletionFlow({
        preview: async () => ({
          version: 'v1',
          sessions: [
            { sessionId: 'root', directory: '/workspace', title: 'root', archived: false },
            { sessionId: 'child-a', directory: '/workspace', title: 'child-a', archived: false },
            { sessionId: 'child-b', directory: '/workspace', title: 'child-b', archived: false },
          ],
          subsessionCount: 2,
        }),
        confirm: async () => ({ kind: 'failed', error: new Error('not used for archive') }),
      });
      await flow.open([{ sessionId: 'root', directory: '/workspace' }]);
      return flow;
    };
    const Harness = () => {
      const [editingId, setEditingId] = React.useState<string | null>(null);
      const [, setEditingRowKey] = React.useState<string | null>(null);
      const [editTitle, setEditTitle] = React.useState('');
      const [confirmation, setConfirmation] = React.useState<DeleteSessionConfirmState>(null);
      capture.confirmation = confirmation;
      capture.setConfirmation = setConfirmation;
      capture.actions = useSessionActions({
        mobileVariant: false,
        allowReselect: false,
        descendantIds: descendants,
        setDeleteSessionConfirm: setConfirmation,
        deleteSessionConfirm: confirmation,
        editingId,
        setEditingId,
        setEditingRowKey,
        editingSessionId: 'root',
        editingOccurrenceKey: 'project:session:root',
        editTitle,
        setEditTitle,
      });
      return null;
    };
    try {
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(Harness))));
      await act(async () => capture.actions!.handleDeleteSession(session('root')));
      expect(capture.confirmation?.archivedBucket).toBe(false);
      expect(capture.confirmation?.subsessionPolicy).toBe('cascade');
      capture.confirmation?.flow.close();
      const flow = await openReadyFlow();
      await act(async () => capture.setConfirmation!({ ...capture.confirmation!, flow }));
      await act(async () => { await capture.actions!.confirmDeleteSession(); });
      expect(archivedCalls).toEqual([['root', 'child-a', 'child-b']]);
    } finally {
      await act(async () => root.unmount());
      useSessionUIStore.setState({ archiveSessions: original.archiveSessions });
      dom.restore();
    }
  });

  test('opens the confirmation dialog for hard delete with subsessions even when a quick delete asks to skip it', async () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    const original = useSessionUIStore.getState();
    useSessionUIStore.setState({
      deleteSession: async (id) => {
        recordSessionActionFailure(id, new PiWsError('session.delete', 'This session has subsessions.', 'DELETE_CONFIRMATION_REQUIRED'));
        return false;
      },
    });
    type HardDeleteCapture = {
      actions?: ReturnType<typeof useSessionActions>;
      confirmation?: DeleteSessionConfirmState;
    };
    const capture: HardDeleteCapture = {};
    const Harness = ({ descendants }: { descendants: string[] }) => {
      const [editingId, setEditingId] = React.useState<string | null>(null);
      const [, setEditingRowKey] = React.useState<string | null>(null);
      const [editTitle, setEditTitle] = React.useState('');
      const [confirmation, setConfirmation] = React.useState<DeleteSessionConfirmState>(null);
      capture.confirmation = confirmation;
      capture.actions = useSessionActions({
        mobileVariant: false,
        allowReselect: false,
        descendantIds: descendants,
        setDeleteSessionConfirm: setConfirmation,
        deleteSessionConfirm: confirmation,
        editingId,
        setEditingId,
        setEditingRowKey,
        editingSessionId: 'root',
        editingOccurrenceKey: 'project:session:root',
        editTitle,
        setEditTitle,
      });
      return null;
    };
    try {
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(Harness, { descendants: ['child-a'] }))));
      await act(async () => capture.actions!.handleDeleteSession(session('root'), { hardDelete: true, skipConfirm: true }));
      expect(capture.confirmation?.descendantIds).toEqual(['child-a']);
      expect(capture.confirmation?.flow).not.toBeNull();
      capture.confirmation?.flow?.close();
    } finally {
      await act(async () => root.unmount());
      useSessionUIStore.setState({ deleteSession: original.deleteSession });
      resetSessionActionFailures();
      dom.restore();
    }
  });

  test('always asks before a hard delete that has no subsessions', async () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    const original = useSessionUIStore.getState();
    const deleteCalls: string[] = [];
    useSessionUIStore.setState({
      deleteSession: async (id) => {
        deleteCalls.push(id);
        return true;
      },
    });
    type HardDeleteCapture = {
      actions?: ReturnType<typeof useSessionActions>;
      confirmation?: DeleteSessionConfirmState;
    };
    const capture: HardDeleteCapture = {};
    const Harness = () => {
      const [editingId, setEditingId] = React.useState<string | null>(null);
      const [, setEditingRowKey] = React.useState<string | null>(null);
      const [editTitle, setEditTitle] = React.useState('');
      const [confirmation, setConfirmation] = React.useState<DeleteSessionConfirmState>(null);
      capture.confirmation = confirmation;
      capture.actions = useSessionActions({
        mobileVariant: false,
        allowReselect: false,
        descendantIds: [],
        setDeleteSessionConfirm: setConfirmation,
        deleteSessionConfirm: confirmation,
        editingId,
        setEditingId,
        setEditingRowKey,
        editingSessionId: 'root',
        editingOccurrenceKey: 'project:session:root',
        editTitle,
        setEditTitle,
      });
      return null;
    };
    try {
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(Harness))));
      await act(async () => capture.actions!.handleDeleteSession(session('root'), { hardDelete: true }));
      await act(async () => capture.actions!.handleDeleteSession(session('root'), { archivedBucket: true }));
      expect(deleteCalls).toEqual([]);
      expect(capture.confirmation?.session.id).toBe('root');
      capture.confirmation?.flow?.close();
    } finally {
      await act(async () => root.unmount());
      useSessionUIStore.setState({ deleteSession: original.deleteSession });
      resetSessionActionFailures();
      dom.restore();
    }
  });

  test('offers the subsession policy when the preview finds children the client tree misses', () => {
    expect(hasSubsessionsToChooseFor(0, 1)).toBe(true);
    expect(hasSubsessionsToChooseFor(2, 0)).toBe(true);
    expect(hasSubsessionsToChooseFor(0, 0)).toBe(false);
  });

  test('delete confirm defaults to detaching subsessions and allows switching to cascade delete', async () => {
    const dom = new Window({ url: 'http://localhost/' });
    const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
    const domValues = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      Event: dom.Event,
      MouseEvent: dom.MouseEvent,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(domValues)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    type Capture = {
      actions?: ReturnType<typeof useSessionActions>;
      confirmation?: DeleteSessionConfirmState;
      setConfirmation?: (value: DeleteSessionConfirmState) => void;
    };
    const capture: Capture = {};
    type ConfirmPolicyInput = { subsessionPolicy?: 'delete' | 'detach' };
    const confirmCalls: ConfirmPolicyInput[] = [];
    const makeFlow = async () => {
      const flow = createDeletionFlow({
        preview: async () => ({
          version: 'v1',
          sessions: [
            { sessionId: 'root', directory: '/workspace', title: 'root', archived: false },
            { sessionId: 'child', directory: '/workspace', title: 'child', archived: false },
          ],
          subsessionCount: 1,
        }),
        confirm: async (input) => {
          const entry: ConfirmPolicyInput = {};
          if (input.subsessionPolicy !== undefined) entry.subsessionPolicy = input.subsessionPolicy;
          confirmCalls.push(entry);
          return { kind: 'deleted', deletedIds: ['root', 'child'] };
        },
      });
      await flow.open([{ sessionId: 'root', directory: '/workspace' }]);
      return flow;
    };
    const Harness = () => {
      const [editingId, setEditingId] = React.useState<string | null>(null);
      const [, setEditingRowKey] = React.useState<string | null>(null);
      const [editTitle, setEditTitle] = React.useState('');
      const [confirmation, setConfirmation] = React.useState<DeleteSessionConfirmState>(null);
      capture.confirmation = confirmation;
      capture.setConfirmation = setConfirmation;
      capture.actions = useSessionActions({
        mobileVariant: false,
        allowReselect: false,
        descendantIds: ['child'],
        setDeleteSessionConfirm: setConfirmation,
        deleteSessionConfirm: confirmation,
        editingId,
        setEditingId,
        setEditingRowKey,
        editingSessionId: 'root',
        editingOccurrenceKey: 'project:session:root',
        editTitle,
        setEditTitle,
      });
      return confirmation
        ? React.createElement(SubsessionPolicyChoice, {
          value: confirmation.subsessionPolicy ?? (confirmation.archivedBucket ? 'detach' : 'cascade'),
          hardDelete: confirmation.archivedBucket,
          onChange: (next) => setConfirmation({ ...confirmation, subsessionPolicy: next }),
        })
        : null;
    };
    try {
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(Harness))));
      await act(async () => capture.actions!.handleDeleteSession(session('root'), { hardDelete: true }));
      expect(capture.confirmation?.subsessionPolicy).toBe('detach');
      capture.confirmation?.flow?.close();

      const flow = await makeFlow();
      await act(async () => capture.setConfirmation!({ ...capture.confirmation!, flow }));
      const radios = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
      expect(radios).toHaveLength(2);
      expect(radios[0]?.checked).toBe(true);
      await act(async () => radios[1]?.click());
      expect(capture.confirmation?.subsessionPolicy).toBe('cascade');
      await act(async () => { await capture.actions!.confirmDeleteSession(); });
      expect(confirmCalls).toEqual([{ subsessionPolicy: 'delete' }]);

      await act(async () => capture.actions!.handleDeleteSession(session('root'), { hardDelete: true }));
      capture.confirmation?.flow?.close();
      const defaultFlow = await makeFlow();
      await act(async () => capture.setConfirmation!({ ...capture.confirmation!, flow: defaultFlow }));
      await act(async () => { await capture.actions!.confirmDeleteSession(); });
      expect(confirmCalls).toEqual([{ subsessionPolicy: 'delete' }, { subsessionPolicy: 'detach' }]);
    } finally {
      await act(async () => root.unmount());
      await dom.happyDOM.close();
      for (const [key, descriptor] of savedGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  test('DeletionScope shows a retry action when loading the preview fails', async () => {
    const dom = new Window({ url: 'http://localhost/' });
    const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
    const domValues = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      Event: dom.Event,
      MouseEvent: dom.MouseEvent,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(domValues)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let attempts = 0;
    const flow = createDeletionFlow({
      preview: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('temporary network error');
        return {
          version: 'v2',
          sessions: [
            { sessionId: 'root', directory: '/workspace', title: 'root', archived: false },
            { sessionId: 'child', directory: '/workspace', title: 'child', archived: false },
          ],
          subsessionCount: 1,
        };
      },
      confirm: async () => ({ kind: 'deleted', deletedIds: ['child', 'root'] }),
    });
    try {
      await flow.open([{ sessionId: 'root', directory: '/workspace' }]);
      await act(async () => root.render(React.createElement(I18nProvider, null, React.createElement(DeletionScope, { flow }))));
      const retryButton = container.querySelector('button');
      expect(retryButton?.textContent?.trim()).toBe('Retry');
      await act(async () => {
        retryButton?.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(attempts).toBe(2);
      expect(flow.read().phase).toBe('ready');
      expect(container.textContent).toContain('child');
    } finally {
      flow.close();
      await act(async () => root.unmount());
      await dom.happyDOM.close();
      for (const [key, descriptor] of savedGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });
});
