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
  SettingsFieldRow: ({ info, children }: { info?: React.ReactNode; children: React.ReactNode }) => <div>{info}{children}</div>,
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

const { DefaultsSettings } = await import('./DefaultsSettings');

describe('DefaultsSettings', () => {
  let windowInstance: Window;
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    configState.settingsDefaultsUnavailable = false;
    savedSettings = {
      defaultModel: 'sidecar/model',
      defaultVariant: 'high',
    };
    updateCalls.length = 0;
    savedUpdates.length = 0;
    configState.providers = [{ id: 'sidecar', name: 'Sidecar', models: [{ id: 'model', modelID: 'model', providerID: 'sidecar', name: 'Model', variants: [{ id: 'high' }, { id: 'low' }] }] }];
    windowInstance = new Window({ url: 'http://localhost/' });
    // SAFETY: the test installs a happy-dom Window for the component and restores the original global afterward.
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      navigator: windowInstance.navigator,
      Node: windowInstance.Node,
      Element: windowInstance.Element,
      HTMLElement: windowInstance.HTMLElement,
      Event: windowInstance.Event,
      MouseEvent: windowInstance.MouseEvent,
      MutationObserver: windowInstance.MutationObserver,
      getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
      requestAnimationFrame: windowInstance.requestAnimationFrame.bind(windowInstance),
      cancelAnimationFrame: windowInstance.cancelAnimationFrame.bind(windowInstance),
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    windowInstance.close();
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
});
