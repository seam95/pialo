import { afterAll, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import { I18nProvider } from '@/lib/i18n';
import type { AssistantMessage, Part } from '@/lib/pi/model';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useUIStore } from '@/stores/useUIStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncContext, SyncRuntimeContext, type SyncSystem } from '@/sync/sync-runtime-context';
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

const assistantWith = (id: string, messageParts: Part[], finish: AssistantMessage['finish']): ChatMessageEntry => ({
    info: {
        id, sessionID: 'session', role: 'assistant', time: { created: 2, ...(finish === 'stop' ? { completed: 3 } : {}) },
        finish, modelID: 'model', providerID: 'provider', agent: 'build', cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    },
    parts: messageParts,
});

const subagentPart = (id: string, tool: string): Part => ({
    type: 'tool', tool, id, callID: id, sessionID: 'session', messageID: 'message',
    state: {
        status: 'completed', input: { description: 'Review naming' }, output: 'ok', metadata: {},
        time: { start: 1, end: 2 },
    },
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

afterAll(() => {
    browser.close();
});

test('standard total summary keeps stats and drops divider, while compact keeps divider and hides stats when expanded', async () => {
    const readPart = (id: string): Part => ({
        type: 'tool', tool: 'read', id, callID: id, sessionID: 'session', messageID: 'm',
        state: { status: 'completed', input: { filePath: '/fixture/a.ts' }, output: 'ok', metadata: {}, time: { start: 1, end: 2 } },
    });
    const grepPart = (id: string): Part => ({
        type: 'tool', tool: 'grep', id, callID: id, sessionID: 'session', messageID: 'm',
        state: { status: 'completed', input: { pattern: 'foo' }, output: 'ok', metadata: {}, time: { start: 1, end: 2 } },
    });
    const messages = [
        assistantWith('m1', [readPart('read-1'), grepPart('grep-1')], 'tool-calls'),
        assistantWith('m2', [shellPart('shell-1', 'completed'), readPart('read-2')], 'tool-calls'),
        assistantWith('answer', [textPart('final-text', 'Done')], 'stop'),
    ];

    const stdCollapsedContainer = document.createElement('div');
    document.body.append(stdCollapsedContainer);
    const stdCollapsed = buildTurn(messages);
    const stdCollapsedRoot = await renderInto(stdCollapsedContainer, renderRows(stdCollapsed.entry, stdCollapsed.rows.filter((row) => row.kind === 'turn-fold')));
    expect(stdCollapsedContainer.querySelector('button')?.textContent).toContain('Worked for 0 sec');
    expect(stdCollapsedContainer.querySelector('button')?.textContent).toContain('Ran 1 command');
    expect(stdCollapsedContainer.querySelector('button')?.textContent).toContain('Explored codebase');
    expect(stdCollapsedContainer.querySelector('[data-turn-summary-divider="true"]')).toBeNull();
    await act(async () => stdCollapsedRoot.unmount());
    stdCollapsedContainer.remove();

    const stdExpandedContainer = document.createElement('div');
    document.body.append(stdExpandedContainer);
    const stdExpanded = buildTurn(messages, { expandedTurns: new Map([['prompt', true]]) });
    const stdExpandedRoot = await renderInto(stdExpandedContainer, renderRows(stdExpanded.entry, stdExpanded.rows.filter((row) => row.kind !== 'turn-message')));
    const stdExpandedButton = stdExpandedContainer.querySelector('button');
    expect(stdExpandedButton?.textContent).toContain('Worked for 0 sec');
    expect(stdExpandedButton?.textContent).toContain('Ran 1 command');
    expect(stdExpandedButton?.textContent).toContain('Explored codebase');
    expect(stdExpandedContainer.querySelector('[data-turn-summary-divider="true"]')).toBeNull();
    const groups = Array.from(stdExpandedContainer.querySelectorAll<HTMLElement>('[data-activity-group-trigger]'));
    expect(groups).toHaveLength(2);
    expect(groups[0]?.textContent).toContain('Explored codebase');
    expect(groups[0]?.textContent).not.toContain('Ran 1 command');
    expect(groups[1]?.textContent).toContain('Ran 1 command');
    expect(groups[1]?.textContent).toContain('Explored codebase');
    expect(stdExpandedContainer.querySelector('[data-activity-scroll-box="true"]')).toBeNull();
    await act(async () => stdExpandedRoot.unmount());
    stdExpandedContainer.remove();

    const compactContainer = document.createElement('div');
    document.body.append(compactContainer);
    const compactExpanded = buildTurn(messages, { activityRenderMode: 'compact', expandedTurns: new Map([['prompt', true]]) });
    const compactRoot = await renderInto(compactContainer, renderRows(compactExpanded.entry, compactExpanded.rows.filter((row) => row.kind === 'turn-fold')));
    expect(compactContainer.querySelector('button')?.textContent).toContain('Worked for 0 sec');
    expect(compactContainer.querySelector('button')?.textContent).not.toContain('Ran 1 command');
    expect(compactContainer.querySelector('[data-turn-summary-divider="true"]')?.className).toContain('border-b');
    await act(async () => compactRoot.unmount());
    compactContainer.remove();
});

test('standard turn-fold renders working state with hidden count and animates only on live-to-settled collapse', async () => {
    const editPart = (id: string): Part => ({
        type: 'tool', tool: 'edit', id, callID: id, sessionID: 'session', messageID: 'm0',
        state: {
            status: 'completed', input: { filePath: '/fixture/a.ts' }, output: 'ok',
            metadata: { diff: '@@ -1,1 +1,2 @@\n-old\n+new\n+more' }, time: { start: 1, end: 2 },
        },
    });
    const messages = [
        assistantWith('m0', [editPart('e1'), editPart('e2')], 'tool-calls'),
        assistantWith('m1', [shellPart('sh-1', 'completed'), shellPart('sh-2', 'completed')], 'tool-calls'),
        assistantWith('m2', [shellPart('sh-3', 'running')], 'tool-calls'),
    ];
    const settledMessages = [
        assistantWith('m0', [editPart('e1'), editPart('e2')], 'tool-calls'),
        assistantWith('m1', [shellPart('sh-1', 'completed'), shellPart('sh-2', 'completed')], 'tool-calls'),
        assistantWith('m2', [{
            type: 'tool', tool: 'find', id: 'f1', callID: 'f1', sessionID: 'session', messageID: 'm2',
            state: { status: 'completed', input: { pattern: '*.ts' }, output: 'a.ts', metadata: {}, time: { start: 1, end: 2 } },
        }], 'tool-calls'),
        assistantWith('m3', [textPart('done', 'Done')], 'stop'),
    ];
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const show = (entry: TurnEntry, rows: TimelineRow[]) => act(async () => root.render(
        <I18nProvider><ThemeSystemProvider>{renderRows(entry, rows.filter((row) => row.kind === 'turn-fold'))}</ThemeSystemProvider></I18nProvider>,
    ));

    const history = buildTurn(settledMessages);
    await show(history.entry, history.rows);
    expect(container.querySelector('[data-live-turn-activity]')?.getAttribute('data-summary-settle')).toBeNull();
    expect(container.querySelector('button')?.textContent).toContain('Explored codebase');

    const running = buildTurn(messages, { runningTurnId: 'prompt' });
    await show(running.entry, running.rows);
    expect(container.querySelector('button')?.textContent).toContain('Working');
    expect(container.querySelector('button')?.textContent).not.toContain('Ran 3 commands');

    const settledNow = buildTurn(settledMessages);
    await show(settledNow.entry, settledNow.rows);
    expect(container.querySelector('[data-live-turn-activity]')?.getAttribute('data-summary-settle')).toBe('1');
    expect(container.querySelector('button')?.textContent).toContain('Ran 2 commands');
    expect(container.querySelector('button')?.textContent).toContain('Explored codebase');

    await act(async () => root.unmount());
    container.remove();
});

test('standard running group previews without ActivityScrollBox and offers independent earlier-steps toggle', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const tools = Array.from({ length: 10 }, (_, index) => shellPart(`sh-${index + 1}`, index === 9 ? 'running' : 'completed'));
    const { entry, rows } = buildTurn([assistantWith('m', tools, 'tool-calls')], {
        activityRenderMode: 'standard',
        runningTurnId: 'prompt',
    });
    const groupRow = rows.find((row) => row.kind === 'turn-group');
    if (!groupRow) throw new Error('Missing turn-group row');
    const toggled: Array<[string, boolean]> = [];
    const root = await renderInto(container, (
        <TurnRow
            row={groupRow}
            entry={entry}
            sessionIsWorking
            onToggleTurnActivity={(key, expanded) => toggled.push([key, expanded])}
            shouldAnimateUserMessage={() => false}
            onUserAnimationConsumed={() => {}}
        />
    ));
    expect(container.querySelector('[data-activity-scroll-box="true"]')).toBeNull();
    const trigger = container.querySelector<HTMLButtonElement>('[data-activity-group-trigger]');
    expect(trigger?.textContent).toContain('Ran 9 commands');
    const earlier = container.querySelector<HTMLButtonElement>('[data-activity-group-earlier="true"]');
    expect(earlier?.textContent).toContain('Show 3 earlier steps');
    expect(earlier?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
        earlier?.click();
    });
    expect(toggled).toEqual([['group-all:prompt:m:sh-1', false]]);
    await act(async () => root.unmount());
    container.remove();
});

