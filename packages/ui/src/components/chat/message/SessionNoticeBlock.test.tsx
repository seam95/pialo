import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';

import { I18nContext, type I18nContextValue } from '@/lib/i18n/react-context';
import { formatTemplate } from '@/lib/i18n/format';
import { sessionNoticesI18n } from '@/lib/i18n/messages/session-notices.i18n';
import type { SessionNotice } from '@/lib/chat/session-notices';
import { SessionNoticeBlock } from './SessionNoticeBlock';

const dictionary: Record<string, string> = sessionNoticesI18n.en;

const contextValue: I18nContextValue = {
    locale: 'en',
    direction: 'ltr',
    locales: ['en'],
    setLocale: () => {},
    label: () => 'English',
    t: (key, params) => formatTemplate(dictionary[key] ?? key, params),
};

let dom: Window;
let container: HTMLDivElement;
let root: Root;

const render = async (notice: SessionNotice) => {
    await act(async () => {
        root.render(
            <I18nContext.Provider value={contextValue}>
                <SessionNoticeBlock notice={notice} blockId="notice-block" />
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

    test('a background command failure names the command', async () => {
        await render({ kind: 'background-command-completion', status: 'failed', commandId: 'bg-13', text: 'exit 1' });

        expect(container.textContent).toContain('Background command failed: bg-13');
        expect(iconName()).toBe('#tr-error-warning');
    });

    test('an empty notice body still renders its title row', async () => {
        await render({ kind: 'side-sessions-event', waiting: false, text: '   ' });

        expect(container.textContent).toContain('Linked sessions finished');
        expect(container.querySelector('[data-reasoning-block-id="notice-block"]')).not.toBeNull();
    });
});
