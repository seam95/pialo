import { afterAll, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import type { AssistantMessage, Part } from '@/lib/pi/model';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useUIStore } from '@/stores/useUIStore';
import { ChildStoreManager, markDirectorySessionPartChanged } from '@/sync/child-store';
import { useSessionMessageRecords } from '@/sync/session-message-records';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncContext, SyncRuntimeContext, type SyncSystem } from '@/sync/sync-runtime-context';
import { loadMarkdownRendererModule } from '../markdownRendererLoader';
import { buildTimelineRows, type TimelineRow, type TimelineRowsOptions } from '../lib/turns/timelineRows';
import { projectTurnRecords } from '../lib/turns/projectTurnRecords';
import type { ChatMessageEntry } from '../lib/turns/types';
import type { TimelineEntry } from '../lib/turns/timelineEntries';
import { TurnRow } from './TurnRow';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: browser, document: browser.document, localStorage: browser.localStorage,
    HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node, NodeList: browser.NodeList,
    customElements: browser.customElements,
    Event: browser.Event, CustomEvent: browser.CustomEvent, MutationObserver: browser.MutationObserver,
    ResizeObserver: browser.ResizeObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), IS_REACT_ACT_ENVIRONMENT: true,
});

const user: ChatMessageEntry = {
    info: { id: 'prompt', sessionID: 'session', role: 'user', time: { created: 1 } },
    parts: [],
};
const assistantSource = { sessionID: 'session', messageID: 'question' };
const explanation = 'Choose one of the proposed designs.';
const reasoning = 'Compare the proposed designs';
const parts: Part[] = [
    { ...assistantSource, type: 'text', id: 'explanation', text: explanation, time: { start: 2, end: 3 } },
    { ...assistantSource, type: 'reasoning', id: 'thinking', text: reasoning, time: { start: 3, end: 4 } },
    {
        ...assistantSource, type: 'tool', tool: 'pialo_render', id: 'page', callID: 'page',
        state: {
            status: 'completed',
            input: { ui: 'root = Stack([Text("Pick a design")])', awaitAnswer: true },
            metadata: { pialo: { ok: true, answer: { answered: true, summary: 'Design A', data: { values: {} } } } },
            output: 'Design A', time: { start: 4, end: 5 },
        },
    },
];
const assistant: ChatMessageEntry = {
    info: {
        id: 'question', sessionID: 'session', role: 'assistant', time: { created: 2, completed: 5 },
        finish: 'tool-calls', modelID: 'model', providerID: 'provider', agent: 'build', cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    },
    parts,
};

const assistantWith = (id: string, messageParts: Part[], finish: AssistantMessage['finish']): ChatMessageEntry => ({
    info: {
        id, sessionID: 'session', role: 'assistant', time: { created: 2, ...(finish === 'stop' ? { completed: 3 } : {}) },
        finish, modelID: 'model', providerID: 'provider', agent: 'build', cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    },
    parts: messageParts,
});

const textPart = (id: string, text: string): Part => ({
    type: 'text', id, text, sessionID: 'session', messageID: 'message', time: { start: 1, end: 2 },
});
const shellPart = (id: string, status: 'running' | 'completed'): Part => ({
    type: 'tool', tool: 'shell', id, callID: id, sessionID: 'session', messageID: 'message',
    state: status === 'running'
        ? { status: 'running', input: { command: 'npm test' }, time: { start: 1 } }
        : { status: 'completed', input: { command: 'npm test' }, output: 'ok', metadata: { exit: 0 }, time: { start: 1, end: 2 } },
});

const buildTurn = (messages: ChatMessageEntry[], overrides: Partial<TimelineRowsOptions> = {}, previous: TimelineRow[] = []) => {
    const turn = projectTurnRecords([user, ...messages]).turns[0]!;
    const entry = { kind: 'turn' as const, key: 'turn:prompt', isLastTurn: true, turn };
    const rows = buildTimelineRows([entry], {
        activityRenderMode: 'standard',
        expandedTurns: new Map(),
        showReasoningTraces: true,
        ...overrides,
    }, previous);
    return { entry, rows };
};

