import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type {
  HostPiSettings,
  PackagesCatalogResult,
  PackagesUpdateCheckResult,
  ProjectTrustSummary,
  WireExtensionEntry,
  WirePackageEntry,
} from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

const packageEntry = (overrides: Partial<WirePackageEntry>): WirePackageEntry => ({
  source: 'npm:alpha',
  scope: 'user',
  enabled: true,
  ...overrides,
});

const extension = (overrides: Partial<WireExtensionEntry>): WireExtensionEntry => ({
  path: '/packages/alpha/dist/index.js',
  tools: ['read'],
  commands: ['build'],
  ...overrides,
});

const catalogOf = (
  packages: WirePackageEntry[],
  extensions: WireExtensionEntry[] = [],
  installFailures: PackagesCatalogResult['installFailures'] = [],
): PackagesCatalogResult => ({
  packages,
  extensions,
  skills: [],
  prompts: [],
  themes: [],
  installFailures,
});

const trust = (overrides: Partial<ProjectTrustSummary> = {}): ProjectTrustSummary => ({
  directory: '/repo/alpha',
  piResourceTrust: 'granted',
  trusted: true,
  acknowledgedSkills: [],
  pendingPiResources: [],
  pendingAliasSkills: [],
  deferred: false,
  ...overrides,
});

