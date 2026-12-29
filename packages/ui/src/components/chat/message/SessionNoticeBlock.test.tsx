import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';

import { I18nContext, type I18nContextValue } from '@/lib/i18n/react-context';
import { formatTemplate } from '@/lib/i18n/format';
import { backgroundCommandLogI18n } from '@/lib/i18n/messages/background-command-log.i18n';
import { sessionNoticesI18n } from '@/lib/i18n/messages/session-notices.i18n';
import type { SessionNotice } from '@/lib/chat/session-notices';
import { piClient } from '@/lib/pi/client';
import { resetBackgroundShells, applySessionResourcesChanged } from '@/sync/background-shells';
import type { ToolPopupContent } from './types';
import { BackgroundCommandNoticeGroup } from './BackgroundCommandNoticeGroup';
import { SessionNoticeBlock } from './SessionNoticeBlock';

const dictionary = new Map(Object.entries({
    ...sessionNoticesI18n.en,
    ...backgroundCommandLogI18n.en,
    'chat.toolPart.noOutputProduced': 'No output produced',
}));

const contextValue: I18nContextValue = {
    locale: 'en',
    direction: 'ltr',
    locales: ['en'],
    setLocale: () => {},
    label: () => 'English',
    t: (key, params) => formatTemplate(dictionary.get(key) ?? key, params),
};

let dom: Window;
let container: HTMLDivElement;
let root: Root;

const render = async (
    notice: SessionNotice,
    extraProps?: { sessionId?: string; onShowPopup?: (content: ToolPopupContent) => void },
) => {
    await act(async () => {
        root.render(
            <I18nContext.Provider value={contextValue}>
                <SessionNoticeBlock notice={notice} blockId="notice-block" {...extraProps} />
            </I18nContext.Provider>,
        );
    });
};

const renderNode = async (node: React.ReactNode) => {
    await act(async () => {
        root.render(
            <I18nContext.Provider value={contextValue}>
                {node}
            </I18nContext.Provider>,
        );
    });
};

const iconName = (): string | null => (
    container.querySelector('[data-activity-row-icon="true"] use')?.getAttribute('href') ?? null
);

