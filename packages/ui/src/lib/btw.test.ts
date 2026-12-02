import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { Message, Metadata, Part, Session } from '@/lib/pi/model';
import type { MessagePage } from '@/lib/pi/client';
import type { StartBtwInput } from './btw';
import { normalizePath } from '@/lib/pathNormalization';
import { getRuntimeKey } from '@/lib/runtime-switch';

type ForkOptions = { entryId?: string; before?: string; directory?: string | null };
let sessionTreeLeafId: string | null = 'entry-leaf';
let safeForkEntryId: string | null | undefined;
const treeReads: Array<{ sessionId: string; directory: string | null | undefined }> = [];
// Stands in for the 404 the host answers when a fork's `before` names a record it does not hold.
const forkBeforeNotFound = new Error('session.fork failed (404): message not found');
let forkSessionImpl: (sessionId: string, options?: ForkOptions) => Promise<Session>;
let getSessionMessagesImpl: (id: string, options?: { limit?: number }, directory?: string | null) => Promise<MessagePage>;
let sendMessageImpl: (...args: unknown[]) => Promise<unknown>;
let deleteSessionImpl: (sessionId: string) => Promise<boolean>;
let updateSessionTitleImpl: (sessionId: string, title: string) => Promise<void>;
let patchSessionMetadataImpl: (
  sessionId: string,
  directory: string | null | undefined,
  updater: (metadata: Record<string, unknown>) => Record<string, unknown>,
) => Promise<Session>;
const registeredDirectories: string[] = [];
const upsertedSessions: unknown[] = [];
const childStoreSessions: Session[] = [];
const currentSessionSwitches: string[] = [];
const metadataPatches: Array<{ sessionId: string; result: Record<string, unknown> }> = [];
const sessionMessageReads: string[] = [];

mock.module('@/lib/pi/client', () => ({
  isPiNotFound: (error: Error) => error === forkBeforeNotFound,
  piClient: {
    forkSession: (sessionId: string, options?: ForkOptions) => forkSessionImpl(sessionId, options),
    getSessionTree: (sessionId: string, directory?: string | null) => {
      treeReads.push({ sessionId, directory });
      return Promise.resolve({ tree: [], leafId: sessionTreeLeafId, safeForkEntryId });
    },
    getSessionMessages: (id: string, options?: { limit?: number }, directory?: string | null) => {
      sessionMessageReads.push(id);
      return getSessionMessagesImpl(id, options, directory);
    },
  },
}));
// The action re-exports this class; the panel only reads it to name the failure.
class NothingToForkError extends Error {
  constructor() {
    super('Nothing to fork yet: the branch has no entry');
    this.name = 'NothingToForkError';
  }
}
mock.module('@/sync/session-actions', () => ({
  NothingToForkError,
  waitForConnectionOrThrow: () => Promise.resolve(),
  deleteSession: (sessionId: string) => deleteSessionImpl(sessionId),
  updateSessionTitle: (sessionId: string, title: string) => updateSessionTitleImpl(sessionId, title),
  patchSessionMetadata: (
    sessionId: string,
    directory: string | null | undefined,
    updater: (metadata: Record<string, unknown>) => Record<string, unknown>,
  ) => patchSessionMetadataImpl(sessionId, directory, updater),
}));
mock.module('@/sync/session-ui-store', () => ({
  useSessionUIStore: {
    getState: () => ({
      sendMessage: (...args: unknown[]) => sendMessageImpl(...args),
      setCurrentSession: (sessionId: string) => { currentSessionSwitches.push(sessionId); },
    }),
  },
}));
mock.module('@/stores/useGlobalSessionsStore', () => ({
  useGlobalSessionsStore: { getState: () => ({ upsertSession: (session: unknown) => { upsertedSessions.push(session); } }) },
}));
mock.module('@/sync/sync-refs', () => ({
  registerSessionDirectory: (sessionId: string, directory: string) => { registeredDirectories.push(`${sessionId}:${directory}`); },
  getAllSyncSessionMap: () => new Map(),
  getSyncChildStores: () => ({
    // Mirrors ChildStoreManager.getChild: keys are normalized paths.
    getChild: (directory: string) => (normalizePath(directory) === '/project' || normalizePath(directory) === 'C:/project' ? {
      getState: () => ({ session: childStoreSessions }),
      setState: (patch: { session: Session[] }) => { childStoreSessions.length = 0; childStoreSessions.push(...patch.session); },
    } : undefined),
  }),
}));

