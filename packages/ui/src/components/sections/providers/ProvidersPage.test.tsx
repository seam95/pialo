import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type {
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointProbeResult,
  ProviderLoginState,
  ProviderStatus,
  WireModel,
} from '@pialo/contracts';

import type { CustomEndpointsController } from '@/hooks/useCustomEndpoints';
import type { PiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import type { ProviderAuthController } from '@/hooks/useProviderAuth';

describe('Providers settings components', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      HTMLInputElement: dom.HTMLInputElement,
      HTMLButtonElement: dom.HTMLButtonElement,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MouseEvent: dom.MouseEvent,
      KeyboardEvent: dom.KeyboardEvent,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    const mounted = root;
    if (mounted) await act(async () => { mounted.unmount(); });
    root = undefined;
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const setInputValue = async (input: HTMLInputElement, next: string) => {
    const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Missing HTMLInputElement value setter');
    await act(async () => {
      setter.call(input, next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const providerAuth = (overrides: Partial<ProviderAuthController> = {}): ProviderAuthController => ({
    providers: [],
    loading: false,
    error: null,
    login: null,
    refresh: async () => {},
    start: async () => null,
    reply: async () => {},
    cancel: async () => {},
    logout: async () => {},
    dismiss: () => {},
    ...overrides,
  });

  const emptyEndpoints: CustomEndpointsController = {
    endpoints: [],
    loading: false,
    probing: false,
    error: null,
    probe: null,
    refresh: async () => {},
    save: async () => null,
    remove: async () => {},
    clearError: () => {},
    probeEndpoint: async () => ({ ok: true, models: [] }),
    clearProbe: () => {},
  };

  const emptyCatalog: PiModelsCatalog = {
    models: [],
    context: null,
    loading: false,
    error: null,
    refresh: async () => {},
    setContextWindow: async () => true,
  };

  test('ProvidersListTab deduplicates custom endpoints that also appear in provider status', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const providers: ProviderStatus[] = [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        authKind: 'other',
        configured: false,
        oauth: false,
        apiKey: false,
        loginSupported: true,
        methods: ['api_key'],
      },
      {
        id: 'custom-my-gateway',
        name: 'My Gateway',
        authKind: 'api-key',
        configured: true,
        oauth: false,
        apiKey: true,
        loginSupported: true,
        methods: ['api_key'],
      },
    ];
    const customEndpoint: CustomEndpoint = {
      id: 'custom-my-gateway',
      name: 'My Gateway',
      baseUrl: 'https://gateway.example/v1',
      api: 'openai-completions',
      hasApiKey: true,
      models: [{ id: 'deepseek-chat' }],
    };
    const auth: ProviderAuthController = {
      providers,
      loading: false,
      error: null,
      login: null,
      refresh: async () => {},
      start: async () => null,
      reply: async () => {},
      cancel: async () => {},
      logout: async () => {},
      dismiss: () => {},
    };
    const endpoints: CustomEndpointsController = {
      endpoints: [customEndpoint],
      loading: false,
      probing: false,
      error: null,
      probe: null,
      refresh: async () => {},
      save: async () => null,
      remove: async () => {},
      clearError: () => {},
      probeEndpoint: async () => ({ ok: true, models: [] }),
      clearProbe: () => {},
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={auth}
            endpoints={endpoints}
            catalog={emptyCatalog}
            selectedProviderId={null}
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    const matches = container.textContent?.match(/My Gateway/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(container.textContent).toContain('DeepSeek');

    const findFilter = (label: string) => Array.from(container.querySelectorAll('button'))
      .find((entry) => entry.textContent?.trim() === label);
    const customFilter = findFilter('Custom 1');
    const allFilter = findFilter('All 2');
    expect(allFilter?.getAttribute('aria-pressed')).toBe('true');
    if (!customFilter) throw new Error('Missing Custom 1 filter');
    await act(async () => { customFilter.click(); });
    expect(customFilter.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('My Gateway');
    expect(container.textContent).not.toContain('DeepSeek');
  });

  test('ProvidersListTab keeps the Google AI Ultra plan beside the other Google providers', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const status = (id: string, name: string): ProviderStatus => ({
      id,
      name,
      authKind: 'other',
      configured: false,
      oauth: false,
      apiKey: false,
      loginSupported: true,
      methods: ['oauth'],
    });
    const providers: ProviderStatus[] = [
      status('zzz-aaa-first', 'Aaa First'),
      status('google-ai-ultra', 'Google AI Ultra plan'),
      status('google', 'Google'),
      status('anthropic', 'Anthropic'),
    ];
    const auth: ProviderAuthController = {
      providers,
      loading: false,
      error: null,
      login: null,
      refresh: async () => {},
      start: async () => null,
      reply: async () => {},
      cancel: async () => {},
      logout: async () => {},
      dismiss: () => {},
    };
    const endpoints: CustomEndpointsController = {
      endpoints: [],
      loading: false,
      probing: false,
      error: null,
      probe: null,
      refresh: async () => {},
      save: async () => null,
      remove: async () => {},
      clearError: () => {},
      probeEndpoint: async () => ({ ok: true, models: [] }),
      clearProbe: () => {},
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={auth}
            endpoints={endpoints}
            catalog={emptyCatalog}
            selectedProviderId={null}
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    const text = container.textContent ?? '';
    const positionOf = (label: string) => {
      const index = text.indexOf(label);
      if (index < 0) throw new Error(`Missing provider tile ${label}`);
      return index;
    };
    expect(positionOf('Google AI Ultra plan')).toBeGreaterThan(positionOf('Google'));
    expect(positionOf('Aaa First')).toBeGreaterThan(positionOf('Google AI Ultra plan'));
  });

  test('CustomEndpointDialog supports probing with endpointId, manual model entry, vision toggle, and clearing models', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { CustomEndpointDialog } = await import('./CustomEndpointDialog');

    const savedInputs: CustomEndpointInput[] = [];
    const probeInputs: Array<{ baseUrl: string; api: CustomEndpoint['api']; apiKey?: string; endpointId?: string }> = [];
    const existing: CustomEndpoint = {
      id: 'custom-gw',
      name: 'Existing GW',
      baseUrl: 'https://gw.example/v1',
      api: 'openai-completions',
      hasApiKey: true,
      models: [{ id: 'old-model', input: ['text'] }],
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    const Harness: React.FC = () => {
      const [probe, setProbe] = React.useState<CustomEndpointProbeResult | null>(null);
      return (
        <I18nProvider>
          <CustomEndpointDialog
            open
            editing={existing}
            probing={false}
            probe={probe}
            error={null}
            onOpenChange={() => {}}
            onSave={async (input) => {
              savedInputs.push(input);
              return true;
            }}
            onProbe={async (input) => {
              probeInputs.push(input);
              const result: CustomEndpointProbeResult = { ok: true, models: ['fetched-model'] };
              setProbe(result);
              return result;
            }}
            onClearProbe={() => setProbe(null)}
          />
        </I18nProvider>
      );
    };

    await act(async () => {
      root?.render(<Harness />);
    });

    const findButton = (text: string) =>
      Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes(text));

    const fetchBtn = findButton('Find models');
    if (!fetchBtn) throw new Error('Missing Find models button');
    await act(async () => { fetchBtn.click(); });
    expect(probeInputs).toEqual([
      { baseUrl: 'https://gw.example/v1', api: 'openai-completions', endpointId: 'custom-gw' },
    ]);

    const importBtn = findButton('Add selected (1)');
    if (!importBtn) throw new Error('Missing Import selected button');
    await act(async () => { importBtn.click(); });
    expect(document.body.textContent).toContain('fetched-model');

    const manualInput = document.querySelector<HTMLInputElement>('input[aria-label="Model ID"]');
    if (!manualInput) throw new Error('Missing Model ID input');
    await setInputValue(manualInput, 'manual-vision-model');
    const addBtn = findButton('Add model');
    if (!addBtn) throw new Error('Missing Add model button');
    await act(async () => { addBtn.click(); });

    const visionBtn = document.querySelector<HTMLButtonElement>('button[aria-label*="manual-vision-model"][aria-pressed]');
    if (!visionBtn) throw new Error('Missing vision toggle for manual-vision-model');
    await act(async () => { visionBtn.click(); });

    const removeOld = document.querySelector<HTMLButtonElement>('button[aria-label="Remove model old-model"]');
    if (!removeOld) throw new Error('Missing remove button for old-model');
    await act(async () => { removeOld.click(); });

    const saveBtn = findButton('Save');
    if (!saveBtn) throw new Error('Missing Save button');
    await act(async () => { saveBtn.click(); });

    expect(savedInputs).toEqual([
      {
        id: 'custom-gw',
        name: 'Existing GW',
        baseUrl: 'https://gw.example/v1',
        api: 'openai-completions',
        models: [
          { id: 'fetched-model', input: ['text'] },
          { id: 'manual-vision-model', input: ['text', 'image'] },
        ],
      },
    ]);

    const toggle = document.querySelector<HTMLButtonElement>('button[aria-pressed][aria-label="Show key"]');
    if (!toggle) throw new Error('Missing API key visibility toggle');
    await act(async () => { toggle.click(); });
    expect(document.querySelector('button[aria-pressed="true"][aria-label="Hide key"]')).not.toBeNull();
  });

  test('CustomEndpointDialog saves an empty models array after every model is removed', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { CustomEndpointDialog } = await import('./CustomEndpointDialog');

    const savedInputs: CustomEndpointInput[] = [];
    const existing: CustomEndpoint = {
      id: 'custom-empty',
      name: 'Empty Models',
      baseUrl: 'https://empty.example/v1',
      api: 'openai-completions',
      hasApiKey: false,
      models: [{ id: 'only-model', input: ['text'] }],
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <CustomEndpointDialog
            open
            editing={existing}
            probing={false}
            probe={null}
            error={null}
            onOpenChange={() => {}}
            onSave={async (input) => {
              savedInputs.push(input);
              return true;
            }}
            onProbe={async () => ({ ok: true, models: [] })}
            onClearProbe={() => {}}
          />
        </I18nProvider>,
      );
    });

    const remove = document.querySelector<HTMLButtonElement>('button[aria-label="Remove model only-model"]');
    if (!remove) throw new Error('Missing remove button for only-model');
    await act(async () => { remove.click(); });

    const saveBtn = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Save provider');
    if (!saveBtn) throw new Error('Missing Save button');
    await act(async () => { saveBtn.click(); });

    expect(savedInputs).toHaveLength(1);
    expect(savedInputs[0]?.models).toEqual([]);
  });

  test('CustomEndpointDialog ignores a probe result that arrives after the dialog closes', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { CustomEndpointDialog } = await import('./CustomEndpointDialog');

    let releaseProbe: ((result: CustomEndpointProbeResult) => void) | null = null;
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    const Harness: React.FC = () => {
      const [open, setOpen] = React.useState(true);
      const [probe, setProbe] = React.useState<CustomEndpointProbeResult | null>(null);
      return (
        <I18nProvider>
          <CustomEndpointDialog
            open={open}
            editing={null}
            probing={false}
            probe={probe}
            error={null}
            onOpenChange={setOpen}
            onSave={async () => true}
            onProbe={() => new Promise<CustomEndpointProbeResult>((resolve) => { releaseProbe = resolve; })}
            onClearProbe={() => setProbe(null)}
          />
        </I18nProvider>
      );
    };

    await act(async () => { root?.render(<Harness />); });

    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="Display name"]');
    const baseUrlInput = document.querySelector<HTMLInputElement>('input[aria-label="Base URL"]');
    if (!nameInput || !baseUrlInput) throw new Error('Missing custom endpoint fields');
    await setInputValue(nameInput, 'Late Probe');
    await setInputValue(baseUrlInput, 'https://late.example/v1');

    const fetchBtn = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.includes('Find models'));
    if (!fetchBtn) throw new Error('Missing Find models button');
    await act(async () => { fetchBtn.click(); });

    const cancelBtn = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Cancel');
    if (!cancelBtn) throw new Error('Missing Cancel button');
    await act(async () => { cancelBtn.click(); });

    await act(async () => {
      releaseProbe?.({ ok: true, models: ['late-model'] });
      await Promise.resolve();
    });

    expect(document.body.textContent).not.toContain('late-model');
  });

  test('ProvidersListTab keeps provider models folded until the card is expanded', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const model: WireModel = {
      id: 'deepseek-chat',
      name: 'DeepSeek Chat',
      provider: 'deepseek',
      contextWindow: 64000,
      reasoning: false,
      thinkingLevels: ['off'],
      cost: { input: 0, output: 0 },
      input: ['text'],
      auth: { kind: 'api-key' },
    };
    const auth: ProviderAuthController = {
      providers: [
        {
          id: 'deepseek',
          name: 'DeepSeek',
          authKind: 'api-key',
          configured: true,
          oauth: false,
          apiKey: true,
          loginSupported: true,
          methods: ['api_key'],
        },
      ],
      loading: false,
      error: null,
      login: null,
      refresh: async () => {},
      start: async () => null,
      reply: async () => {},
      cancel: async () => {},
      logout: async () => {},
      dismiss: () => {},
    };
    const endpoints: CustomEndpointsController = {
      endpoints: [],
      loading: false,
      probing: false,
      error: null,
      probe: null,
      refresh: async () => {},
      save: async () => null,
      remove: async () => {},
      clearError: () => {},
      probeEndpoint: async () => ({ ok: true, models: [] }),
      clearProbe: () => {},
    };
    const catalog: PiModelsCatalog = {
      models: [model],
      context: null,
      loading: false,
      error: null,
      refresh: async () => {},
      setContextWindow: async () => true,
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={auth}
            endpoints={endpoints}
            catalog={catalog}
            selectedProviderId={null}
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    expect(container.textContent).toContain('1 models');
    expect(container.querySelector('input[aria-label*="DeepSeek Chat"]')).toBeNull();

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
    if (!toggle) throw new Error('Missing collapsed provider card');
    await act(async () => { toggle.click(); });

    expect(container.querySelector('button[aria-expanded="true"]')).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>('input[aria-label*="DeepSeek Chat"]')?.value).toBe('');
  });

  const connectedDeepSeekAuth: ProviderAuthController = {
    providers: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        authKind: 'api-key',
        configured: true,
        oauth: false,
        apiKey: true,
        loginSupported: true,
        methods: ['api_key'],
      },
    ],
    loading: false,
    error: null,
    login: null,
    refresh: async () => {},
    start: async () => null,
    reply: async () => {},
    cancel: async () => {},
    logout: async () => {},
    dismiss: () => {},
  };

  const deepSeekChatModel: WireModel = {
    id: 'deepseek-chat',
    name: 'DeepSeek Chat',
    provider: 'deepseek',
    contextWindow: 64000,
    reasoning: false,
    thinkingLevels: ['off'],
    cost: { input: 0, output: 0 },
    input: ['text'],
    auth: { kind: 'api-key' },
  };

  test('ProvidersListTab opens a card on a model search and lets it collapse again', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={connectedDeepSeekAuth}
            endpoints={emptyEndpoints}
            catalog={{ ...emptyCatalog, models: [deepSeekChatModel] }}
            selectedProviderId={null}
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search providers"]');
    if (!search) throw new Error('Missing provider search');
    await setInputValue(search, 'DeepSeek Chat');

    const opened = container.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
    if (!opened) throw new Error('Search did not open the matching provider card');
    expect(container.querySelector('input[aria-label*="DeepSeek Chat"]')).not.toBeNull();

    await act(async () => { opened.click(); });
    expect(container.querySelector('button[aria-expanded="false"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label*="DeepSeek Chat"]')).toBeNull();
  });

  test('ProvidersListTab shows a failed model catalog read', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={connectedDeepSeekAuth}
            endpoints={emptyEndpoints}
            catalog={{ ...emptyCatalog, error: 'Could not read models.json' }}
            selectedProviderId={null}
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Could not read models.json');
  });

  test('ProviderModelsSection restores the saved value when a context write fails', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProviderModelsSection } = await import('./ProviderModelsSection');

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderModelsSection
            models={[deepSeekChatModel]}
            contextByKey={new Map([['deepseek/deepseek-chat', 128000]])}
            onSetContextWindow={async () => false}
          />
        </I18nProvider>,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[aria-label*="DeepSeek Chat"]');
    if (!input) throw new Error('Missing context input');
    await setInputValue(input, '256000');
    await act(async () => {
      input.dispatchEvent(new Event('focusout', { bubbles: true }));
      await Promise.resolve();
    });

    expect(input.value).toBe('128000');
  });

  test('ProvidersListTab keeps a pending login inside its provider tile', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const model: WireModel = {
      id: 'deepseek-chat',
      name: 'DeepSeek Chat',
      provider: 'deepseek',
      contextWindow: 64000,
      reasoning: false,
      thinkingLevels: ['off'],
      cost: { input: 0, output: 0 },
      input: ['text'],
      auth: { kind: 'api-key' },
    };
    const auth: ProviderAuthController = {
      providers: [
        {
          id: 'deepseek',
          name: 'DeepSeek',
          authKind: 'api-key',
          configured: true,
          oauth: false,
          apiKey: true,
          loginSupported: true,
          methods: ['api_key'],
        },
      ],
      loading: false,
      error: null,
      login: { loginId: 'deepseek:1', provider: 'deepseek', method: 'api_key', status: 'pending' },
      refresh: async () => {},
      start: async () => null,
      reply: async () => {},
      cancel: async () => {},
      logout: async () => {},
      dismiss: () => {},
    };
    const endpoints: CustomEndpointsController = {
      endpoints: [],
      loading: false,
      probing: false,
      error: null,
      probe: null,
      refresh: async () => {},
      save: async () => null,
      remove: async () => {},
      clearError: () => {},
      probeEndpoint: async () => ({ ok: true, models: [] }),
      clearProbe: () => {},
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={auth}
            endpoints={endpoints}
            catalog={{ ...emptyCatalog, models: [model] }}
            selectedProviderId="deepseek"
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    const tiles = Array.from(container.querySelectorAll('.tr-tile'));
    const providerTile = tiles.find((tile) => (tile.textContent ?? '').includes('1 models'));
    expect(providerTile).toBeDefined();
    expect(providerTile?.textContent).toContain('Connecting');
  });

  test('ProviderModelsSection filters a long model list inline', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProviderModelsSection } = await import('./ProviderModelsSection');

    const models: WireModel[] = Array.from({ length: 7 }, (_, index) => ({
      id: `deepseek-model-${index}`,
      name: `DeepSeek Model ${index}`,
      provider: 'deepseek',
      contextWindow: 64000,
      reasoning: false,
      thinkingLevels: ['off'],
      cost: { input: 0, output: 0 },
      input: ['text'],
      auth: { kind: 'api-key' },
    }));

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderModelsSection
            models={models}
            contextByKey={new Map()}
            onSetContextWindow={async () => true}
          />
        </I18nProvider>,
      );
    });

    const filter = container.querySelector<HTMLInputElement>('input[aria-label="Filter models..."]');
    if (!filter) throw new Error('Missing inline model filter for a long list');
    await setInputValue(filter, 'model-3');

    const inputs = container.querySelectorAll<HTMLInputElement>('input[aria-label*="Max context"]');
    expect(inputs).toHaveLength(1);
    expect(container.textContent).toContain('DeepSeek Model 3');
    expect(container.textContent).not.toContain('DeepSeek Model 4');
  });

  test('ProviderModelsSection syncs context inputs when settings arrive asynchronously', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProviderModelsSection } = await import('./ProviderModelsSection');

    const model: WireModel = {
      id: 'deepseek-chat',
      name: 'DeepSeek Chat',
      provider: 'deepseek',
      contextWindow: 64000,
      reasoning: false,
      thinkingLevels: ['off'],
      cost: { input: 0, output: 0 },
      input: ['text'],
      auth: { kind: 'api-key' },
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderModelsSection
            models={[model]}
            contextByKey={new Map()}
            onSetContextWindow={async () => true}
          />
        </I18nProvider>,
      );
    });

    const ctxInput = container.querySelector<HTMLInputElement>('input[aria-label*="DeepSeek Chat"]');
    expect(ctxInput?.value).toBe('');

    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderModelsSection
            models={[model]}
            contextByKey={new Map([['deepseek/deepseek-chat', 128000]])}
            onSetContextWindow={async () => true}
          />
        </I18nProvider>,
      );
    });

    const inputs = container.querySelectorAll<HTMLInputElement>('input[aria-label*="DeepSeek Chat"]');
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.value).toBe('128000');

    const wrote: Array<{ provider: string; id: string; value: number | null }> = [];
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderModelsSection
            models={[model]}
            contextByKey={new Map([['deepseek/deepseek-chat', 128000]])}
            onSetContextWindow={async (provider, id, value) => { wrote.push({ provider, id, value }); return true; }}
          />
        </I18nProvider>,
      );
    });

    const contextInput = container.querySelector<HTMLInputElement>('input[aria-label*="DeepSeek Chat"]');
    if (!contextInput) throw new Error('Missing context override input');

    await setInputValue(contextInput, '128k');
    await act(async () => { contextInput.dispatchEvent(new Event('focusout', { bubbles: true })); });
    expect(contextInput.value).toBe('128000');

    await setInputValue(contextInput, '500');
    await act(async () => { contextInput.dispatchEvent(new Event('focusout', { bubbles: true })); });
    expect(contextInput.value).toBe('128000');

    await setInputValue(contextInput, '128000abc');
    await act(async () => { contextInput.dispatchEvent(new Event('focusout', { bubbles: true })); });
    expect(contextInput.value).toBe('128000');
    expect(wrote).toEqual([]);

    await setInputValue(contextInput, '64000');
    await act(async () => { contextInput.dispatchEvent(new Event('focusout', { bubbles: true })); });
    expect(contextInput.value).toBe('64000');
    expect(wrote).toEqual([{ provider: 'deepseek', id: 'deepseek-chat', value: 64000 }]);
  });

  test('a connected provider offers no connect action unless its credential comes from somewhere else', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const auth = providerAuth({
      providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          authKind: 'oauth',
          configured: true,
          oauth: true,
          apiKey: false,
          loginSupported: true,
          methods: ['oauth', 'api_key'],
        },
        {
          id: 'anthropic',
          name: 'Anthropic',
          authKind: 'env',
          detail: 'ANTHROPIC_API_KEY',
          configured: true,
          oauth: false,
          apiKey: true,
          loginSupported: true,
          methods: ['oauth', 'api_key'],
        },
      ],
    });

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProvidersListTab
            auth={auth}
            endpoints={emptyEndpoints}
            catalog={emptyCatalog}
            selectedProviderId={null}
            onStartLogin={() => {}}
            onDismissLogin={() => {}}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>,
      );
    });

    const buttonsOf = (name: string) => {
      const label = Array.from(container.querySelectorAll('span'))
        .find((entry) => entry.textContent?.trim() === name);
      const card = label?.closest('.tr-tile');
      return Array.from(card?.querySelectorAll('button') ?? [])
        .map((button) => button.textContent?.trim());
    };

    expect(buttonsOf('OpenAI')).toEqual(['API key', 'Disconnect']);
    expect(buttonsOf('Anthropic')).toEqual(['Connect', 'API key', 'Disconnect']);
  });

  test('a completed login dismisses its panel without a click', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProvidersListTab } = await import('./ProvidersListTab');

    const dismissals: number[] = [];
    const completedLogin: ProviderLoginState = {
      loginId: 'openai:1',
      provider: 'openai',
      method: 'oauth',
      status: 'completed',
      authUrl: 'https://example.test/authorize',
    };

    const Harness: React.FC = () => {
      const [login, setLogin] = React.useState<ProviderLoginState | null>(completedLogin);
      const onDismissLogin = React.useCallback(() => {
        dismissals.push(1);
        setLogin(null);
      }, []);
      return (
        <I18nProvider>
          <ProvidersListTab
            auth={providerAuth({
              providers: [
                {
                  id: 'openai',
                  name: 'OpenAI',
                  authKind: 'oauth',
                  configured: true,
                  oauth: true,
                  apiKey: false,
                  loginSupported: true,
                  methods: ['oauth', 'api_key'],
                },
              ],
              login,
            })}
            endpoints={emptyEndpoints}
            catalog={emptyCatalog}
            selectedProviderId="openai"
            onStartLogin={() => {}}
            onDismissLogin={onDismissLogin}
            onAddCustom={() => {}}
            onEditCustom={() => {}}
            onRemoveCustom={() => {}}
          />
        </I18nProvider>
      );
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root?.render(<Harness />); });

    expect(dismissals).toHaveLength(1);
    expect(container.textContent).not.toContain('OAuth connection completed');
  });

  test('ProviderModelsSection renders one column header and reports invalid context values', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProviderModelsSection } = await import('./ProviderModelsSection');

    const models: WireModel[] = [
      {
        id: 'model-a',
        name: 'Model A',
        provider: 'deepseek',
        contextWindow: 64000,
        reasoning: false,
        thinkingLevels: ['off'],
        cost: { input: 0, output: 0 },
        input: ['text'],
        auth: { kind: 'api-key' },
      },
      {
        id: 'model-b',
        name: 'Model B',
        provider: 'deepseek',
        contextWindow: 128000,
        reasoning: false,
        thinkingLevels: ['off'],
        cost: { input: 0, output: 0 },
        input: ['text'],
        auth: { kind: 'api-key' },
      },
    ];

    const calls: Array<number | null> = [];
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProviderModelsSection
            models={models}
            contextByKey={new Map()}
            onSetContextWindow={async (_p, _id, value) => {
              calls.push(value);
              return true;
            }}
          />
        </I18nProvider>,
      );
    });

    const desktopHeaders = Array.from(container.querySelectorAll('div'))
      .filter((el) => el.className.includes('hidden') && el.className.includes('@2xl:flex') && el.textContent?.includes('Max context'));
    expect(desktopHeaders).toHaveLength(1);
    const mobileLabels = Array.from(container.querySelectorAll('span'))
      .filter((el) => el.className.includes('@2xl:hidden') && el.textContent === 'Max context');
    expect(mobileLabels).toHaveLength(2);
    const ltrPaths = container.querySelectorAll('p.tr-ui-start-align[dir="ltr"]');
    expect(ltrPaths).toHaveLength(2);

    const input = container.querySelector<HTMLInputElement>('input[aria-label*="Model A"]');
    if (!input) throw new Error('Missing Model A context input');
    await setInputValue(input, '500');
    await act(async () => {
      input.dispatchEvent(new Event('focusout', { bubbles: true }));
    });
    expect(calls).toEqual([]);
    expect(input.value).toBe('');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('1,024');

    await setInputValue(input, '99999999999999999999999');
    await act(async () => {
      input.dispatchEvent(new Event('focusout', { bubbles: true }));
    });
    expect(calls).toEqual([]);
    expect(input.value).toBe('');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('1,024');
  });
});
