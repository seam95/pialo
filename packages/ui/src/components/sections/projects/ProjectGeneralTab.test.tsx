import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ProjectEntry } from '@/lib/api/types';
import type { ProjectSetup } from '@/lib/pialoConfig';
import type { ConfigStore, ProviderWithModelList } from '@/stores/config/types';
import type { ProjectSetupState } from './useProjectSetup';

const setupOf = (): ProjectSetup => ({
  trust: { hash: null, trusted: true },
  setupWorktree: [],
  setupWorktreeWait: false,
  teardownWorktree: [],
  projectActions: [],
  projectActionsPrimaryId: null,
  draftStarters: [],
  shared: {
    status: 'missing',
    path: '.pialo/project.json',
    setupWorktree: [],
    setupWorktreeWait: null,
    teardownWorktree: [],
    projectActions: [],
    draftStarters: [],
  },
  personal: {
    setupWorktree: [],
    setupWorktreeWait: null,
    setupWorktreeMode: 'append',
    teardownWorktree: [],
    createWorktreeCommand: '',
    projectActions: [],
    projectActionsPrimaryId: null,
    draftStarters: [],
    hiddenSharedActionIds: [],
    sharedTrust: null,
  },
});

const setupState: ProjectSetupState = {
  load: { state: 'ready', setup: setupOf() },
  reload: async () => undefined,
  write: {
    personalActions: async () => true,
    sharedActions: async () => true,
    hiddenSharedActionIds: async () => true,
    personalCommands: async () => true,
    sharedCommands: async () => true,
    personalTeardownCommands: async () => true,
    sharedTeardownCommands: async () => true,
  },
};

const sampleProviders: ProviderWithModelList[] = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    models: [
      {
        id: 'anthropic/claude-sonnet-4',
        providerID: 'openrouter',
        modelID: 'anthropic/claude-sonnet-4',
        name: 'Claude Sonnet 4',
        capabilities: { input: ['text'], output: ['text'], tools: true },
        variants: [{ id: 'high' }, { id: 'medium' }],
        limit: { context: 200000, output: 16384 },
        enabled: true,
        status: 'active',
        cost: [],
        time: { released: 0 },
      },
    ],
  },
];

describe('ProjectGeneralTab', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];
  let restoreStores = () => {};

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
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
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
    for (const spy of spies.splice(0)) spy.mockRestore();
    restoreStores();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const renderTab = async (
    project: ProjectEntry,
    options?: {
      activeDirectoryKey?: string;
      directoryScoped?: ConfigStore['directoryScoped'];
    },
  ) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { piClient } = await import('@/lib/pi/client');
    const { useConfigStore } = await import('@/stores/useConfigStore');
    const { useProjectIdentityForm } = await import('./useProjectIdentityForm');
    const { ProjectGeneralTab } = await import('./ProjectGeneralTab');

    spies.push(spyOn(piClient, 'projectTrustSummary').mockResolvedValue({
      directory: project.path,
      piResourceTrust: 'granted',
      trusted: true,
      acknowledgedSkills: [],
      pendingPiResources: [],
      pendingAliasSkills: [],
      deferred: false,
    }));

    const initialConfig = useConfigStore.getState();
    restoreStores = () => useConfigStore.setState(initialConfig, true);
    useConfigStore.setState({
      activeDirectoryKey: options?.activeDirectoryKey ?? '/repo/other',
      providers: sampleProviders,
      providersLoaded: true,
      directoryScoped: options?.directoryScoped ?? {},
    });

    const Harness: React.FC = () => {
      const form = useProjectIdentityForm(project);
      return (
        <ProjectGeneralTab
          form={form}
          projectRef={{ id: project.id, path: project.path }}
          setupState={setupState}
        />
      );
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<I18nProvider><Harness /></I18nProvider>);
    });
    return container;
  };

  test('shows Follow global default when no model is set', async () => {
    const container = await renderTab({ id: 'alpha', path: '/repo/alpha', label: 'Alpha' });
    const modelTrigger = container.querySelector('[aria-label="Project model"]');
    expect(modelTrigger?.textContent?.trim()).toBe('Follow global default');
    expect(container.querySelector('[data-settings-item="projects.default-thinking"]')).toBeNull();
  });

  test('renders friendly model label and thinking variants via global providers fallback for unvisited project', async () => {
    const container = await renderTab({
      id: 'alpha',
      path: '/repo/unvisited',
      label: 'Alpha',
      defaultModel: 'openrouter/anthropic/claude-sonnet-4',
      defaultVariant: 'high',
    });

    const modelTrigger = container.querySelector('[aria-label="Project model"]');
    expect(modelTrigger?.textContent?.trim()).toBe('Claude Sonnet 4');

    const thinkingTrigger = container.querySelector('[aria-label="Project thinking"]');
    expect(thinkingTrigger?.textContent?.trim()).toBe('High');
    expect(container.textContent).not.toContain("This model isn't available anymore");
  });

  test('shows unavailable warning when saved model is missing from catalog', async () => {
    const container = await renderTab(
      {
        id: 'alpha',
        path: '/repo/alpha',
        label: 'Alpha',
        defaultModel: 'openai/nonexistent-model',
      },
      {
        activeDirectoryKey: '/repo/alpha',
        directoryScoped: {
          '/repo/alpha': {
            providers: sampleProviders,
            providersLoaded: true,
            currentProviderId: '',
            currentModelId: '',
            selectedProviderId: '',
            defaultProviders: {},
            selectionSource: 'auto',
          },
        },
      },
    );

    expect(container.textContent).toContain("This model isn't available anymore");
  });

  test('useProjectIdentityAutoSave reports saving and saved (and error on rejection)', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { subscribeToSettingsSaveState, getSettingsSaveState, reportSettingsSaveState } = await import('@/lib/persistence');
    const { useProjectIdentityForm } = await import('./useProjectIdentityForm');
    const { useProjectIdentityAutoSave } = await import('./useProjectIdentityAutoSave');

    const states: string[] = [];
    const unsubscribe = subscribeToSettingsSaveState(() => states.push(getSettingsSaveState()));

    let shouldFail = false;
    const AutoSaveHarness: React.FC<{ project: ProjectEntry }> = ({ project }) => {
      const form = useProjectIdentityForm(project);
      useProjectIdentityAutoSave(form, async () => {
        if (shouldFail) throw new Error('save failed');
      });
      return (
        <button type="button" onClick={() => form.setName('Renamed')}>Rename</button>
      );
    };

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<I18nProvider><AutoSaveHarness project={{ id: 'alpha', path: '/repo/alpha', label: 'Alpha' }} /></I18nProvider>);
    });

    await act(async () => {
      container.querySelector('button')?.click();
    });
    await act(async () => {
      root?.unmount();
      root = undefined;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(states).toContain('saving');
    expect(states.at(-1)).toBe('idle');

    states.length = 0;
    shouldFail = true;
    root = createRoot(container);
    await act(async () => {
      root?.render(<I18nProvider><AutoSaveHarness project={{ id: 'beta', path: '/repo/beta', label: 'Beta' }} /></I18nProvider>);
    });
    await act(async () => {
      container.querySelector('button')?.click();
    });
    await act(async () => {
      root?.unmount();
      root = undefined;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(states.at(-1)).toBe('error');

    unsubscribe();
    reportSettingsSaveState('saved');
  });
});
