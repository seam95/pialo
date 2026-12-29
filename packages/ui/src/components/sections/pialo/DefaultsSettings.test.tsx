import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { HostDefaultModelUpdate } from '@pialo/contracts';
import type { DesktopSettings } from '@/lib/desktop';

type ProviderState = {
  id: string;
  name: string;
  models: Array<{ id: string; modelID: string; providerID: string; name: string; variants?: Array<{ id: string }> }>;
};

type ConfigState = {
  providers: ProviderState[];
  modelsMetadata: Map<string, never>;
  getModelMetadata: () => undefined;
  setProvider: () => void;
  setModel: () => void;
  setAgent: () => void;
  setCurrentVariant: () => void;
  setCurrentVariantOverride: () => void;
  settingsDefaultModel: string;
  settingsDefaultVariant: string;
  settingsDefaultsLoaded: boolean;
  settingsDefaultsUnavailable: boolean;
  saveSessionDefaults: () => Promise<void>;
  setSettingsDefaultAgent: () => void;
  selectionSource: 'auto';
  agentSelectionSource: 'auto';
  agents: Array<{ name: string; model?: { providerID: string; id: string } }>;
  currentAgentName: string | undefined;
};

const configState: ConfigState = {
  providers: [],
  modelsMetadata: new Map<string, never>(),
  getModelMetadata: () => undefined,
  setProvider: () => undefined,
  setModel: () => undefined,
  setAgent: () => undefined,
  setCurrentVariant: () => undefined,
  setCurrentVariantOverride: () => undefined,
  settingsDefaultModel: 'sidecar/model',
  settingsDefaultVariant: 'high',
  settingsDefaultsLoaded: true,
  settingsDefaultsUnavailable: false,
  saveSessionDefaults: async () => undefined,
  setSettingsDefaultAgent: () => undefined,
  selectionSource: 'auto',
  agentSelectionSource: 'auto',
  agents: [],
  currentAgentName: undefined,
};


const selectionState = {
  getSessionModelSelection: () => undefined,
  getSessionAgentSelection: () => undefined,
};

const sessionState = { currentSessionId: null } satisfies { currentSessionId: string | null };
let savedSettings: DesktopSettings | null = null;
const savedUpdates: HostDefaultModelUpdate[] = [];
const updateCalls: Array<Partial<DesktopSettings>> = [];

