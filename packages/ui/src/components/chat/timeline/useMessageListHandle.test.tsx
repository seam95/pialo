import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { LegendListRef } from '@legendapp/list/react';

import type { AssistantMessage, Part, TextPart, ToolPart, UserMessage } from '@/lib/pi/model';
import type { TimelineEntry } from '../lib/turns/timelineEntries';
import { buildTimelineRows } from '../lib/turns/timelineRows';
import { projectTurnRecords } from '../lib/turns/projectTurnRecords';
import type { ChatMessageEntry } from '../lib/turns/types';
import type { MessageListHandle } from './types';
import { useMessageListHandle } from './useMessageListHandle';
import { useTimelineRowIndexes } from './useTimelineRowIndexes';
import { useTurnExpansion } from './useTurnExpansion';

const textPart = (id: string, text: string): TextPart => ({
    type: 'text', id, text, sessionID: 'session', messageID: 'message', time: { start: 1, end: 2 },
});

const readPart = (id: string): ToolPart => ({
    type: 'tool', id, callID: id, tool: 'read', sessionID: 'session', messageID: 'm',
    state: { status: 'completed', input: { filePath: '/project/a.ts' }, output: 'code', metadata: {}, time: { start: 1, end: 2 } },
});

const assistant = (id: string, parts: Part[], finish: AssistantMessage['finish'] = 'tool-calls'): ChatMessageEntry => ({
    info: {
        id, sessionID: 'session', role: 'assistant', time: { created: 2, completed: 3 },
        modelID: 'model', providerID: 'provider', agent: 'build',
        cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, finish,
    },
    parts,
});

const user = (): ChatMessageEntry => {
    const info: UserMessage = { id: 'user', sessionID: 'session', role: 'user', time: { created: 1 } };
    return { info, parts: [textPart('prompt', 'Explain')] };
};

const makeEntry = (messages: ChatMessageEntry[]): TimelineEntry => {
    const turn = projectTurnRecords([user(), ...messages]).turns[0]!;
    return { kind: 'turn', key: `turn:${turn.turnId}`, turn, isLastTurn: true };
};

