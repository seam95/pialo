import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { z } from 'zod';

import { I18nProvider } from '@/lib/i18n';
import { useI18nStore } from '@/lib/i18n/store';
import type { LocalTtsModelRequestOptions } from '@/hooks/useLocalTtsModels';
import { LocalTtsModelManager } from './LocalTtsModelManager';
import { buildLocalTtsVoiceOptions, type LocalTtsModelState } from './localVoiceOptions';

const models: LocalTtsModelState[] = [
    {
        id: 'supertonic-3',
        description: 'Supertonic 3 · OpenRAIL-M',
        downloadBytes: 420_000_000,
        speakers: ['F1', 'F2'],
        languages: ['en', 'zh', 'ja'],
        licenseId: 'OpenRAIL-M-2022-08-18',
        licenseUrl: 'https://huggingface.co/supertone/supertonic-3/blob/3cadd1ee6394adea1bd021217a0e650ede09a323/LICENSE',
        licenseAccepted: false,
        installed: false,
        downloading: false,
        downloadProgress: null,
        downloadError: null,
    },
    {
        id: 'qwen3-tts-0.6b',
        description: 'Qwen3-TTS 0.6B · MLX · 4-bit',
        downloadBytes: 1_750_000_000,
        speakers: ['Ryan', 'Vivian'],
        languages: ['en', 'zh'],
        installed: true,
        downloading: false,
        downloadProgress: null,
        downloadError: null,
    },
];

describe('LocalTtsModelManager', () => {
    let windowInstance: Window;
    let host: HTMLDivElement;
    let root: Root;
    let globalDescriptors: Map<string, PropertyDescriptor | undefined>;
    let initialI18n: ReturnType<typeof useI18nStore.getState>;

    const globalNames = [
        'window', 'document', 'CustomEvent', 'HTMLElement', 'HTMLInputElement',
        'Element', 'Node', 'Event', 'MouseEvent', 'ResizeObserver', 'localStorage',
        'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT',
    ];

    beforeEach(() => {
        windowInstance = new Window();
        initialI18n = useI18nStore.getState();
        globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        Object.assign(globalThis, {
            window: windowInstance,
            document: windowInstance.document,
            CustomEvent: windowInstance.CustomEvent,
            HTMLElement: windowInstance.HTMLElement,
            HTMLInputElement: windowInstance.HTMLInputElement,
            Element: windowInstance.Element,
            Node: windowInstance.Node,
            Event: windowInstance.Event,
            MouseEvent: windowInstance.MouseEvent,
            ResizeObserver: windowInstance.ResizeObserver,
            localStorage: windowInstance.localStorage,
            sessionStorage: windowInstance.sessionStorage,
            IS_REACT_ACT_ENVIRONMENT: true,
        });
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    });

    afterEach(async () => {
        try {
            await act(async () => root.unmount());
        } finally {
            useI18nStore.setState(initialI18n);
            windowInstance.close();
            for (const [name, descriptor] of globalDescriptors) {
                if (descriptor) Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            }
        }
    });

    test('expands multi-speaker models into individual voice options once installed', () => {
        const options = buildLocalTtsVoiceOptions(models);
        expect(options.some((item) => item.modelId === 'qwen3-tts-0.6b' && item.speakerId === 1 && item.label === 'Vivian · Qwen3-TTS 0.6B')).toBe(true);
        expect(options.some((item) => item.modelId === 'supertonic-3')).toBe(false);
    });

    test('switches download source, enforces Supertonic license confirmation before downloading, and filters models', async () => {
        const sourceCalls: string[] = [];
        const requests: Array<{ modelId: string; method: string; options?: LocalTtsModelRequestOptions }> = [];
        const setDownloadSource = (source: string) => {
            sourceCalls.push(source);
        };
        const request = async (modelId: string, method: 'POST' | 'DELETE', options?: LocalTtsModelRequestOptions) => {
            requests.push({ modelId, method, options });
        };
        await act(async () => {
            root.render(
                <I18nProvider>
                    <LocalTtsModelManager
                        models={models}
                        requestingId={null}
                        downloadSource="huggingface"
                        setDownloadSource={setDownloadSource}
                        errorMessage={null}
                        request={request}
                    />
                </I18nProvider>,
            );
        });

        const modelScopeButton = Array.from(host.querySelectorAll('button'))
            .find((button) => button.textContent?.includes('ModelScope'));
        expect(modelScopeButton).toBeTruthy();
        await act(async () => {
            modelScopeButton?.click();
        });
        expect(sourceCalls).toEqual(['modelscope']);

        const downloadButton = Array.from(host.querySelectorAll('button'))
            .find((button) => (button.getAttribute('aria-label') ?? '').includes('Supertonic 3') && (button.getAttribute('aria-label') ?? '').includes('Download'));
        expect(downloadButton).toBeTruthy();
        await act(async () => {
            downloadButton?.click();
        });
        expect(requests).toEqual([]);

        const checkbox = host.querySelector('input[type="checkbox"]');
        expect(checkbox instanceof HTMLInputElement).toBe(true);
        expect(downloadButton?.disabled).toBe(true);
        await act(async () => {
            if (checkbox instanceof HTMLInputElement) {
                checkbox.click();
            }
        });
        expect(downloadButton?.disabled).toBe(false);
        await act(async () => {
            downloadButton?.click();
        });
        expect(requests).toEqual([
            {
                modelId: 'supertonic-3',
                method: 'POST',
                options: {
                    source: 'huggingface',
                    acceptedLicense: 'OpenRAIL-M-2022-08-18',
                },
            },
        ]);

        const searchInput = host.querySelector('input[role="searchbox"]');
        expect(searchInput instanceof HTMLInputElement).toBe(true);
        const reactPropsSchema = z.object({
            onChange: z.custom<(event: { target: { value: string } }) => void>((value) => value instanceof Function),
        });
        await act(async () => {
            if (searchInput) {
                const entry = Object.entries(searchInput).find(([key]) => key.startsWith('__reactProps$'));
                const parsed = reactPropsSchema.safeParse(entry?.[1]);
                if (parsed.success) {
                    parsed.data.onChange({ target: { value: 'Vivian' } });
                }
            }
        });
        expect(host.textContent).toContain('Qwen3-TTS 0.6B');
        expect(host.textContent).not.toContain('Supertonic 3');
    });
});
