import React, { act } from 'react';
import { Window } from 'happy-dom';
import { describe, expect, test } from 'bun:test';
import { createRoot } from 'react-dom/client';

import type { AssistantMessage, TextPart } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import type { TurnGroupingContext } from './lib/turns/types';

import ChatMessage from './ChatMessage';

const turnContext = (turnId: string): TurnGroupingContext => ({
    turnId,
    isFirstAssistantInTurn: true,
    isLastAssistantInTurn: true,
    isLatestTurn: true,
    hasTools: false,
    hasReasoning: false,
    isWorking: false,
});

const createRuntime = (): SyncRuntime => {
    const childStores = new ChildStoreManager();
    const sdk = {
        getSessionMessages: async () => ({ items: [], cursor: {} }),
    };
    const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
    return {
        childStores,
        messageLoader,
        runtimeKey: 'test',
        sdk,
        currentDirectory: { get: () => '', subscribe: () => () => undefined },
    };
};

const installDom = () => {
    const win = new Window({ url: 'http://localhost' });
    const copied: string[] = [];
    let notifyCopied: (() => void) | undefined;
    const nextCopy = () => new Promise<void>((resolve) => {
        notifyCopied = resolve;
    });
    Object.defineProperty(win.navigator, 'clipboard', {
        configurable: true,
        value: {
            writeText: async (text: string) => {
                copied.push(text);
                notifyCopied?.();
                notifyCopied = undefined;
            },
        },
    });
    const values = {
        window: win,
        document: win.document,
        navigator: win.navigator,
        localStorage: win.localStorage,
        Element: win.Element,
        HTMLElement: win.HTMLElement,
        Node: win.Node,
        Event: win.Event,
        MouseEvent: win.MouseEvent,
        MutationObserver: win.MutationObserver,
        ResizeObserver: win.ResizeObserver,
        getComputedStyle: win.getComputedStyle.bind(win),
        requestAnimationFrame: win.requestAnimationFrame.bind(win),
        cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    const previous = new Map(Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
    return {
        copied,
        nextCopy,
        restore: async () => {
            for (const [key, descriptor] of previous) {
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else Reflect.deleteProperty(globalThis, key);
            }
            await win.happyDOM.close();
        },
    };
};

const createAssistantMessage = (id: string): AssistantMessage => ({
    id,
    sessionID: 'ses-1',
    role: 'assistant',
    agent: 'default',
    providerID: 'provider',
    modelID: 'model',
    time: { created: 1, completed: 2 },
    error: { type: 'APIError', message: 'Request aborted' },
});

const createTextPart = (id: string, messageID: string, text: string): TextPart => ({
    id,
    sessionID: 'ses-1',
    messageID,
    type: 'text',
    text,
    time: { start: 1, end: 2 },
});

describe('ChatMessage copy on failed or stopped assistant messages', () => {
    test('copies partial assistant text before falling back to assistantErrorText', async () => {
        const { copied, nextCopy, restore } = installDom();
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);

        const runtime = createRuntime();
        const clickCopy = async () => {
            const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy message text"]');
            expect(button).not.toBeNull();
            await act(async () => {
                const done = nextCopy();
                button?.click();
                await done;
            });
        };

        try {
            const withPartial = createAssistantMessage('msg-1');
            const parts = [createTextPart('p1', 'msg-1', 'Partial answer before failure')];
            await act(async () => root.render(
                <TooltipProvider>
                    <I18nProvider>
                        <SyncRuntimeContext.Provider value={runtime}>
                            <ChatMessage message={{ info: withPartial, parts }} turnGroupingContext={turnContext('t1')} />
                        </SyncRuntimeContext.Provider>
                    </I18nProvider>
                </TooltipProvider>,
            ));
            await clickCopy();
            expect(copied).toEqual(['Partial answer before failure']);

            copied.length = 0;
            const errorOnly = createAssistantMessage('msg-2');
            await act(async () => root.render(
                <TooltipProvider>
                    <I18nProvider>
                        <SyncRuntimeContext.Provider value={runtime}>
                            <ChatMessage message={{ info: errorOnly, parts: [] }} turnGroupingContext={turnContext('t2')} />
                        </SyncRuntimeContext.Provider>
                    </I18nProvider>
                </TooltipProvider>,
            ));
            await clickCopy();
            expect(copied).toEqual(['Pialo failed to send message with error: Request aborted']);
        } finally {
            await act(async () => root.unmount());
            container.remove();
            await restore();
        }
    });
});
