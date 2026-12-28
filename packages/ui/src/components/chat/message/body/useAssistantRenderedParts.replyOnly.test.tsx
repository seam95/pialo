import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { Part, ReasoningPart, ToolPart } from '@/lib/pi/model';

import { nestedScrollableConsumesWheelUp } from '../../lib/scroll/timelineScrollIntent';

const windowInstance = new Window();
Object.assign(globalThis, {
    window: windowInstance,
    document: windowInstance.document,
    localStorage: windowInstance.localStorage,
    sessionStorage: windowInstance.sessionStorage,
    HTMLElement: windowInstance.HTMLElement,
    Element: windowInstance.Element,
    Node: windowInstance.Node,
    NodeList: windowInstance.NodeList,
    Event: windowInstance.Event,
    CustomEvent: windowInstance.CustomEvent,
    customElements: windowInstance.customElements,
    IS_REACT_ACT_ENVIRONMENT: true,
});

const { I18nProvider } = await import('@/lib/i18n');
const { BackgroundCommandNoticeGroup } = await import('../BackgroundCommandNoticeGroup');
const { FoldedActivityDivider } = await import('../../components/FoldedActivityDivider');
const { MessageFoldedDividersContext } = await import('../messageFoldedDividersContext');
const { MessageTurnCollapsedContext } = await import('../messageTurnCollapsedContext');
const { MessageSliceContext } = await import('../messageSliceContext');
const { isReplyOnlyVisiblePart } = await import('../../lib/turns/replyOnlyParts');
const { useAssistantRenderedParts } = await import('./useAssistantRenderedParts');

const textPart = (id: string, text: string): Part => ({
    type: 'text',
    id,
    text,
    sessionID: 'session',
    messageID: 'message',
});

const reasoningPart = (id: string, text: string): ReasoningPart => ({
    type: 'reasoning',
    id,
    text,
    sessionID: 'session',
    messageID: 'message',
    time: { start: 1, end: 2 },
});

const toolPart = (id: string, tool: string): ToolPart => ({
    type: 'tool',
    id,
    callID: id,
    tool,
    sessionID: 'session',
    messageID: 'message',
    state: {
        status: 'completed',
        input: {},
        output: 'ok',
        metadata: {},
        time: { start: 1, end: 2 },
    },
});

const sessionNoticePart = (id: string): ToolPart => ({
    type: 'tool',
    id,
    callID: id,
    tool: 'pialo-session-notice',
    sessionID: 'session',
    messageID: 'message',
    state: {
        status: 'completed',
        input: {},
        output: 'Notice text',
        metadata: { pialoSessionNotice: { kind: 'plugin', label: 'Plugin', text: 'Notice text' } },
        time: { start: 1, end: 2 },
    },
});

const bgNoticePart = (id: string, commandId: string, status: 'exited' | 'failed' = 'exited'): ToolPart => ({
    type: 'tool',
    id,
    callID: id,
    tool: 'pialo-session-notice',
    sessionID: 'session',
    messageID: 'message',
    state: {
        status: 'completed',
        input: {},
        output: `Background command ${commandId} ${status}.`,
        metadata: {
            pialoSessionNotice: {
                kind: 'background-command-completion',
                status,
                commandId,
                text: `Background command ${commandId} ${status}.`,
            },
        },
        time: { start: 1, end: 2 },
    },
});

const filePart = (id: string): Part => ({
    type: 'file',
    id,
    mime: 'image/png',
    url: 'data:image/png;base64,AA==',
    sessionID: 'session',
    messageID: 'message',
});

type HarnessProps = {
    parts: Part[];
    replyOnly: boolean;
    turnGroupingContext?: {
        turnId: string;
        isFirstAssistantInTurn: boolean;
        isLastAssistantInTurn: boolean;
        isLatestTurn: boolean;
        isWorking: boolean;
        hasTools: boolean;
        hasReasoning: boolean;
        earlierAssistantText?: string[];
    };
};

let latest: React.ReactNode = null;

const Harness = ({ parts, replyOnly, turnGroupingContext }: HarnessProps) => {
    latest = useAssistantRenderedParts({
        messageId: 'message',
        sessionId: 'session',
        entryId: undefined,
        visibleParts: parts,
        messageTextContentRef: React.createRef<HTMLDivElement>(),
        answerSelectionKey: null,
        effectiveStreamPhase: 'completed',
        hasStopFinish: true,
        isLastAssistantInTurn: true,
        turnGroupingContext,
        showReasoningTraces: true,
        expandedTools: new Set(),
        onToggleTool: () => {},
        onShowPopup: () => {},
        isMobile: false,
        alwaysShowMessageActions: false,
        replyOnly,
    });
    return null;
};

type ElementProps = {
    part?: Part;
    blockId?: string;
    children?: React.ReactNode;
};