type TurnEntry = Extract<TimelineEntry, { kind: 'turn' }>;

const renderRows = (entry: TurnEntry, rows: TimelineRow[]) => rows
    .filter((row): row is Exclude<TimelineRow, { kind: 'turn-head' } | { kind: 'ungrouped' }> => (
        row.kind !== 'turn-head' && row.kind !== 'ungrouped'
    ))
    .map((row) => (
        <TurnRow key={row.key} row={row} entry={entry} sessionIsWorking onToggleTurnActivity={() => {}}
            shouldAnimateUserMessage={() => false} onUserAnimationConsumed={() => {}} />
    ));

const renderInto = async (container: HTMLElement, children: React.ReactNode) => {
    const root = createRoot(container);
    await act(async () => root.render(<I18nProvider><ThemeSystemProvider>{children}</ThemeSystemProvider></I18nProvider>));
    return root;
};

test('renders a page and its explanation once, and keeps reasoning off a running standard fold', async () => {
    await loadMarkdownRendererModule();
    await import('../message/parts/HtmlRenderFrame');
    const listLaterPages = spyOn(piClient, 'listLaterRenderPages').mockResolvedValue([]);
    const subscribePushes = spyOn(piClient, 'subscribePushes');
    subscribePushes.mockReturnValue(() => undefined);
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    useUIStore.setState({ showReasoningTraces: true });
    const container = document.createElement('div');
    const root = createRoot(container);
    const render = (activityRenderMode: 'standard' | 'detailed') => {
        const { entry, rows } = buildTurn([assistant], {
            activityRenderMode,
            runningTurnId: 'prompt',
        });
        return act(async () => {
            root.render(
                <SyncContext.Provider value={runtime}>
                    <SyncRuntimeContext.Provider value={runtime}>
                        <I18nProvider><ThemeSystemProvider>{renderRows(entry, rows)}</ThemeSystemProvider></I18nProvider>
                    </SyncRuntimeContext.Provider>
                </SyncContext.Provider>,
            );
        });
    };
    try {
        await render('standard');
        expect(container.querySelector('[data-reasoning-block-id="thinking"]')).toBeNull();
        expect(container.querySelectorAll('[data-ui-render-part="page"]')).toHaveLength(1);
        expect(container.textContent.split(explanation)).toHaveLength(2);

        await render('detailed');
        expect(container.querySelector('[data-reasoning-block-id="thinking"]')).not.toBeNull();
        expect(container.querySelectorAll('[data-ui-render-part="page"]')).toHaveLength(1);
        expect(container.textContent.split(explanation)).toHaveLength(2);
        expect(container.querySelectorAll('#message-question')).toHaveLength(1);
    } finally {
        await act(async () => root.unmount());
        listLaterPages.mockRestore();
        subscribePushes.mockRestore();
    }
});

test('shows a waiting page when a live tool call moves out of the activity group', async () => {
    await loadMarkdownRendererModule();
    await import('../message/parts/HtmlRenderFrame');
    const listLaterPages = spyOn(piClient, 'listLaterRenderPages').mockResolvedValue([]);
    const subscribePushes = spyOn(piClient, 'subscribePushes');
    subscribePushes.mockReturnValue(() => undefined);
    const directory = '/fixture';
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory, childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => directory, subscribe: () => () => undefined },
    };
    const store = childStores.ensureChild(directory, { bootstrap: false });
    const input = { awaitAnswer: true, ui: 'root = Stack([Text("Pick a design")])' };
    const page = { ...assistantSource, type: 'tool', tool: 'pialo_render', id: 'page', callID: 'page' } as const;
    const command = shellPart('command', 'completed');
    store.setState({
        message: { session: [user.info, assistant.info] },
        part: { question: [command, { ...page, state: { status: 'pending', input, raw: '' } }] },
        session_status: { session: { type: 'busy' } },
    });

    const Transcript = () => {
        const records = useSessionMessageRecords('session', directory, {
            suspendPartUpdates: true,
            suspendPartUpdatesForMessageId: 'question',
        });
        const { entry, rows } = buildTurn(records.slice(1), { runningTurnId: 'prompt' });
        return renderRows(entry, rows);
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(
            <SyncContext.Provider value={runtime}>
                <SyncRuntimeContext.Provider value={runtime}>
                    <I18nProvider><ThemeSystemProvider><Transcript /></ThemeSystemProvider></I18nProvider>
                </SyncRuntimeContext.Provider>
            </SyncContext.Provider>,
        ));
        expect(container.querySelector('[data-activity-scroll-box="true"]')).not.toBeNull();
        expect(container.querySelector('[data-waiting-page]')).toBeNull();

        await act(async () => {
            markDirectorySessionPartChanged(store, 'session', 'question');
            store.setState({ part: { question: [command, { ...page, state: { status: 'running', input, time: { start: 4 } } }] } });
        });
        expect(container.querySelectorAll('[data-waiting-page="page"]')).toHaveLength(1);
    } finally {
        await act(async () => root.unmount());
        listLaterPages.mockRestore();
        subscribePushes.mockRestore();
    }
});

