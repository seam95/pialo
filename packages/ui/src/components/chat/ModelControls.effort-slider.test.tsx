import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { Model, Session } from '@/lib/pi/model';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: browser,
    document: browser.document,
    navigator: browser.navigator,
    localStorage: browser.localStorage,
    sessionStorage: browser.sessionStorage,
    Node: browser.Node,
    Element: browser.Element,
    HTMLElement: browser.HTMLElement,
    Event: browser.Event,
    CustomEvent: browser.CustomEvent,
    MutationObserver: browser.MutationObserver,
    ResizeObserver: browser.ResizeObserver,
    getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: () => new Promise(() => undefined),
});

const React = await import('react');
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { useConfigStore } = await import('@/stores/useConfigStore');
const { useUIStore } = await import('@/stores/useUIStore');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { ModelControls } = await import('./ModelControls');
const { StatusRowContainer } = await import('./StatusRowContainer');
const { useComposerSelection } = await import('./composer/input/useComposerSelection');

const directory = '/effort-slider-test';
const providerId = 'fixture';
const setValue = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value')?.set;

const model = (id: string, name: string, variants: string[]): Model => ({
    id, name, modelID: id, providerID: providerId,
    cost: [], capabilities: { input: ['text'], output: ['text'], tools: true },
    limit: { context: 1000, output: 100 }, time: { released: 0 }, enabled: true, status: 'active',
    variants: variants.map((id) => ({ id, settings: {} })),
});
const alpha = model('a', 'Fixture Alpha', ['low', 'high']);
const provider = { id: providerId, name: 'Fixture', models: [alpha] };
const session = (id: string, modelId: string, variant: string): Session => ({
    id, title: id, directory, projectID: 'test', time: { created: 1, updated: 1 },
    model: { providerID: providerId, id: modelId, variant },
    cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
});

type ComposerRun = (controls: {
    container: HTMLElement;
    nextSend: () => string | undefined;
    openModelMenu: () => Promise<void>;
    moveTo: (index: number) => Promise<void>;
    slider: () => HTMLInputElement | null;
}) => Promise<void>;

const renderComposer = async (run: ComposerRun) => {
    const childStores = new ChildStoreManager();
    const store = childStores.ensureChild(directory, { bootstrap: false });
    store.setState({ session: [session('session-a', 'a', 'high')] });
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
    const runtime = { childStores, messageLoader, sdk, runtimeKey: 'test', currentDirectory: { get: () => directory, subscribe: () => () => undefined } };
    useConfigStore.setState({ activeDirectoryKey: directory, directoryScoped: {}, providers: [provider], providersLoaded: true,
        isConnected: true, settingsDefaultsLoaded: true, currentProviderId: providerId, currentModelId: 'a' });
    useSessionUIStore.setState({ currentSessionId: 'session-a', currentSessionDirectory: directory });
    useUIStore.setState({ isModelSelectorOpen: false });

    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const Composer = () => {
        const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
        const composerFormRef = React.useRef<HTMLFormElement>(null);
        const selection = useComposerSelection({
            column: { columnPinned: false }, editorState: { composerFormRef },
            sessionScope: {
                currentSessionId, currentDirectory: directory, currentSessionDirectoryForSync: directory,
                isBtwActive: false, btwComposerSessionId: null, btwModelSelection: null,
            },
        });
        return <><StatusRowContainer /><ModelControls /><output>{selection.currentModelId}/{selection.currentVariant ?? 'default'}</output></>;
    };
    try {
        await act(async () => root.render(
            <I18nProvider>
                <SyncRuntimeContext.Provider value={runtime}><Composer /></SyncRuntimeContext.Provider>
            </I18nProvider>,
        ));
        await run({
            container,
            nextSend: () => container.querySelector('output')?.textContent ?? undefined,
            openModelMenu: () => act(async () => { useUIStore.getState().setModelSelectorOpen(true); }),
            slider: () => document.querySelector<HTMLInputElement>('input[type="range"]'),
            moveTo: async (index) => {
                await act(async () => {
                    const slider = document.querySelector<HTMLInputElement>('input[type="range"]');
                    if (!slider || !setValue) throw new Error('Slider missing from the model menu');
                    setValue.call(slider, String(index));
                    slider.dispatchEvent(new window.Event('input', { bubbles: true }));
                });
            },
        });
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
};

test('the composer shows the thinking level inside the model trigger, with one menu for both', async () => {
    await renderComposer(async ({ container, nextSend }) => {
        const trigger = container.querySelector('.model-controls__model-trigger');
        expect(nextSend()).toBe('a/high');
        expect(trigger?.textContent).toContain('Fixture Alpha');
        expect(trigger?.textContent).toContain('/High');
        expect(container.querySelectorAll('[aria-haspopup="menu"]')).toHaveLength(1);
    });
});

test('moving the slider at the bottom of the model menu changes the level of the next send', async () => {
    await renderComposer(async ({ openModelMenu, slider, moveTo, nextSend }) => {
        await openModelMenu();
        expect(slider()?.value).toBe('2');
        expect(slider()?.getAttribute('aria-valuetext')).toBe('High');
        expect(slider()?.getAttribute('aria-label')).toBe('Thinking level');

        await moveTo(1);
        expect(nextSend()).toBe('a/low');
        const thumb = slider();
        if (!thumb) throw new Error('Slider missing from the model menu');
        await act(async () => {
            thumb.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
        });
        await act(async () => {
            thumb.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        expect(nextSend()).toBe('a/high');
        await act(async () => {
            thumb.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
        });
        expect(nextSend()).toBe('a/high');
        expect(thumb.getAttribute('aria-valuetext')).toBe('High');
        await moveTo(0);
        expect(nextSend()).toBe('a/default');
    });
});
