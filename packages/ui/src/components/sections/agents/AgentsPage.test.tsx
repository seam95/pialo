import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { AgentDefinition, AgentDefinitionsSnapshot, WireModel } from '@pialo/contracts';
import type { RuntimeAPIs } from '@/lib/api/types';

const role = (overrides: Partial<AgentDefinition>): AgentDefinition => ({
  source: 'builtin:worker',
  scope: 'builtin',
  file: null,
  path: null,
  name: 'worker',
  description: 'Worker that completes an implementation task and verifies it.',
  prompt: 'You are a worker.',
  version: null,
  effective: true,
  ...overrides,
});

const builtinScout = role({
  source: 'builtin:scout',
  name: 'scout',
  description: 'Read-only scout that gathers facts.',
  prompt: 'You are a read-only scout.',
});
const overriddenWorker = role({ effective: false });
const userWorker = role({
  source: 'user:agents/worker.md',
  scope: 'user',
  file: 'agents/worker.md',
  path: '/home/pialo/.pi/agent/agents/worker.md',
  description: 'Fixes the fixture',
  prompt: 'FIXER PROMPT',
  model: 'fixture/child',
  thinking: 'medium',
  tools: ['read', 'edit'],
  maxTurns: 12,
  version: 'v1',
});
const projectAuditor = role({
  source: 'project:.agents/agents/auditor.md',
  scope: 'project',
  file: '.agents/agents/auditor.md',
  path: '/repo/alpha/.agents/agents/auditor.md',
  name: 'auditor',
  description: 'Audits the fixture',
  prompt: 'AUDIT PROMPT',
  version: 'p1',
});

const snapshotOf = (overrides: Partial<AgentDefinitionsSnapshot> = {}): AgentDefinitionsSnapshot => ({
  directory: '/repo/alpha',
  projectTrusted: true,
  definitions: [builtinScout, overriddenWorker, userWorker, projectAuditor],
  diagnostics: [
    { source: 'user:agents/broken.md', file: 'agents/broken.md', name: 'broken', reason: 'the file has no prompt' },
  ],
  ...overrides,
});

const models: WireModel[] = [
  { id: 'child', provider: 'fixture', name: 'Child Fixture', contextWindow: 1000, reasoning: true, thinkingLevels: ['medium'] },
  { id: 'parent', provider: 'fixture', name: 'Parent Fixture', contextWindow: 1000, reasoning: true, thinkingLevels: ['medium'] },
  { id: 'plain', provider: 'longcat', name: 'Plain Fixture', contextWindow: 1000, reasoning: false, thinkingLevels: ['off'] },
];