const { preparePendingBtwSend, btwSessionTitle, startBtwSession, destroyBtwSession, promoteBtwSession, cancelBtwOperation, waitForBtwOperation, BtwCreateCancelledError, filterBtwTailMessages, buildBtwInFlightNote, BTW_BOUNDARY_INSTRUCTION, BTW_PROMOTION_NOTICE, buildBtwSyntheticTexts } =
  await import('@/lib/btw');
const { useBtwStore } = await import('@/stores/useBtwStore');
const { useUIStore } = await import('@/stores/useUIStore');
const { usePermissionStore } = await import('@/stores/permissionStore');
const writtenModes: Array<[string, string]> = [];

const makeSession = (id: string, directory?: string): Session => ({
  id,
  directory,
  title: 'btw: q',
  time: { created: Date.now(), updated: Date.now() },
  parentID: undefined,
  version: 1,
}) as unknown as Session;

const page = (items: Array<{ info: Message; parts: Part[] }>): MessagePage => ({ items, cursor: {} });

const record = (id: string, created = 1): { info: Message; parts: Part[] } => ({
  info: { id, sessionID: 'fork-1', role: 'user', time: { created } },
  parts: [],
});

// SAFETY: `buildBtwInFlightNote` reads only `role` and `time` of a record,
// which are the fields spelled out here.
const assistantMessage = (id: string, completed?: number, created = 1) =>
  ({ id, sessionID: 'parent-1', role: 'assistant', time: { created, completed } }) as Message;

const textPart = (id: string, text: string): Part => ({ id, sessionID: 'parent-1', messageID: 'm', type: 'text', text });
const runningTool = (id: string, tool: string, input: { command: string }): Part =>
  ({ id, sessionID: 'parent-1', messageID: 'm', type: 'tool', callID: id, tool, state: { status: 'running', input, time: { start: 1 } } });
const pendingTool = (id: string, tool: string): Part =>
  ({ id, sessionID: 'parent-1', messageID: 'm', type: 'tool', callID: id, tool, state: { status: 'pending', input: {}, raw: '' } });

const startInput = {
  parentSessionId: 'parent-1',
  question: 'wtf is kafka',
  directory: '/project',
  providerID: 'provider',
  modelID: 'model',
  variant: 'v',
};

beforeEach(() => {
  registeredDirectories.length = 0;
  upsertedSessions.length = 0;
  childStoreSessions.length = 0;
  currentSessionSwitches.length = 0;
  metadataPatches.length = 0;
  sessionMessageReads.length = 0;
  treeReads.length = 0;
  sessionTreeLeafId = 'entry-leaf';
  safeForkEntryId = undefined;
  writtenModes.length = 0;
  useUIStore.setState({ permissionDefaultMode: 'auto' });
  usePermissionStore.setState({ setSessionMode: async (sessionId, mode) => { writtenModes.push([sessionId, mode]); } });
  useBtwStore.setState({ byParent: {} });
  forkSessionImpl = () => Promise.reject(new Error('no forkSession stub'));
  getSessionMessagesImpl = () => Promise.resolve(page([record('msg-boundary')]));
  sendMessageImpl = () => Promise.resolve();
  deleteSessionImpl = () => Promise.resolve(true);
  updateSessionTitleImpl = () => Promise.resolve();
  patchSessionMetadataImpl = (sessionId, _directory, updater) => {
    const result = updater({});
    metadataPatches.push({ sessionId, result });
    return Promise.resolve(makeSession(sessionId));
  };
});

describe('btwSessionTitle', () => {
  test('prefixes the question', () => {
    expect(btwSessionTitle('wtf is kafka')).toBe('btw: wtf is kafka');
  });
});

describe('filterBtwTailMessages', () => {
  test('keeps a newer user message whose ID sorts before the inherited boundary', () => {
    const records = [record('msg_f001', 1), record('msg_0001', 2), record('msg_f002', 3)];
    expect(filterBtwTailMessages(records, 'msg_f001').map((entry) => entry.info.id))
      .toEqual(['msg_0001', 'msg_f002']);
  });

  test('keeps a loaded tail when its inherited boundary is outside the retained page', () => {
    const records = [record('msg_0001', 2), record('msg_f002', 3)];
    expect(filterBtwTailMessages(records, 'msg_f001')).toEqual(records);
  });

  test('keeps only messages after the boundary id', () => {
    const records = [record('msg-1'), record('msg-2'), record('msg-3')];
    expect(filterBtwTailMessages(records, 'msg-2').map((r) => r.info.id)).toEqual(['msg-3']);
  });

  test('a null boundary keeps everything (fork of an empty parent)', () => {
    const records = [record('msg-1'), record('msg-2')];
    expect(filterBtwTailMessages(records, null)).toBe(records);
  });
});