afterAll(() => {
    browser.close();
});

test('a streaming step refreshes the live activity row while the settled rows keep their identity', async () => {
    await loadMarkdownRendererModule();
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    const settled = assistantWith('stage', [textPart('stage-text', 'Working'), shellPart('shell', 'completed')], 'tool-calls');
    const firstStream = assistantWith('live', [shellPart('live-shell', 'running')], 'tool-calls');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const show = (entry: TurnEntry, rows: TimelineRow[]) => act(async () => root.render(
        <SyncContext.Provider value={runtime}>
            <SyncRuntimeContext.Provider value={runtime}>
                <I18nProvider><ThemeSystemProvider>{renderRows(entry, rows)}</ThemeSystemProvider></I18nProvider>
            </SyncRuntimeContext.Provider>
        </SyncContext.Provider>,
    ));

    const first = buildTurn([settled, firstStream], { runningTurnId: 'prompt' });
    await show(first.entry, first.rows);
    expect(container.textContent).toContain('npm test');

    const liveRow = first.rows.find((row) => row.kind === 'turn-live-activity');
    expect(liveRow).toBeDefined();

    const secondStream = assistantWith('live', [shellPart('live-shell', 'running'), shellPart('live-shell-2', 'running')], 'tool-calls');
    const second = buildTurn([settled, secondStream], { runningTurnId: 'prompt' }, first.rows);
    await show(second.entry, second.rows);

    const nextLiveRow = second.rows.find((row) => row.kind === 'turn-live-activity');
    expect(nextLiveRow).not.toBe(liveRow);
    expect(container.textContent).toContain('npm test');

    await act(async () => root.unmount());
    container.remove();
});

test('the total summary includes outcome summary when collapsed and hides it when expanded', async () => {
    const messages = [
        assistantWith('stage', [textPart('stage-text', 'Working'), shellPart('shell', 'completed')], 'tool-calls'),
        assistantWith('answer', [textPart('final-text', 'Done')], 'stop'),
    ];
    const container = document.createElement('div');
    document.body.append(container);

    const collapsed = buildTurn(messages);
    const collapsedRoot = await renderInto(container, renderRows(collapsed.entry, collapsed.rows.filter((row) => row.kind === 'turn-fold')));
    const collapsedButton = container.querySelector('button');
    const collapsedText = collapsedButton?.textContent;
    expect(collapsedText).toContain('Worked for 0 sec');
    expect(collapsedText).toContain('Ran 1 command');
    const divider = container.querySelector('[data-turn-summary-divider="true"]');
    expect(divider?.className).toContain('border-b');
    await act(async () => collapsedRoot.unmount());
    container.remove();

    const expandedContainer = document.createElement('div');
    document.body.append(expandedContainer);
    const expanded = buildTurn(messages, { expandedTurns: new Map([['prompt', true]]) });
    const expandedRoot = await renderInto(expandedContainer, renderRows(expanded.entry, expanded.rows.filter((row) => row.kind === 'turn-fold')));
    const expandedButton = expandedContainer.querySelector('button');
    expect(expandedButton?.textContent).toContain('Worked for 0 sec');
    expect(expandedButton?.textContent).not.toContain('Ran 1 command');
    const expandedDivider = expandedContainer.querySelector('[data-turn-summary-divider="true"]');
    expect(expandedDivider?.className).toContain('border-b');
    await act(async () => expandedRoot.unmount());
    expandedContainer.remove();
});

