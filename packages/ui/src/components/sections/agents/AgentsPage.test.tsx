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

  // A built-in role and the role that overrides it share a name, so a row is found by its file path.
  const editButton = (scope: ParentNode, name: string, rowText?: string): HTMLButtonElement => {
    const row = rowText === undefined
      ? scope
      : Array.from(scope.querySelectorAll<HTMLElement>('.tr-tile')).find((tile) => tile.textContent?.includes(rowText));
    const found = row?.querySelector<HTMLButtonElement>(`[aria-label="Edit subagent ${name}"]`);
    if (!found) throw new Error(`Missing edit button for ${name} in ${rowText ?? 'any row'}`);
    return found;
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
    expect(container.textContent).not.toContain('.agents/agents/auditor.md');
    expect(container.textContent).toContain('agents/broken.md');
    expect(container.textContent).toContain('the file has no prompt');
    expect(container.querySelector('[data-settings-item="agents.list"]')).not.toBeNull();
    expect(container.querySelector('[data-settings-item="agents.create"]')).not.toBeNull();
    // 被覆盖的内置角色只有一张卡：显示覆盖文件的描述和路径，编辑打开的是覆盖文件
    const workerTiles = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile')).filter((tile) => tile.textContent?.includes('worker'));
    expect(workerTiles).toHaveLength(1);
    expect(workerTiles[0]?.textContent).toContain('Fixes the fixture');
    expect(workerTiles[0]?.textContent).toContain('agents/worker.md');
    expect(container.querySelectorAll('[aria-label="Edit subagent worker"]')).toHaveLength(1);
  });

  test('reveals the file of a role in its folder and offers no reveal for a built-in role', async () => {
    await setup();
    const container = await render();
    await settle();

    const tile = (text: string): HTMLElement => {
      const found = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile')).find((entry) => entry.textContent?.includes(text));
      if (!found) throw new Error(`Missing role card: ${text}`);
      return found;
    };

    expect(tile('scout').querySelector('[aria-label="Show scout in its folder"]')).toBeNull();

    const reveal = tile('agents/worker.md').querySelector<HTMLButtonElement>('[aria-label="Show worker in its folder"]');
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

    await act(async () => { editButton(container, 'worker').click(); });
    await settle();
    await typeInto(dialog(), 'Description', 'Reviews the fixture');
    await typeInto(dialog(), 'Prompt', 'REVIEW PROMPT');
    await act(async () => { button(dialog(), 'Save').click(); });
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
    // 保存后页面显示宿主返回的角色，聊天的下一回合读到的就是它
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Reviews the fixture');

    const external: AgentDefinition = { ...userWorker, description: 'Edited elsewhere', prompt: 'EXTERNAL PROMPT', version: 'v9' };
    client.listAgentDefinitions.mockResolvedValue(snapshotOf({ definitions: [builtinScout, overriddenWorker, external, projectAuditor] }));
    client.saveAgentDefinition.mockResolvedValue({
      ok: false,
      reason: 'conflict',
      message: 'The subagent "worker" changed on disk since it was read',
    });
    await act(async () => { editButton(container, 'worker', 'agents/worker.md').click(); });
    await settle();
    await typeInto(dialog(), 'Prompt', 'MY PROMPT');
    await act(async () => { button(dialog(), 'Save').click(); });
    await settle();

    // 编辑器保持打开，草稿还在；列表与“已保存的版本”显示服务端当前内容
    const open = dialog();
    expect(open.querySelector<HTMLTextAreaElement>('[aria-label="Prompt"]')?.value).toBe('MY PROMPT');
    expect(open.textContent).toContain('changed on disk');
    expect(open.querySelector<HTMLTextAreaElement>('[aria-label="Saved version"]')?.value).toBe('EXTERNAL PROMPT');
    expect(container.textContent).toContain('Edited elsewhere');
    expect(client.saveAgentDefinition).toHaveBeenCalledTimes(2);
  });

  test('creates a user role with a tool selection and no scope switch', async () => {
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
    const open = dialog();
    expect(Array.from(open.querySelectorAll('button')).some((entry) => entry.textContent === 'Project')).toBe(false);
    await typeInto(open, 'Name', 'librarian');
    await typeInto(open, 'Prompt', 'LIBRARIAN PROMPT');
    await act(async () => { button(open, 'Save').click(); });
    await settle();
    // 不碰工具区：文件里不写 tools，角色继承父聊天的工具
    expect(client.saveAgentDefinition.mock.calls[0]?.[1]).toEqual({
      scope: 'user',
      definition: { name: 'librarian', description: '', prompt: 'LIBRARIAN PROMPT' },
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => { button(container, 'New subagent').click(); });
    const next = dialog();
    await typeInto(next, 'Name', 'writer');
    await typeInto(next, 'Prompt', 'WRITER PROMPT');
    await act(async () => { checkbox(next, 'Inherit the tools of the parent chat').click(); });
    await act(async () => { checkbox(next, 'bash').click(); });
    await act(async () => { checkbox(next, 'edit').click(); });
    await act(async () => { button(next, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[1]?.[1]).toEqual({
      scope: 'user',
      definition: { name: 'writer', description: '', prompt: 'WRITER PROMPT', tools: ['bash', 'edit'] },
    });
  });

  test('lists only the project roles in the project settings and creates one there', async () => {
    const client = await setup();
    const { ProjectCapabilityTab } = await import('@/components/sections/projects/ProjectCapabilityTab');
    const { useProjectCapabilityViewStore } = await import('@/components/sections/projects/projectSettingsTabs');
    useProjectCapabilityViewStore.getState().setView('agents');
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
              <ProjectCapabilityTab directory="/repo/alpha" />
            </RuntimeAPIContext.Provider>
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    await settle();

    // 用户角色不属于项目页；内置角色只在被项目覆盖时出现；没有"用户"过滤项
    expect(container.textContent).not.toContain('User 0');
    expect(container.textContent).not.toContain('agents/worker.md');
    expect(container.textContent).toContain('.agents/agents/auditor.md');
    expect(container.querySelector('[data-settings-item="projects.capability.agents"]')).not.toBeNull();
    expect(container.querySelector('[data-settings-item="projects.capability.agents"] [aria-label="Edit subagent auditor"]')).not.toBeNull();
    // 全局页的搜索锚点不在项目页重复出现
    expect(container.querySelector('[data-settings-item="agents.create"]')).toBeNull();
    expect(container.querySelector('[data-settings-item="agents.list"]')).toBeNull();

    await act(async () => { button(container, 'New subagent').click(); });
    await typeInto(dialog(), 'Name', 'librarian');
    await typeInto(dialog(), 'Prompt', 'LIBRARIAN PROMPT');
    await act(async () => { button(dialog(), 'Save').click(); });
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

    await act(async () => { editButton(container, 'scout').click(); });
    await settle();
    const open = dialog();
    expect(open.textContent).toContain('This subagent overrides the built-in one');
    expect(open.querySelector<HTMLTextAreaElement>('[aria-label="Prompt"]')?.value).toBe('You are a read-only scout.');
    // 还没有覆盖文件，所以没有还原按钮
    expect(Array.from(open.querySelectorAll('button')).some((entry) => entry.textContent === 'Restore')).toBe(false);
    await act(async () => { button(open, 'Save').click(); });
    await settle();

    expect(client.saveAgentDefinition.mock.calls[0]?.[1]).toEqual({
      scope: 'user',
      definition: { name: 'scout', description: 'Read-only scout that gathers facts.', prompt: 'You are a read-only scout.' },
    });

    client.listAgentDefinitions.mockResolvedValue(snapshotOf({
      definitions: [builtinScout, { ...userWorker, name: 'scout', source: 'user:agents/scout.md', file: 'agents/scout.md', version: 's1' }, overriddenWorker, projectAuditor],
    }));
    await act(async () => { button(container, 'Refresh').click(); });
    await settle();
    await act(async () => { editButton(container, 'scout').click(); });
    await settle();
    await act(async () => { button(dialog(), 'Restore').click(); });
    await settle();
    expect(lastDialog().textContent).toContain('Restore scout?');
    await act(async () => { button(lastDialog(), 'Restore').click(); });
    await settle();
    expect(client.removeAgentDefinition.mock.calls[0]?.[1]).toEqual({ scope: 'user', sourceName: 'scout', expectedVersion: 's1' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test('deletes a self-made role after a confirmation and keeps the editor open on failure', async () => {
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

    await act(async () => { editButton(container, 'helper').click(); });
    await settle();
    expect(dialog().textContent).not.toContain('This subagent overrides the built-in one');
    await act(async () => { button(dialog(), 'Delete').click(); });
    await settle();
    expect(lastDialog().textContent).toContain('Delete helper?');
    client.removeAgentDefinition.mockResolvedValue({ ok: false, reason: 'conflict', message: 'The subagent "helper" changed on disk since it was read' });
    await act(async () => { button(lastDialog(), 'Delete').click(); });
    await settle();
    expect(client.removeAgentDefinition.mock.calls[0]?.[1]).toEqual({ scope: 'user', sourceName: 'helper', expectedVersion: 'h1' });
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('changed on disk');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  test('replaces the long header text with one info hint and an override badge', async () => {
    await setup();
    const container = await render();
    await settle();

    await act(async () => { editButton(container, 'scout').click(); });
    await settle();

    const open = dialog();
    const header = open.querySelector('[data-slot="dialog-header"]');
    if (!header) throw new Error('Missing dialog header');
    // 标题行只有说明图标一处提示，标题旁标出覆盖内置
    expect(header.textContent).toContain('Overrides built-in');
    expect(header.querySelectorAll('button[aria-label="More information"]')).toHaveLength(1);
    // 无障碍描述仍是对话框的 description，说明不再占正文
    expect(open.querySelector('[data-slot="dialog-description"]')?.textContent)
      .toContain('Saving writes a subagent file of the same name');

    await act(async () => { header.querySelector<HTMLButtonElement>('button[aria-label="More information"]')?.click(); });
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
    await act(async () => { editButton(container, 'helper').click(); });
    await settle();

    const open = dialog();
    expect(open.querySelector('[data-slot="dialog-header"]')?.textContent).not.toContain('Overrides built-in');
    expect(open.querySelectorAll('[data-slot="dialog-header"] button[aria-label="More information"]')).toHaveLength(1);
  });

  test('edits the thinking level next to the model and keeps it in the save request', async () => {
    const client = await setup();
    const container = await render();
    await settle();
    await act(async () => { editButton(container, 'worker', 'agents/worker.md').click(); });
    await settle();

    const open = dialog();
    // 模型与思考强度在同一个选择器里：档位来自当前模型，并显示文件里的值
    const model = open.querySelector('button[aria-label="Model"]');
    expect(model?.textContent).toContain('fixture/child');
    expect(model?.textContent).toContain('Medium');

    await act(async () => { button(open, 'Save').click(); });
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
    await act(async () => { editButton(container, 'helper').click(); });
    await settle();

    const open = dialog();
    const model = open.querySelector('button[aria-label="Model"]');
    expect(model?.textContent).toContain('Inherit from the parent chat');

    await act(async () => { button(open, 'Save').click(); });
    await settle();
    // 继承主会话时不写 thinking，由宿主决定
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
    await act(async () => { editButton(container, 'plain').click(); });
    await settle();

    const open = dialog();
    expect(open.textContent).toContain('Low is not listed for this model');
    expect(open.querySelector('button[aria-label="Model"]')?.textContent).toContain('Low');

    await act(async () => { button(open, 'Save').click(); });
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
    await act(async () => { editButton(container, 'plain').click(); });
    await settle();

    const open = dialog();
    // 宿主对非推理模型报 off，界面不该说它未列出
    expect(open.textContent).not.toContain('is not listed for this model');
    expect(open.querySelector('button[aria-label="Model"]')?.textContent).toContain('Off');

    await act(async () => { button(open, 'Save').click(); });
    await settle();
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition.thinking).toBe('off');
  });

  test('keeps a role the host marks read-only to its read-only tools', async () => {
    const client = await setup({ snapshot: snapshotOf({ definitions: [builtinScout, role({ name: 'Explore', source: 'user:agents/Explore.md', file: 'agents/Explore.md', tools: ['read', 'bash', 'edit', 'mcp__github__search'], readOnly: true, version: 'e1' })] }) });
    const container = await render();
    await settle();
    await act(async () => { editButton(container, 'Explore').click(); });
    await settle();
    const open = dialog();
    expect(open.querySelector('[aria-label="bash"]')).not.toBeNull();
    expect(checkedCheckbox(open, 'bash')).toBe(true);
    expect(checkedCheckbox(open, 'read')).toBe(true);
    expect(open.querySelector('[aria-label="edit"]')).toBeNull();
    expect(open.querySelector('[aria-label="write"]')).toBeNull();
    expect(open.textContent).toContain('Explore is a read-only subagent');
    expect(open.textContent).toContain('bash limited to read-only commands');
    expect(open.textContent).toContain('mcp__github__search');
    await act(async () => { button(open, 'Save').click(); });
    await settle();
    // 清单外的工具名原样写回；edit 不在只读清单里，被剥掉
    expect(client.saveAgentDefinition.mock.calls[0]?.[1].definition.tools).toEqual(['read', 'bash', 'mcp__github__search']);
  });

  test('offers every tool when the host does not mark the role read-only', async () => {
    await setup({ snapshot: snapshotOf({ definitions: [builtinScout, role({ name: 'Explore', source: 'user:agents/Explore.md', file: 'agents/Explore.md', version: 'e1' })] }) });
    const container = await render();
    await settle();
    await act(async () => { editButton(container, 'Explore').click(); });
    await settle();
    const open = dialog();
    expect(open.querySelector('[aria-label="bash"]')).not.toBeNull();
    expect(open.querySelector('[aria-label="edit"]')).not.toBeNull();
    expect(open.querySelector('[aria-label="write"]')).not.toBeNull();
    expect(open.textContent).not.toContain('is a read-only subagent');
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
    await typeInto(dialog(), 'Name', 'worker');
    await typeInto(dialog(), 'Prompt', 'MY WORKER PROMPT');
    await act(async () => { button(dialog(), 'Save').click(); });
    await settle();

    const open = dialog();
    expect(open.textContent).toContain('A subagent named worker already exists in this scope');
    expect(open.textContent).toContain('A subagent file already exists: user:agents/worker.md');
    expect(open.textContent).not.toContain('was changed on disk');
    expect(open.querySelector<HTMLTextAreaElement>('[aria-label="Saved version"]')?.value).toBe('FIXER PROMPT');
    expect(open.querySelector<HTMLInputElement>('[aria-label="Prompt"]')?.value).toBe('MY WORKER PROMPT');
    expect(button(open, 'Save').disabled).toBe(true);

    // Changing the name clears the collision so the user can save without reopening.
    client.saveAgentDefinition.mockResolvedValue({
      ok: true,
      definition: { ...userWorker, name: 'worker-two', source: 'user:agents/worker-two.md', file: 'agents/worker-two.md' },
      snapshot: snapshotOf(),
    });
    await typeInto(open, 'Name', 'worker-two');
    expect(button(open, 'Save').disabled).toBe(false);
    expect(open.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { button(open, 'Save').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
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

    await act(async () => { editButton(container, 'helper', 'agents/helper.md').click(); });
    await settle();
    await typeInto(dialog(), 'Name', 'worker');
    await act(async () => { button(dialog(), 'Save').click(); });
    await settle();

    const open = dialog();
    expect(open.textContent).toContain('A subagent named worker already exists in this scope');
    expect(open.textContent).not.toContain('was changed on disk');
    expect(open.querySelector<HTMLTextAreaElement>('[aria-label="Saved version"]')?.value).toBe('FIXER PROMPT');
    expect(button(open, 'Save').disabled).toBe(true);

    client.saveAgentDefinition.mockResolvedValue({
      ok: true,
      definition: { ...secondUserRole, name: 'helper-v2', source: 'user:agents/helper-v2.md', file: 'agents/helper-v2.md' },
      snapshot: initialSnapshot,
    });
    await typeInto(open, 'Name', 'helper-v2');
    expect(button(open, 'Save').disabled).toBe(false);
    await act(async () => { button(open, 'Save').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test('keeps the previous roles and shows the error when the list cannot be read', async () => {
    const client = await setup();
    const container = await render();
    await settle();
    expect(container.textContent).toContain('Fixes the fixture');

    client.listAgentDefinitions.mockRejectedValue(new Error('host unreachable'));
    await act(async () => { button(container, 'Refresh').click(); });
    await settle();

    expect(container.textContent).toContain('Fixes the fixture');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('host unreachable');
  });

  test('does not warn about a missing model while the catalog is still loading', async () => {
    const client = await setup();
    const hostApi = await import('@/lib/pi/host-api');
    client.modelList.mockImplementation(() => new Promise(() => {}));
    void hostApi;
    const container = await render();
    await settle();

    await act(async () => { editButton(container, 'worker', 'agents/worker.md').click(); });
    await settle();

    expect(dialog().textContent).not.toContain('is not in the model catalog');
    expect(dialog().querySelector('button[aria-label="Model"]')?.textContent).toContain('fixture/child');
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
    await act(async () => { button(container, 'Refresh').click(); });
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
