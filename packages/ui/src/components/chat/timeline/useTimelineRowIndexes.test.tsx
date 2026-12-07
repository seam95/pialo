import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { AssistantMessage, Metadata, Part, TextPart, ToolPart, UserMessage } from '@/lib/pi/model';

import type { TimelineEntry } from '../lib/turns/timelineEntries';
import { buildTimelineRows, type TimelineRow, type TimelineRowsOptions } from '../lib/turns/timelineRows';
import { projectTurnRecords } from '../lib/turns/projectTurnRecords';
import type { ChatMessageEntry } from '../lib/turns/types';
import { useTimelineRowIndexes } from './useTimelineRowIndexes';

type Indexes = ReturnType<typeof useTimelineRowIndexes>;

const Harness = ({ rows, entries, onIndexes }: {
    rows: TimelineRow[];
    entries: TimelineEntry[];
    onIndexes: (indexes: Indexes) => void;
}) => {
    onIndexes(useTimelineRowIndexes(rows, entries));
    return null;
};

const textPart = (id: string, text: string): TextPart => ({
    type: 'text', id, text, sessionID: 'session', messageID: 'message',
});

const readPart: ToolPart = {
    type: 'tool',
    id: 'read',
    callID: 'read',
    tool: 'read',
    sessionID: 'session',
    messageID: 'message',
    state: {
        status: 'completed',
        input: { filePath: '/project/a.ts' },
        output: 'code',
        metadata: {},
        time: { start: 1, end: 2 },
    },
};

const toolPart = (id: string, tool: string, metadata: Metadata = {}): ToolPart => ({
    type: 'tool', id, callID: id, tool, sessionID: 'session', messageID: 'message',
    state: { status: 'completed', input: {}, output: '', metadata, time: { start: 1, end: 2 } },
});

const pagePart = (id: string): ToolPart => ({
    type: 'tool', id, callID: id, tool: 'pialo_render', sessionID: 'session', messageID: 'message',
    state: {
        status: 'completed', input: { html: '<p>Page</p>' }, output: 'Shown',
        metadata: { pialo: { ok: true } }, time: { start: 1, end: 2 },
    },
});

const user = (): ChatMessageEntry => {
    const info: UserMessage = { id: 'user', sessionID: 'session', role: 'user', time: { created: 1 } };
    return { info, parts: [textPart('prompt', 'Explain')] };
};

const assistant = (id: string, parts: Part[], finish: AssistantMessage['finish'] = 'stop'): ChatMessageEntry => {
    const info: AssistantMessage = {
        id,
        sessionID: 'session',
        role: 'assistant',
        time: { created: 2, completed: 3 },
        modelID: 'model',
        providerID: 'provider',
        agent: 'build',
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        finish,
    };
    return { info, parts };
};

const baseOptions: TimelineRowsOptions = {
    activityRenderMode: 'standard',
    expandedTurns: new Map(),
    showReasoningTraces: true,
};

const buildRows = (messages: ChatMessageEntry[], options: TimelineRowsOptions = baseOptions) => {
    const turn = projectTurnRecords([user(), ...messages]).turns[0]!;
    const entry: TimelineEntry = { kind: 'turn', key: `turn:${turn.turnId}`, turn, isLastTurn: true };
    return { entry, rows: buildTimelineRows([entry], options, []) };
};