const piSettings = (overrides: Partial<HostPiSettings> = {}): HostPiSettings => ({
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

const userPackage = packageEntry({ source: 'npm:alpha', scope: 'user', enabled: true, installedPath: '/packages/alpha' });
const disabledUserPackage = packageEntry({ source: 'npm:gamma', scope: 'user', enabled: false, installedPath: '/packages/gamma' });
const projectPackage = packageEntry({ source: 'npm:beta', scope: 'project', enabled: false, installedPath: '/repo/alpha/packages/beta' });
const fullCatalog = catalogOf(
  [userPackage, projectPackage],
  [
    extension({ path: '/packages/alpha/dist/index.js', tools: ['read'], commands: ['build'] }),
    extension({ path: '/repo/alpha/packages/beta/dist/index.js', scope: 'project', tools: [], commands: [], error: 'failed to load' }),
  ],
);

describe('PluginsPage', () => {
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
      HTMLSelectElement: dom.HTMLSelectElement,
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
      fetch: async () => new Response('{}', { status: 404 }),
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
    const { reportSettingsSaveState } = await import('@/lib/persistence');
    reportSettingsSaveState('saved');
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const setup = async (options: {
    directory?: string | null;
    catalog?: PackagesCatalogResult;
    summary?: ProjectTrustSummary;
  } = {}) => {
    const directory = options.directory === undefined ? '/repo/alpha' : options.directory;
    const catalog = options.catalog ?? fullCatalog;
    const { piClient } = await import('@/lib/pi/client');
    const { useProjectsStore } = await import('@/stores/useProjectsStore');
    const { useUIStore } = await import('@/stores/useUIStore');

    const initialProjects = useProjectsStore.getState();
    const initialUI = useUIStore.getState();
    restoreStores = () => {
      useProjectsStore.setState(initialProjects, true);
      useUIStore.setState(initialUI, true);
    };
    useProjectsStore.setState({
      projects: directory
        ? [{ id: 'alpha', path: '/repo/alpha', label: 'Alpha' }, { id: 'beta', path: '/repo/beta', label: 'Beta' }]
        : [],
      activeProjectId: directory ? 'alpha' : null,
    });
    useUIStore.setState({ settingsProjectPath: directory, settingsProjectsSelectedId: 'alpha', settingsJumpRequest: null });

    const listPackages = spyOn(piClient, 'listPackages').mockResolvedValue(catalog);
    const setPackageEnabled = spyOn(piClient, 'setPackageEnabled').mockResolvedValue(catalog);
    const setResourceEnabled = spyOn(piClient, 'setResourceEnabled').mockResolvedValue(catalog);
    const installPackage = spyOn(piClient, 'installPackage').mockResolvedValue(catalog);
    const removePackage = spyOn(piClient, 'removePackage').mockResolvedValue(catalog);
    const updatePackage = spyOn(piClient, 'updatePackage').mockResolvedValue(catalog);
    const checkPackageUpdates = spyOn(piClient, 'checkPackageUpdates').mockResolvedValue({
      updates: [],
      checkedAt: 0,
      fromCache: false,
      offline: false,
    } satisfies PackagesUpdateCheckResult);
    const projectTrustSummary = spyOn(piClient, 'projectTrustSummary').mockResolvedValue(options.summary ?? trust());
    spies.push(listPackages, setPackageEnabled, setResourceEnabled, installPackage, removePackage, updatePackage, checkPackageUpdates, projectTrustSummary);
    return { piClient, listPackages, setPackageEnabled, setResourceEnabled, installPackage, removePackage, updatePackage, checkPackageUpdates, projectTrustSummary };
  };

  const render = async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { PluginsPage } = await import('../PluginsPage');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <PluginsPage />
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    return container;
  };

  const renderProjectWorkbench = async (directory: string) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { PluginsWorkbench } = await import('../PluginsPage');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <PluginsWorkbench directory={directory} scope="project" />
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    return container;
  };

  const rerenderProjectWorkbench = async (directory: string) => {
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { PluginsWorkbench } = await import('../PluginsPage');
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <PluginsWorkbench directory={directory} scope="project" />
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
  };

  const settle = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const button = (container: ParentNode, text: string): HTMLButtonElement => {
    const found = Array.from(container.querySelectorAll('button')).find((entry) => entry.textContent?.trim() === text);
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };

  const builtinPlugin = (id: 'builtin:subagents' | 'builtin:subsessions', overrides: Partial<WireExtensionEntry> = {}) => extension({
    path: id,
    id,
    tools: id === 'builtin:subagents' ? ['Agent', 'subagent_result'] : ['start_session', 'hand_off_to_session', 'dismiss_task', 'session_list', 'session_info', 'session_read', 'session_search', 'session_send', 'session_stop', 'session_archive', 'session_wait', 'lead_brief', 'lead_digest'],
    commands: [],
    enabled: true,
    activationState: 'enabled',
    ...overrides,
  });

  const toolSearchPlugin = (overrides: Partial<WireExtensionEntry> = {}) => extension({
    path: TOOL_SEARCH_PLUGIN_ID,
    id: TOOL_SEARCH_PLUGIN_ID,
    tools: ['tool_search'],
    commands: [],
    enabled: true,
    ...overrides,
  });

  const builtinCatalog = (overrides: { subagents?: Partial<WireExtensionEntry>; subsessions?: Partial<WireExtensionEntry>; toolSearch?: Partial<WireExtensionEntry> } = {}) => catalogOf([], [
    builtinPlugin(SUBAGENTS_PLUGIN_ID, overrides.subagents),
    builtinPlugin(SUBSESSIONS_PLUGIN_ID, overrides.subsessions),
    toolSearchPlugin(overrides.toolSearch),
  ]);

  const localPlugin = (overrides: Partial<WireExtensionEntry> = {}): WireExtensionEntry => extension({
    path: '/home/me/.pi/agent/extensions/local.ts',
    id: 'extension:/home/me/.pi/agent/extensions/local.ts',
    scope: 'user',
    enabled: true,
    tools: ['local_tool'],
    commands: [],
    ...overrides,
  });

  const search = async (container: ParentNode, value: string) => {
    const input = container.querySelector<HTMLInputElement>('input[placeholder="Search plugins"]');
    if (!input) throw new Error('Missing plugin search');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const switchFor = (container: ParentNode, label: string): HTMLButtonElement => {
    const found = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
    if (!found) throw new Error(`Missing switch: ${label}`);
    return found;
  };

  const isDisabled = (element: HTMLElement): boolean => element.matches('[disabled], [aria-disabled="true"], [data-disabled]');

  const openRow = async (container: ParentNode, label: string) => {
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile button'))
      .find((entry) => Array.from(entry.querySelectorAll('span'))
        .some((span) => span.textContent?.trim() === label));
    if (!row) throw new Error(`Missing plugin row: ${label}`);
    await act(async () => { row.click(); });
    await settle();
  };

  const goBack = async (container: ParentNode) => {
    await act(async () => { button(container, 'Plugins').click(); });
    await settle();
  };

  test('shows every built-in plugin and the user local plugins without a project', async () => {
    await setup({ directory: null, catalog: catalogOf([], [...builtinCatalog().extensions, localPlugin()]) });
    const container = await render();
    await settle();

    expect(container.querySelector('[aria-label="Switch project"]')).toBeNull();
    for (const title of ['Subagents', 'Session management', 'Code Mode', 'Tool search', 'Session todos', 'Visualize', 'Scheduled tasks', 'Background commands', 'Git worktrees']) {
      expect(container.textContent).toContain(title);
    }
    expect(container.textContent).toContain('Built-in plugins');
    expect(container.textContent).toContain('Installed plugins');
    expect(container.textContent).toContain('local.ts');
    expect(container.textContent).not.toContain('builtin:mcp');
    expect(container.querySelector('[data-settings-item="plugins.builtin"]')).not.toBeNull();
    expect(container.querySelector('[data-settings-item="plugins.codemode"]')).not.toBeNull();
    expect(container.querySelector('[data-settings-item="plugins.subsessions"]')?.textContent).toContain(`${builtinCatalog().extensions.find((entry) => entry.id === 'builtin:subsessions')?.tools.length ?? 0} tools`);

    await openRow(container, 'Session management');
    expect(button(container, 'Ask me')).toBeDefined();
  });

  test('marks each built-in plugin with the runtime that ships it', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();

    const originOf = (id: string): string => (
      container.querySelector(`[data-settings-item="plugins.${id}"]`)?.textContent ?? ''
    );
    for (const id of ['codemode', 'toolSearch']) {
      expect(originOf(id)).toContain('Built into Pi');
      expect(originOf(id)).not.toContain('Pialo');
    }
    for (const id of ['subagents', 'subsessions', 'todos', 'visualize', 'schedule', 'backgroundCommands', 'worktree', 'planMode']) {
      expect(originOf(id)).toContain('Built into Pialo');
    }
  });

  test('routes each built-in switch to the store or host that owns it', async () => {
    const client = await setup({ directory: null, catalog: builtinCatalog() });
    const { usePiSettingsStore } = await import('@/stores/usePiSettingsStore');
    const { useUIStore } = await import('@/stores/useUIStore');
    const initialPi = usePiSettingsStore.getState();
    const update = spyOn(usePiSettingsStore.getState(), 'update').mockResolvedValue(true);
    spies.push(update);
    const restoreUI = restoreStores;
    restoreStores = () => {
      restoreUI();
      usePiSettingsStore.setState(initialPi, true);
    };
    usePiSettingsStore.setState({ settings: piSettings(), status: 'ready', error: null, saving: false, update });
    const container = await render();
    await settle();

    for (const label of ['Enable tool search', 'Enable Code Mode', 'Enable session todos', 'Enable visualizations', 'Enable scheduled tasks', 'Enable background commands', 'Enable git worktrees']) {
      await act(async () => { switchFor(container, label).click(); });
      await settle();
    }

    expect(client.setResourceEnabled.mock.calls[0]?.[0]).toEqual({ id: TOOL_SEARCH_PLUGIN_ID, scope: 'user', directory: null, enabled: false });
    expect(update).toHaveBeenCalled();
    expect(update.mock.calls[0]).toEqual([{ codemodeEnabled: false }]);
    const state = useUIStore.getState();
    expect(state.agentTodosToolEnabled).toBe(false);
    expect(state.agentVisualizeEnabled).toBe(false);
    expect(state.agentScheduleToolEnabled).toBe(false);
    expect(state.agentBackgroundCommandsToolEnabled).toBe(false);
    expect(state.agentWorktreeToolEnabled).toBe(false);
  });

  test('opens the git worktrees plugin enabled with both worktree tools listed', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();

    const card = container.querySelector('[data-settings-item="plugins.worktree"]');
    expect(card?.textContent).toContain('2 tools');
    expect(switchFor(container, 'Enable git worktrees').getAttribute('aria-checked')).toBe('true');

    await openRow(container, 'Git worktrees');
    expect(container.textContent).toContain('enter_worktree');
    expect(container.textContent).toContain('integrate_worktree');
  });

  test('keeps the offline-only switch out of the Visualize card', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();

    const card = container.querySelector('[data-settings-item="plugins.visualize"]');
    expect(card?.textContent).toContain('Visualize');
    expect(card?.textContent).not.toContain('tools');
    expect(card?.querySelector('use[href="#tr-arrow-right-s"]')).not.toBeNull();
    expect(card?.querySelector('[data-settings-item="plugins.visualize.offlineOnly"]')).toBeNull();
    expect(container.querySelector('[aria-label="Load only local assets in visualizations"]')).toBeNull();
  });

  test('keeps the offline-only switch inside the Visualize detail and explains why it is disabled', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const { useUIStore } = await import('@/stores/useUIStore');
    const container = await render();
    await settle();
    await openRow(container, 'Visualize');

    expect(container.querySelector('[data-settings-item="plugins.visualize.offlineOnly"]')).not.toBeNull();
    await act(async () => { switchFor(container, 'Load only local assets in visualizations').click(); });
    await settle();
    expect(useUIStore.getState().visualizeOfflineOnly).toBe(true);

    await act(async () => { switchFor(container, 'Enable visualizations').click(); });
    await settle();
    expect(useUIStore.getState().agentVisualizeEnabled).toBe(false);
    expect(isDisabled(switchFor(container, 'Load only local assets in visualizations'))).toBe(true);
    expect(container.textContent).toContain('Turn on Visualize to change this.');

    await act(async () => { useUIStore.setState({ visualizeOfflineOnlyLocked: true, visualizeOfflineOnlyLockReason: 'env' }); });
    const locked = switchFor(container, 'Load only local assets in visualizations');
    expect(isDisabled(locked)).toBe(true);
    expect(locked.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).toContain('Set by PIALO_VISUALIZE_OFFLINE_ONLY');

    await act(async () => { useUIStore.setState({ visualizeOfflineOnlyLockReason: null }); });
    expect(container.textContent).toContain('Locked by the host, so it cannot be changed here.');
  });

  test('finds Visualize through its offline-only setting', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();
    await search(container, 'offline');

    const row = container.querySelector('[data-settings-item="plugins.visualize"]');
    expect(row?.textContent).toContain('Visualize');
    expect(container.querySelector('[data-settings-item="plugins.schedule"]')).toBeNull();
  });

  test('validates and saves planModeDirectory inside the Plan Mode detail', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const { useUIStore } = await import('@/stores/useUIStore');
    const container = await render();
    await settle();
    await openRow(container, 'Plan Mode');

    const input = container.querySelector<HTMLInputElement>('input[aria-label="Plan directory"]');
    expect(input).not.toBeNull();
    if (!input) return;

    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      nativeSetter?.call(input, '../escape');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain('without ".." segments');
    const saveButton = [...container.querySelectorAll('button')].find((btn) => btn.textContent?.trim() === 'Save');
    expect(saveButton?.hasAttribute('disabled')).toBe(true);

    await act(async () => {
      nativeSetter?.call(input, 'docs/design/plans');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(saveButton?.hasAttribute('disabled')).toBe(false);
    await act(async () => { saveButton?.click(); });
    expect(useUIStore.getState().planModeDirectory).toBe('docs/design/plans');
  });

  test('disables catalog-driven switches and hides the on-state while the catalog is missing', async () => {
    const client = await setup({ directory: null, catalog: catalogOf([], []) });
    client.listPackages.mockRejectedValue(new Error('offline'));
    const container = await render();
    await settle();

    for (const label of ['Enable subagents', 'Enable session management', 'Enable tool search']) {
      expect(isDisabled(switchFor(container, label))).toBe(true);
    }
    const subagentsCard = container.querySelector('[data-settings-item="plugins.subagents"]');
    expect(subagentsCard).not.toBeNull();
    expect(subagentsCard?.textContent).not.toContain('On');
    expect(isDisabled(switchFor(container, 'Enable session todos'))).toBe(false);
  });

  test('shows applying and failed states on the row, with retry in the detail', async () => {
    const client = await setup({
      directory: null,
      catalog: builtinCatalog({ subagents: { enabled: false, activationState: 'failed' }, subsessions: { enabled: false, activationState: 'disabled' } }),
    });
    client.setResourceEnabled.mockResolvedValue(builtinCatalog({ subagents: { enabled: false, activationState: 'disabled' } }));
    const container = await render();
    await settle();

    const subagentsRow = container.querySelector('[data-settings-item="plugins.subagents"]');
    expect(subagentsRow?.textContent).toContain('Failed');
    expect(switchFor(container, 'Enable session management').getAttribute('aria-checked')).toBe('false');

    await openRow(container, 'Session management');
    for (const option of ['Ask me', 'Keep it here', 'Start a new session']) {
      expect(isDisabled(button(container, option))).toBe(true);
    }

    await goBack(container);
    await openRow(container, 'Subagents');
    expect(container.textContent).toContain('Failed');
    await act(async () => { button(container, 'Retry').click(); });
    await settle();
    expect(client.setResourceEnabled.mock.calls[0]?.[0]).toMatchObject({ id: SUBAGENTS_PLUGIN_ID, enabled: false, scope: 'user' });
  });

  test('keeps Code Mode honest through loading, a read failure and a save failure', async () => {
    const client = await setup({ directory: null, catalog: builtinCatalog() });
    const { usePiSettingsStore } = await import('@/stores/usePiSettingsStore');
    const initialPi = usePiSettingsStore.getState();
    const load = spyOn(usePiSettingsStore.getState(), 'load').mockResolvedValue(undefined);
    spies.push(load);
    const restoreUI = restoreStores;
    restoreStores = () => {
      restoreUI();
      usePiSettingsStore.setState(initialPi, true);
    };
    usePiSettingsStore.setState({ settings: null, status: 'loading', error: null, saving: false, load });
    const container = await render();
    await settle();

    expect(isDisabled(switchFor(container, 'Enable Code Mode'))).toBe(true);
    expect(isDisabled(switchFor(container, 'Enable session todos'))).toBe(false);

    await openRow(container, 'Code Mode');
    await act(async () => { usePiSettingsStore.setState({ settings: null, status: 'error', error: 'settings.json is not valid JSON' }); });
    expect(container.textContent).toContain('settings.json is not valid JSON');
    expect(isDisabled(switchFor(container, 'Enable Code Mode'))).toBe(true);
    await act(async () => { button(container, 'Retry').click(); });
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => { usePiSettingsStore.setState({ settings: piSettings({ codemodeEnabled: false }), status: 'ready', error: 'Could not save settings' }); });
    expect(container.textContent).toContain('Could not save settings');
    expect(container.textContent).not.toContain('Retry');
    expect(isDisabled(switchFor(container, 'Enable Code Mode'))).toBe(false);

    await goBack(container);
    await act(async () => { switchFor(container, 'Enable tool search').click(); });
    await settle();
    expect(client.setResourceEnabled).toHaveBeenCalledTimes(1);
  });

  test('lists each plugin row with its tool count and shows the full tool list in the detail', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();

    const subagentsRow = container.querySelector('[data-settings-item="plugins.subagents"]');
    expect(subagentsRow?.textContent).toContain('5 tools');
    expect(subagentsRow?.textContent).not.toContain('subagent_result');
    expect(container.querySelector('[data-settings-item="plugins.codemode"]')?.textContent).toContain('1 tools');

    await openRow(container, 'Subagents');
    expect(container.textContent).toContain('subagent_result');

    await goBack(container);
    await openRow(container, 'Session management');
    expect(container.textContent).toContain('session_search');
    expect(button(container, 'Ask me')).toBeDefined();
  });

  test('shows tool descriptions on request in the built-in plugin detail', async () => {
    await setup({
      directory: null,
      catalog: builtinCatalog({
        subagents: {
          toolDetails: [
            { name: 'Agent', description: 'Delegate a task to an isolated subagent.' },
            { name: 'subagent_result', description: 'Read the progress of a running subagent.' },
          ],
        },
      }),
    });
    const container = await render();
    await settle();

    await openRow(container, 'Subagents');
    expect(button(container, 'Show descriptions')).toBeDefined();
    expect(container.textContent).not.toContain('Delegate a task to an isolated subagent.');

    await act(async () => { button(container, 'Show descriptions').click(); });
    expect(container.textContent).toContain('Delegate a task to an isolated subagent.');
    expect(container.textContent).toContain('Read the progress of a running subagent.');

    await act(async () => { button(container, 'Hide descriptions').click(); });
    expect(container.textContent).not.toContain('Delegate a task to an isolated subagent.');
  });

  test('shows tool descriptions on request in an installed plugin detail', async () => {
    await setup({
      directory: null,
      catalog: catalogOf([userPackage], [
        extension({
          path: '/packages/alpha/dist/index.js',
          tools: ['read', 'write'],
          toolDetails: [{ name: 'write', description: 'Write a file to disk.' }],
        }),
      ]),
    });
    const container = await render();
    await settle();

    await openRow(container, 'npm:alpha');
    await act(async () => { button(container, 'Show descriptions').click(); });
    expect(container.textContent).toContain('Write a file to disk.');
  });

  test('opens agent roles from the subagents detail', async () => {
    await setup({ directory: '/repo/alpha', catalog: builtinCatalog() });
    const { useUIStore } = await import('@/stores/useUIStore');
    const container = await render();
    await settle();

    await openRow(container, 'Subagents');
    await act(async () => { button(container, 'Manage subagents').click(); });
    expect(useUIStore.getState().settingsJumpRequest).toEqual({ page: 'agents', itemId: null });
  });

  test('counts and filters global built-in and user sections only', async () => {
    await setup();
    const container = await render();
    await settle();

    expect(container.querySelector('[aria-label="Switch project"]')).toBeNull();
    expect(container.textContent).not.toContain('npm:beta');
    expect(button(container, 'All 11')).toBeDefined();
    expect(button(container, 'Built-in 10')).toBeDefined();
    expect(button(container, 'User 1')).toBeDefined();
    expect(Array.from(container.querySelectorAll('button')).some((entry) => entry.textContent?.startsWith('Project '))).toBe(false);

    await act(async () => { button(container, 'User 1').click(); });
    expect(container.textContent).toContain('npm:alpha');
    expect(container.textContent).not.toContain('Built-in plugins');

    await act(async () => { button(container, 'Built-in 10').click(); });
    expect(container.textContent).toContain('Subagents');
    expect(container.textContent).not.toContain('npm:alpha');

    await act(async () => { button(container, 'All 11').click(); });
    await search(container, 'alpha');
    expect(container.textContent).toContain('npm:alpha');
    expect(container.textContent).not.toContain('Subagents');

    await search(container, 'tool_search');
    expect(container.textContent).toContain('Tool search');
    expect(container.textContent).not.toContain('npm:alpha');
    expect(container.textContent).not.toContain('Subagents');
  });

  test('shows the empty states on All and User filters without quotes', async () => {
    await setup({ directory: null, catalog: catalogOf([]) });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('No plugins are installed yet.');
    await act(async () => { button(container, 'User 0').click(); });
    expect(container.textContent).toContain('No plugins are installed for the user.');
    expect(container.textContent).not.toContain('""');
    expect(container.textContent).not.toContain('Subagents');
  });

  test('shows the search empty state when the scope filter hides the only matching section', async () => {
    await setup();
    const container = await render();
    await settle();

    await act(async () => { button(container, 'User 1').click(); });
    await search(container, 'codemode');
    expect(container.textContent).toContain('No plugins match "codemode".');
    expect(container.querySelector('[aria-label="Enable Code Mode"]')).toBeNull();
    expect(container.querySelector('[data-settings-item="plugins.builtin"]')).toBeNull();

    await act(async () => { button(container, 'Built-in 10').click(); });
    await search(container, 'npm:alpha');
    expect(container.textContent).toContain('No plugins match "npm:alpha".');
    expect(container.querySelector('[aria-label="Enable npm:alpha"]')).toBeNull();
    expect(container.querySelector('[data-settings-item="plugins.builtin"]')).toBeNull();
  });

  test('shows one empty state when the search matches neither section', async () => {
    await setup();
    const container = await render();
    await settle();

    await search(container, 'zzz');
    expect(container.textContent?.match(/No plugins match "zzz"\./g)).toHaveLength(1);
    expect(container.textContent).not.toContain('Subagents');
    expect(container.textContent).not.toContain('npm:alpha');
  });

  test('links package extensions by source and scope and keeps read-only locals locked', async () => {
    await setup({
      catalog: catalogOf(
        [userPackage],
        [
          extension({ path: '/pkgs/alpha/index.js', scope: 'user', packageSource: 'npm:alpha', tools: ['pkg_tool'], commands: [] }),
          localPlugin({ path: '/home/me/.pi/agent/extensions/locked.ts', id: 'extension:/home/me/.pi/agent/extensions/locked.ts', readOnly: true, enabled: false }),
        ],
      ),
    });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('1 tools');
    expect(container.querySelector('[dir="ltr"]')).not.toBeNull();
    expect(container.textContent).not.toContain('/pkgs/alpha/index.js');
    expect(container.textContent).toContain('locked.ts');
    expect(container.textContent).toContain('Local');
    expect(isDisabled(switchFor(container, 'Enable extension:/home/me/.pi/agent/extensions/locked.ts'))).toBe(true);
  });

  test('toggles user local plugins on the global page and omits project locals', async () => {
    const client = await setup({
      directory: null,
      catalog: catalogOf([], [
        localPlugin(),
        localPlugin({ path: '/repo/alpha/.pi/extensions/team.ts', id: 'extension:/repo/alpha/.pi/extensions/team.ts', scope: 'project', tools: [] }),
      ]),
    });
    const container = await render();
    await settle();

    expect(container.textContent).not.toContain('team.ts');
    await act(async () => { switchFor(container, 'Enable extension:/home/me/.pi/agent/extensions/local.ts').click(); });
    await settle();

    expect(client.setResourceEnabled.mock.calls.map((call) => call[0])).toEqual([
      { id: 'extension:/home/me/.pi/agent/extensions/local.ts', scope: 'user', directory: null, enabled: false },
    ]);
  });

  test('renders independent subagents and subsessions cards without a project', async () => {
    const subagents = builtinPlugin('builtin:subagents');
    const subsessions = builtinPlugin('builtin:subsessions');
    await setup({ directory: null, catalog: catalogOf([], [subagents, subsessions]) });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('Subagents');
    expect(container.textContent).toContain('Session management');
    expect(container.querySelector('[aria-label="Enable subagents"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Enable session management"]')).not.toBeNull();
  });

  test('toggles the built-in subagents plugin without a project', async () => {
    const subagents = builtinPlugin('builtin:subagents');
    const subsessions = builtinPlugin('builtin:subsessions');
    const client = await setup({ directory: null, catalog: catalogOf([], [subagents, subsessions]) });
    client.setResourceEnabled.mockResolvedValue(catalogOf([], [{
      ...subagents,
      enabled: false,
      activationState: 'disabled',
    }, subsessions]));
    const container = await render();
    await settle();

    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Enable subagents"]');
    if (!toggle) throw new Error('Missing subagents switch');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await act(async () => { toggle.click(); });
    await settle();

    expect(client.setResourceEnabled.mock.calls[0]?.[0]).toEqual({
      id: 'builtin:subagents',
      scope: 'user',
      directory: null,
      enabled: false,
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  test('toggles the built-in subsessions plugin independently', async () => {
    const subagents = builtinPlugin('builtin:subagents');
    const subsessions = builtinPlugin('builtin:subsessions');
    const client = await setup({ directory: null, catalog: catalogOf([], [subagents, subsessions]) });
    client.setResourceEnabled.mockResolvedValue(catalogOf([], [subagents, {
      ...subsessions,
      enabled: false,
      activationState: 'disabled',
    }]));
    const container = await render();
    await settle();

    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Enable session management"]');
    if (!toggle) throw new Error('Missing subsessions switch');
    await act(async () => { toggle.click(); });
    await settle();

    expect(client.setResourceEnabled.mock.calls[0]?.[0]).toEqual({
      id: 'builtin:subsessions',
      scope: 'user',
      directory: null,
      enabled: false,
    });
  });

  test('shows a failed subagents state without hiding the switch', async () => {
    await setup({
      directory: null,
      catalog: catalogOf([], [extension({
        path: 'builtin:subagents',
        id: 'builtin:subagents',
        tools: ['Agent', 'get_subagent_result'],
        commands: [],
        enabled: true,
        activationState: 'failed',
      })]),
    });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('Failed');
    expect(container.querySelector('[aria-label="Enable subagents"]')).not.toBeNull();
  });

  test('refreshes applying state when the host publishes the final catalog state', async () => {
    const subagents = extension({ path: 'builtin:subagents', id: 'builtin:subagents', enabled: false, activationState: 'applying' });
    const client = await setup({ directory: null, catalog: catalogOf([], [subagents]) });
    let publish: Parameters<typeof client.piClient.subscribePushes>[0] | undefined;
    spies.push(spyOn(client.piClient, 'subscribePushes').mockImplementation((listener) => {
      publish = listener;
      return () => {};
    }));
    const container = await render();
    expect(container.textContent).toContain('Applying');
    client.listPackages.mockResolvedValue(catalogOf([], [{ ...subagents, activationState: 'disabled' }]));
    await act(async () => { publish?.({ channel: 'catalog.changed', data: { scope: 'global', directory: null } }); });
    expect(container.textContent).not.toContain('Applying');
    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Enable subagents"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(toggle?.matches('[disabled], [aria-disabled="true"], [data-disabled]')).toBe(false);
  });

  test('retries the saved target after a reload failure', async () => {
    const subagents = extension({ path: 'builtin:subagents', id: 'builtin:subagents', enabled: false, activationState: 'failed' });
    const client = await setup({ directory: null, catalog: catalogOf([], [subagents]) });
    client.setResourceEnabled.mockResolvedValue(catalogOf([], [{ ...subagents, activationState: 'disabled' }]));
    const container = await render();
    expect(container.textContent).toContain('Failed');
    await openRow(container, 'Subagents');
    await act(async () => { button(container, 'Retry').click(); });
    expect(client.setResourceEnabled.mock.calls[0]?.[0]).toMatchObject({ enabled: false, scope: 'user' });
    expect(container.textContent).not.toContain('Failed');
  });

  test('surfaces user install failures and extension errors at the top and ignores project failures', async () => {
    await setup({
      catalog: catalogOf(
        [userPackage],
        [
          extension({ path: '/packages/broken/dist/index.js', scope: 'user', tools: [], commands: [], error: 'cannot import' }),
          extension({ path: '/repo/alpha/broken/index.js', scope: 'project', tools: [], commands: [], error: 'project error' }),
        ],
        [
          { source: 'npm:broken', scope: 'user', message: 'network down' },
          { source: 'npm:proj-broken', scope: 'project', message: 'project failure' },
        ],
      ),
    });
    const container = await render();
    await settle();

    const attention = container.querySelector('[data-settings-item="plugins.packages"]');
    expect(container.textContent).toContain('Needs attention');
    expect(container.textContent).toContain('Installation failed for npm:broken');
    expect(container.textContent).toContain('network down');
    expect(container.textContent).toContain('Plugin failed to load');
    expect(container.textContent).toContain('cannot import');
    expect(container.textContent).not.toContain('npm:proj-broken');
    expect(container.textContent).not.toContain('project error');
    expect(attention).not.toBeNull();
  });

  test('lists enabled and disabled user packages together with their capability counts', async () => {
    await setup({
      catalog: catalogOf(
        [userPackage, disabledUserPackage],
        [
          extension({ path: '/packages/alpha/dist/index.js', scope: 'user', tools: ['read'], commands: ['build'] }),
          extension({ path: '/packages/gamma/dist/index.js', scope: 'user', tools: [], commands: [] }),
        ],
      ),
    });
    const container = await render();
    await settle();

    expect(container.textContent).not.toContain('Enabled');
    expect(container.textContent).not.toContain('Disabled');
    expect(container.textContent).toContain('1 tools · 1 commands');
    expect(container.textContent).not.toContain('/packages/alpha/dist/index.js');
    expect(switchFor(container, 'Enable npm:gamma').getAttribute('aria-checked')).toBe('false');
  });

  test('installs a user package directly without a scope selector', async () => {
    const client = await setup({ directory: null });
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Install plugin').click(); });
    expect(document.querySelector('#plugins-scope')).toBeNull();

    const source = document.querySelector<HTMLInputElement>('#plugins-source');
    if (!source) throw new Error('Missing package source');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(source, 'npm:gamma');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(document, 'Install').click(); });
    await settle();
    expect(client.installPackage.mock.calls[0]).toEqual(['user', null, 'npm:gamma']);
    expect(document.querySelector('#plugins-source')).toBeNull();
  });

  test('shows the host error inside the install dialog', async () => {
    const client = await setup({ directory: null });
    client.installPackage.mockRejectedValue(new Error('404 Not Found'));
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Install plugin').click(); });
    const source = document.querySelector<HTMLInputElement>('#plugins-source');
    if (!source) throw new Error('Missing package source');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(source, 'npm:missing');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(document, 'Install').click(); });
    await settle();

    const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).find((entry) => entry.textContent?.includes('Install plugin'));
    expect(dialog?.textContent).toContain('404 Not Found');
  });

  test('asks for confirmation before removing a configured user package', async () => {
    const client = await setup({ directory: null });
    const container = await render();
    await settle();

    await openRow(container, 'npm:alpha');
    await act(async () => { button(container, 'Remove').click(); });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Remove npm:alpha?');
    if (!dialog) throw new Error('Missing remove dialog');
    await act(async () => { button(dialog, 'Cancel').click(); });
    expect(client.removePackage).toHaveBeenCalledTimes(0);

    await act(async () => { button(container, 'Remove').click(); });
    const confirmDialog = document.querySelector('[role="dialog"]');
    const confirm = confirmDialog?.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button:last-child');
    if (!confirm) throw new Error('Missing confirm button');
    await act(async () => { confirm.click(); });
    await settle();
    expect(client.removePackage.mock.calls[0]).toEqual(['user', null, 'npm:alpha']);
    expect(container.textContent).toContain('Built-in plugins');
  });

  test('checks for updates on open, marks the row and updates from the detail', async () => {
    const client = await setup({
      directory: null,
      catalog: catalogOf([userPackage], [extension({ scope: 'user', packageSource: 'npm:alpha' })]),
    });
    client.checkPackageUpdates
      .mockResolvedValueOnce({
        updates: [{ source: 'npm:alpha', displayName: 'alpha', type: 'npm', scope: 'user' }],
        checkedAt: 1,
        fromCache: false,
        offline: false,
      })
      .mockResolvedValue({ updates: [], checkedAt: 2, fromCache: false, offline: false });
    const container = await render();
    await settle();

    expect(client.checkPackageUpdates).toHaveBeenCalledTimes(1);
    const row = container.querySelector('[data-plugin-key="user:npm:alpha"]');
    expect(row?.textContent).toContain('Update available');

    await openRow(container, 'npm:alpha');
    await act(async () => { button(container, 'Update').click(); });
    await settle();
    expect(client.updatePackage.mock.calls[0]).toEqual(['user', null, 'npm:alpha']);
    expect(client.checkPackageUpdates).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('Update available');
  });

  test('reports a failed update check instead of claiming everything is current', async () => {
    const client = await setup({ directory: null, catalog: catalogOf([userPackage], []) });
    client.checkPackageUpdates.mockResolvedValue({
      updates: [],
      checkedAt: 1,
      fromCache: false,
      offline: false,
      error: 'registry unreachable',
    });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('Update check failed: registry unreachable');
  });

  test('reports an offline update check for installed plugins', async () => {
    const client = await setup({ directory: null, catalog: catalogOf([userPackage], []) });
    client.checkPackageUpdates.mockResolvedValue({
      updates: [],
      checkedAt: 1,
      fromCache: false,
      offline: true,
    });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('Offline mode: updates cannot be checked.');
  });

  test('leaves the plugin detail when a search result targets the list', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const { resetCapabilityDetails } = await import('@/hooks/useCapabilityDetail');
    const container = await render();
    await settle();

    await openRow(container, 'Session management');
    expect(container.textContent).toContain('Ask me');

    await act(async () => { resetCapabilityDetails(); });
    await settle();
    expect(container.textContent).toContain('Built-in plugins');
    expect(container.querySelector('[data-settings-item="plugins.codemode"]')).not.toBeNull();
  });

  test('finds the session-management row by its new-task keywords', async () => {
    await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();

    await search(container, 'unrelated task');
    expect(container.textContent).toContain('Session management');
    expect(container.textContent).not.toContain('Subagents');
  });

  test('toggling a row switch stays on the list', async () => {
    const client = await setup({ directory: null, catalog: builtinCatalog() });
    const container = await render();
    await settle();

    await act(async () => { switchFor(container, 'Enable session management').click(); });
    await settle();

    expect(client.setResourceEnabled).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Built-in plugins');
    expect(container.querySelector('[data-settings-item="plugins.subagents"]')).not.toBeNull();
  });

  test('clears previous host catalog and ignores stale responses after switching runtime endpoint', async () => {
    const { switchRuntimeEndpoint } = await import('@/lib/runtime-switch');
    const client = await setup({ directory: null });
    let resolveHostA: (value: PackagesCatalogResult) => void = () => {};
    let callCount = 0;
    client.listPackages.mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<PackagesCatalogResult>((resolve) => { resolveHostA = resolve; });
      }
      return Promise.resolve(catalogOf([packageEntry({ source: 'npm:host-b-only', scope: 'user' })]));
    });

    const container = await render();
    await act(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:4199', runtimeKey: 'host-b' });
    });
    await settle();
    expect(container.textContent).toContain('npm:host-b-only');

    await act(async () => {
      resolveHostA(catalogOf([packageEntry({ source: 'npm:host-a-stale', scope: 'user' })]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('npm:host-b-only');
    expect(container.textContent).not.toContain('npm:host-a-stale');
  });

  describe('PluginsWorkbench (project scope)', () => {
    test('renders only project-scoped packages, local extensions, and failures without scope filter chips', async () => {
      await setup({
        catalog: catalogOf(
          [userPackage, projectPackage],
          [
            extension({ path: '/home/me/.pi/agent/extensions/local.ts', id: 'extension:/home/me/.pi/agent/extensions/local.ts', scope: 'user' }),
            extension({ path: '/repo/alpha/.pi/extensions/team.ts', id: 'extension:/repo/alpha/.pi/extensions/team.ts', scope: 'project', tools: ['team_tool'], commands: [] }),
          ],
          [
            { source: 'npm:user-fail', scope: 'user', message: 'user fail' },
            { source: 'npm:proj-fail', scope: 'project', message: 'proj fail' },
          ],
        ),
      });

      const container = await renderProjectWorkbench('/repo/alpha');
      await settle();

      expect(container.textContent).toContain('npm:beta');
      expect(container.textContent).toContain('team.ts');
      expect(container.textContent).toContain('npm:proj-fail');
      expect(container.textContent).not.toContain('npm:alpha');
      expect(container.textContent).not.toContain('local.ts');
      expect(container.textContent).not.toContain('npm:user-fail');
      expect(container.textContent).not.toContain('Built-in plugins');
      expect(container.querySelector('[aria-label="Filter by scope"]')).toBeNull();
    });

    test('shows project trust notice when untrusted and links to project trust settings', async () => {
      await setup({
        summary: trust({ piResourceTrust: 'untrusted', pendingPiResources: ['extensions/team.ts'] }),
      });
      const { useUIStore } = await import('@/stores/useUIStore');
      const container = await renderProjectWorkbench('/repo/alpha');
      await settle();

      expect(container.textContent).toContain('Plugins are waiting for trust');
      await act(async () => { button(container, 'Manage project trust').click(); });
      expect(useUIStore.getState().settingsJumpRequest).toEqual({ page: 'projects', itemId: 'projects.trust.pi-resources' });
    });

    test('installs directly to project scope without a scope selector', async () => {
      const client = await setup();
      const container = await renderProjectWorkbench('/repo/alpha');
      await settle();

      await act(async () => { button(container, 'Install plugin').click(); });
      expect(document.querySelector('#plugins-scope')).toBeNull();
      const source = document.querySelector<HTMLInputElement>('#plugins-source');
      if (!source) throw new Error('Missing package source');
      const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
      if (!setValue) throw new Error('Missing input value setter');
      await act(async () => {
        setValue.call(source, 'npm:gamma');
        source.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { button(document, 'Install').click(); });
      await settle();
      expect(client.installPackage.mock.calls[0]).toEqual(['project', '/repo/alpha', 'npm:gamma']);
    });

    test('re-fetches directory catalog on package toggle and toggles project local extensions', async () => {
      const client = await setup({
        catalog: catalogOf(
          [userPackage, projectPackage],
          [
            extension({ path: '/repo/alpha/.pi/extensions/team.ts', id: 'extension:/repo/alpha/.pi/extensions/team.ts', scope: 'project', enabled: true }),
          ],
        ),
      });
      client.setPackageEnabled.mockResolvedValue(catalogOf([userPackage], []));

      const container = await renderProjectWorkbench('/repo/alpha');
      await settle();

      await act(async () => { switchFor(container, 'Enable npm:beta').click(); });
      await settle();
      expect(client.setPackageEnabled).toHaveBeenCalledTimes(1);
      expect(client.listPackages.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(container.textContent).toContain('npm:beta');

      await act(async () => { switchFor(container, 'Enable extension:/repo/alpha/.pi/extensions/team.ts').click(); });
      await settle();
      expect(client.setResourceEnabled.mock.calls[0]?.[0]).toEqual({
        id: 'extension:/repo/alpha/.pi/extensions/team.ts',
        scope: 'project',
        directory: '/repo/alpha',
        enabled: false,
      });
    });

    test('ignores stale catalog responses after switching directories', async () => {
      const client = await setup();
      let resolveAlpha: (value: PackagesCatalogResult) => void = () => {};
      const alpha = new Promise<PackagesCatalogResult>((resolve) => { resolveAlpha = resolve; });
      client.listPackages.mockImplementation((directory?: string | null) => (
        directory === '/repo/alpha'
          ? alpha
          : Promise.resolve(catalogOf([packageEntry({ source: 'npm:beta-only', scope: 'project' })]))
      ));

      const container = await renderProjectWorkbench('/repo/alpha');
      await rerenderProjectWorkbench('/repo/beta');
      await settle();
      expect(container.textContent).toContain('npm:beta-only');

      await act(async () => {
        resolveAlpha(catalogOf([packageEntry({ source: 'npm:alpha-stale', scope: 'project' })]));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.textContent).not.toContain('npm:alpha-stale');
    });
  });
});