describe('buildBtwInFlightNote', () => {
  test('describes the running step: its text so far and its tool calls', () => {
    const note = buildBtwInFlightNote([
      { info: assistantMessage('msg-2'), parts: [textPart('p1', 'Step 3 is done.'), runningTool('p2', 'shell', { command: 'sleep 45' })] },
      { info: assistantMessage('msg-1', 10), parts: [textPart('p0', 'An earlier, finished step.')] },
    ]);
    expect(note).toContain('Step 3 is done.');
    expect(note).toContain('- shell (running): {"command":"sleep 45"}');
    expect(note).not.toContain('An earlier, finished step.');
  });

  test('a call that settled beside a running one keeps its result', () => {
    const settled: Part = {
      id: 'p1', sessionID: 'parent-1', messageID: 'm', type: 'tool', callID: 'p1', tool: 'shell',
      state: { status: 'error', input: { command: 'npm test' }, error: '3 tests failed', time: { start: 1, end: 2 } },
    };
    const note = buildBtwInFlightNote([{ info: assistantMessage('msg-1'), parts: [settled, runningTool('p2', 'shell', { command: 'sleep 45' })] }]);
    expect(note).toContain('- shell (error): {"command":"npm test"}\n  Result: 3 tests failed');
    expect(note).toContain('- shell (running): {"command":"sleep 45"}');
  });

  test('a call whose input has not streamed yet shows without one', () => {
    expect(buildBtwInFlightNote([{ info: assistantMessage('msg-1'), parts: [pendingTool('p1', 'shell')] }])
      ?.endsWith('\n- shell (pending)')).toBe(true);
  });

  test('keeps the end of a long text, where the step is now', () => {
    const note = buildBtwInFlightNote([{ info: assistantMessage('msg-1'), parts: [textPart('p1', `${'a'.repeat(5000)}NOW`)] }]);
    expect(note).toContain('NOW');
    expect(note?.length).toBeLessThan(2500);
  });

  test('a settled tail has nothing running', () => {
    expect(buildBtwInFlightNote([
      { info: assistantMessage('msg-1', 10), parts: [textPart('p1', 'done')] },
      { info: assistantMessage('msg-2'), parts: [] },
    ])).toBeNull();
  });
});

