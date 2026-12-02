import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { HostPiSettings, HostPiSettingsUpdate } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

import { SessionCompactionSettings } from '../SessionCompactionSettings';

const settings = (overrides: Partial<HostPiSettings> = {}): HostPiSettings => ({
  transport: 'auto',
  steeringMode: 'one-at-a-time',
  followUpMode: 'one-at-a-time',
  compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
  retry: { enabled: true, maxRetries: 3 },
  modelThinkingLevels: {},
  shellPath: null,
  npmCommand: null,
  codemodeEnabled: true,
  ...overrides,
});

const updates: HostPiSettingsUpdate[] = [];

const hasUpdate = (expected: HostPiSettingsUpdate): boolean =>
  updates.some((update) => JSON.stringify(update) === JSON.stringify(expected));

describe('Pi sessions and chat settings', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;
  let saveSucceeds: boolean;

  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'FocusEvent', 'KeyboardEvent', 'PointerEvent', 'ResizeObserver', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT'];

  const applyUpdate = (patch: HostPiSettingsUpdate) => {
    const current = usePiSettingsStore.getState().settings;
    if (!current) return;
    usePiSettingsStore.setState({
      settings: {
        ...current,
        transport: patch.transport ?? current.transport,
        steeringMode: patch.steeringMode ?? current.steeringMode,
        followUpMode: patch.followUpMode ?? current.followUpMode,
        compaction: { ...current.compaction, ...patch.compaction },
        retry: { ...current.retry, ...patch.retry },
        shellPath: patch.shellPath === undefined ? current.shellPath : patch.shellPath,
        npmCommand: patch.npmCommand === undefined ? current.npmCommand : patch.npmCommand,
        codemodeEnabled: patch.codemodeEnabled ?? current.codemodeEnabled,
      },
    });
  };

  beforeEach(async () => {
    windowInstance = new Window();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      FocusEvent: windowInstance.FocusEvent,
      KeyboardEvent: windowInstance.KeyboardEvent,
      PointerEvent: windowInstance.PointerEvent,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
    updates.length = 0;
    saveSucceeds = true;
    usePiSettingsStore.setState({
      settings: settings(),
      status: 'ready',
      saving: false,
      error: null,
      load: async () => undefined,
      update: async (patch) => {
        updates.push(patch);
        if (saveSucceeds) applyUpdate(patch);
        return saveSucceeds;
      },
    });
    useConfigStore.setState({
      settingsDefaultModel: 'sidecar/model',
      settingsDefaultVariant: 'high',
      settingsDefaultsLoaded: true,
      settingsDefaultsUnavailable: false,
    });
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  const render = async (element: React.ReactElement) => {
    await act(async () => root.render(<I18nProvider>{element}</I18nProvider>));
  };

  const flush = async () => {
    for (let step = 0; step < 4; step += 1) {
      await act(async () => { await Promise.resolve(); });
    }
  };

  const setInputValue = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      windowInstance.HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const blur = async (input: HTMLInputElement) => {
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
  };

  const pressKey = async (input: HTMLInputElement, key: string, isComposing = false) => {
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true }),
      );
    });
  };

  const tokenInput = (settingsItem: string): HTMLInputElement => {
    const input = host.querySelector<HTMLInputElement>(`[data-settings-item="${settingsItem}"] input`);
    if (!input) throw new Error(`missing input for ${settingsItem}`);
    return input;
  };

  test('SessionCompactionSettings edits the global values and disables them on error', async () => {
    await render(<SessionCompactionSettings />);

    const bufferInput = tokenInput('sessions.compaction-buffer');
    await act(async () => setInputValue(bufferInput, '1024'));
    await blur(bufferInput);
    await flush();
    expect(hasUpdate({ compaction: { reserveTokens: 1024 } })).toBe(true);
    expect(bufferInput.value).toBe('1024');

    const auto = host.querySelector<HTMLElement>('[data-settings-item="sessions.compaction-auto"]');
    if (!auto) throw new Error('missing compaction row');
    await act(async () => auto.click());
    await flush();
    expect(hasUpdate({ compaction: { enabled: false } })).toBe(true);
    expect(tokenInput('sessions.compaction-buffer').disabled).toBe(true);

    await act(async () => usePiSettingsStore.setState({ settings: null, status: 'error' }));
    await render(<SessionCompactionSettings />);
    expect(host.textContent).toContain("Couldn't load the Pi settings. Fix the settings file and try again.");
    expect(tokenInput('sessions.compaction-buffer').disabled).toBe(true);
  });

  test('token fields are plain numeric inputs that commit once on blur and Enter', async () => {
    await render(<SessionCompactionSettings />);

    const bufferRow = host.querySelector<HTMLElement>('[data-settings-item="sessions.compaction-buffer"]');
    expect(bufferRow?.querySelector('button[aria-label="Decrease value"]')).toBeNull();
    expect(bufferRow?.querySelector('button[aria-label="Increase value"]')).toBeNull();
    expect(bufferRow?.querySelectorAll('input')).toHaveLength(1);

    const bufferInput = tokenInput('sessions.compaction-buffer');
    expect(bufferInput.value).toBe('16384');
    expect(bufferInput.getAttribute('inputmode')).toBe('numeric');
    expect(bufferInput.getAttribute('dir')).toBe('ltr');
    expect(bufferInput.getAttribute('aria-label')).toBe('Room before the limit');

    await act(async () => setInputValue(bufferInput, '1024'));
    expect(updates).toHaveLength(0);

    await blur(bufferInput);
    await flush();
    expect(hasUpdate({ compaction: { reserveTokens: 1024 } })).toBe(true);
    expect(bufferInput.value).toBe('1024');

    updates.length = 0;
    const keepInput = tokenInput('sessions.compaction-keep');
    await act(async () => setInputValue(keepInput, '2000'));
    await pressKey(keepInput, 'Enter');
    await flush();
    expect(hasUpdate({ compaction: { keepRecentTokens: 2000 } })).toBe(true);
    expect(keepInput.value).toBe('2000');

    await blur(keepInput);
    await flush();
    expect(updates).toHaveLength(1);
  });

  test('token fields restore invalid drafts and keep valid edge values', async () => {
    await render(<SessionCompactionSettings />);
    const bufferInput = tokenInput('sessions.compaction-buffer');

    for (const invalid of ['', '   ', '12k', '-1', '12.5']) {
      await act(async () => setInputValue(bufferInput, invalid));
      await blur(bufferInput);
      await flush();
      expect(bufferInput.value).toBe('16384');
    }
    expect(updates).toHaveLength(0);

    await act(async () => setInputValue(bufferInput, '0'));
    await blur(bufferInput);
    await flush();
    expect(bufferInput.value).toBe('0');
    expect(hasUpdate({ compaction: { reserveTokens: 0 } })).toBe(true);

    updates.length = 0;
    await act(async () => setInputValue(bufferInput, ' 001024 '));
    await blur(bufferInput);
    await flush();
    expect(bufferInput.value).toBe('1024');
    expect(hasUpdate({ compaction: { reserveTokens: 1024 } })).toBe(true);

    updates.length = 0;
    await act(async () => setInputValue(bufferInput, '5000000'));
    await blur(bufferInput);
    await flush();
    expect(bufferInput.value).toBe('2000000');
    expect(hasUpdate({ compaction: { reserveTokens: 2_000_000 } })).toBe(true);

    updates.length = 0;
    await act(async () => setInputValue(bufferInput, '2000000'));
    await blur(bufferInput);
    await flush();
    expect(updates).toHaveLength(0);
  });

  test('a failed save rolls the field back and a later attempt can retry', async () => {
    saveSucceeds = false;
    await render(<SessionCompactionSettings />);
    const bufferInput = tokenInput('sessions.compaction-buffer');

    await act(async () => setInputValue(bufferInput, '4096'));
    await blur(bufferInput);
    await flush();
    expect(hasUpdate({ compaction: { reserveTokens: 4096 } })).toBe(true);
    expect(bufferInput.value).toBe('16384');

    updates.length = 0;
    await act(async () => setInputValue(bufferInput, '4096'));
    await blur(bufferInput);
    await flush();
    expect(hasUpdate({ compaction: { reserveTokens: 4096 } })).toBe(true);
  });

  test('Escape drops the draft without saving and only when a draft exists', async () => {
    const parentKeys: string[] = [];
    await render(
      <div onKeyDown={(event) => { parentKeys.push(event.key); }}>
        <SessionCompactionSettings />
      </div>,
    );
    const keepInput = tokenInput('sessions.compaction-keep');

    await act(async () => setInputValue(keepInput, '42'));
    await pressKey(keepInput, 'Escape');
    expect(keepInput.value).toBe('20000');
    expect(updates).toHaveLength(0);
    expect(parentKeys).toHaveLength(0);

    await blur(keepInput);
    await flush();
    expect(updates).toHaveLength(0);

    await pressKey(keepInput, 'Escape');
    expect(parentKeys).toEqual(['Escape']);

    await act(async () => {
      usePiSettingsStore.setState({
        settings: settings({ compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 12345 } }),
      });
    });
    await flush();
    expect(keepInput.value).toBe('12345');
  });

  test('composing Enter keeps the draft instead of committing', async () => {
    await render(<SessionCompactionSettings />);
    const bufferInput = tokenInput('sessions.compaction-buffer');

    await act(async () => setInputValue(bufferInput, '2048'));
    await pressKey(bufferInput, 'Enter', true);
    await flush();
    expect(updates).toHaveLength(0);

    await pressKey(bufferInput, 'Enter');
    await flush();
    expect(hasUpdate({ compaction: { reserveTokens: 2048 } })).toBe(true);
  });
});
