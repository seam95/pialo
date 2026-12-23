import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ChatColumnSessionContext } from '@/components/chat/chatColumnSession';
import {
    ChatQuoteHighlightContext,
    type ChatQuoteHighlightApi,
    type ChatQuoteMark,
} from '@/components/chat/hooks/chatQuoteHighlightStore';
import { createContextPart } from '@/lib/messages/contextParts';
import type { ChatMessageEntry } from '@/components/chat/lib/turns/types';
import { useSentQuoteMarks } from './useSentQuoteMarks';
import type { RenderEntry } from './types';

const makeQuoteMessage = (id: string, sourceMessageId: string, quote: string, comment: string): ChatMessageEntry => {
    const context = createContextPart({
        kind: 'chat-quote',
        messageId: sourceMessageId,
        quote,
        text: comment,
    });
    return {
        info: {
            id,
            sessionID: 'session-1',
            role: 'user',
            time: { created: 1 },
        },
        parts: [
            {
                id: `${id}:part-1`,
                sessionID: 'session-1',
                messageID: id,
                type: 'text',
                text: context.text,
                metadata: context.metadata,
            },
        ],
    } satisfies ChatMessageEntry;
};

describe('useSentQuoteMarks', () => {
    let dom: Window;
    let root: Root;
    let restoreGlobals: () => void;

    beforeEach(() => {
        dom = new Window({ url: 'https://app.test' });
        const globals = {
            window: dom,
            document: dom.document,
            navigator: dom.navigator,
            HTMLElement: dom.HTMLElement,
            Element: dom.Element,
            Node: dom.Node,
            IS_REACT_ACT_ENVIRONMENT: true,
        };
        const descriptors = Object.getOwnPropertyDescriptors(globalThis);
        Object.assign(globalThis, globals);
        restoreGlobals = () => {
            for (const key of Object.keys(globals)) {
                const descriptor = descriptors[key];
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else Reflect.deleteProperty(globalThis, key);
            }
        };
        const host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        await dom.happyDOM.close();
        restoreGlobals();
    });

    test('publishes read-only marks for sent chat quotes only inside the owning session column', async () => {
        const published: ChatQuoteMark[][] = [];
        const api: ChatQuoteHighlightApi = {
            publishMarks: (_publisher, marks) => { published.push(marks); },
            focusMark: () => undefined,
            reveal: () => undefined,
        };
        const historyEntry: RenderEntry = {
            kind: 'ungrouped',
            key: 'msg:u1',
            message: makeQuoteMessage('u1', 'a1', 'quoted sentence', 'please clarify'),
            nextMessage: undefined,
            isFirstRow: true,
        };

        const Harness = ({ sessionKey }: { sessionKey: string }) => {
            useSentQuoteMarks(sessionKey, [historyEntry], undefined);
            return null;
        };

        await act(async () => root.render(
            <ChatColumnSessionContext.Provider value={{ sessionId: 'session-1', directory: '/repo' }}>
                <ChatQuoteHighlightContext.Provider value={api}>
                    <Harness sessionKey="session-1" />
                </ChatQuoteHighlightContext.Provider>
            </ChatColumnSessionContext.Provider>,
        ));

        expect(published.at(-1)?.map((mark) => ({
            id: mark.id,
            messageId: mark.messageId,
            ownerMessageId: mark.ownerMessageId,
            comment: mark.comment,
            readOnly: mark.readOnly,
        }))).toEqual([
            {
                id: 'sent:u1:u1:part-1',
                messageId: 'a1',
                ownerMessageId: 'u1',
                comment: 'please clarify',
                readOnly: true,
            },
        ]);

        published.length = 0;
        await act(async () => root.render(
            <ChatColumnSessionContext.Provider value={{ sessionId: 'session-other', directory: '/repo' }}>
                <ChatQuoteHighlightContext.Provider value={api}>
                    <Harness sessionKey="session-1" />
                </ChatQuoteHighlightContext.Provider>
            </ChatColumnSessionContext.Provider>,
        ));
        expect(published.at(-1)).toEqual([]);
    });
});
