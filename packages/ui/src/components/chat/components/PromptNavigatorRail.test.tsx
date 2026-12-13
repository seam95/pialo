import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Part } from '@/lib/pi/model';
import type { SyncRuntime } from '@/sync/sync-runtime-context';

const windowInstance = new Window({ url: 'http://localhost/' });
const pendingTimers = new Map<number, () => void>();
let nextTimerId = 0;

Object.defineProperties(windowInstance, {
    setTimeout: {
        configurable: true,
        value: (callback: TimerHandler) => {
            const id = ++nextTimerId;
            if (typeof callback === 'function') {
                pendingTimers.set(id, () => callback());
            }
            return id;
        },
    },
    clearTimeout: {
        configurable: true,
        value: (id?: number) => {
            if (id !== undefined) {
                pendingTimers.delete(id);
            }
        },
    },
});

const flushTimers = () => {
    const callbacks = [...pendingTimers.values()];
    pendingTimers.clear();
    for (const callback of callbacks) {
        callback();
    }
};

const testGlobals = {
    window: windowInstance,
    document: windowInstance.document,
    localStorage: windowInstance.localStorage,
    HTMLElement: windowInstance.HTMLElement,
    Element: windowInstance.Element,
    Node: windowInstance.Node,
    Event: windowInstance.Event,
    CustomEvent: windowInstance.CustomEvent,
    MouseEvent: windowInstance.MouseEvent,
    KeyboardEvent: windowInstance.KeyboardEvent,
    FocusEvent: windowInstance.FocusEvent,
    getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
    IS_REACT_ACT_ENVIRONMENT: true,
};
const previousGlobals = new Map(
    Object.keys(testGlobals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
Object.assign(globalThis, testGlobals);

const { I18nProvider } = await import('@/lib/i18n');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { useUIStore } = await import('@/stores/useUIStore');
const { PromptNavigatorRail } = await import('./PromptNavigatorRail');

const childStores = new ChildStoreManager();
const syncRuntime: SyncRuntime = {
    childStores,
    messageLoader: new SessionMessageLoader(childStores, {
        sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
        runtimeKey: 'test',
    }),
    runtimeKey: 'test',
    sdk: null,
    currentDirectory: { get: () => '/project', subscribe: () => () => undefined },
};

const makeTextPart = (turnId: string, text: string): Part => ({
    id: `${turnId}-part`,
    sessionID: 'ses_1',
    messageID: turnId,
    type: 'text',
    text,
});

const buildPrompts = (count: number) => {
    const turnIds: string[] = [];
    const previewsByTurnId = new Map<string, Part[]>();
    for (let index = 0; index < count; index += 1) {
        const turnId = `turn-${index + 1}`;
        turnIds.push(turnId);
        previewsByTurnId.set(turnId, [makeTextPart(turnId, `Prompt ${index + 1}\nBody ${index + 1}`)]);
    }
    return { turnIds, previewsByTurnId };
};

describe('PromptNavigatorRail', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        pendingTimers.clear();
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        useUIStore.setState({ isPromptNavigatorPanelOpen: false });
    });

    afterEach(async () => {
        await act(async () => {
            root.unmount();
        });
        container.remove();
        pendingTimers.clear();
        useUIStore.setState({ isPromptNavigatorPanelOpen: false });
    });

    afterAll(() => {
        for (const [key, descriptor] of previousGlobals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
        windowInstance.close();
    });

    test('keeps the preview card visible when keyboard navigation lands between sampled dots', async () => {
        const { turnIds, previewsByTurnId } = buildPrompts(15);
        const selected: string[] = [];

        await act(async () => {
            root.render(
                <SyncRuntimeContext.Provider value={syncRuntime}>
                    <I18nProvider>
                        <PromptNavigatorRail
                            sessionId="ses_1"
                            turnIds={turnIds}
                            previewsByTurnId={previewsByTurnId}
                            activeTurnId={turnIds[14] ?? null}
                            onSelectTurn={(id) => selected.push(id)}
                            canLoadEarlier={false}
                            isLoadingOlder={false}
                            onLoadEarlier={() => {}}
                        />
                    </I18nProvider>
                </SyncRuntimeContext.Provider>,
            );
        });

        const nav = container.querySelector('nav');
        expect(nav).not.toBeNull();
        const dotButtons = [...container.querySelectorAll('button')];
        expect(dotButtons).toHaveLength(12);
        expect(dotButtons[11]?.getAttribute('aria-current')).toBe('true');
        for (const button of dotButtons) {
            expect(button.getAttribute('title')).toBeNull();
        }

        await act(async () => {
            useUIStore.setState({ isPromptNavigatorPanelOpen: true });
        });

        expect(container.textContent).toContain('Prompt 15');
        expect(container.textContent).toContain('15 / 15');
        expect(container.querySelector('.tr-prompt-navigator__card')?.getAttribute('data-entering')).toBe('true');

        await act(async () => {
            nav!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        });
        await act(async () => {
            nav!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        });

        const dotWrappers = [...container.querySelectorAll('div.relative')];
        expect(dotWrappers[9]?.textContent).toContain('Prompt 13');
        expect(dotWrappers[9]?.textContent).toContain('13 / 15');
        expect(container.querySelector('.tr-prompt-navigator__card')?.getAttribute('data-entering')).toBeNull();
        expect(dotWrappers[9]?.querySelector('button')?.getAttribute('data-dist')).toBe('0');
        expect(dotWrappers[8]?.querySelector('button')?.getAttribute('data-dist')).toBe('1');
        expect(dotWrappers[10]?.querySelector('button')?.getAttribute('data-dist')).toBe('1');
        expect(dotWrappers[11]?.querySelector('.tr-prompt-navigator__active-ring')?.getAttribute('data-visible')).toBe('true');

        await act(async () => {
            nav!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });

        expect(selected).toEqual(['turn-13']);
    });

    test('opens on hover, switches immediately between dots, and jumps on click', async () => {
        const { turnIds, previewsByTurnId } = buildPrompts(4);
        const selected: string[] = [];

        await act(async () => {
            root.render(
                <SyncRuntimeContext.Provider value={syncRuntime}>
                    <I18nProvider>
                        <PromptNavigatorRail
                            sessionId="ses_1"
                            turnIds={turnIds}
                            previewsByTurnId={previewsByTurnId}
                            activeTurnId={turnIds[3] ?? null}
                            onSelectTurn={(id) => selected.push(id)}
                            canLoadEarlier={false}
                            isLoadingOlder={false}
                            onLoadEarlier={() => {}}
                        />
                    </I18nProvider>
                </SyncRuntimeContext.Provider>,
            );
        });

        const nav = container.querySelector('nav');
        const buttons = [...container.querySelectorAll('button')];
        expect(buttons).toHaveLength(4);

        await act(async () => {
            buttons[0]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        expect(container.textContent).not.toContain('Prompt 1');
        expect(buttons[0]?.getAttribute('data-dist')).toBe('0');
        expect(buttons[1]?.getAttribute('data-dist')).toBe('1');
        expect(buttons[2]?.getAttribute('data-dist')).toBeNull();
        expect(buttons[3]?.querySelector('.tr-prompt-navigator__active-ring')?.getAttribute('data-visible')).toBe('true');

        await act(async () => {
            nav!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        });
        expect(buttons[0]?.getAttribute('data-dist')).toBeNull();
        expect(buttons[3]?.querySelector('.tr-prompt-navigator__active-ring')?.getAttribute('data-visible')).toBeNull();

        await act(async () => {
            buttons[0]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        await act(async () => {
            flushTimers();
        });

        expect(container.textContent).toContain('Prompt 1');
        expect(container.textContent).toContain('1 / 4');
        expect(container.querySelector('.tr-prompt-navigator__card')?.getAttribute('data-entering')).toBe('true');

        await act(async () => {
            buttons[2]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });

        expect(container.textContent).toContain('Prompt 3');
        expect(container.textContent).toContain('3 / 4');
        expect(container.querySelector('.tr-prompt-navigator__card')?.getAttribute('data-entering')).toBeNull();
        expect(buttons[2]?.getAttribute('data-dist')).toBe('0');
        expect(buttons[1]?.getAttribute('data-dist')).toBe('1');
        expect(buttons[3]?.getAttribute('data-dist')).toBe('1');

        await act(async () => {
            useUIStore.setState({ isPromptNavigatorPanelOpen: true });
        });
        expect(container.querySelector('.tr-prompt-navigator__card')?.getAttribute('data-entering')).toBeNull();

        await act(async () => {
            buttons[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });

        expect(selected).toEqual(['turn-3']);
        expect(container.textContent).not.toContain('Prompt 3');
        expect(buttons[2]?.getAttribute('data-dist')).toBeNull();
        expect(buttons[3]?.querySelector('.tr-prompt-navigator__active-ring')?.getAttribute('data-visible')).toBeNull();
    });

    test('cancels pending hover timer on quick click or moving to load-earlier, and clears stale focus when prompts shrink', async () => {
        const initial = buildPrompts(6);
        const selected: string[] = [];

        const renderRail = async (prompts: ReturnType<typeof buildPrompts>, canLoadEarlier: boolean) => {
            await act(async () => {
                root.render(
                    <SyncRuntimeContext.Provider value={syncRuntime}>
                        <I18nProvider>
                            <PromptNavigatorRail
                                sessionId="ses_1"
                                turnIds={prompts.turnIds}
                                previewsByTurnId={prompts.previewsByTurnId}
                                activeTurnId={prompts.turnIds[prompts.turnIds.length - 1] ?? null}
                                onSelectTurn={(id) => selected.push(id)}
                                canLoadEarlier={canLoadEarlier}
                                isLoadingOlder={false}
                                onLoadEarlier={() => {}}
                            />
                        </I18nProvider>
                    </SyncRuntimeContext.Provider>,
                );
            });
        };

        await renderRail(initial, true);

        const nav = container.querySelector('nav');
        const allButtons = [...container.querySelectorAll('button')];
        const loadMoreButton = allButtons[0]!;
        const dotButtons = allButtons.slice(1);

        await act(async () => {
            dotButtons[0]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        expect(dotButtons[0]?.getAttribute('data-dist')).toBe('0');

        await act(async () => {
            loadMoreButton.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        expect(dotButtons[0]?.getAttribute('data-dist')).toBeNull();

        await act(async () => {
            flushTimers();
        });
        expect(container.querySelector('.tr-prompt-navigator__card')).toBeNull();
        expect(dotButtons[0]?.getAttribute('data-dist')).toBeNull();

        await act(async () => {
            dotButtons[1]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        await act(async () => {
            dotButtons[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
            flushTimers();
        });
        expect(selected).toEqual(['turn-2']);
        expect(container.querySelector('.tr-prompt-navigator__card')).toBeNull();
        expect(dotButtons[1]?.getAttribute('data-dist')).toBeNull();

        await act(async () => {
            nav!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        });
        await act(async () => {
            dotButtons[5]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        await act(async () => {
            flushTimers();
        });
        expect(container.textContent).toContain('Prompt 6');

        await renderRail(buildPrompts(2), false);

        const shorterTrack = container.querySelector('.tr-prompt-navigator__track');
        const shorterDots = [...container.querySelectorAll('.tr-prompt-navigator__dot-btn')];
        expect(shorterDots).toHaveLength(2);
        expect(container.querySelector('.tr-prompt-navigator__card')).toBeNull();
        expect(shorterTrack?.getAttribute('data-rail-active')).toBeNull();
        expect(shorterDots[1]?.getAttribute('data-dist')).toBeNull();
    });
});
