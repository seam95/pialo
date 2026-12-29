import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

test('toolbar menu state stays local while view actions remain direct children', async () => {
    const dom = new Window({ url: 'http://localhost' });
    const originals = new Map<string, PropertyDescriptor | undefined>();
    const globals = {
        window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage,
        Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node, DocumentFragment: dom.DocumentFragment,
        Event: dom.Event, MouseEvent: dom.MouseEvent, PointerEvent: dom.PointerEvent,
        MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
        getComputedStyle: dom.getComputedStyle.bind(dom), requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
        cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(globals)) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { DiffViewToolbar } = await import('./DiffViewToolbar');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let viewRenders = 0;
    const View = () => {
        viewRenders += 1;
        return (
            <DiffViewToolbar
                hasFiles
                isMobileLayout={false}
                diffFileListMode="flat"
                setDiffFileListMode={() => {}}
                diffWrapLines={false}
                diffWrapLinesStore={false}
                setDiffWrapLines={() => {}}
                diffHideWhitespace={false}
                setDiffHideWhitespace={() => {}}
                currentLayoutForAllFiles="inline"
                handleHeaderLayoutChange={() => {}}
            >
                <button type="button" data-view-action="">Review</button>
            </DiffViewToolbar>
        );
    };
    try {
        await act(async () => root.render(<I18nProvider><View /></I18nProvider>));
        const action = container.querySelector('[data-view-action]');
        const row = action?.parentElement;
        expect(row).not.toBeNull();
        expect(row?.firstElementChild).toBe(action);
        const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
        expect(trigger).not.toBeNull();
        const beforeOpen = viewRenders;
        await act(async () => trigger?.click());
        expect(document.querySelector('[role="menu"]')?.textContent).toContain('Wrap lines');
        expect(viewRenders).toBe(beforeOpen);
        expect(action?.parentElement).toBe(row);
    } finally {
        await act(async () => root.unmount());
        await dom.happyDOM.abort();
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    }
}, 30_000);

test('toolbar keeps repository actions reachable when working tree is clean and toggles file list sidebar', async () => {
    const dom = new Window({ url: 'http://localhost' });
    const originals = new Map<string, PropertyDescriptor | undefined>();
    const globals = {
        window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage,
        Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node, DocumentFragment: dom.DocumentFragment,
        Event: dom.Event, MouseEvent: dom.MouseEvent, PointerEvent: dom.PointerEvent,
        MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
        getComputedStyle: dom.getComputedStyle.bind(dom), requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
        cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(globals)) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { DiffViewToolbar } = await import('./DiffViewToolbar');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const modeChanges: Array<'flat' | 'tree'> = [];
    const layoutChanges: string[] = [];
    let historyOpened = 0;

    try {
        await act(async () => root.render(
            <I18nProvider>
                <DiffViewToolbar
                    hasFiles={false}
                    isMobileLayout={false}
                    showSidebarToggle
                    diffFileListMode="tree"
                    setDiffFileListMode={(next) => modeChanges.push(next)}
                    diffWrapLines={false}
                    diffWrapLinesStore={false}
                    setDiffWrapLines={() => {}}
                    diffHideWhitespace={false}
                    setDiffHideWhitespace={() => {}}
                    currentLayoutForAllFiles={null}
                    handleHeaderLayoutChange={() => {}}
                    repositoryMenu={{
                        onOpenHistory: () => { historyOpened += 1; },
                        onOpenStashes: () => {},
                    }}
                >
                    <span />
                </DiffViewToolbar>
            </I18nProvider>
        ));

        expect(container.querySelector('button[aria-label="Toggle file list"]')).toBeNull();
        expect(container.querySelector('button[aria-label="Side-by-side view"]')).toBeNull();
        const more = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
        expect(more).not.toBeNull();
        await act(async () => more?.click());
        const menu = document.querySelector('[role="menu"]');
        expect(menu?.textContent).toContain('History');
        expect(menu?.textContent).toContain('Stashes');
        const historyItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
            .find((el) => el.textContent?.includes('History'));
        await act(async () => historyItem?.click());
        expect(historyOpened).toBe(1);

        await act(async () => root.render(
            <I18nProvider>
                <DiffViewToolbar
                    hasFiles
                    isMobileLayout={false}
                    showSidebarToggle
                    diffFileListMode="tree"
                    setDiffFileListMode={(next) => modeChanges.push(next)}
                    diffWrapLines={false}
                    diffWrapLinesStore={false}
                    setDiffWrapLines={() => {}}
                    diffHideWhitespace={false}
                    setDiffHideWhitespace={() => {}}
                    currentLayoutForAllFiles="inline"
                    handleHeaderLayoutChange={(mode) => layoutChanges.push(mode)}
                >
                    <span />
                </DiffViewToolbar>
            </I18nProvider>
        ));

        const unifiedButton = container.querySelector<HTMLButtonElement>('button[aria-label="Unified view"]');
        const sideBySideButton = container.querySelector<HTMLButtonElement>('button[aria-label="Side-by-side view"]');
        expect(unifiedButton?.getAttribute('aria-pressed')).toBe('true');
        expect(sideBySideButton?.getAttribute('aria-pressed')).toBe('false');
        await act(async () => sideBySideButton?.click());
        expect(layoutChanges).toEqual(['side-by-side']);

        const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Toggle file list"]');
        expect(toggle?.getAttribute('aria-pressed')).toBe('true');
        await act(async () => toggle?.click());
        expect(modeChanges).toEqual(['flat']);
    } finally {
        await act(async () => root.unmount());
        await dom.happyDOM.abort();
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    }
}, 30_000);