describe('AgentsPage', () => {
  let dom: Window;
  let root: Root | undefined;
  let runtimeApis: RuntimeAPIs | null = null;
  const revealPaths: string[] = [];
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
      HTMLTextAreaElement: dom.HTMLTextAreaElement,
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
    runtimeApis = null;
    revealPaths.length = 0;
    for (const spy of spies.splice(0)) spy.mockRestore();
    restoreStores();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const setup = async (options: { directory?: string | null; snapshot?: AgentDefinitionsSnapshot } = {}) => {
    const directory = options.directory === undefined ? '/repo/alpha' : options.directory;
    const snapshot = options.snapshot ?? snapshotOf();
    const { useProjectsStore } = await import('@/stores/useProjectsStore');
    const { useUIStore } = await import('@/stores/useUIStore');
    const hostApi = await import('@/lib/pi/host-api');
    const { createWebAPIs } = await import('../../../../../web/src/api/index');
    const webApis = createWebAPIs();
    runtimeApis = {
      ...webApis,
      runtime: { platform: 'desktop', isDesktop: true, label: 'desktop' },
      files: {
        ...webApis.files,
        revealPath: async (path: string) => {
          revealPaths.push(path);
          return { success: true };
        },
      },
    };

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
    useUIStore.setState({ settingsProjectPath: directory, settingsProjectsSelectedId: 'alpha' });

    const listAgentDefinitions = spyOn(hostApi, 'listAgentDefinitions').mockResolvedValue(snapshot);
    const saveAgentDefinition = spyOn(hostApi, 'saveAgentDefinition').mockResolvedValue({
      ok: true,
      definition: userWorker,
      snapshot,
    });
    const removeAgentDefinition = spyOn(hostApi, 'removeAgentDefinition').mockResolvedValue({
      ok: true,
      snapshot: snapshotOf({ definitions: [builtinScout, role({}), projectAuditor] }),
    });
    const modelList = spyOn(hostApi, 'modelList').mockResolvedValue(models);
    spies.push(
      spyOn(hostApi, 'modelContextSettings').mockResolvedValue({ models: [], fallbacks: [] }),
      listAgentDefinitions,
      saveAgentDefinition,
      removeAgentDefinition,
      modelList,
    );
    return { useUIStore, useProjectsStore, listAgentDefinitions, saveAgentDefinition, removeAgentDefinition, modelList };
  };

  const render = async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { AgentsPage } = await import('./AgentsPage');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <RuntimeAPIContext.Provider value={runtimeApis}>
              <AgentsPage />
            </RuntimeAPIContext.Provider>
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    return container;
  };

  const settle = async () => {
    for (let round = 0; round < 6; round += 1) {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    }
  };

  const button = (scope: ParentNode, text: string): HTMLButtonElement => {
    const found = Array.from(scope.querySelectorAll('button')).find((entry) => entry.textContent?.trim() === text);
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };

  const rowFor = (scope: ParentNode, name: string): HTMLElement => {
    const found = Array.from(scope.querySelectorAll<HTMLElement>('.tr-tile')).find((tile) => (
      Array.from(tile.querySelectorAll('span')).some((span) => span.textContent?.trim() === name)
    ));
    if (!found) throw new Error(`Missing role row: ${name}`);
    return found;
  };

  const openRole = async (scope: ParentNode, name: string): Promise<void> => {
    await act(async () => { rowFor(scope, name).click(); });
    await settle();
  };

  const dialog = (): HTMLElement => {
    const found = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!found) throw new Error('Missing dialog');
    return found;
  };

  const typeInto = async (scope: ParentNode, label: string, value: string): Promise<void> => {
    const field = scope.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
    if (!field) throw new Error(`Missing field: ${label}`);
    const prototype = field instanceof dom.HTMLTextAreaElement ? dom.HTMLTextAreaElement.prototype : dom.HTMLInputElement.prototype;
    const setValue = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (!setValue) throw new Error(`Missing value setter for ${label}`);
    await act(async () => {
      setValue.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const checkbox = (scope: ParentNode, label: string): HTMLButtonElement => {
    const found = scope.querySelector<HTMLInputElement | HTMLButtonElement>(`[aria-label="${label}"]`);
    if (!found) throw new Error(`Missing checkbox: ${label}`);
    return (found.closest('[role="button"]') as HTMLButtonElement | null) ?? (found as HTMLButtonElement);
  };
  const checkedCheckbox = (scope: ParentNode, label: string): boolean => {
    const found = scope.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
    if (!found) throw new Error(`Missing checkbox: ${label}`);
    return found.getAttribute('aria-checked') === 'true' || (found as HTMLInputElement).checked === true;
  };
  const lastDialog = (): HTMLElement => {
    const all = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    const found = all[all.length - 1];
    if (!found) throw new Error('Missing dialog');
    return found;
  };

  test('lists roles by source, folds an override into its built-in card and shows configuration problems', async () => {
    await setup();
    const container = await render();
    await settle();

    expect(container.textContent).toContain('Built-in subagents');
    expect(container.textContent).not.toContain('User subagents');
    expect(container.textContent).toContain('Overridden by a user subagent');
    expect(container.textContent).not.toContain('auditor');
    expect(container.textContent).toContain('agents/broken.md');
    expect(container.textContent).toContain('the file has no prompt');
    expect(container.querySelector('[data-settings-item="agents.list"]')).not.toBeNull();
    expect(container.querySelector('[data-settings-item="agents.create"]')).not.toBeNull();
    const workerTiles = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile')).filter((tile) => tile.textContent?.includes('worker'));
    expect(workerTiles).toHaveLength(1);
    expect(workerTiles[0]?.textContent).toContain('Fixes the fixture');
    expect(workerTiles[0]?.textContent).toContain('2 tools');
    expect(workerTiles[0]?.querySelector('use[href="#tr-arrow-right-s"]')).not.toBeNull();
  });

  test('reveals the file of a role in its folder from the detail and offers no reveal for a built-in role', async () => {
    await setup();
    const container = await render();
    await settle();

    await openRole(container, 'scout');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector('[aria-label="Show scout in its folder"]')).toBeNull();
    await act(async () => { button(container, 'Subagents').click(); });
    await settle();

    await openRole(container, 'worker');
    expect(container.textContent).toContain('agents/worker.md');
    const reveal = container.querySelector<HTMLButtonElement>('[aria-label="Show worker in its folder"]');
    if (!reveal) throw new Error('Missing reveal button for worker');
    await act(async () => { reveal.click(); });
    await settle();

    expect(revealPaths).toEqual(['/home/pialo/.pi/agent/agents/worker.md']);
  });

  test('role edits are effective in the next turn and preserve external edits on conflict', async () => {
    const client = await setup();
    const reviewed: AgentDefinition = { ...userWorker, description: 'Reviews the fixture', prompt: 'REVIEW PROMPT', version: 'v2' };
    client.saveAgentDefinition.mockResolvedValue({
      ok: true,
      definition: reviewed,
      snapshot: snapshotOf({ definitions: [builtinScout, overriddenWorker, reviewed, projectAuditor] }),
    });
    const container = await render();
    await settle();

    await openRole(container, 'worker');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await typeInto(container, 'Description', 'Reviews the fixture');
    await typeInto(container, 'Prompt', 'REVIEW PROMPT');
    await act(async () => { button(container, 'Save').click(); });
    await settle();

    expect(client.saveAgentDefinition.mock.calls[0]?.[1]).toEqual({
      scope: 'user',
      sourceName: 'worker',
      expectedVersion: 'v1',
      definition: {
        name: 'worker',
        description: 'Reviews the fixture',
        prompt: 'REVIEW PROMPT',
        model: 'fixture/child',
        thinking: 'medium',
        tools: ['read', 'edit'],
        maxTurns: 12,
      },
    });
    expect(container.textContent).toContain('Built-in subagents');
    expect(container.textContent).toContain('Reviews the fixture');

    const external: AgentDefinition = { ...userWorker, description: 'Edited elsewhere', prompt: 'EXTERNAL PROMPT', version: 'v9' };
    client.listAgentDefinitions.mockResolvedValue(snapshotOf({ definitions: [builtinScout, overriddenWorker, external, projectAuditor] }));
    client.saveAgentDefinition.mockResolvedValue({
      ok: false,
      reason: 'conflict',
      message: 'The subagent "worker" changed on disk since it was read',
    });
    await openRole(container, 'worker');
    await typeInto(container, 'Prompt', 'MY PROMPT');
    await act(async () => { button(container, 'Save').click(); });
    await settle();

    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Prompt"]')?.value).toBe('MY PROMPT');
    expect(container.textContent).toContain('changed on disk');
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Saved version"]')?.value).toBe('EXTERNAL PROMPT');
    expect(container.textContent).toContain('Edited elsewhere');
    expect(client.saveAgentDefinition).toHaveBeenCalledTimes(2);
  });

  test('creates a user role in-page with a tool selection and no scope switch', async () => {
    const client = await setup({
      directory: null,
      snapshot: { directory: null, projectTrusted: false, definitions: [builtinScout, role({})], diagnostics: [] },
    });
    const container = await render();
    await settle();
    expect(container.textContent).not.toContain('Project subagents');
    expect(container.textContent).not.toContain('Project 0');

    await act(async () => { button(container, 'New subagent').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(Array.from(container.querySelectorAll('button')).some((entry) => entry.textContent === 'Project')).toBe(false);
    await typeInto(container, 'Name', 'librarian');
    await typeInto(container, 'Prompt', 'LIBRARIAN PROMPT');
    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1]).toEqual({
      scope: 'user',
      definition: { name: 'librarian', description: '', prompt: 'LIBRARIAN PROMPT' },
    });
    expect(container.textContent).toContain('Built-in subagents');

    await act(async () => { button(container, 'New subagent').click(); });
    await settle();
    await typeInto(container, 'Name', 'writer');
    await typeInto(container, 'Prompt', 'WRITER PROMPT');
    await act(async () => { checkbox(container, 'Inherit the tools of the parent chat').click(); });
    await act(async () => { checkbox(container, 'bash').click(); });
    await act(async () => { checkbox(container, 'edit').click(); });
    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[1]?.[1]).toEqual({
      scope: 'user',
      definition: { name: 'writer', description: '', prompt: 'WRITER PROMPT', tools: ['bash', 'edit'] },
    });
  });

  test('lists only the project roles in the project settings and creates one there', async () => {
    const client = await setup();
    const { AgentsWorkbench } = await import('@/components/sections/agents/AgentsPage');
    const container = document.createElement('div');
    document.body.append(container);
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <RuntimeAPIContext.Provider value={runtimeApis}>
              <AgentsWorkbench directory="/repo/alpha" scope="project" />
            </RuntimeAPIContext.Provider>
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    await settle();

    expect(container.textContent).not.toContain('User 0');
    expect(container.textContent).not.toContain('Fixes the fixture');
    expect(container.textContent).toContain('auditor');
    expect(container.textContent).toContain('Audits the fixture');
    expect(container.querySelector('[data-settings-item="projects.capability.agents"]')).not.toBeNull();
    expect(container.querySelector('[data-settings-item="agents.create"]')).toBeNull();
    expect(container.querySelector('[data-settings-item="agents.list"]')).toBeNull();

    await act(async () => { button(container, 'New subagent').click(); });
    await settle();
    await typeInto(container, 'Name', 'librarian');
    await typeInto(container, 'Prompt', 'LIBRARIAN PROMPT');
    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1]).toEqual({
      scope: 'project',
      directory: '/repo/alpha',
      definition: { name: 'librarian', description: '', prompt: 'LIBRARIAN PROMPT' },
    });
  });

  test('overrides a built-in role by saving a role of the same name, then restores it', async () => {
    const client = await setup();
    const container = await render();
    await settle();

    await openRole(container, 'scout');
    expect(container.textContent).toContain('Overrides built-in');
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Prompt"]')?.value).toBe('You are a read-only scout.');
    expect(Array.from(container.querySelectorAll('button')).some((entry) => entry.textContent === 'Restore')).toBe(false);
    await act(async () => { button(container, 'Save').click(); });
    await settle();

    expect(client.saveAgentDefinition.mock.calls[0]?.[1]).toEqual({
      scope: 'user',
      definition: { name: 'scout', description: 'Read-only scout that gathers facts.', prompt: 'You are a read-only scout.' },
    });

    client.listAgentDefinitions.mockResolvedValue(snapshotOf({
      definitions: [builtinScout, { ...userWorker, name: 'scout', source: 'user:agents/scout.md', file: 'agents/scout.md', version: 's1' }, overriddenWorker, projectAuditor],
    }));
    await act(async () => {
      const refreshButton = container.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]');
      if (!refreshButton) throw new Error('Missing Refresh button');
      refreshButton.click();
    });
    await settle();
    await openRole(container, 'scout');
    await act(async () => { button(container, 'Restore').click(); });
    await settle();
    expect(lastDialog().textContent).toContain('Restore scout?');
    await act(async () => { button(lastDialog(), 'Restore').click(); });
    await settle();
    expect(client.removeAgentDefinition.mock.calls[0]?.[1]).toEqual({ scope: 'user', sourceName: 'scout', expectedVersion: 's1' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Built-in subagents');
  });

  test('deletes a self-made role after a confirmation and keeps the detail open on failure', async () => {
    const helper = role({
      source: 'user:agents/helper.md',
      scope: 'user',
      file: 'agents/helper.md',
      name: 'helper',
      description: 'Helps the fixture',
      prompt: 'HELPER PROMPT',
      version: 'h1',
    });
    const client = await setup({ snapshot: snapshotOf({ definitions: [builtinScout, overriddenWorker, userWorker, helper, projectAuditor] }) });
    const container = await render();
    await settle();

    await openRole(container, 'helper');
    expect(container.textContent).not.toContain('Overrides built-in');
    await act(async () => { button(container, 'Delete').click(); });
    await settle();
    expect(lastDialog().textContent).toContain('Delete helper?');
    client.removeAgentDefinition.mockResolvedValue({ ok: false, reason: 'conflict', message: 'The subagent "helper" changed on disk since it was read' });
    await act(async () => { button(lastDialog(), 'Delete').click(); });
    await settle();
    expect(client.removeAgentDefinition.mock.calls[0]?.[1]).toEqual({ scope: 'user', sourceName: 'helper', expectedVersion: 'h1' });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('changed on disk');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector('[aria-label="Prompt"]')).not.toBeNull();
  });

  test('asks before discarding unsaved edits on back and exits on detail reset', async () => {
    await setup();
    const { resetCapabilityDetails } = await import('@/hooks/useCapabilityDetail');
    const container = await render();
    await settle();

    await openRole(container, 'worker');
    await typeInto(container, 'Description', 'Unsaved draft');
    await act(async () => { button(container, 'Subagents').click(); });
    await settle();

    expect(dialog().textContent).toContain('Discard unsaved changes?');
    await act(async () => { button(dialog(), 'Cancel').click(); });
    await settle();
    expect(container.querySelector<HTMLInputElement>('[aria-label="Description"]')?.value).toBe('Unsaved draft');

    await act(async () => { button(container, 'Subagents').click(); });
    await settle();
    await act(async () => { button(dialog(), 'Discard').click(); });
    await settle();
    expect(container.textContent).toContain('Built-in subagents');

    await openRole(container, 'scout');
    await act(async () => { resetCapabilityDetails(); });
    await settle();
    expect(container.textContent).toContain('Built-in subagents');
  });

  test('replaces the long header text with one info hint and an override badge', async () => {
    await setup();
    const container = await render();
    await settle();

    await openRole(container, 'scout');

    expect(container.textContent).toContain('Overrides built-in');
    const hintButton = container.querySelector<HTMLButtonElement>('button[aria-label="More information"]');
    if (!hintButton) throw new Error('Missing header info hint');

    await act(async () => { hintButton.click(); });
    await settle();
    const hint = document.querySelector('[data-slot="tooltip-content"]');
    expect(hint?.textContent).toContain('Saving writes a subagent file of the same name');
    expect(hint?.textContent).toContain('restoring deletes it');
  });

  test('keeps the override badge off a role that stands on its own', async () => {
    const helper = role({
      source: 'user:agents/helper.md',
      scope: 'user',
      file: 'agents/helper.md',
      name: 'helper',
      prompt: 'HELPER PROMPT',
      version: 'h1',
    });
    await setup({ snapshot: snapshotOf({ definitions: [builtinScout, overriddenWorker, helper, projectAuditor] }) });
    const container = await render();
    await settle();
    await openRole(container, 'helper');

    expect(container.textContent).not.toContain('Overrides built-in');
    expect(container.querySelector('button[aria-label="More information"]')).not.toBeNull();
  });

  test('edits the thinking level next to the model and keeps it in the save request', async () => {
    const client = await setup();
    const container = await render();
    await settle();
    await openRole(container, 'worker');

    const model = container.querySelector('button[aria-label="Model"]');
    expect(model?.textContent).toContain('fixture/child');
    expect(model?.textContent).toContain('Medium');

    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition.thinking).toBe('medium');
  });

  test('offers every thinking level while the model is inherited and writes none', async () => {
    const client = await setup();
    const inherited = role({
      source: 'user:agents/helper.md',
      scope: 'user',
      file: 'agents/helper.md',
      name: 'helper',
      prompt: 'HELPER PROMPT',
      version: 'h1',
    });
    client.listAgentDefinitions.mockResolvedValue(snapshotOf({ definitions: [builtinScout, overriddenWorker, inherited, projectAuditor] }));
    const container = await render();
    await settle();
    await openRole(container, 'helper');

    const model = container.querySelector('button[aria-label="Model"]');
    expect(model?.textContent).toContain('Inherit from the parent chat');

    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition).not.toHaveProperty('thinking');
  });

  test('keeps a level the model does not list instead of clearing it silently', async () => {
    const client = await setup();
    const plainRole = role({
      source: 'user:agents/plain.md',
      scope: 'user',
      file: 'agents/plain.md',
      name: 'plain',
      prompt: 'PLAIN PROMPT',
      model: 'longcat/plain',
      thinking: 'low',
      version: 'p1',
    });
    client.listAgentDefinitions.mockResolvedValue(snapshotOf({ definitions: [builtinScout, overriddenWorker, plainRole, projectAuditor] }));
    const container = await render();
    await settle();
    await openRole(container, 'plain');

    expect(container.textContent).toContain('Low is not listed for this model');
    expect(container.querySelector('button[aria-label="Model"]')?.textContent).toContain('Low');

    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition.thinking).toBe('low');
  });

  test('reports no missing level for a model without reasoning that runs off', async () => {
    const client = await setup();
    const plainRole = role({
      source: 'user:agents/plain.md',
      scope: 'user',
      file: 'agents/plain.md',
      name: 'plain',
      prompt: 'PLAIN PROMPT',
      model: 'longcat/plain',
      thinking: 'off',
      version: 'p1',
    });
    client.listAgentDefinitions.mockResolvedValue(snapshotOf({ definitions: [builtinScout, overriddenWorker, plainRole, projectAuditor] }));
    const container = await render();
    await settle();
    await openRole(container, 'plain');

    expect(container.textContent).not.toContain('is not listed for this model');
    expect(container.querySelector('button[aria-label="Model"]')?.textContent).toContain('Off');

    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition.thinking).toBe('off');
  });

  test('keeps a role the host marks read-only to its read-only tools', async () => {
    const client = await setup({ snapshot: snapshotOf({ definitions: [builtinScout, role({ name: 'Explore', source: 'user:agents/Explore.md', file: 'agents/Explore.md', tools: ['read', 'bash', 'edit', 'mcp__github__search'], readOnly: true, version: 'e1' })] }) });
    const container = await render();
    await settle();
    await openRole(container, 'Explore');
    expect(container.querySelector('[aria-label="bash"]')).not.toBeNull();
    expect(checkedCheckbox(container, 'bash')).toBe(true);
    expect(checkedCheckbox(container, 'read')).toBe(true);
    expect(container.querySelector('[aria-label="edit"]')).toBeNull();
    expect(container.querySelector('[aria-label="write"]')).toBeNull();
    expect(container.textContent).toContain('Explore is a read-only subagent');
    expect(container.textContent).toContain('bash limited to read-only commands');
    expect(container.textContent).toContain('mcp__github__search');
    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition.tools).toEqual(['read', 'bash', 'mcp__github__search']);
  });

  test('offers every tool when the host does not mark the role read-only', async () => {
    await setup({ snapshot: snapshotOf({ definitions: [builtinScout, role({ name: 'Explore', source: 'user:agents/Explore.md', file: 'agents/Explore.md', version: 'e1' })] }) });
    const container = await render();
    await settle();
    await openRole(container, 'Explore');
    expect(container.querySelector('[aria-label="bash"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="edit"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="write"]')).not.toBeNull();
    expect(container.textContent).not.toContain('is a read-only subagent');
  });

  test('a new role whose name is already on disk explains the existing file', async () => {
    const client = await setup();
    client.saveAgentDefinition.mockResolvedValue({
      ok: false,
      reason: 'conflict',
      message: 'A subagent file already exists: user:agents/worker.md',
    });
    const container = await render();
    await settle();

    await act(async () => { button(container, 'New subagent').click(); });
    await settle();
    await typeInto(container, 'Name', 'worker');
    await typeInto(container, 'Prompt', 'MY WORKER PROMPT');
    await act(async () => { button(container, 'Save').click(); });
    await settle();

    expect(container.textContent).toContain('A subagent named worker already exists in this scope');
    expect(container.textContent).toContain('A subagent file already exists: user:agents/worker.md');
    expect(container.textContent).not.toContain('was changed on disk');
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Saved version"]')?.value).toBe('FIXER PROMPT');
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Prompt"]')?.value).toBe('MY WORKER PROMPT');
    expect(button(container, 'Save').disabled).toBe(true);

    client.saveAgentDefinition.mockResolvedValue({
      ok: true,
      definition: { ...userWorker, name: 'worker-two', source: 'user:agents/worker-two.md', file: 'agents/worker-two.md' },
      snapshot: snapshotOf(),
    });
    await typeInto(container, 'Name', 'worker-two');
    expect(button(container, 'Save').disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(container.textContent).toContain('Built-in subagents');
  });

  test('renaming an existing role onto a taken name shows nameTaken with the colliding role and unlocks on rename', async () => {
    const secondUserRole = role({
      source: 'user:agents/helper.md',
      scope: 'user',
      file: 'agents/helper.md',
      name: 'helper',
      description: 'Helps the fixture',
      prompt: 'HELPER PROMPT',
      version: 'h1',
    });
    const initialSnapshot = snapshotOf({
      definitions: [builtinScout, overriddenWorker, userWorker, secondUserRole, projectAuditor],
    });
    const client = await setup({ snapshot: initialSnapshot });
    client.listAgentDefinitions.mockResolvedValue(initialSnapshot);
    client.saveAgentDefinition.mockResolvedValue({
      ok: false,
      reason: 'conflict',
      message: 'A subagent file already exists: user:agents/worker.md',
    });
    const container = await render();
    await settle();

    await openRole(container, 'helper');
    await typeInto(container, 'Name', 'worker');
    await act(async () => { button(container, 'Save').click(); });
    await settle();

    expect(container.textContent).toContain('A subagent named worker already exists in this scope');
    expect(container.textContent).not.toContain('was changed on disk');
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Saved version"]')?.value).toBe('FIXER PROMPT');
    expect(button(container, 'Save').disabled).toBe(true);

    client.saveAgentDefinition.mockResolvedValue({
      ok: true,
      definition: { ...secondUserRole, name: 'helper-v2', source: 'user:agents/helper-v2.md', file: 'agents/helper-v2.md' },
      snapshot: initialSnapshot,
    });
    await typeInto(container, 'Name', 'helper-v2');
    expect(button(container, 'Save').disabled).toBe(false);
    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(container.textContent).toContain('Built-in subagents');
  });

  test('keeps the previous roles and shows the error when the list cannot be read', async () => {
    const client = await setup();
    const container = await render();
    await settle();
    expect(container.textContent).toContain('Fixes the fixture');

    client.listAgentDefinitions.mockRejectedValue(new Error('host unreachable'));
    await act(async () => {
      const refreshButton = container.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]');
      if (!refreshButton) throw new Error('Missing Refresh button');
      refreshButton.click();
    });
    await settle();

    expect(container.textContent).toContain('Fixes the fixture');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('host unreachable');
  });

  test('does not warn about a missing model while the catalog is still loading', async () => {
    const client = await setup();
    client.modelList.mockImplementation(() => new Promise(() => {}));
    const container = await render();
    await settle();

    await openRole(container, 'worker');

    expect(container.textContent).not.toContain('is not in the model catalog');
    expect(container.querySelector('button[aria-label="Model"]')?.textContent).toContain('fixture/child');
  });

  test('keeps the global list project-free and reloads it on refresh', async () => {
    const client = await setup();
    const container = await render();
    await settle();
    expect(container.textContent).toContain('Built-in subagents');

    client.listAgentDefinitions.mockResolvedValue({ directory: null, projectTrusted: false, definitions: [role({ description: 'Changed elsewhere' })], diagnostics: [] });
    await act(async () => {
      client.useProjectsStore.setState({ projects: [], activeProjectId: null });
      client.useUIStore.getState().setSettingsProjectPath(null);
    });
    await settle();
    await act(async () => {
      const refreshButton = container.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]');
      if (!refreshButton) throw new Error('Missing Refresh button');
      refreshButton.click();
    });
    await settle();

    expect(container.textContent).toContain('Changed elsewhere');
    expect(container.textContent).not.toContain('No subagents are available');
    expect(container.textContent).not.toContain('Project subagents');
  });

  test('reloads the roles when the host publishes a catalog change for this scope', async () => {
    const client = await setup();
    const { piClient } = await import('@/lib/pi/client');
    let publish: Parameters<typeof piClient.subscribePushes>[0] | undefined;
    spies.push(spyOn(piClient, 'subscribePushes').mockImplementation((listener) => {
      publish = listener;
      return () => {};
    }));
    const container = await render();
    await settle();
    const callsBefore = client.listAgentDefinitions.mock.calls.length;

    client.listAgentDefinitions.mockResolvedValue(snapshotOf({ definitions: [builtinScout, role({ description: 'Changed elsewhere' })] }));
    await act(async () => { publish?.({ channel: 'catalog.changed', data: { scope: 'project', directory: '/repo/other' } }); });
    await settle();
    expect(client.listAgentDefinitions.mock.calls.length).toBe(callsBefore);

    await act(async () => { publish?.({ channel: 'catalog.changed', data: { scope: 'global', directory: null } }); });
    await settle();
    expect(container.textContent).toContain('Changed elsewhere');

    // 全局页不跟随任何项目，项目目录的推送不触发重读
    const callsAfterGlobal = client.listAgentDefinitions.mock.calls.length;
    await act(async () => { publish?.({ channel: 'catalog.changed', data: { scope: 'project', directory: '/repo/alpha' } }); });
    await settle();
    expect(client.listAgentDefinitions.mock.calls.length).toBe(callsAfterGlobal);
  });
});
