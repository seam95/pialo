import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';

import { I18nProvider } from '@/lib/i18n';

const dom = new Window({ url: 'http://localhost' });
const globals = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    customElements: dom.customElements,
    Node: dom.Node,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = new Map<string, PropertyDescriptor | undefined>();

for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { TurnChangedFilesCard } = await import('./TurnChangedFilesCard');
const { useUIStore } = await import('@/stores/useUIStore');

afterAll(() => {
    for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete (globalThis as Record<string, unknown>)[name];
    }
});

const files = [
    { file: 'packages/app/build.js', additions: 684, deletions: 0, inTurnDiff: true },
    { file: 'packages/app/qa.py', additions: 39, deletions: 2, inTurnDiff: true },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
        root.render(
            <I18nProvider>
                <TurnChangedFilesCard files={files} directory="/workspace/app" turnId="turn-42" />
            </I18nProvider>,
        );
    });
});

afterEach(async () => {
    await act(async () => {
        root.unmount();
    });
    host.remove();
});

const click = async (element: Element) => {
    await act(async () => {
        if (element instanceof HTMLElement) element.click();
    });
};

const buttonsOf = (container: HTMLElement): HTMLButtonElement[] => (
    Array.from(container.querySelectorAll('button'))
);

test('starts folded with the turn summary and no file rows', () => {
    const toggle = host.querySelector('[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).toContain('2 files changed');
    expect(host.textContent).toContain('+723');
    expect(host.textContent).toContain('−2');
    expect(host.textContent).not.toContain('build.js');
});

test('shows each file with its path and line counts once the header is clicked', async () => {
    await click(host.querySelector('[aria-expanded]')!);

    expect(host.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('build.js');
    expect(host.textContent).toContain('packages/app/');
    expect(host.textContent).toContain('qa.py');
    expect(host.textContent).toContain('+39');
    expect(host.textContent).toContain('−2');
    // The fold toggle, the header action, then one clickable row per file.
    expect(buttonsOf(host)).toHaveLength(4);
});

test('opens the changes list from the header and the file itself when it is no longer a working-tree change', async () => {
    const originalState = useUIStore.getState();
    const contextTabs = () => useUIStore.getState().contextPanelByDirectory['/workspace/app']?.tabs;
    try {
        await click(host.querySelector('[aria-expanded]')!);

        const fileRow = buttonsOf(host).find((button) => button.getAttribute('aria-label') === 'Open packages/app/qa.py');
        // Any spot in the row opens the file, including the muted directory.
        await click(fileRow!.querySelector('[dir="ltr"]')!);
        // No Git status is loaded for this directory, so the turn file has no
        // working-tree diff to show and the file opens instead of an empty panel.
        expect(contextTabs()?.find((tab) => tab.mode === 'file')?.targetPath)
            .toBe('/workspace/app/packages/app/qa.py');

        const headerButton = buttonsOf(host).find((button) => button.getAttribute('aria-label') === 'Open changes');
        await click(headerButton!);
        const diffTab = contextTabs()?.find((tab) => tab.mode === 'diff');
        expect(diffTab?.targetPath).toBeNull();
        expect(diffTab?.diffScope).toBe('turn');
        expect(diffTab?.turnId).toBe('turn-42');
    } finally {
        useUIStore.setState(originalState);
    }
});