const visitElements = (node: React.ReactNode, visit: (element: React.ReactElement<ElementProps>) => void): void => {
    if (Array.isArray(node)) {
        node.forEach((child) => visitElements(child, visit));
        return;
    }
    if (!React.isValidElement<ElementProps>(node)) return;
    visit(node);
    visitElements(node.props.children, visit);
};

const renderedIds = (): Set<string> => {
    const ids = new Set<string>();
    visitElements(latest, (element) => {
        if (element.props.part) ids.add(element.props.part.id);
        if (element.props.blockId) ids.add(element.props.blockId);
    });
    return ids;
};

describe('isReplyOnlyVisiblePart', () => {
    test('keeps reply text, session notices and subagent calls', () => {
        expect(isReplyOnlyVisiblePart(textPart('text', 'Reply'))).toBe(true);
        expect(isReplyOnlyVisiblePart(sessionNoticePart('notice'))).toBe(true);
        expect(isReplyOnlyVisiblePart(toolPart('agent', 'subagent'))).toBe(true);
    });

    test('drops reasoning, ordinary tools and files', () => {
        expect(isReplyOnlyVisiblePart(reasoningPart('thought', 'Thinking'))).toBe(false);
        expect(isReplyOnlyVisiblePart(toolPart('read', 'read'))).toBe(false);
        expect(isReplyOnlyVisiblePart(filePart('file'))).toBe(false);
    });

    test('drops subagent calls once the turn is collapsed', () => {
        expect(isReplyOnlyVisiblePart(toolPart('agent', 'subagent'), true)).toBe(false);
        expect(isReplyOnlyVisiblePart(toolPart('send', 'subagent_send'), true)).toBe(false);
        expect(isReplyOnlyVisiblePart(textPart('text', 'Reply'), true)).toBe(true);
        expect(isReplyOnlyVisiblePart(sessionNoticePart('notice'), true)).toBe(true);
    });
});