test('the total summary shows minutes and seconds for longer turns', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const messages = [
        assistantWith('stage', [textPart('stage-text', 'Working'), shellPart('shell', 'completed')], 'tool-calls'),
        assistantWith('answer', [textPart('final-text', 'Done')], 'stop'),
    ];
    const { entry, rows } = buildTurn(messages);
    entry.turn.durationMs = 65_000;
    const root = await renderInto(container, renderRows(entry, rows.filter((row) => row.kind === 'turn-fold')));
    expect(container.querySelector('button')?.textContent).toContain('Worked for 1 min 5 sec');
    await act(async () => root.unmount());
    container.remove();
});

test('the running compact segment shows the current step detail', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const { entry, rows } = buildTurn([assistantWith('step', [shellPart('shell', 'running')], 'tool-calls')], {
        activityRenderMode: 'compact',
        runningTurnId: 'prompt',
    });
    const group = rows.find((row) => row.kind === 'turn-activity-group');
    expect(group).toMatchObject({ kind: 'turn-activity-group', runningDetail: true });
    const root = await renderInto(container, renderRows(entry, rows.filter((row) => row.kind === 'turn-activity-group')));
    expect(container.querySelector('[data-folded-activity-trigger="true"]')?.textContent).toContain('npm test');
    await act(async () => root.unmount());
    container.remove();
});

test('the running live-activity header falls back to the step count when the live reasoning line is invisible', async () => {
    useUIStore.setState({ showReasoningTraces: true });
    const container = document.createElement('div');
    document.body.append(container);
    const reasoning: Part = {
        type: 'reasoning', id: 'r-zw', text: '\u200B\nBody', sessionID: 'session', messageID: 'step', time: { start: 1 },
    };
    const { entry, rows } = buildTurn([assistantWith('step', [reasoning], 'tool-calls')], { runningTurnId: 'prompt' });
    const root = await renderInto(container, renderRows(entry, rows.filter((row) => row.kind === 'turn-live-activity')));
    const header = container.querySelector('[data-activity-header="true"]')?.textContent;
    expect(header).toContain('Working');
    expect(header).toContain('1 step');
    expect(header).not.toContain('\u200B');
    await act(async () => root.unmount());
    container.remove();
});