describe('useMessageListHandle deep reveal', () => {
    let windowInstance: Window;
    let host: HTMLDivElement;
    let scroller: HTMLDivElement;
    let root: Root;
    let scrolledIndices: number[];
    let handleRef: React.MutableRefObject<MessageListHandle | null>;

    const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'];
    let descriptors: Map<string, PropertyDescriptor | undefined>;

    const Harness = ({
        sessionKey,
        entry,
        runningTurnId,
    }: {
        sessionKey: string;
        entry: TimelineEntry;
        runningTurnId?: string | null;
    }) => {
        const { turnExpansion, expandTurnActivity } = useTurnExpansion('standard', sessionKey);
        const rows = React.useMemo(() => buildTimelineRows([entry], {
            activityRenderMode: 'standard',
            runningTurnId,
            expandedTurns: turnExpansion,
            showReasoningTraces: true,
        }, []), [entry, runningTurnId, turnExpansion]);
        const indexes = useTimelineRowIndexes(rows, [entry]);
        const listRef = React.useRef<Pick<LegendListRef, 'getScrollableNode' | 'scrollToIndex' | 'scrollToEnd'> | null>({
            getScrollableNode: () => scroller,
            scrollToIndex: ({ index }: { index: number }) => {
                scrolledIndices.push(index);
                return Promise.resolve();
            },
            scrollToEnd: () => Promise.resolve(),
        });
        useMessageListHandle(handleRef, {
            sessionKey,
            listRef,
            rows,
            indexes,
            expandTurnActivity,
        });
        return <div data-row-count={rows.length} data-rows={rows.map((row) => row.key).join(',')} />;
    };

    beforeEach(async () => {
        windowInstance = new Window();
        descriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        Object.assign(globalThis, {
            window: windowInstance,
            document: windowInstance.document,
            HTMLElement: windowInstance.HTMLElement,
            Element: windowInstance.Element,
            Node: windowInstance.Node,
            Event: windowInstance.Event,
            CustomEvent: windowInstance.CustomEvent,
            requestAnimationFrame: windowInstance.requestAnimationFrame.bind(windowInstance),
            cancelAnimationFrame: windowInstance.cancelAnimationFrame.bind(windowInstance),
            IS_REACT_ACT_ENVIRONMENT: true,
        });
        host = document.createElement('div');
        scroller = document.createElement('div');
        scroller.scrollTo = () => {};
        document.body.append(host, scroller);
        scrolledIndices = [];
        handleRef = { current: null };
        const { createRoot } = await import('react-dom/client');
        root = createRoot(host);
    });

    afterEach(async () => {
        try {
            await act(async () => root.unmount());
        } finally {
            windowInstance.close();
            host.remove();
            scroller.remove();
            for (const [name, descriptor] of descriptors) {
                if (descriptor) Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            }
        }
    });

    test('opens a collapsed turn and then its closed group, scrolling to the newly visible row index', async () => {
        const entry = makeEntry([
            assistant('g1', [readPart('r1'), readPart('r2')], 'tool-calls'),
            assistant('g2', [
                { type: 'tool', id: 'sh1', callID: 'sh1', tool: 'bash', sessionID: 'session', messageID: 'g2', state: { status: 'completed', input: { command: 'ls' }, output: '', metadata: { exit: 0 }, time: { start: 1, end: 2 } } },
                { type: 'tool', id: 'sh2', callID: 'sh2', tool: 'bash', sessionID: 'session', messageID: 'g2', state: { status: 'completed', input: { command: 'pwd' }, output: '', metadata: { exit: 0 }, time: { start: 1, end: 2 } } },
            ], 'tool-calls'),
            assistant('ans', [textPart('final', 'Done')], 'stop'),
        ]);
        await act(async () => root.render(<Harness sessionKey="s-reveal-1" entry={entry} />));

        await act(async () => {
            expect(handleRef.current?.scrollToMessageId('g1')).toBe(true);
        });
        const renderedKeys = host.querySelector('[data-rows]')?.getAttribute('data-rows')?.split(',') ?? [];
        const targetIndex = renderedKeys.indexOf('step:g1:r1:0');
        expect(targetIndex).toBeGreaterThan(0);
        expect(scrolledIndices[scrolledIndices.length - 1]).toBe(targetIndex);
    });

    test('opens hidden earlier steps in a live preview group when restoring a slice anchor', async () => {
        const tenReads = Array.from({ length: 10 }, (_, index) => readPart(`p-${index + 1}`));
        const entry = makeEntry([assistant('live', tenReads, 'tool-calls')]);
        await act(async () => root.render(<Harness sessionKey="s-reveal-2" entry={entry} runningTurnId="user" />));

        await act(async () => {
            expect(handleRef.current?.alignViewportAnchor({ messageId: 'live', slice: 'p-2:0', offsetTop: 12 })).toBe('moved');
        });
        const renderedKeys = host.querySelector('[data-rows]')?.getAttribute('data-rows')?.split(',') ?? [];
        const targetIndex = renderedKeys.indexOf('step:live:p-2:0');
        expect(targetIndex).toBeGreaterThan(0);
        expect(scrolledIndices[scrolledIndices.length - 1]).toBe(targetIndex);
    });

    test('cancels a pending reveal when switching sessions', async () => {
        const entry = makeEntry([
            assistant('g1', [readPart('r1'), readPart('r2')], 'tool-calls'),
            assistant('g2', [
                { type: 'tool', id: 'e1', callID: 'e1', tool: 'edit', sessionID: 'session', messageID: 'g2', state: { status: 'completed', input: { filePath: '/a.ts' }, output: '', metadata: {}, time: { start: 1, end: 2 } } },
                { type: 'tool', id: 'e2', callID: 'e2', tool: 'edit', sessionID: 'session', messageID: 'g2', state: { status: 'completed', input: { filePath: '/b.ts' }, output: '', metadata: {}, time: { start: 1, end: 2 } } },
            ], 'tool-calls'),
            assistant('ans', [textPart('final', 'Done')], 'stop'),
        ]);
        const DeferredHarness = ({ sessionKey, expanded }: { sessionKey: string; expanded: boolean }) => {
            const turnExpansion = React.useMemo(() => (expanded ? new Map([['user', true], ['group:user:g1:r1', true]]) : new Map()), [expanded]);
            const rows = React.useMemo(() => buildTimelineRows([entry], {
                activityRenderMode: 'standard',
                expandedTurns: turnExpansion,
                showReasoningTraces: true,
            }, []), [turnExpansion]);
            const indexes = useTimelineRowIndexes(rows, [entry]);
            const listRef = React.useRef<Pick<LegendListRef, 'getScrollableNode' | 'scrollToIndex' | 'scrollToEnd'> | null>({
                getScrollableNode: () => scroller,
                scrollToIndex: ({ index }: { index: number }) => {
                    scrolledIndices.push(index);
                    return Promise.resolve();
                },
                scrollToEnd: () => Promise.resolve(),
            });
            const deferredExpand = React.useCallback(() => true, []);
            useMessageListHandle(handleRef, {
                sessionKey,
                listRef,
                rows,
                indexes,
                expandTurnActivity: deferredExpand,
            });
            return <div data-row-count={rows.length} />;
        };
        await act(async () => root.render(<DeferredHarness sessionKey="s-cancel-a" expanded={false} />));
        await act(async () => {
            expect(handleRef.current?.scrollToMessageId('g1')).toBe(true);
        });
        await act(async () => root.render(<DeferredHarness sessionKey="s-cancel-b" expanded={false} />));
        await act(async () => root.render(<DeferredHarness sessionKey="s-cancel-b" expanded />));
        expect(scrolledIndices).toEqual([]);
    });
});