describe('useAssistantRenderedParts reply-only rendering', () => {
    let host: HTMLDivElement;
    let root: Root;

    const render = async (
        props: HarnessProps,
        foldedDividers: React.ComponentProps<typeof MessageFoldedDividersContext.Provider>['value'] = null,
        slice: React.ComponentProps<typeof MessageSliceContext.Provider>['value'] = null,
        turnCollapsed = false,
    ) => {
        latest = null;
        await act(async () => root.render(
            React.createElement(
                I18nProvider,
                null,
                React.createElement(
                    MessageFoldedDividersContext.Provider,
                    { value: foldedDividers },
                    React.createElement(
                        MessageSliceContext.Provider,
                        { value: slice },
                        React.createElement(
                            MessageTurnCollapsedContext.Provider,
                            { value: turnCollapsed },
                            React.createElement(Harness, props),
                        ),
                    ),
                ),
            ),
        ));
    };

    beforeEach(async () => {
        host = document.createElement('div');
        document.body.append(host);
        const { createRoot } = await import('react-dom/client');
        root = createRoot(host);
    });

    afterAll(() => {
        windowInstance.close();
    });

    test('keeps reply text, notices and subagent calls while hiding reasoning and ordinary tools', async () => {
        await render({
            parts: [
                reasoningPart('thought', 'Thinking it through.'),
                toolPart('read', 'read'),
                textPart('answer-text', 'Stage reply'),
                sessionNoticePart('notice'),
                toolPart('agent', 'subagent'),
                filePart('file'),
            ],
            replyOnly: true,
        });

        const ids = renderedIds();
        expect(ids.has('answer-text')).toBe(true);
        expect(ids.has('notice')).toBe(true);
        expect(ids.has('agent')).toBe(true);
        expect(ids.has('thought')).toBe(false);
        expect(ids.has('read')).toBe(false);
        expect(ids.has('file')).toBe(false);
    });

    test('hides subagent rows in a collapsed turn and keeps the reply and notices', async () => {
        await render({
            parts: [
                textPart('answer-text', 'Stage reply'),
                sessionNoticePart('notice'),
                toolPart('agent', 'subagent'),
                toolPart('send', 'subagent_send'),
            ],
            replyOnly: true,
        }, null, null, true);

        const ids = renderedIds();
        expect(ids.has('answer-text')).toBe(true);
        expect(ids.has('notice')).toBe(true);
        expect(ids.has('agent')).toBe(false);
        expect(ids.has('send')).toBe(false);
    });

    test('renders reasoning and ordinary tools when the row is not reply-only', async () => {        await render({
            parts: [
                reasoningPart('thought', 'Thinking it through.'),
                toolPart('read', 'read'),
                textPart('answer-text', 'Stage reply'),
            ],
            replyOnly: false,
        });

        const ids = renderedIds();
        expect(ids.has('thought')).toBe(true);
        expect(ids.has('read')).toBe(true);
        expect(ids.has('answer-text')).toBe(true);
    });

    test('groups consecutive background command notices into one block, even across hidden reply-only parts', async () => {
        await render({
            parts: [
                bgNoticePart('bg-1', 'bg-9ea652e9-3a58-4b6c-ba2a-0568d1d93466', 'exited'),
                toolPart('read-between', 'read'),
                bgNoticePart('bg-2', 'bg-dff37982-e3d3-43a1-bbb6-30e05cc66a74', 'failed'),
                textPart('after', 'Done'),
            ],
            replyOnly: true,
        }, null, null, true);

        const groups: React.ReactElement<{ items?: unknown[] }>[] = [];
        visitElements(latest, (element) => {
            if (element.type === BackgroundCommandNoticeGroup) groups.push(element as React.ReactElement<{ items?: unknown[] }>);
        });
        expect(groups).toHaveLength(1);
        expect(groups[0]?.props.items).toHaveLength(2);
        expect(renderedIds().has('after')).toBe(true);
    });

    test('renders a single background command notice without wrapping it in a group', async () => {
        await render({
            parts: [
                bgNoticePart('bg-only', 'bg-9ea652e9-3a58-4b6c-ba2a-0568d1d93466', 'exited'),
            ],
            replyOnly: false,
        });

        const groups: React.ReactElement[] = [];
        visitElements(latest, (element) => {
            if (element.type === BackgroundCommandNoticeGroup) groups.push(element);
        });
        expect(groups).toHaveLength(0);
        expect(renderedIds().has('bg-only')).toBe(true);
    });

    test('each inline activity divider opens only its own work and keeps the following reply visible', async () => {
        const summary = {
            files: 1,
            changedFiles: [{ path: 'src/app.ts', additions: 2, deletions: 1 }],
            additions: 2,
            deletions: 1,
            hasCompleteDiff: true,
            explored: true,
            toolCalls: 2,
            commands: 1,
            researched: false,
            subagents: 0,
            pages: 0,
            notices: 0,
            intermediateReplies: 0,
        };
        const info = { id: 'source', role: 'user', time: { created: 1 }, sessionID: 'session' } as const;
        const dividers = new Map([
            ['message:stage-text', { summary, messages: [{ info, parts: [reasoningPart('first-work', 'First work')] }] }],
            ['message:final-text', { summary, messages: [{ info, parts: [reasoningPart('last-work', 'Last work')] }] }],
        ]);

        await render(
            {
                parts: [textPart('stage-text', 'Stage reply'), textPart('final-text', 'Final reply')],
                replyOnly: false,
                turnGroupingContext: {
                    turnId: 'turn',
                    isFirstAssistantInTurn: false,
                    isLastAssistantInTurn: true,
                    isLatestTurn: true,
                    isWorking: false,
                    hasTools: true,
                    hasReasoning: false,
                    earlierAssistantText: ['Earlier reply'],
                },
            },
            { dividers, turnOpen: false },
        );

        const groupElements: React.ReactElement[] = [];
        let hasFinalRule = false;
        visitElements(latest, (element) => {
            if (element.type === FoldedActivityDivider) groupElements.push(element);
            if (element.key === 'final-answer-divider-message') hasFinalRule = true;
        });
        expect(groupElements).toHaveLength(2);
        expect(renderedIds().has('final-text')).toBe(true);
        expect(hasFinalRule).toBe(false);

        await act(async () => root.render(React.createElement(I18nProvider, null, groupElements)));
        const [first, second] = host.querySelectorAll<HTMLElement>('[data-folded-activity-divider] [data-folded-activity-trigger="true"]');
        expect(second?.textContent).toContain('Changed 1 file');
        expect(second?.textContent).toContain('Ran 1 command');
        expect(second?.textContent).toContain('Explored codebase');
        await act(async () => second?.click());
        expect(first?.getAttribute('aria-expanded')).toBe('false');
        expect(second?.getAttribute('aria-expanded')).toBe('true');
        expect(host.querySelector('[data-reasoning-block-id="first-work"]')).toBeNull();
        const work = host.querySelector<HTMLElement>('[data-reasoning-block-id="last-work"]');
        const body = host.querySelector<HTMLElement>(`[id="${second?.getAttribute('aria-controls')}"]`);
        expect(work).not.toBeNull();
        if (!body) throw new Error('Missing group body');
        body.scrollTop = 10;
        expect(nestedScrollableConsumesWheelUp(host, work)).toBe(true);
        const workHeader = work?.querySelector<HTMLElement>('[role="button"]');
        await act(async () => workHeader?.click());
        expect(body.querySelector('[data-scrollable="true"]')).toBeNull();
        await act(async () => second?.click());
        expect(second?.getAttribute('aria-expanded')).toBe('false');
        expect(host.querySelector('[data-reasoning-block-id="last-work"]')).toBeNull();

        await render(
            { parts: [textPart('final-text', 'Final reply continuation')], replyOnly: false },
            { dividers, turnOpen: false },
            { from: { partId: 'final-text', offset: 6 }, index: 1, count: 2 },
        );
        let continuationDivider = false;
        visitElements(latest, (element) => {
            if (element.type === FoldedActivityDivider) continuationDivider = true;
        });
        expect(continuationDivider).toBe(false);
    });
});