test('running standard live-activity renders in ActivityScrollBox, updates with live entry, and falls back when anchor shifts ahead of rows', async () => {
    useUIStore.setState({ showReasoningTraces: true });
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    const container = document.createElement('div');
    document.body.append(container);
    const initial = buildTurn([assistantWith('step1', [shellPart('shell-1', 'completed')], 'tool-calls')], {
        activityRenderMode: 'standard',
        runningTurnId: 'prompt',
    });
    const liveRow = initial.rows.find((row) => row.kind === 'turn-live-activity');
    if (!liveRow) throw new Error('Missing turn-live-activity row');

    const wrap = (node: React.ReactNode) => (
        <SyncContext.Provider value={runtime}>
            <SyncRuntimeContext.Provider value={runtime}>
                <I18nProvider><ThemeSystemProvider>{node}</ThemeSystemProvider></I18nProvider>
            </SyncRuntimeContext.Provider>
        </SyncContext.Provider>
    );
    const header = () => container.querySelector('[data-activity-header="true"]')?.textContent;

    const root = createRoot(container);
    await act(async () => {
        root.render(wrap(
            <TurnRow
                row={liveRow}
                entry={initial.entry}
                sessionIsWorking
                activeStreamingMessageId="step2"
                activeStreamingPhase="streaming"
                onToggleTurnActivity={() => {}}
                shouldAnimateUserMessage={() => false}
                onUserAnimationConsumed={() => {}}
            />,
        ));
    });

    const box = container.querySelector('[data-activity-scroll-box="true"]');
    expect(box).not.toBeNull();
    expect(container.textContent).toContain('1 step');

    const updatedSameSegment = buildTurn([
        assistantWith('step1', [shellPart('shell-1', 'completed')], 'tool-calls'),
        assistantWith('step2', [{
            type: 'reasoning', id: 'r-live', text: 'Inspecting files', sessionID: 'session', messageID: 'step2',
            time: { start: 1 },
        }], 'tool-calls'),
    ], {
        activityRenderMode: 'standard',
        runningTurnId: 'prompt',
    });

    await act(async () => {
        root.render(wrap(
            <TurnRow
                row={liveRow}
                entry={updatedSameSegment.entry}
                sessionIsWorking
                activeStreamingMessageId="step2"
                activeStreamingPhase="streaming"
                onToggleTurnActivity={() => {}}
                shouldAnimateUserMessage={() => false}
                onUserAnimationConsumed={() => {}}
            />,
        ));
    });
    expect(header()).toContain('Working');
    expect(header()).toContain('Inspecting files');
    expect(header()).not.toContain('2 steps');
    expect(container.querySelector('[data-reasoning-block-id="r-live"]')?.textContent).toContain('Thinking');
    expect(box?.querySelector('[data-scrollable="true"]')).toBeNull();

    const shiftedSegment = buildTurn([
        assistantWith('step1', [shellPart('shell-1', 'completed')], 'tool-calls'),
        assistantWith('step2', [textPart('reply-1', 'Intermediate update')], 'tool-calls'),
    ], {
        activityRenderMode: 'standard',
        runningTurnId: 'prompt',
    });

    await act(async () => {
        root.render(wrap(
            <TurnRow
                row={liveRow}
                entry={shiftedSegment.entry}
                sessionIsWorking
                activeStreamingMessageId="step2"
                activeStreamingPhase="streaming"
                onToggleTurnActivity={() => {}}
                shouldAnimateUserMessage={() => false}
                onUserAnimationConsumed={() => {}}
            />,
        ));
    });
    expect(header()).toContain('1 step');
    expect(container.textContent).toContain('npm test');

    await act(async () => root.unmount());
    container.remove();
});

