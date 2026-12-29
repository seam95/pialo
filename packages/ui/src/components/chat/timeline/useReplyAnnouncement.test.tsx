import { afterAll, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';
import type { ChatMessageEntry } from '../lib/turns/types';
import { extractReplyPreview, useReplyAnnouncement } from './useReplyAnnouncement';

const dom = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    Event: dom.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
});

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');

afterAll(async () => {
    await dom.happyDOM.close();
});

const assistantEntry = (id: string, text: string): ChatMessageEntry => ({
    info: {
        id,
        sessionID: 's1',
        role: 'assistant',
        agent: 'default',
        providerID: 'anthropic',
        modelID: 'claude',
        time: { created: 1, completed: 2 },
        tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
        cost: 0,
    },
    parts: [
        { id: `${id}-t`, sessionID: 's1', messageID: id, type: 'text', text },
    ],
});

describe('useReplyAnnouncement', () => {
    test('extracts a collapsed preview capped at 160 chars', () => {
        const longText = `Hello\n\n   world ${'a'.repeat(200)}`;
        const preview = extractReplyPreview([assistantEntry('a1', longText)], 'a1');
        expect(preview).toBe(`Hello world ${'a'.repeat(148)}...`);
        expect(extractReplyPreview([assistantEntry('a1', '   ')], 'a1')).toBeNull();
    });

    test('announces only after streaming ends and clears on session switch', async () => {
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        const Harness: React.FC<{ sessionKey: string; activeId: string | null; messages: ChatMessageEntry[] }> = ({
            sessionKey,
            activeId,
            messages,
        }) => {
            const text = useReplyAnnouncement(sessionKey, messages, activeId);
            return <div data-live="">{text}</div>;
        };

        try {
            const messages = [assistantEntry('a1', 'Done checking tests.')];
            await act(async () => {
                root.render(<I18nProvider><Harness sessionKey="s1" activeId="a1" messages={messages} /></I18nProvider>);
            });
            expect(container.querySelector('[data-live]')?.textContent).toBe('');

            await act(async () => {
                root.render(<I18nProvider><Harness sessionKey="s1" activeId={null} messages={messages} /></I18nProvider>);
            });
            expect(container.querySelector('[data-live]')?.textContent).toBe('Assistant replied: Done checking tests.');

            await act(async () => {
                root.render(<I18nProvider><Harness sessionKey="s2" activeId={null} messages={[]} /></I18nProvider>);
            });
            expect(container.querySelector('[data-live]')?.textContent).toBe('');
        } finally {
            await act(async () => root.unmount());
            container.remove();
        }
    });
});