describe('startBtwSession', () => {
  test('forks, marks the fork, links the parent, and routes the question to the fork', async () => {
    forkSessionImpl = (sessionId, options) => {
      expect(sessionId).toBe('parent-1');
      // At HEAD: the host itself leaves a running step out of the copy.
      expect(options?.before).toBe(undefined);
      expect(options?.entryId).toBe('entry-leaf');
      return Promise.resolve(makeSession('fork-1', options?.directory ?? '/project'));
    };
    let sentText: unknown = null;
    let sentOptions: unknown = null;
    sendMessageImpl = (...args) => {
        sentText = args[0];
        sentOptions = args[7];
        expect(args[5]).toBe(undefined);
        return Promise.resolve();
    };

    const session = await startBtwSession({ ...startInput, variant: null });

    expect(session.id).toBe('fork-1');
    expect(treeReads).toEqual([{ sessionId: 'parent-1', directory: '/project' }]);
    expect(registeredDirectories).toEqual(['fork-1:/project']);
    expect(childStoreSessions.map((s) => s.id)).toEqual(['fork-1']);
    expect(sentText).toBe('wtf is kafka');
    expect(sentOptions).toMatchObject({
      sessionId: 'fork-1',
      directory: '/project',
      displayText: 'wtf is kafka',
      target: { runtimeKey: getRuntimeKey(), sessionId: 'fork-1', directory: '/project' },
    });
    expect(metadataPatches).toEqual([
      { sessionId: 'fork-1', result: { pialo: { kind: 'btw', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-boundary' } } },
      { sessionId: 'parent-1', result: { pialo: { btwSessionID: 'fork-1' } } },
    ]);
    // Transient creating flag is cleared once the flow settles.
    expect(useBtwStore.getState().byParent).toEqual({ 'parent-1': { creating: false } });
  });

  test('a failed write of an explicit permission choice deletes the fork', async () => {
    forkSessionImpl = (_sessionId, options) => Promise.resolve(makeSession('fork-1', options?.directory ?? undefined));
    usePermissionStore.setState({ setSessionMode: () => Promise.reject(new Error('write failed')) });
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    await expect(startBtwSession({ ...startInput, permissionMode: 'auto' })).rejects.toThrow('write failed');
    expect(deleted).toEqual(['fork-1']);
  });

  test('a fork leaves the default to the server and writes an explicit choice', async () => {
    forkSessionImpl = (_sessionId, options) => Promise.resolve(makeSession('fork-1', options?.directory ?? undefined));

    await startBtwSession(startInput);
    expect(writtenModes).toEqual([]);

    await startBtwSession({ ...startInput, parentSessionId: 'parent-2', permissionMode: 'ask' });
    expect(writtenModes).toEqual([['fork-1', 'ask']]);
  });

  test('inserts a fork returned with a native Windows path into the normalized directory store', async () => {
    forkSessionImpl = () => Promise.resolve(makeSession('fork-1', 'C:\\project'));

    await startBtwSession({ ...startInput, directory: 'C:/project' });

    expect(childStoreSessions.map((s) => s.id)).toEqual(['fork-1']);
  });

  test('a fork made mid-turn sends the running step with the first question', async () => {
    safeForkEntryId = 'entry-before-tool-call';
    getSessionMessagesImpl = (id) => Promise.resolve(id === 'parent-1'
      ? page([{ info: assistantMessage('msg-2'), parts: [runningTool('p1', 'shell', { command: 'sleep 45' })] }])
      : page([record('msg-boundary')]));
    forkSessionImpl = (_sessionId, options) => {
      expect(options?.entryId).toBe('entry-before-tool-call');
      return Promise.resolve(makeSession('fork-1', '/project'));
    };
    let sentParts: StartBtwInput['additionalParts'] = [];
    sendMessageImpl = (...args) => {
      // SAFETY: `startBtwSession` passes its additional parts as the fifth `sendMessage` argument.
      sentParts = args[4] as StartBtwInput['additionalParts'];
      return Promise.resolve();
    };

    await startBtwSession(startInput);

    expect(sessionMessageReads[0]).toBe('parent-1');
    expect(sentParts?.length).toBe(2);
    expect(sentParts?.[0]).toEqual({ text: BTW_BOUNDARY_INSTRUCTION, synthetic: true });
    expect(sentParts?.[1]?.synthetic).toBe(true);
    expect(sentParts?.[1]?.text).toContain('- shell (running): {"command":"sleep 45"}');
  });

  test('a failed read of the parent forks nothing', async () => {
    getSessionMessagesImpl = () => Promise.reject(new Error('messages failed'));
    let attempts = 0;
    forkSessionImpl = () => { attempts += 1; return Promise.resolve(makeSession('fork-1', '/project')); };

    await expect(startBtwSession(startInput)).rejects.toThrow('messages failed');
    expect(attempts).toBe(0);
    expect(useBtwStore.getState().byParent['parent-1']?.creating).toBe(false);
  });

  test('a parent with no entry yet forks nothing', async () => {
    sessionTreeLeafId = null;
    let attempts = 0;
    forkSessionImpl = () => { attempts += 1; return Promise.resolve(makeSession('fork-1', '/project')); };

    await expect(startBtwSession(startInput)).rejects.toThrow(NothingToForkError);
    expect(attempts).toBe(0);
    expect(metadataPatches).toEqual([]);
    expect(useBtwStore.getState().byParent['parent-1']?.creating).toBe(false);
  });

  test('an extension that cancels the fork leaves the panel retryable', async () => {
    forkSessionImpl = () => Promise.reject(new Error('An extension cancelled the fork'));

    await expect(startBtwSession(startInput)).rejects.toThrow('An extension cancelled the fork');
    expect(metadataPatches).toEqual([]);
    expect(childStoreSessions).toEqual([]);
    expect(useBtwStore.getState().byParent['parent-1']?.creating).toBe(false);
  });

  test('a failed fork leaves the panel retryable', async () => {
    forkSessionImpl = () => Promise.reject(new Error('session.fork failed (400): Cannot fork empty session'));

    await expect(startBtwSession(startInput)).rejects.toThrow('Cannot fork empty session');
    expect(metadataPatches).toEqual([]);
    expect(childStoreSessions).toEqual([]);
    expect(useBtwStore.getState().byParent['parent-1']?.creating).toBe(false);
  });

  test('the first question carries the boundary instruction as a synthetic part', async () => {
    forkSessionImpl = () => Promise.resolve(makeSession('fork-1', '/project'));
    const sentParts: unknown[] = [];
    sendMessageImpl = (...args) => {
      sentParts.push(args[4]);
      return Promise.resolve();
    };

    await startBtwSession(startInput);

    expect(sentParts).toEqual([[{ text: BTW_BOUNDARY_INSTRUCTION, synthetic: true }]]);
  });

  test('the first question keeps inline comment context', async () => {
    forkSessionImpl = () => Promise.resolve(makeSession('fork-1', '/project'));
    const commentPart: NonNullable<StartBtwInput['additionalParts']>[number] = {
      text: 'Comment on `src/auth.ts` lines 4-4:\n```ts\nauth();\n```\n\ncheck this',
      synthetic: true,
      metadata: {
        pialoContext: {
          kind: 'code-comment',
          source: 'file',
          fileLabel: 'src/auth.ts',
          startLine: 4,
          endLine: 4,
          language: 'ts',
          code: 'auth();',
          text: 'check this',
        },
      },
    };
    let sentParts: unknown;
    sendMessageImpl = (...args) => {
      sentParts = args[4];
      return Promise.resolve();
    };

    await startBtwSession({ ...startInput, additionalParts: [commentPart] });

    expect(sentParts).toEqual([
      { text: BTW_BOUNDARY_INSTRUCTION, synthetic: true },
      commentPart,
    ]);
  });

  test('a failed first send unlinks the parent and deletes the fork', async () => {
    forkSessionImpl = () => Promise.resolve(makeSession('fork-1', '/project'));
    sendMessageImpl = () => Promise.reject(new Error('send failed'));
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    await expect(startBtwSession(startInput)).rejects.toThrow('send failed');

    expect(deleted).toEqual(['fork-1']);
    // marker, link, then unlink rollback
    expect(metadataPatches.map((p) => p.sessionId)).toEqual(['fork-1', 'parent-1', 'parent-1']);
    expect(metadataPatches[2]?.result).toEqual({});
    expect(useBtwStore.getState().byParent).toEqual({ 'parent-1': { creating: false } });
  });

  test('a failed boundary fetch deletes the fork', async () => {
    forkSessionImpl = () => Promise.resolve(makeSession('fork-1', '/project'));
    getSessionMessagesImpl = (id) => id === 'fork-1' ? Promise.reject(new Error('messages failed')) : Promise.resolve(page([]));
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    await expect(startBtwSession(startInput)).rejects.toThrow('messages failed');
    expect(deleted).toEqual(['fork-1']);
    expect(metadataPatches).toEqual([]);
  });

  test('rejects a second creation for the same parent before it forks', async () => {
    let releaseFork: ((session: Session) => void) | undefined;
    const forkStarted = new Promise<void>((resolve) => {
      forkSessionImpl = () => {
        resolve();
        return new Promise((release) => { releaseFork = release; });
      };
    });

    const first = startBtwSession(startInput);
    await forkStarted;
    await expect(startBtwSession(startInput)).rejects.toThrow('btw session creation already in progress');
    releaseFork?.(makeSession('fork-1', '/project'));
    await first;
  });

  const trackParentMetadata = (initial: Metadata) => {
    let current = initial;
    patchSessionMetadataImpl = (sessionId, _directory, updater) => {
      const base = sessionId === 'parent-1' ? current : {};
      const result = updater(base);
      if (sessionId === 'parent-1') {
        // SAFETY: `btw.test.ts` stubs `patchSessionMetadata` with an untyped updater; our metadata helpers only return `Metadata`.
        current = result as Metadata;
      }
      metadataPatches.push({ sessionId, result });
      return Promise.resolve(makeSession(sessionId, '/project'));
    };
    return () => current;
  };

  test('replaces an existing parent btw link with a fresh fork and deletes the previous fork after sending', async () => {
    const readParentMetadata = trackParentMetadata({ pialo: { btwSessionID: 'fork-old', reviewSessionID: 'r-1' } });
    forkSessionImpl = () => Promise.resolve(makeSession('fork-new', '/project'));
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    const forked = await startBtwSession(startInput);

    expect(forked.id).toBe('fork-new');
    expect(readParentMetadata()).toEqual({ pialo: { btwSessionID: 'fork-new', reviewSessionID: 'r-1' } });
    expect(deleted).toEqual(['fork-old']);
  });

  test('restores the previous btw link and keeps the old fork when replacement sending fails', async () => {
    const readParentMetadata = trackParentMetadata({ pialo: { btwSessionID: 'fork-old' } });
    forkSessionImpl = () => Promise.resolve(makeSession('fork-new', '/project'));
    sendMessageImpl = () => Promise.reject(new Error('send failed'));
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    await expect(startBtwSession(startInput)).rejects.toThrow('send failed');

    expect(readParentMetadata()).toEqual({ pialo: { btwSessionID: 'fork-old' } });
    expect(deleted).toEqual(['fork-new']);
  });

  test('cancelling a replacement restores the previous link and resolves waitForBtwOperation after cleanup', async () => {
    const readParentMetadata = trackParentMetadata({ pialo: { btwSessionID: 'fork-old' } });
    let resolveSend: (() => void) | undefined;
    forkSessionImpl = () => Promise.resolve(makeSession('fork-new', '/project'));
    sendMessageImpl = () => new Promise<void>((resolve) => { resolveSend = resolve; });
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    const creation = startBtwSession(startInput);
    await waitForBtw(() => Boolean(resolveSend));
    cancelBtwOperation('parent-1');
    const settled = waitForBtwOperation('parent-1');
    resolveSend?.();

    await expect(creation).rejects.toBeInstanceOf(BtwCreateCancelledError);
    await settled;
    expect(readParentMetadata()).toEqual({ pialo: { btwSessionID: 'fork-old' } });
    expect(deleted).toEqual(['fork-new']);
  });

  test('cancelling a replacement before forkSession settles deletes the new fork without rewriting the parent link', async () => {
    const readParentMetadata = trackParentMetadata({ pialo: { btwSessionID: 'fork-old' } });
    let resolveFork: ((session: Session) => void) | undefined;
    forkSessionImpl = () => new Promise((resolve) => { resolveFork = resolve; });
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    const creation = startBtwSession(startInput);
    await waitForBtw(() => Boolean(resolveFork));
    cancelBtwOperation('parent-1');
    resolveFork?.(makeSession('fork-new', '/project'));

    await expect(creation).rejects.toBeInstanceOf(BtwCreateCancelledError);
    expect(metadataPatches).toEqual([]);
    expect(readParentMetadata()).toEqual({ pialo: { btwSessionID: 'fork-old' } });
    expect(deleted).toEqual(['fork-new']);
  });
});

describe('destroyBtwSession', () => {
  const ref = { parentSessionId: 'parent-1', btwSessionId: 'fork-1', directory: '/project' };

  test('unlinks the parent and deletes the fork', async () => {
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };
    expect(await destroyBtwSession(ref)).toBe(true);
    expect(metadataPatches).toEqual([{ sessionId: 'parent-1', result: {} }]);
    expect(deleted).toEqual(['fork-1']);
    expect(useBtwStore.getState().byParent).toEqual({});
  });

  test('an unconfirmed delete keeps the tab and its retry', async () => {
    deleteSessionImpl = () => Promise.resolve(false);
    expect(await destroyBtwSession(ref)).toBe(false);
    expect(useBtwStore.getState().byParent[ref.parentSessionId]).toMatchObject({
      destroying: true,
      destroyFailed: true,
    });
  });

  test('a failed unlink keeps the delete target for a retry', async () => {
    patchSessionMetadataImpl = () => Promise.reject(new Error('patch failed'));
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };
    expect(await destroyBtwSession(ref)).toBe(false);
    expect(deleted).toEqual(['fork-1']);
    expect(useBtwStore.getState().byParent[ref.parentSessionId]).toMatchObject({
      destroying: true,
      destroyFailed: true,
    });
  });
});

describe('promoteBtwSession', () => {
  const ref = { parentSessionId: 'parent-1', btwSessionId: 'fork-1', directory: '/project' };

  test('unlinks the parent, strips the marker, and navigates to the fork without generating a title', async () => {
    const renamedTitles: string[] = [];
    updateSessionTitleImpl = (_sessionId, title) => {
      renamedTitles.push(title);
      return Promise.resolve();
    };
    patchSessionMetadataImpl = (sessionId, _directory, updater) => {
      const base = sessionId === 'fork-1'
        ? { pialo: { kind: 'btw', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-1' } }
        : { pialo: { btwSessionID: 'fork-1' } };
      const result = updater(base);
      metadataPatches.push({ sessionId, result });
      return Promise.resolve(makeSession(sessionId));
    };

    await promoteBtwSession(ref);

    expect(metadataPatches).toEqual([
      // The fork stops being a btw session but keeps its origin: the transcript still
      // carries the boundary instructions, and the parent stays known for later use.
      { sessionId: 'fork-1', result: { pialo: { btwPromoted: true, originalSessionID: 'parent-1' } } },
      { sessionId: 'parent-1', result: {} },
    ]);
    expect(currentSessionSwitches).toEqual(['fork-1']);
    expect(sessionMessageReads).toEqual([]);
    expect(renamedTitles).toEqual([]);
  });

  test('a failed unlink aborts the promote without navigating', async () => {
    const originalMetadata = { pialo: { kind: 'btw', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-1' } };
    patchSessionMetadataImpl = (sessionId, _directory, updater) => {
      if (sessionId === 'parent-1') return Promise.reject(new Error('unlink failed'));
      const result = updater(originalMetadata);
      metadataPatches.push({ sessionId, result });
      return Promise.resolve(makeSession(sessionId));
    };

    await expect(promoteBtwSession(ref)).rejects.toThrow('unlink failed');
    expect(currentSessionSwitches).toEqual([]);
    expect(metadataPatches).toEqual([
      { sessionId: 'fork-1', result: { pialo: { btwPromoted: true, originalSessionID: 'parent-1' } } },
      { sessionId: 'fork-1', result: originalMetadata },
    ]);
  });

  test('a failed marker removal preserves the parent link', async () => {
    patchSessionMetadataImpl = (sessionId) => {
      if (sessionId === 'fork-1') return Promise.reject(new Error('marker failed'));
      throw new Error('the parent must remain linked');
    };

    await expect(promoteBtwSession(ref)).rejects.toThrow('marker failed');
    expect(currentSessionSwitches).toEqual([]);
  });

});

describe('buildBtwSyntheticTexts', () => {
  test('a send routed to an active fork carries only the boundary instruction', () => {
    // Regression: a promoted parent that opens a new btw fork used to send the
    // promotion notice into the fork alongside the boundary instruction, telling
    // the fork both that btw constraints apply and that they no longer apply.
    expect(buildBtwSyntheticTexts({ isBtwActive: true, isPromotedBtwSession: true }))
      .toEqual([BTW_BOUNDARY_INSTRUCTION]);
    expect(buildBtwSyntheticTexts({ isBtwActive: true, isPromotedBtwSession: false }))
      .toEqual([BTW_BOUNDARY_INSTRUCTION]);
  });

  test('a promoted session with no active fork carries the promotion notice', () => {
    expect(buildBtwSyntheticTexts({ isBtwActive: false, isPromotedBtwSession: true }))
      .toEqual([BTW_PROMOTION_NOTICE]);
  });

  test('an ordinary session carries neither', () => {
    expect(buildBtwSyntheticTexts({ isBtwActive: false, isPromotedBtwSession: false })).toEqual([]);
  });
});

describe('pending BTW preparation', () => {
  test('a side tab with no fork prepares its first send without a pending flag', async () => {
    const { getRuntimeKey } = await import('@/lib/runtime-switch');
    const owner = useBtwStore.getState().byParent['parent-1'];
    expect(owner).toBeUndefined();
    const token = await preparePendingBtwSend('parent-1', getRuntimeKey(), async () => {});
    expect(token).not.toBeNull();
    expect(useBtwStore.getState().byParent['parent-1']?.pendingSend).toBe(token ?? undefined);
  });

  test('cancelling and reopening during snippet expansion cannot revive the old send', async () => {
    const { getRuntimeKey } = await import('@/lib/runtime-switch');
    const panels = useBtwStore.getState();
    panels.setPanelState('parent-1', { pending: true });
    let finish = () => {};
    const expansion = new Promise<void>((resolve) => { finish = resolve; });
    const preparing = preparePendingBtwSend('parent-1', getRuntimeKey(), () => expansion);
    panels.clearPanelState('parent-1');
    panels.setPanelState('parent-1', { pending: true });
    finish();
    expect(await preparing).toBeNull();
    expect(useBtwStore.getState().byParent['parent-1']).toEqual({ pending: true });
  });

  test('preparation belongs to its parent and rejects duplicate sends', async () => {
    const { getRuntimeKey } = await import('@/lib/runtime-switch');
    const panels = useBtwStore.getState();
    panels.setPanelState('parent-1', { pending: true });
    panels.setPanelState('parent-2', { pending: true });
    let finish = () => {};
    const expansion = new Promise<void>((resolve) => { finish = resolve; });
    const preparing = preparePendingBtwSend('parent-1', getRuntimeKey(), () => expansion);
    expect(await preparePendingBtwSend('parent-1', getRuntimeKey(), async () => {})).toBeNull();
    panels.clearPanelState('parent-2');
    finish();
    expect(await preparing).toBe(useBtwStore.getState().byParent['parent-1']?.pendingSend);
  });

  test('a stale composer cannot fork on the newly selected runtime', async () => {
    await expect(startBtwSession({ ...startInput, expectedRuntimeKey: 'obsolete-runtime' }))
      .rejects.toThrow('runtime changed');
    expect(useBtwStore.getState().byParent).toEqual({});
    expect(registeredDirectories).toEqual([]);
  });
});

test('switching runtime during snippet expansion invalidates preparation', async () => {
  const { getRuntimeKey, initializeRuntimeEndpoint } = await import('@/lib/runtime-switch');
  const panels = useBtwStore.getState();
  panels.setPanelState('parent-1', { pending: true });
  let finish = () => {};
  const expansion = new Promise<void>((resolve) => { finish = resolve; });
  const preparing = preparePendingBtwSend('parent-1', getRuntimeKey(), () => expansion);
  initializeRuntimeEndpoint({ apiBaseUrl: 'https://btw-test.invalid', runtimeKey: 'changed-during-preparation' });
  finish();
  expect(await preparing).toBeNull();
  expect(useBtwStore.getState().byParent).toEqual({});
});

const waitForBtw = async (predicate: () => boolean): Promise<void> => {
  for (let index = 0; index < 200 && !predicate(); index += 1) {
    await Promise.resolve();
  }
};

describe('closing a btw while it is being created', () => {
  test('before the fork returns deletes it and sends nothing', async () => {
    let resolveFork: ((session: Session) => void) | undefined;
    let forked = false;
    forkSessionImpl = () => new Promise((resolve) => {
      forked = true;
      resolveFork = resolve;
    });
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };
    let sent = 0;
    sendMessageImpl = async () => { sent += 1; };

    const creation = startBtwSession(startInput);
    await waitForBtw(() => forked);
    cancelBtwOperation('parent-1');
    resolveFork?.(makeSession('fork-1', '/project'));

    await expect(creation).rejects.toBeInstanceOf(BtwCreateCancelledError);
    expect(sent).toBe(0);
    expect(deleted).toEqual(['fork-1']);
    expect(useBtwStore.getState().byParent).toEqual({});
  });

  test('after the first question was sent deletes the fork and leaves no link', async () => {
    let resolveSend: (() => void) | undefined;
    forkSessionImpl = () => Promise.resolve(makeSession('fork-1', '/project'));
    sendMessageImpl = () => new Promise<void>((resolve) => { resolveSend = resolve; });
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };

    const creation = startBtwSession(startInput);
    await waitForBtw(() => Boolean(resolveSend));
    cancelBtwOperation('parent-1');
    resolveSend?.();

    await expect(creation).rejects.toBeInstanceOf(BtwCreateCancelledError);
    expect(deleted).toEqual(['fork-1']);
    expect(metadataPatches.at(-1)).toEqual({ sessionId: 'parent-1', result: {} });
    expect(useBtwStore.getState().byParent).toEqual({});
  });

  test('a later creation after a cancel starts clean and keeps its own fork', async () => {
    let resolveFork: ((session: Session) => void) | undefined;
    forkSessionImpl = () => new Promise((resolve) => { resolveFork = resolve; });
    const deleted: string[] = [];
    deleteSessionImpl = (sessionId) => { deleted.push(sessionId); return Promise.resolve(true); };
    sendMessageImpl = async () => undefined;

    const cancelled = startBtwSession(startInput);
    await waitForBtw(() => Boolean(resolveFork));
    cancelBtwOperation('parent-1');
    resolveFork?.(makeSession('fork-1', '/project'));
    await expect(cancelled).rejects.toBeInstanceOf(BtwCreateCancelledError);

    forkSessionImpl = () => Promise.resolve(makeSession('fork-2', '/project'));
    await startBtwSession(startInput);

    expect(deleted).toEqual(['fork-1']);
    expect(metadataPatches.some((patch) => patch.sessionId === 'parent-1' && 'pialo' in patch.result)).toBe(true);
    expect(useBtwStore.getState().byParent).toEqual({ 'parent-1': { creating: false } });
  });
});

test('repeated closes share one delete', async () => {
  const ref = { parentSessionId: 'parent-1', btwSessionId: 'fork-1', directory: '/project' };
  let resolveDelete: ((value: boolean) => void) | undefined;
  let deletes = 0;
  deleteSessionImpl = () => {
    deletes += 1;
    return new Promise<boolean>((resolve) => { resolveDelete = resolve; });
  };

  const first = destroyBtwSession(ref);
  const second = destroyBtwSession(ref);

  expect(second).toBe(first);
  expect(deletes).toBe(1);
  resolveDelete?.(true);
  expect(await first).toBe(true);
});