test('renders TurnChangedFilesCard for a turn-changed-files row on an interrupted turn', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const editPart: Part = {
        type: 'tool', tool: 'edit', id: 'edit-1', callID: 'edit-1', sessionID: 'session', messageID: 'step',
        state: {
            status: 'completed',
            input: { filePath: '/workspace/app/src/index.ts' },
            output: 'ok',
            metadata: { diff: '@@ -1,1 +1,2 @@\n-old\n+new\n+more' },
            time: { start: 1, end: 2 },
        },
    };
    const turn = projectTurnRecords([
        user,
        assistantWith('step', [editPart], 'tool-calls'),
        { info: { id: 'end', sessionID: 'session', role: 'idle', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
    ]).turns[0]!;
    const entry: TurnEntry = { kind: 'turn', key: 'turn:prompt', isLastTurn: true, turn };
    const rows = buildTimelineRows([entry], {
        activityRenderMode: 'standard',
        expandedTurns: new Map(),
        showReasoningTraces: true,
    }, []);
    const changedFilesRows = rows.filter((row) => row.kind === 'turn-changed-files');
    expect(changedFilesRows).toHaveLength(1);
    const root = await renderInto(container, renderRows(entry, changedFilesRows));
    const card = container.querySelector('[data-turn-changed-files]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('1 file changed');
    expect(card?.textContent).toContain('+2');
    expect(card?.textContent).toContain('−1');
    await act(async () => root.unmount());
    container.remove();
});

test('single-step segments render inline while multi-step segments fold with clickable file chips and a rail body', async () => {
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    const renderWithSync = (container: HTMLElement, children: React.ReactNode) => renderInto(
        container,
        <SyncContext.Provider value={runtime}>
            <SyncRuntimeContext.Provider value={runtime}>
                {children}
            </SyncRuntimeContext.Provider>
        </SyncContext.Provider>,
    );

    const editPart = (id: string, messageID: string, filePath: string): Part => ({
        type: 'tool', tool: 'edit', id, callID: id, sessionID: 'session', messageID,
        state: {
            status: 'completed',
            input: { filePath },
            output: 'ok',
            metadata: { diff: '@@ -1,1 +1,2 @@\n-old\n+new\n+more' },
            time: { start: 1, end: 2 },
        },
    });
    const messages = [
        assistantWith('lead', [
            editPart('edit-1', 'lead', '/fixture/src/target-table.html'),
            editPart('edit-2', 'lead', '/fixture/src/target-table.html'),
        ], 'tool-calls'),
        assistantWith('mid', [
            textPart('mid-text', 'Checking files'),
            shellPart('shell-mid-1', 'completed'),
            shellPart('shell-mid-2', 'completed'),
        ], 'tool-calls'),
        assistantWith('mid-single', [
            textPart('mid-single-text', 'Single step next'),
            shellPart('shell-single', 'completed'),
        ], 'tool-calls'),
        assistantWith('answer', [textPart('final-text', 'Final answer')], 'stop'),
    ];
    const openFileSpy = spyOn(useUIStore.getState(), 'openContextFile').mockImplementation(() => undefined);
    const previousDirectory = useDirectoryStore.getState().currentDirectory;
    useDirectoryStore.setState({ currentDirectory: '/fixture' });
    const container = document.createElement('div');
    document.body.append(container);
    const expanded = buildTurn(messages, {
        activityRenderMode: 'standard',
        expandedTurns: new Map([['prompt', true]]),
    });
    const root = await renderWithSync(container, renderRows(expanded.entry, expanded.rows));

    try {
        const dividers = Array.from(container.querySelectorAll<HTMLElement>('[data-folded-activity-divider="true"]'));
        expect(dividers).toHaveLength(3);

        const fileSegmentTrigger = dividers[0]?.querySelector<HTMLElement>('[data-folded-activity-trigger="true"]');
        expect(fileSegmentTrigger?.textContent).toContain('Edited');
        expect(dividers[0]?.textContent).toContain('target-table.html');
        const fileChipButton = dividers[0]?.querySelector<HTMLButtonElement>('[data-folded-file-chip="true"]');
        expect(fileChipButton).not.toBeNull();
        expect(fileSegmentTrigger?.contains(fileChipButton!)).toBe(false);
        await act(async () => {
            fileChipButton?.click();
        });
        expect(openFileSpy.mock.calls).toEqual([['/fixture', '/fixture/src/target-table.html']]);
        expect(fileSegmentTrigger?.getAttribute('aria-expanded')).toBe('false');

        const commandSegmentTrigger = dividers[1]?.querySelector<HTMLElement>('[data-folded-activity-trigger="true"]');
        expect(commandSegmentTrigger?.textContent).toContain('Ran 2 commands');
        expect(dividers[1]?.querySelector('[data-folded-activity-group-body="true"]')).toBeNull();

        await act(async () => {
            commandSegmentTrigger?.click();
        });
        const groupBody = dividers[1]?.querySelector('[data-folded-activity-group-body="true"]');
        expect(groupBody).not.toBeNull();
        expect(groupBody?.querySelector('[data-activity-row-trigger="true"]')).not.toBeNull();
        expect(groupBody?.querySelector('[data-activity-row-icon="true"]')).not.toBeNull();

        expect(dividers[2]?.getAttribute('data-folded-activity-single')).toBe('true');
        expect(dividers[2]?.querySelector('[data-folded-activity-trigger="true"]')).toBeNull();
        expect(dividers[2]?.querySelector('[data-activity-row-trigger="true"]')).not.toBeNull();

        const midRow = container.querySelector('[data-message-id="mid"]')?.closest('[data-turn-row]');
        expect(midRow?.className).toContain('pb-2');
        expect(dividers[0]?.className).toContain('pt-2 pb-2');
    } finally {
        openFileSpy.mockRestore();
        await act(async () => root.unmount());
        useDirectoryStore.setState({ currentDirectory: previousDirectory });
        container.remove();
    }
});
