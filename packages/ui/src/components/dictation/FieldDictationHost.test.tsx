import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { FieldDictationHost } from './FieldDictationHost';
import { publishComposerRecording } from '@/lib/dictation/composerRecording';
import { I18nProvider } from '@/lib/i18n';

describe('FieldDictationHost', () => {
    let browser: Window;
    let root: Root;
    let host: HTMLDivElement;
    let descriptors: Map<string, PropertyDescriptor | undefined>;

    const render = () => act(async () => root.render(
        <I18nProvider>
            <FieldDictationHost />
        </I18nProvider>,
    ));

    beforeEach(async () => {
        browser = new Window();
        const globals = {
            window: browser, document: browser.document, navigator: browser.navigator,
            Window: browser.Window, HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
            localStorage: browser.localStorage,
            IS_REACT_ACT_ENVIRONMENT: true,
        };
        descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        publishComposerRecording(null);
        await render();
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        publishComposerRecording(null);
        browser.close();
        for (const [name, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    const controls = () => host.querySelector('[data-dictation-status-controls]');

    test('shows the controls of a recording that outlived its surface', async () => {
        expect(controls()).toBeNull();

        await act(async () => {
            publishComposerRecording({
                surface: 'field',
                status: 'recording',
                duration: 5,
                partialTranscript: '',
                error: null,
                confirm: () => {},
                cancel: () => {},
                retry: () => {},
            });
        });

        expect(controls()?.textContent).toContain('0:05');
    });

    test('leaves composer recordings to the composer surface', async () => {
        await act(async () => {
            publishComposerRecording({
                surface: 'composer',
                status: 'recording',
                duration: 1,
                partialTranscript: '',
                error: null,
                confirm: () => {},
                cancel: () => {},
                retry: () => {},
            });
        });

        expect(controls()).toBeNull();
    });

    test('owner-guarded clear ignores stale owners and clears only for the active owner', async () => {
        const ownerA = Symbol('owner-a');
        const ownerB = Symbol('owner-b');

        await act(async () => {
            publishComposerRecording({
                surface: 'field',
                status: 'recording',
                duration: 2,
                partialTranscript: '',
                error: null,
                confirm: () => {},
                cancel: () => {},
                retry: () => {},
            }, ownerA);
        });
        expect(controls()?.textContent).toContain('0:02');

        await act(async () => {
            publishComposerRecording(null, ownerB);
        });
        expect(controls()?.textContent).toContain('0:02');

        await act(async () => {
            publishComposerRecording(null, ownerA);
        });
        expect(controls()).toBeNull();
    });
});