beforeEach(() => {
    dom = new Window({ url: 'http://session-notice.test' });
    for (const [key, value] of Object.entries({
        window: dom,
        document: dom.document,
        navigator: dom.navigator,
        HTMLElement: dom.HTMLElement,
        SVGElement: dom.SVGElement,
        Node: dom.Node,
        Event: dom.Event,
        CustomEvent: dom.CustomEvent,
        IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    resetBackgroundShells();
});

describe('SessionNoticeBlock', () => {
    test('a failed named subagent notice shows its name with the error icon', async () => {
        await render({ kind: 'subagent-completion', status: 'failed', name: '审查项目知识删除改动', count: 1, text: 'quota exhausted' });

        expect(container.textContent).toContain('Subagent failed: 审查项目知识删除改动');
        expect(container.textContent).toContain('quota exhausted');
        expect(iconName()).toBe('#tr-error-warning');
    });

    test('a finished subagent notice without a name still reads as finished', async () => {
        await render({ kind: 'subagent-completion', status: 'completed', name: null, count: 1, text: 'all checks passed' });

        expect(container.textContent).toContain('Subagent finished');
        expect(container.textContent).not.toContain('Subagent finished:');
        expect(iconName()).toBe('#tr-robot-2');
    });

    test('a stopped subagent batch keeps its count', async () => {
        await render({ kind: 'subagent-completion', status: 'stopped', name: null, count: 3, text: 'stopped' });

        expect(container.textContent).toContain('3 subagents stopped');
        expect(iconName()).toBe('#tr-close-circle');
    });

    test('a waiting linked session says so', async () => {
        await render({ kind: 'side-sessions-event', waiting: true, text: 'A linked session needs the user.' });

        expect(container.textContent).toContain('A linked session is waiting for your input');
    });

    test('a background command failure without cached metadata falls back to short id and exit code without repeating raw text', async () => {
        const commandId = 'bg-dff37982-e3d3-43a1-bbb6-30e05cc66a74';
        await render({
            kind: 'background-command-completion',
            status: 'failed',
            commandId,
            text: `Background command ${commandId} failed with exit code 2 (3 lines, 90 bytes).`,
        });

        expect(container.textContent).toContain('Background command failed');
        expect(container.textContent).toContain('bg-dff379');
        expect(container.textContent).toContain('exit 2');
        expect(container.textContent).not.toContain(commandId);
        expect(container.textContent).not.toContain('Review its output');
        expect(iconName()).toBe('#tr-error-warning');
    });

    test('a background command row displays the cached command and opens its log lazily on expand', async () => {
        const commandId = 'bg-9ea652e9-3a58-4b6c-ba2a-0568d1d93466';
        applySessionResourcesChanged('sess-1', {
            sessionId: 'sess-1',
            subagents: [],
            backgroundCommands: [{
                id: commandId,
                command: 'bun run typecheck:ui',
                status: 'failed',
                startedAt: 1_000,
                endedAt: 13_400,
                exitCode: 1,
                truncated: false,
            }],
        });
        const outputSpy = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({
            command: {
                id: commandId,
                command: 'bun run typecheck:ui',
                status: 'failed',
                startedAt: 1_000,
                endedAt: 13_400,
                exitCode: 1,
                truncated: false,
            },
            output: 'error TS2345: boom',
            page: {
                startLine: 1,
                endLine: 1,
                totalLines: 1,
                totalBytes: 18,
                hasMoreBefore: false,
                hasMoreAfter: false,
                truncated: false,
                unchanged: false,
            },
        });
        const popups: ToolPopupContent[] = [];

        try {
            await render(
                { kind: 'background-command-completion', status: 'failed', commandId, text: `Background command ${commandId} failed.` },
                { sessionId: 'sess-1', onShowPopup: (content) => popups.push(content) },
            );

            expect(outputSpy).not.toHaveBeenCalled();
            expect(container.textContent).toContain('bun run typecheck:ui');
            expect(container.textContent).toContain('exit 1');
            expect(container.textContent).toContain('12.4s');

            const trigger = container.querySelector<HTMLButtonElement>('[data-activity-row-trigger="true"]');
            await act(async () => {
                trigger?.click();
                await Promise.resolve();
            });
            expect(outputSpy).toHaveBeenCalledTimes(1);
            expect(container.textContent).toContain('error TS2345: boom');

            const fullLogBtn = Array.from(container.querySelectorAll('button')).find((btn) => btn.textContent?.includes('View full log'));
            await act(async () => {
                fullLogBtn?.click();
            });
            expect(popups).toHaveLength(1);
            expect(popups[0]?.backgroundLog?.commandId).toBe(commandId);
        } finally {
            outputSpy.mockRestore();
        }
    });

    test('a background command group folds consecutive notices into one summary row and expands to individual rows', async () => {
        const items = [
            { id: 'n1', notice: { kind: 'background-command-completion' as const, status: 'exited' as const, commandId: 'bg-9ea652e9-3a58-4b6c-ba2a-0568d1d93466', text: 'finished' } },
            { id: 'n2', notice: { kind: 'background-command-completion' as const, status: 'failed' as const, commandId: 'bg-dff37982-e3d3-43a1-bbb6-30e05cc66a74', text: 'failed with exit code 1' } },
        ];
        await renderNode(<BackgroundCommandNoticeGroup items={items} blockId="n1" />);

        expect(container.textContent).toContain('2 background commands finished');
        expect(container.textContent).toContain('1 failed');
        expect(iconName()).toBe('#tr-error-warning');
        expect(container.querySelectorAll('[data-background-command-notice]').length).toBe(0);

        const trigger = container.querySelector<HTMLButtonElement>('[data-activity-row-trigger="true"]');
        await act(async () => {
            trigger?.click();
        });
        expect(container.querySelectorAll('[data-background-command-notice]').length).toBe(2);
        expect(container.textContent).toContain('bg-9ea652');
        expect(container.textContent).toContain('bg-dff379');
    });

    test('a stopped background command group shows the stopped label without an error icon', async () => {
        const items = [
            { id: 's1', notice: { kind: 'background-command-completion' as const, status: 'stopped' as const, commandId: 'bg-11111111-1111-1111-1111-111111111111', text: 'stopped' } },
            { id: 's2', notice: { kind: 'background-command-completion' as const, status: 'stopped' as const, commandId: 'bg-22222222-2222-2222-2222-222222222222', text: 'stopped' } },
        ];
        await renderNode(<BackgroundCommandNoticeGroup items={items} blockId="s1" />);

        expect(container.textContent).toContain('2 background commands stopped');
        expect(iconName()).toBe('#tr-close-circle');
    });

    test('an empty notice body still renders its title row', async () => {
        await render({ kind: 'side-sessions-event', waiting: false, text: '   ' });

        expect(container.textContent).toContain('Linked sessions finished');
        expect(container.querySelector('[data-reasoning-block-id="notice-block"]')).not.toBeNull();
    });
});