describe('useTimelineRowIndexes', () => {
    let windowInstance: Window;
    let host: HTMLDivElement;
    let root: Root;

    const render = async (rows: TimelineRow[], entries: TimelineEntry[]) => {
        const captured = React.createRef<Indexes>();
        await act(async () => root.render(
            <Harness
                rows={rows}
                entries={entries}
                onIndexes={(indexes) => {
                    captured.current = indexes;
                }}
            />,
        ));
        const result = captured.current;
        if (result === null) throw new Error('Missing timeline row indexes');
        return result;
    };

    beforeEach(async () => {
        windowInstance = new Window();
        Object.assign(globalThis, {
            window: windowInstance,
            document: windowInstance.document,
            HTMLElement: windowInstance.HTMLElement,
            Element: windowInstance.Element,
            Node: windowInstance.Node,
            Event: windowInstance.Event,
            IS_REACT_ACT_ENVIRONMENT: true,
        });
        host = document.createElement('div');
        document.body.append(host);
        const { createRoot } = await import('react-dom/client');
        root = createRoot(host);
    });

    afterEach(async () => {
        try {
            await act(async () => root.unmount());
        } finally {
            windowInstance.close();
            host.remove();
        }
    });

    test('a reply-only row is visible and not treated as collapsible', async () => {
        const { entry, rows } = buildRows([
            assistant('stage', [readPart, textPart('stage-text', 'Stage reply')], 'tool-calls'),
            assistant('answer', [textPart('final-text', 'Done')]),
        ], { ...baseOptions, runningTurnId: 'user' });
        const indexes = await render(rows, [entry]);

        expect(indexes.collapsibleTurnByMessageId.has('stage')).toBe(false);
        expect(indexes.messageIndexMap.get('stage')).toBe(rows.findIndex((row) => row.key === 'step:stage'));
    });

    test('a hidden text reply joins the collapsible index while collapsed, and a notice keeps its row', async () => {
        const { entry, rows } = buildRows([
            assistant('intermediate', [textPart('reply', 'Stage reply')], 'tool-calls'),
            assistant('subagent', [toolPart('subagent', 'subagent')], 'tool-calls'),
            assistant('page', [pagePart('page')], 'tool-calls'),
            assistant('notice', [toolPart('notice', 'pialo-session-notice')], 'tool-calls'),
            assistant('answer', [textPart('final-text', 'Done')]),
        ]);
        const indexes = await render(rows, [entry]);

        expect(indexes.collapsibleTurnByMessageId.get('intermediate')).toBe('user');
        expect(indexes.collapsibleTurnByMessageId.get('subagent')).toBe('user');
        expect(indexes.collapsibleTurnByMessageId.get('page')).toBe('user');
        expect(indexes.collapsibleTurnByMessageId.has('notice')).toBe(false);
        expect(indexes.messageIndexMap.get('notice')).toBe(rows.findIndex((row) => row.key === 'step:notice'));
        expect(indexes.collapsibleTurnByMessageId.has('answer')).toBe(false);
    });

    test('expanding the turn removes its messages from the collapsible index', async () => {
        const messages = [
            assistant('intermediate', [textPart('reply', 'Stage reply')], 'tool-calls'),
            assistant('answer', [textPart('final-text', 'Done')]),
        ];
        const collapsed = buildRows(messages);
        const expanded = buildRows(messages, { ...baseOptions, expandedTurns: new Map([['user', true]]) });
        const indexes = await render(expanded.rows, [expanded.entry]);

        expect(collapsed.rows.some((row) => row.kind === 'turn-activity-group')).toBe(false);
        expect(indexes.collapsibleTurnByMessageId.size).toBe(0);
        expect(indexes.messageIndexMap.get('intermediate')).toBeDefined();
    });

    test('a live-activity row maps its grouped assistant messages and keeps them non-collapsible', async () => {
        const { entry, rows } = buildRows([
            assistant('step1', [readPart], 'tool-calls'),
            assistant('step2', [readPart], 'tool-calls'),
        ], { ...baseOptions, runningTurnId: 'user' });
        const indexes = await render(rows, [entry]);
        const liveIndex = rows.findIndex((row) => row.kind === 'turn-live-activity');

        expect(liveIndex).toBeGreaterThan(0);
        expect(indexes.messageIndexMap.get('step1')).toBe(liveIndex);
        expect(indexes.messageIndexMap.get('step2')).toBe(liveIndex);
        expect(indexes.collapsibleTurnByMessageId.has('step1')).toBe(false);
        expect(indexes.collapsibleTurnByMessageId.has('step2')).toBe(false);
    });

    test('a hidden last tool message stays collapsible', async () => {
        const { entry, rows } = buildRows([
            assistant('step', [readPart], 'tool-calls'),
        ], { ...baseOptions, finishedTurnId: 'user' });
        const indexes = await render(rows, [entry]);

        expect(rows.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold']);
        expect(indexes.collapsibleTurnByMessageId.get('step')).toBe('user');
    });
});