test('standard file group chip opens the file without toggling the group', async () => {
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    const editPart = (id: string, filePath: string): Part => ({
        type: 'tool', tool: 'edit', id, callID: id, sessionID: 'session', messageID: 'lead',
        state: {
            status: 'completed', input: { filePath }, output: 'ok',
            metadata: { diff: '@@ -1,1 +1,2 @@\n-old\n+new\n+more' }, time: { start: 1, end: 2 },
        },
    });
    const openFileSpy = spyOn(useUIStore.getState(), 'openContextFile').mockImplementation(() => undefined);
    const previousDirectory = useDirectoryStore.getState().currentDirectory;
    useDirectoryStore.setState({ currentDirectory: '/fixture' });
    const container = document.createElement('div');
    document.body.append(container);
    const toggled: string[] = [];
    const { entry, rows } = buildTurn([
        assistantWith('lead', [
            editPart('edit-1', '/fixture/src/target.ts'),
            editPart('edit-2', '/fixture/src/target.ts'),
        ], 'tool-calls'),
        assistantWith('answer', [textPart('done', 'Done')], 'stop'),
    ]);
    const groupRow = rows.find((row) => row.kind === 'turn-group');
    if (!groupRow) throw new Error('Missing turn-group row');
    const root = await renderInto(container, (
        <SyncContext.Provider value={runtime}>
            <SyncRuntimeContext.Provider value={runtime}>
                <TurnRow
                    row={groupRow}
                    entry={entry}
                    sessionIsWorking={false}
                    onToggleTurnActivity={(key) => toggled.push(key)}
                    shouldAnimateUserMessage={() => false}
                    onUserAnimationConsumed={() => {}}
                />
            </SyncRuntimeContext.Provider>
        </SyncContext.Provider>
    ));
    try {
        const chip = container.querySelector<HTMLButtonElement>('[data-folded-file-chip="true"]');
        expect(chip).not.toBeNull();
        await act(async () => {
            chip?.click();
        });
        expect(openFileSpy.mock.calls).toEqual([['/fixture', '/fixture/src/target.ts']]);
        expect(toggled).toEqual([]);
    } finally {
        openFileSpy.mockRestore();
        await act(async () => root.unmount());
        useDirectoryStore.setState({ currentDirectory: previousDirectory });
        container.remove();
    }
});

