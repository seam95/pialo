import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { useI18nStore } from '@/lib/i18n/store';
import { dict as ukDict } from '@/lib/i18n/messages/uk';
import { buildSettingsSearchResults } from '@/lib/settings/search';
import { saveLanguageVoice, useLanguageVoices } from '@/lib/voice/languageVoices';

import { VoiceSettings } from './VoiceSettings';

describe('VoiceSettings endpoint paths', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;
  let initialConfig: ReturnType<typeof useConfigStore.getState>;
  let initialI18n: ReturnType<typeof useI18nStore.getState>;

  const globalNames = ['window', 'document', 'CustomEvent', 'HTMLElement', 'Element', 'Node', 'ResizeObserver', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'];

  beforeEach(() => {
    windowInstance = new Window();
    initialConfig = useConfigStore.getState();
    initialI18n = useI18nStore.getState();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      CustomEvent: windowInstance.CustomEvent,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
      fetch: async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' }),
    });
    useLanguageVoices.setState({ local: [], say: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      useLanguageVoices.setState({ local: [], say: [] });
      useConfigStore.setState(initialConfig);
      useI18nStore.setState(initialI18n);
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  const inputWithPlaceholder = (placeholder: string) => (
    Array.from(host.querySelectorAll('input')).find((element) => element.placeholder === placeholder)
  );

  test('shows the saved speech endpoint path beside the custom server fields', async () => {
    useConfigStore.setState({
      voiceProvider: 'openai-compatible',
      showMessageTTSButtons: true,
      openaiCompatibleTtsEndpointPath: '/custom/speech',
    });
    await act(async () => root.render(
      <I18nProvider>
        <VoiceSettings />
      </I18nProvider>,
    ));

    expect(inputWithPlaceholder('/audio/speech')?.value).toBe('/custom/speech');
  });

  test('shows the saved transcription endpoint path beside the custom server fields', async () => {
    useConfigStore.setState({ dictationEnabled: true, sttProvider: 'openai-compatible', sttEndpointPath: '/speech_to_text' });
    await act(async () => root.render(
      <I18nProvider>
        <VoiceSettings />
      </I18nProvider>,
    ));

    expect(inputWithPlaceholder('/audio/transcriptions')?.value).toBe('/speech_to_text');
  });

  test('localized search results target rendered endpoint inputs and disappear with their controls', async () => {
    useI18nStore.setState({ locale: 'uk', dictionary: ukDict });
    useConfigStore.setState({
      voiceProvider: 'openai-compatible', sttProvider: 'openai-compatible',
      showMessageTTSButtons: true, autoReadAloudEnabled: false, dictationEnabled: true,
    });
    const results = () => buildSettingsSearchResults({
      query: ukDict['settings.voice.page.field.endpointPath'],
      t: (key) => ukDict[key], getPageTitle: (page) => page,
      runtimeCtx: {
        isWeb: true, isDesktop: false, isMobile: false,
        isDesktopLocalOrigin: false, isMac: false, isWindows: false, isLinux: false,
      },
    });
    await act(async () => root.render(<I18nProvider><VoiceSettings /></I18nProvider>));
    expect(results().map((result) => result.id)).toEqual(['voice.tts-endpoint-path', 'voice.stt-endpoint-path']);
    for (const result of results()) {
      const target = host.querySelector(`[data-settings-item="${result.id}"]`);
      expect(target?.querySelector('input')?.getAttribute('aria-label')).toBe(result.title);
      expect(target?.textContent).toContain(result.title);
    }
    await act(async () => { useConfigStore.setState({ showMessageTTSButtons: false, dictationEnabled: false }); });
    expect(results()).toEqual([]);
    expect(host.querySelector('[data-settings-item="voice.tts-endpoint-path"]')).toBeNull();
    expect(host.querySelector('[data-settings-item="voice.stt-endpoint-path"]')).toBeNull();
  });

  test('renders saved per-language voice entries, preserves them on default change, and removes cleanly', async () => {
    const speakRequests: Array<{ url: string; body: string }> = [];
    const originalFetch = globalThis.fetch;
    const handler = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/tts/say/status')) {
        return new Response(JSON.stringify({
          available: true,
          voices: [
            { name: 'Samantha', locale: 'en_US' },
            { name: 'Lesya', locale: 'uk_UA' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/tts/say/speak')) {
        speakRequests.push({ url, body: String(init?.body ?? '') });
        return new Response(new Uint8Array([1]), { status: 200 });
      }
      return new Response('{}', { status: 503 });
    };
    globalThis.fetch = Object.assign(handler, originalFetch);

    saveLanguageVoice('say', 'uk', 'Lesya');
    useConfigStore.setState({ voiceProvider: 'say', showMessageTTSButtons: true, sayVoice: 'Samantha' });

    await act(async () => root.render(<I18nProvider><VoiceSettings /></I18nProvider>));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const ukRow = host.querySelector('[data-settings-item="voice.language.uk"]');
    expect(ukRow).not.toBeNull();
    expect(ukRow?.textContent).toContain('Lesya');

    await act(async () => {
      useConfigStore.getState().setSayVoice('Alex');
    });
    expect(useLanguageVoices.getState().say).toEqual([{ language: 'uk', voice: 'Lesya' }]);

    const buttons = Array.from(ukRow?.querySelectorAll('button') ?? []);
    const previewButton = buttons.find((button) => button.getAttribute('aria-label')?.startsWith('Preview:'));
    await act(async () => {
      previewButton?.click();
      await Promise.resolve();
    });
    expect(speakRequests).toHaveLength(1);
    const parsedBody = JSON.parse(speakRequests[0]?.body ?? '{}');
    expect(parsedBody).not.toHaveProperty('language');
    expect(parsedBody).not.toHaveProperty('languageVoices');
    expect(parsedBody.voice).toBe('Lesya');

    const removeButton = buttons.find((button) => button.getAttribute('aria-label')?.startsWith('Remove:'));
    await act(async () => {
      removeButton?.click();
    });
    expect(useLanguageVoices.getState().say).toEqual([]);
    expect(host.querySelector('[data-settings-item="voice.language.uk"]')).toBeNull();
  });
});
