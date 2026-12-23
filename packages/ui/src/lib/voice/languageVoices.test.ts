import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import {
    languageVoiceRequest,
    resetLanguageVoicesFromStorage,
    saveLanguageVoice,
    useLanguageVoices,
} from './languageVoices';

const STORAGE_KEY = 'pialo.languageVoices.v1';

describe('languageVoices', () => {
    let win: Window;
    let descriptors: Map<string, PropertyDescriptor | undefined>;
    const globals = ['window', 'localStorage'];

    beforeEach(() => {
        win = new Window({ url: 'http://localhost' });
        descriptors = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        Object.assign(globalThis, {
            window: win,
            localStorage: win.localStorage,
        });
        useLanguageVoices.setState({ local: [], say: [] });
    });

    afterEach(() => {
        win.close();
        for (const [name, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    test('keeps local and say preferences isolated and persists updates without duplicates', () => {
        saveLanguageVoice('local', 'zh', { modelId: 'kokoro-multi-lang-v1_1', speakerId: 3 });
        saveLanguageVoice('say', 'uk', 'Lesya');
        saveLanguageVoice('local', 'zh', { modelId: 'kokoro-multi-lang-v1_1', speakerId: 58 });

        expect(useLanguageVoices.getState()).toEqual({
            local: [{ language: 'zh', model: 'kokoro-multi-lang-v1_1', speakerId: 58 }],
            say: [{ language: 'uk', voice: 'Lesya' }],
        });

        useLanguageVoices.setState({ local: [], say: [] });
        resetLanguageVoicesFromStorage();
        expect(useLanguageVoices.getState()).toEqual({
            local: [{ language: 'zh', model: 'kokoro-multi-lang-v1_1', speakerId: 58 }],
            say: [{ language: 'uk', voice: 'Lesya' }],
        });

        saveLanguageVoice('local', 'zh');
        expect(useLanguageVoices.getState()).toEqual({
            local: [],
            say: [{ language: 'uk', voice: 'Lesya' }],
        });
    });

    test('returns preferences only in auto mode and skips them for manual previews', () => {
        saveLanguageVoice('local', 'zh', { modelId: 'kokoro-multi-lang-v1_1', speakerId: 58 });
        saveLanguageVoice('say', 'uk', 'Lesya');

        expect(languageVoiceRequest('local', 'auto')).toEqual({
            languageVoices: [{ language: 'zh', model: 'kokoro-multi-lang-v1_1', speakerId: 58 }],
        });
        expect(languageVoiceRequest('local')).toEqual({});
        expect(languageVoiceRequest('say', 'auto')).toEqual({
            languageVoices: [{ language: 'uk', voice: 'Lesya' }],
        });
        expect(languageVoiceRequest('say')).toEqual({});
    });

    test('falls back to empty preferences when stored JSON is invalid', () => {
        win.localStorage.setItem(STORAGE_KEY, '{broken');
        resetLanguageVoicesFromStorage();
        expect(useLanguageVoices.getState()).toEqual({ local: [], say: [] });

        win.localStorage.setItem(STORAGE_KEY, JSON.stringify({ local: [{ language: 'zh', model: 'x', speakerId: -1 }], say: [] }));
        resetLanguageVoicesFromStorage();
        expect(useLanguageVoices.getState()).toEqual({ local: [], say: [] });
    });
});