test('standard file group shows one file and summarizes the remaining changed files', async () => {
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    const editPart = (id: string, filePath: string): Part => ({
        type: 'tool', tool: 'edit', id, callID: id, sessionID: 'session', messageID: 'lead',
        state: {
            status: 'completed', input: { filePath }, output: 'ok',
            metadata: { diff: '@@ -1,1 +1,2 @@\n-old\n+new\n+more' }, time: { start: 1, end: 2 },
        },
    });
    const previousDirectory = useDirectoryStore.getState().currentDirectory;
    useDirectoryStore.setState({ currentDirectory: '/fixture' });
    const container = document.createElement('div');
    document.body.append(container);
    const { entry, rows } = buildTurn([
        assistantWith('lead', [
            editPart('edit-1', '/fixture/src/sections.ts'),
            editPart('edit-2', '/fixture/src/design-system.css'),
            editPart('edit-3', '/fixture/src/WorkStatusSectionList.tsx'),
            editPart('edit-4', '/fixture/src/initialState.ts'),
        ], 'tool-calls'),
        assistantWith('answer', [textPart('done', 'Done')], 'stop'),
    ]);
    const groupRow = rows.find((row) => row.kind === 'turn-group');
    if (!groupRow) throw new Error('Missing turn-group row');
    const root = await renderInto(container, (
        <SyncContext.Provider value={runtime}>
            <SyncRuntimeContext.Provider value={runtime}>
                <TurnRow
                    row={groupRow}
                    entry={entry}
                    sessionIsWorking={false}
                    onToggleTurnActivity={() => {}}
                    shouldAnimateUserMessage={() => false}
                    onUserAnimationConsumed={() => {}}
                />
            </SyncRuntimeContext.Provider>
        </SyncContext.Provider>
    ));
    try {
        expect(container.querySelectorAll('[data-folded-file-chip="true"]')).toHaveLength(1);
        expect(container.textContent).toContain('sections.ts');
        expect(container.textContent).toContain('3 more');
    } finally {
        await act(async () => root.unmount());
        useDirectoryStore.setState({ currentDirectory: previousDirectory });
        container.remove();
    }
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

test('compact running segment shows the current step detail', async () => {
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

test('compact single-step segments render inline while multi-step segments fold with clickable file chips and a rail body', async () => {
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
        activityRenderMode: 'compact',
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

test('a compact turn hides subagent rows when collapsed and shows them once expanded', async () => {
    const childStores = new ChildStoreManager();
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const runtime: SyncSystem = {
        directory: '/fixture', childStores, sdk, runtimeKey: 'test',
        messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
        currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
    };
    const messages = [
        assistantWith('sub', [subagentPart('agent', 'subagent'), subagentPart('send', 'subagent_send')], 'tool-calls'),
        assistantWith('answer', [textPart('final-text', 'Done')], 'stop'),
    ];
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

    const previousDirectory = useDirectoryStore.getState().currentDirectory;
    useDirectoryStore.setState({ currentDirectory: '/fixture' });

    try {
        const collapsed = buildTurn(messages);
        await show(collapsed.entry, collapsed.rows);
        expect(container.textContent).not.toContain('Review naming');

        const expanded = buildTurn(messages, { expandedTurns: new Map([['prompt', true]]) });
        await show(expanded.entry, expanded.rows);
        expect(container.textContent).toContain('Review naming');
    } finally {
        await act(async () => root.unmount());
        useDirectoryStore.setState({ currentDirectory: previousDirectory });
        container.remove();
    }
});