mock.module('@/stores/useConfigStore', () => ({
  useConfigStore: <T,>(selector: (state: ConfigState) => T): T => selector(configState),
  selectIsModelMissingFromCatalog: () => false,
}));
mock.module('@/sync/selection-store', () => ({
  useSelectionStore: <T,>(selector: (state: typeof selectionState) => T): T => selector(selectionState),
}));
mock.module('@/sync/session-ui-store', () => ({
  useSessionUIStore: <T,>(selector: (state: typeof sessionState) => T): T => selector(sessionState),
}));
mock.module('@/stores/useDirectoryStore', () => ({
  useDirectoryStore: <T,>(selector: (state: { currentDirectory: string }) => T): T =>
    selector({ currentDirectory: '/test/project' }),
}));
const runtimeFetchCalls: string[] = [];
const runtimeFetchModule = await import('@/lib/runtime-fetch');
mock.module('@/lib/runtime-fetch', () => ({
  ...runtimeFetchModule,
  runtimeFetch: async (url: string) => {
    runtimeFetchCalls.push(url);
    return new Response(JSON.stringify({ authenticatedProviders: [] }), {
      headers: { 'Content-Type': 'application/json' },
    });
  },
}));
const persistenceModule = await import('@/lib/persistence');
mock.module('@/lib/persistence', () => ({
  ...persistenceModule,
  loadDesktopSettings: async () => savedSettings,
  updateDesktopSettings: async (changes: Partial<DesktopSettings>) => {
    updateCalls.push(changes);
    return { ok: true };
  },
  reportSettingsSaveState: () => {},
}));
const hostModule = await import('@/lib/pi/client');
mock.module('@/lib/pi/client', () => ({
  ...hostModule,
  piClient: { getConfig: async () => ({ warming: false }) },
}));
const i18nModule = await import('@/lib/i18n');
mock.module('@/lib/i18n', () => ({
  ...i18nModule,
  useI18n: () => ({ t: (key: string) => key }),
  getCurrentIntlLocale: () => 'en-US',
}));
mock.module('@/components/chat/mobileControlsUtils', () => ({
  isPrimaryMode: (mode: string | undefined) => mode === 'primary',
  formatEffortLabel: (value?: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Default'),
}));
mock.module('@/components/sections/commands/AgentSelector', () => ({
  AgentSelector: () => <button type="button">agent</button>,
}));
mock.module('@/components/sections/shared/SettingsInfoHint', () => ({
  SettingsInfoHint: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
// The permission row reads the routing and UI stores; it has no bearing on the defaults under test.
mock.module('@/components/sections/pialo/PermissionDefaultModeField', () => ({
  PermissionDefaultModeField: () => null,
}));
mock.module('@/components/sections/shared/SettingsSection', () => ({
  SettingsSection: ({ description, children }: { description?: React.ReactNode; children: React.ReactNode }) => (
    <section>{description}{children}</section>
  ),
  SettingsFieldRow: ({ info, description, children }: { info?: React.ReactNode; description?: React.ReactNode; children: React.ReactNode }) => (
    <div>{info}{description}{children}</div>
  ),
  SettingsSkeletonBlock: ({ className }: { className?: string }) => <div data-skeleton="" className={className} />,
  SettingsInlineConfirm: ({ message }: { message: React.ReactNode }) => <div data-settings-inline-confirm="">{message}</div>,
  // DefaultsSettings 还导出 SessionCompactionSettings，它的导入链需要这些常量。
  SETTINGS_FIELDS_STACK_CLASS: '',
  SETTINGS_SELECT_ROW_TRIGGER_CLASS: '',
  SETTINGS_HELPER_CLASS: '',
  SETTINGS_NUMBER_STEPPER_ROW_CLASS: '',
  SETTINGS_OPTION_STACK_CLASS: '',
  SettingsCheckboxRow: ({ children, label }: { children?: React.ReactNode; label?: React.ReactNode }) => (
    <div>{label}{children}</div>
  ),
}));

let DefaultsSettings: typeof import('./DefaultsSettings')['DefaultsSettings'];

describe('DefaultsSettings', () => {
  let windowInstance: Window;
  let root: Root;
  let host: HTMLDivElement;
  const globalDescriptors = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(async () => {
    configState.settingsDefaultsUnavailable = false;
    savedSettings = {
      defaultModel: 'sidecar/model',
      defaultVariant: 'high',
    };
    updateCalls.length = 0;
    savedUpdates.length = 0;
    configState.providers = [{ id: 'sidecar', name: 'Sidecar', models: [{ id: 'model', modelID: 'model', providerID: 'sidecar', name: 'Model', variants: [{ id: 'high' }, { id: 'low' }] }] }];
    windowInstance = new Window({ url: 'http://localhost/', width: 1280, height: 800 });
    const values = {
      window: windowInstance,
      document: windowInstance.document,
      navigator: windowInstance.navigator,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      Node: windowInstance.Node,
      Element: windowInstance.Element,
      HTMLElement: windowInstance.HTMLElement,
      HTMLInputElement: windowInstance.HTMLInputElement,
      HTMLButtonElement: windowInstance.HTMLButtonElement,
      SVGElement: windowInstance.SVGElement,
      Document: windowInstance.Document,
      ShadowRoot: windowInstance.ShadowRoot,
      Event: windowInstance.Event,
      MouseEvent: windowInstance.MouseEvent,
      PointerEvent: windowInstance.PointerEvent,
      KeyboardEvent: windowInstance.KeyboardEvent,
      FocusEvent: windowInstance.FocusEvent,
      CustomEvent: windowInstance.CustomEvent,
      ResizeObserver: windowInstance.ResizeObserver,
      MutationObserver: windowInstance.MutationObserver,
      getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
      requestAnimationFrame: windowInstance.requestAnimationFrame.bind(windowInstance),
      cancelAnimationFrame: windowInstance.cancelAnimationFrame.bind(windowInstance),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    globalDescriptors.clear();
    for (const [name, value] of Object.entries(values)) {
      globalDescriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    for (const [name, size] of [['clientHeight', 400], ['clientWidth', 380]] as const) {
      Object.defineProperty(windowInstance.HTMLElement.prototype, name, {
        configurable: true,
        get(this: HTMLElement) { return this.classList.contains('overlay-scrollbar-target') ? size : 0; },
      });
    }
    ({ DefaultsSettings } = await import('./DefaultsSettings'));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await windowInstance.happyDOM.abort();
    windowInstance.close();
    for (const [name, descriptor] of globalDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    globalDescriptors.clear();
  });

  const triggers = () => Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label="settings.pialo.defaults.field.model"]'));

  test('shows the load error and leaves the model picker disabled', async () => {
    configState.settingsDefaultsUnavailable = true;
    await act(async () => root.render(<DefaultsSettings />));
    expect(host.textContent).toContain('settings.pialo.defaults.loadFailed');
    expect(triggers().map((trigger) => trigger.disabled)).toEqual([true]);
  });

  test('shows the saved default model and thinking level, and a missing model as unavailable', async () => {
    await act(async () => {
      root.render(<DefaultsSettings />);
      await Promise.resolve();
    });
    const [model] = triggers();
    expect(model?.textContent).toContain('sidecar/model');
    expect(model?.textContent).toContain('High');
    expect(savedUpdates).toEqual([]);

    configState.providers = [];
    await act(async () => {
      root.render(<DefaultsSettings />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('settings.pialo.defaults.field.modelUnavailable');
    expect(savedUpdates).toEqual([]);
  });

  test('maps the picker values to host updates', async () => {
    const { defaultModelUpdateFor, defaultThinkingUpdateFor } = await import('./sessionDefaultPicks');
    expect(defaultModelUpdateFor({ providerID: 'sidecar', modelID: 'model' })).toEqual({ model: { provider: 'sidecar', id: 'model' } });
    expect(defaultModelUpdateFor(null)).toEqual({ model: null });
    expect(defaultThinkingUpdateFor('low')).toEqual({ thinkingLevel: 'low' });
    expect(defaultThinkingUpdateFor(null)).toEqual({ thinkingLevel: null });
    expect(defaultThinkingUpdateFor(undefined)).toEqual({ thinkingLevel: null });
    expect(defaultThinkingUpdateFor('sometimes')).toBeNull();
  });

  const titleTrigger = () => host.querySelector<HTMLButtonElement>('button[aria-label="settings.pialo.defaults.titleModel.title"]');

  test('shows the default label when sessionTitleModel is unset and flags a missing saved model', async () => {
    await act(async () => {
      root.render(<DefaultsSettings />);
      await Promise.resolve();
    });
    expect(titleTrigger()?.textContent).toContain('settings.pialo.defaults.titleModel.default');

    await act(async () => root.unmount());
    root = createRoot(host);
    savedSettings = {
      defaultModel: 'sidecar/model',
      defaultVariant: 'high',
      sessionTitleModel: 'sidecar/model',
    };
    configState.providers = [];
    await act(async () => {
      root.render(<DefaultsSettings />);
      await Promise.resolve();
    });
    expect(titleTrigger()?.textContent).toContain('sidecar/model');
    expect(host.textContent).toContain('settings.pialo.defaults.field.modelUnavailable');
  });

  test('saves a selected session title model and resets it back to default', async () => {
    await act(async () => {
      root.render(<DefaultsSettings />);
      await Promise.resolve();
    });
    const trigger = titleTrigger();
    expect(trigger?.disabled).toBe(false);

    await act(async () => {
      trigger?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const modelOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((el) => el.getAttribute('aria-label') !== 'settings.pialo.defaults.titleModel.default' && el.textContent?.includes('Model'));
    if (!modelOption) throw new Error('Missing model option in title model picker');
    await act(async () => {
      modelOption.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(updateCalls).toEqual([{ sessionTitleModel: 'sidecar/model' }]);
    expect(titleTrigger()?.textContent).toContain('sidecar/model');

    await act(async () => {
      titleTrigger()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const defaultOption = document.querySelector<HTMLElement>('[role="option"][aria-label="settings.pialo.defaults.titleModel.default"]');
    if (!defaultOption) throw new Error('Missing default option in title model picker');
    await act(async () => {
      defaultOption.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(updateCalls).toEqual([
      { sessionTitleModel: 'sidecar/model' },
      { sessionTitleModel: '' },
    ]);
    expect(titleTrigger()?.textContent).toContain('settings.pialo.defaults.titleModel.default');
  });
});
