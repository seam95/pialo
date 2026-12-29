import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ProjectEntry } from '@/lib/api/types';
import { projectPathFromId } from '@/lib/projectId';
import type { ProjectSettingsTab } from './projectSettingsTabs';

type FetchStub = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const notFound: FetchStub = async () => new Response('{}', { status: 404 });

const setupWith = (commands: string[]) => ({
  trust: { hash: null, trusted: true },
  setupWorktree: commands,
  setupWorktreeWait: false,
  projectActions: [],
  projectActionsPrimaryId: null,
  shared: {
    status: 'missing', path: '.pialo/project.json', setupWorktree: [], setupWorktreeWait: null,
    projectActions: [],
  },
  personal: {
    setupWorktree: commands, setupWorktreeWait: null, setupWorktreeMode: 'append',
    createWorktreeCommand: '', projectActions: [], projectActionsPrimaryId: null,
    hiddenSharedActionIds: [], sharedTrust: null,
  },
});

const flushAct = () => act(async () => {
  for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
});

describe('ProjectsPage', () => {
  let dom: Window;
  let root: Root | undefined;
  let restoreStores = () => {};
  let restoreSpies = () => {};
  let closed: string[] = [];
  let respond: FetchStub = notFound;
  const globals = new Map<string, PropertyDescriptor | undefined>();

  const projects: ProjectEntry[] = [
    { id: 'alpha', path: '/repo/alpha', label: 'Alpha' },
    { id: 'beta', path: '/repo/beta', label: 'Beta' },
  ];

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    // The tab strip and the scroll area measure themselves, the confirm dialog
    // mounts through a portal, and the project's setup read goes through fetch.
    const values = {
      window: dom, document: dom.document, navigator: dom.navigator,
      HTMLElement: dom.HTMLElement, Element: dom.Element, Node: dom.Node,
      HTMLInputElement: dom.HTMLInputElement,
      DocumentFragment: dom.DocumentFragment, MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver, MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent, KeyboardEvent: dom.KeyboardEvent, Event: dom.Event, CustomEvent: dom.CustomEvent,
      FocusEvent: dom.FocusEvent,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      localStorage: dom.localStorage, sessionStorage: dom.sessionStorage,
      fetch: (input: RequestInfo | URL, init?: RequestInit) => respond(input, init),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    closed = [];
    respond = notFound;
  });

  afterEach(async () => {
    const mountedRoot = root;
    if (mountedRoot) await act(async () => { mountedRoot.unmount(); });
    root = undefined;
    restoreSpies();
    restoreSpies = () => {};
    restoreStores();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  // Loaded after the DOM globals exist: the dialog's portal checks for a
  // document when its module loads.
  const render = async ({
    selectedId = 'beta',
    tab = 'general',
    withRuntimeApis = false,
  }: {
    selectedId?: string;
    tab?: ProjectSettingsTab;
    withRuntimeApis?: boolean;
  } = {}) => {
    const { createRoot } = await import('react-dom/client');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
    const { I18nProvider } = await import('@/lib/i18n');
    const { useProjectsStore } = await import('@/stores/useProjectsStore');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { useProjectSettingsTabStore } = await import('./projectSettingsTabs');
    const { piClient } = await import('@/lib/pi/client');
    const { ProjectsPage } = await import('./ProjectsPage');

    const initialProjects = useProjectsStore.getState();
    const initialSelectedId = useUIStore.getState().settingsProjectsSelectedId;
    const initialTab = useProjectSettingsTabStore.getState().tab;
    const trustSummary = spyOn(piClient, 'projectTrustSummary').mockResolvedValue({
      directory: '/repo/beta',
      piResourceTrust: 'untrusted',
      trusted: true,
      acknowledgedSkills: [],
      pendingPiResources: ['settings.json'],
      pendingAliasSkills: [],
      deferred: false,
    });
    const previousRestoreSpies = restoreSpies;
    restoreSpies = () => {
      previousRestoreSpies();
      trustSummary.mockRestore();
    };
    restoreStores = () => {
      useProjectsStore.setState({ projects: initialProjects.projects, removeProject: initialProjects.removeProject });
      useUIStore.setState({ settingsProjectsSelectedId: initialSelectedId });
      useProjectSettingsTabStore.getState().setTab(initialTab);
    };
    useProjectsStore.setState({ projects, removeProject: (id) => { closed.push(id); } });
    useUIStore.setState({ settingsProjectsSelectedId: selectedId });
    useProjectSettingsTabStore.getState().setTab(tab);

    const container = document.createElement('div');
    document.body.append(container);
    const mountedRoot = createRoot(container);
    root = mountedRoot;
    const content = withRuntimeApis
      ? (
        <RuntimeAPIContext.Provider value={(await import('../../../../../web/src/api/index')).createWebAPIs()}>
          <ProjectsPage />
        </RuntimeAPIContext.Provider>
      )
      : <ProjectsPage />;
    await act(async () => {
      mountedRoot.render(<ThemeSystemProvider><I18nProvider>{content}</I18nProvider></ThemeSystemProvider>);
    });
  };

  const buttonsLabelled = (text: string) => Array.from(document.querySelectorAll('button'))
    .filter((button) => button.textContent?.trim() === text);

  const openConfirm = async () => {
    const closeButton = document.querySelector<HTMLButtonElement>('[data-settings-item="projects.close"]');
    if (!closeButton) throw new Error('Missing Close project button');
    expect(closeButton.textContent?.trim()).toBe('Close project');
    await act(async () => { closeButton.click(); });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Close Beta?');
  };

  test('Close project asks first, and Cancel keeps the project', async () => {
    await render();
    await openConfirm();
    const [cancel] = buttonsLabelled('Cancel');
    if (!cancel) throw new Error('Missing Cancel button');
    await act(async () => { cancel.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(closed).toEqual([]);
  });

  test('shows the 5 top-level tabs and renders project resource trust controls on General', async () => {
    await render();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const tabs = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]'))
      .map((tab) => tab.textContent?.trim());
    expect(tabs).toEqual(['General', 'Skills', 'MCP', 'Subagents', 'Plugins']);

    const section = document.querySelector('[data-settings-item="projects.trust.pi-resources"]');
    expect(section?.textContent).toContain('Waiting for trust: settings.json');
    expect(document.querySelector('[role="switch"]')).not.toBeNull();
  });

  test('confirming closes the shown project through the store, as the sidebar does', async () => {
    await render();
    await openConfirm();
    const confirmButton = document.querySelector('[role="dialog"]')
      ?.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button:last-child');
    expect(confirmButton?.textContent?.trim()).toBe('Close project');
    await act(async () => { confirmButton?.click(); });
    expect(closed).toEqual(['beta']);
  });

  test('a setup command saved while switching projects leaves the next project its own commands', async () => {
    const gitApi = await import('@/lib/gitApi');
    const gitRepoSpy = spyOn(gitApi, 'checkIsGitRepository').mockResolvedValue(true);
    const previousRestoreSpies = restoreSpies;
    restoreSpies = () => {
      previousRestoreSpies();
      gitRepoSpy.mockRestore();
    };
    const stored = new Map([
      ['/repo/alpha', ['echo alpha-1', 'echo alpha-2']],
      ['/repo/beta', ['echo beta-1', 'echo beta-2']],
    ]);
    const reads: string[] = [];
    const writes: Array<{ path: string; setupWorktree: string[] }> = [];
    let finishFirstWrite: (() => void) | undefined;
    respond = async (input, init) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (pathname === '/api/git/projects' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { directories?: string[] };
        return Response.json({
          projects: (body.directories ?? []).map((directory) => ({ directory, isGitRepository: true })),
        });
      }
      const match = /\/api\/projects\/([^/]+)\/config$/.exec(pathname);
      if (!match) return notFound(input, init);
      const path = projectPathFromId(decodeURIComponent(match[1]));
      if (init?.method === 'PUT') {
        const { setupWorktree } = JSON.parse(String(init.body));
        writes.push({ path, setupWorktree });
        if (writes.length === 1) await new Promise<void>((resolve) => { finishFirstWrite = resolve; });
        stored.set(path, setupWorktree);
      } else {
        reads.push(path);
      }
      return Response.json(setupWith(stored.get(path) ?? []));
    };
    const shownCommands = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label^="Setup command "]'))
      .map((field) => field.value);
    const shows = (commands: string[] | undefined) => JSON.stringify(shownCommands()) === JSON.stringify(commands);
    const frame = flushAct;
    const until = async (reached: () => boolean) => {
      for (let tick = 0; tick < 200 && !reached(); tick += 1) await frame();
      expect(reached()).toBe(true);
    };
    const editCommand = async (position: number, text: string) => {
      const field = document.querySelector<HTMLInputElement>(`input[aria-label="Setup command ${position}"]`);
      if (!field) throw new Error(`Missing setup command ${position}`);
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set?.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    };

    await render({ selectedId: 'alpha', tab: 'general' });
    await until(() => shows(['echo alpha-1', 'echo alpha-2']));
    await editCommand(1, 'echo alpha-1-edited');
    await until(() => finishFirstWrite !== undefined);
    const { useUIStore } = await import('@/stores/useUIStore');
    await act(async () => { useUIStore.getState().setSettingsProjectsSelectedId('beta'); });
    await until(() => shows(['echo beta-1', 'echo beta-2']));

    const readsBefore = reads.length;
    await act(async () => { finishFirstWrite?.(); });
    await until(() => reads.length > readsBefore && shows(stored.get(reads[reads.length - 1])));
    expect(shownCommands()).toEqual(['echo beta-1', 'echo beta-2']);

    await editCommand(2, 'echo beta-2-edited');
    await until(() => writes.length === 2);
    expect(writes).toEqual([
      { path: '/repo/alpha', setupWorktree: ['echo alpha-1-edited', 'echo alpha-2'] },
      { path: '/repo/beta', setupWorktree: ['echo beta-1', 'echo beta-2-edited'] },
    ]);

    await act(async () => { useUIStore.getState().setSettingsProjectsSelectedId('alpha'); });
    await until(() => shows(['echo alpha-1-edited', 'echo alpha-2']));
    await act(async () => { useUIStore.getState().setSettingsProjectsSelectedId('beta'); });
    await until(() => shows(['echo beta-1', 'echo beta-2-edited']));
  });

  test('hides the Worktrees section until Git check confirms a repository', async () => {
    const gamma: ProjectEntry = { id: 'gamma', path: '/repo/gamma', label: 'Gamma' };
    const gitApi = await import('@/lib/gitApi');
    let finishRepoCheck: ((isRepository: boolean) => void) | undefined;
    const gitRepoSpy = spyOn(gitApi, 'checkIsGitRepository').mockImplementation(
      () => new Promise<boolean>((resolve) => { finishRepoCheck = resolve; }),
    );
    const previousRestoreSpies = restoreSpies;
    restoreSpies = () => {
      previousRestoreSpies();
      gitRepoSpy.mockRestore();
    };
    respond = async (input) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (/\/api\/projects\/[^/]+\/config$/.test(pathname)) return Response.json(setupWith([]));
      return notFound(input);
    };

    projects.push(gamma);
    try {
      await render({ selectedId: 'gamma' });
      for (let tick = 0; tick < 20 && finishRepoCheck === undefined; tick += 1) {
        await flushAct();
      }
      expect(finishRepoCheck).toBeDefined();
      expect(document.querySelector('[data-settings-item="projects.worktree"]')).toBeNull();

      await act(async () => {
        finishRepoCheck?.(false);
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      });
      expect(document.querySelector('[data-settings-item="projects.worktree"]')).toBeNull();
    } finally {
      projects.pop();
    }
  });

  test('project action and worktree command menus keep their accessible names and close with Escape', async () => {
    const gitApi = await import('@/lib/gitApi');
    const gitRepoSpy = spyOn(gitApi, 'checkIsGitRepository').mockResolvedValue(true);
    const previousRestoreSpies = restoreSpies;
    restoreSpies = () => {
      previousRestoreSpies();
      gitRepoSpy.mockRestore();
    };
    const action = { id: 'lint', name: 'Run lint', command: 'bun run lint' };
    const setup = setupWith(['echo ready']);
    const withEntries = {
      ...setup,
      shared: { ...setup.shared, status: 'ok', projectActions: [] },
      personal: { ...setup.personal, projectActions: [action] },
    };
    respond = async (input) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (/\/api\/projects\/[^/]+\/config$/.test(pathname)) return Response.json(withEntries);
      return notFound(input);
    };

    await render({ selectedId: 'alpha' });
    let actionMenu: HTMLButtonElement | null = null;
    let commandMenu: HTMLButtonElement | null = null;
    for (let tick = 0; tick < 80 && (!actionMenu || !commandMenu); tick += 1) {
      await flushAct();
      actionMenu = document.querySelector<HTMLButtonElement>('button[aria-label="Action options"]');
      commandMenu = document.querySelector<HTMLButtonElement>('button[aria-label="Command options"]');
    }
    expect(actionMenu).not.toBeNull();
    expect(commandMenu).not.toBeNull();
    expect(actionMenu!.disabled).toBe(false);
    expect(commandMenu!.disabled).toBe(false);

    const openMenu = async (button: HTMLButtonElement) => {
      await act(async () => {
        button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 4, clientY: 4 }));
      });
      for (let tick = 0; tick < 30 && button.getAttribute('aria-expanded') !== 'true'; tick += 1) await flushAct();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
    };
    const closeMenu = async (button: HTMLButtonElement) => {
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      for (let tick = 0; tick < 30 && button.getAttribute('aria-expanded') === 'true'; tick += 1) await flushAct();
      expect(button.getAttribute('aria-expanded')).toBe('false');
    };

    await openMenu(actionMenu!);
    await closeMenu(actionMenu!);
    await openMenu(commandMenu!);
    await closeMenu(commandMenu!);
  });

  test('invalid shared project config keeps personal entries and their command menu usable', async () => {
    const gitApi = await import('@/lib/gitApi');
    const gitRepoSpy = spyOn(gitApi, 'checkIsGitRepository').mockResolvedValue(true);
    const previousRestoreSpies = restoreSpies;
    restoreSpies = () => {
      previousRestoreSpies();
      gitRepoSpy.mockRestore();
    };
    const action = { id: 'lint', name: 'Run lint', command: 'bun run lint' };
    const setup = setupWith(['echo ready']);
    const withEntries = {
      ...setup,
      shared: { ...setup.shared, status: 'invalid', reason: 'broken', setupWorktree: [], projectActions: [] },
      personal: { ...setup.personal, setupWorktree: ['echo ready'], projectActions: [action] },
    };
    respond = async (input) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (/\/api\/projects\/[^/]+\/config$/.test(pathname)) return Response.json(withEntries);
      return notFound(input);
    };

    await render({ selectedId: 'alpha' });
    let commandMenu: HTMLButtonElement | null = null;
    let actionMenu: HTMLButtonElement | null = null;
    for (let tick = 0; tick < 80 && (!actionMenu || !commandMenu); tick += 1) {
      await flushAct();
      actionMenu = document.querySelector<HTMLButtonElement>('button[aria-label="Action options"]');
      commandMenu = document.querySelector<HTMLButtonElement>('button[aria-label="Command options"]');
    }
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('broken');
    expect(document.querySelectorAll('button[aria-label="Action options"]')).toHaveLength(1);
    expect(document.querySelectorAll('button[aria-label="Command options"]')).toHaveLength(1);
    expect(actionMenu?.disabled).toBe(false);
    expect(commandMenu?.disabled).toBe(false);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Setup command 1"]')?.value).toBe('echo ready');
  });

  test('saves plan directory on blur, rejects invalid paths inline, and clears saved value', async () => {
    const patches: Array<Record<string, unknown>> = [];
    let savedPlanDir: string | undefined;
    respond = async (input, init) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (pathname === '/api/git/projects' && init?.method === 'POST') {
        return Response.json({ projects: [{ directory: '/repo/alpha', isGitRepository: false }] });
      }
      if (/\/api\/projects\/[^/]+\/config$/.test(pathname)) {
        if (init?.method === 'PUT') {
          const patch = JSON.parse(String(init.body)) as Record<string, unknown>;
          patches.push(patch);
          savedPlanDir = typeof patch.planModeDirectory === 'string' ? patch.planModeDirectory : undefined;
        }
        const setup = setupWith([]);
        const personal = savedPlanDir
          ? { ...setup.personal, planModeDirectory: savedPlanDir }
          : setup.personal;
        return Response.json({ ...setup, personal });
      }
      return notFound(input, init);
    };

    await render({ selectedId: 'alpha' });
    const frame = flushAct;
    let field: HTMLInputElement | null = null;
    for (let tick = 0; tick < 50 && (!field || field.disabled); tick += 1) {
      await frame();
      field = document.querySelector<HTMLInputElement>('input[aria-label="Plan directory"]');
    }
    if (!field || field.disabled) throw new Error('Missing Plan directory input');
    expect(buttonsLabelled('Save')).toHaveLength(0);

    const typeAndBlur = async (value: string) => {
      const current = document.querySelector<HTMLInputElement>('input[aria-label="Plan directory"]');
      if (!current) throw new Error('Missing Plan directory input');
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set?.call(current, value);
        current.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { current.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    };

    await typeAndBlur('../outside');
    expect(patches).toEqual([]);
    expect(document.querySelector('[data-settings-item="projects.planMode.directory"] [role="alert"]')).not.toBeNull();

    await typeAndBlur('docs/custom-plans');
    await frame();
    await frame();
    expect(patches).toEqual([{ planModeDirectory: 'docs/custom-plans', projectPath: '/repo/alpha' }]);

    let clearButton: HTMLButtonElement | null = null;
    for (let tick = 0; tick < 50 && !clearButton; tick += 1) {
      await frame();
      clearButton = document.querySelector<HTMLButtonElement>('button[aria-label="Use global default"]');
    }
    if (!clearButton) throw new Error('Missing clear button');
    await act(async () => { clearButton?.click(); });
    await frame();
    await frame();
    expect(patches[1]).toEqual({ planModeDirectory: null, projectPath: '/repo/alpha' });
  });

  test('shows project setup load failure and Try again only once on General', async () => {
    respond = async (input, init) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (pathname === '/api/git/projects' && init?.method === 'POST') {
        return Response.json({ projects: [{ directory: '/repo/alpha', isGitRepository: true }] });
      }
      if (/\/api\/projects\/[^/]+\/config$/.test(pathname)) {
        return new Response('{}', { status: 500 });
      }
      return notFound(input, init);
    };

    await render({ selectedId: 'alpha' });
    const frame = flushAct;
    for (let tick = 0; tick < 50 && buttonsLabelled('Try again').length === 0; tick += 1) {
      await frame();
    }
    expect(buttonsLabelled('Try again')).toHaveLength(1);
  });

  test('keeps loaded tab content visible while background refreshes are pending after switching tabs', async () => {
    const { piClient } = await import('@/lib/pi/client');
    const hostApi = await import('@/lib/pi/host-api');
    const gitApi = await import('@/lib/gitApi');
    const { useProjectSettingsTabStore } = await import('./projectSettingsTabs');
    let deferBackground = false;
    const pendingResolvers: Array<() => void> = [];
    const defer = <T,>(resolveValue: T) => new Promise<T>((resolve) => {
      pendingResolvers.push(() => resolve(resolveValue));
    });

    respond = async (input, init) => {
      const pathname = new URL(String(input), 'http://localhost/').pathname;
      if (/\/api\/projects\/[^/]+\/config$/.test(pathname)) return Response.json(setupWith([]));
      return notFound(input, init);
    };

    const gitSpy = spyOn(gitApi, 'checkIsGitRepository').mockImplementation(async () => {
      if (deferBackground) return defer(true);
      return true;
    });
    try {
      await render({ selectedId: 'beta', tab: 'general', withRuntimeApis: true });

    const trustSpy = spyOn(piClient, 'projectTrustSummary').mockImplementation(async () => {
      const summary = {
        directory: '/repo/beta',
        piResourceTrust: 'granted' as const,
        trusted: true,
        acknowledgedSkills: [],
        pendingPiResources: [],
        pendingAliasSkills: [],
        deferred: false,
      };
      if (deferBackground) return defer(summary);
      return summary;
    });
    const skillsSpy = spyOn(piClient, 'listManagedSkills').mockImplementation(async () => {
      const snapshot = {
        directory: '/repo/beta',
        skills: [{
          id: 'project:.pi/skills/deploy/SKILL.md',
          name: 'deploy-cached',
          description: 'Cached deploy skill',
          path: '/repo/beta/.pi/skills/deploy/SKILL.md',
          scope: 'project' as const,
          enabled: true,
          readOnly: false,
          shadowed: false,
          effective: true,
          admitted: true,
          globalEnabled: true,
          projectOverride: null,
          disableModelInvocation: false,
        }],
        sourcesStatus: 'ok' as const,
      };
      if (deferBackground) return defer(snapshot);
      return snapshot;
    });
    const mcpSpy = spyOn(piClient, 'mcpStatus').mockImplementation(async () => {
      const status = {
        directory: '/repo/beta',
        projectTrusted: true,
        servers: [{
          name: 'mcp-cached',
          scope: 'project' as const,
          source: '/repo/beta/.agents/mcp.json',
          transport: 'stdio' as const,
          state: 'connected' as const,
          enabled: true,
          globalEnabled: true,
          fingerprint: 'fp',
          target: 'npx cached',
          targetLabel: 'npx cached',
        }],
      };
      if (deferBackground) return defer(status);
      return status;
    });
    const agentsSpy = spyOn(hostApi, 'listAgentDefinitions').mockImplementation(async () => {
      const snapshot = {
        directory: '/repo/beta',
        projectTrusted: true,
        definitions: [{
          source: 'project:.agents/agents/auditor.md',
          scope: 'project' as const,
          file: '.agents/agents/auditor.md',
          path: '/repo/beta/.agents/agents/auditor.md',
          name: 'auditor-cached',
          description: 'Cached auditor',
          prompt: 'Audit',
          version: 'v1',
          effective: true,
        }],
        diagnostics: [],
      };
      if (deferBackground) return defer(snapshot);
      return snapshot;
    });
    const pluginsSpy = spyOn(piClient, 'listPackages').mockImplementation(async () => {
      const catalog = {
        packages: [{
          source: 'npm:cached-plugin',
          scope: 'project' as const,
          enabled: true,
          installedPath: '/repo/beta/packages/cached-plugin',
        }],
        extensions: [],
        skills: [],
        prompts: [],
        themes: [],
        installFailures: [],
      };
      if (deferBackground) return defer(catalog);
      return catalog;
    });
    const updatesSpy = spyOn(piClient, 'checkPackageUpdates').mockResolvedValue({
      updates: [],
      offline: false,
      checkedAt: Date.now(),
      fromCache: false,
    });

    try {
      const settle = () => act(async () => {
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      });
      const clickTab = async (tab: ProjectSettingsTab) => {
        await act(async () => { useProjectSettingsTabStore.getState().setTab(tab); });
        await settle();
      };

      await settle();
      await settle();
      expect(document.querySelector('[data-settings-item="projects.worktree"]')).not.toBeNull();

      await clickTab('skills');
      expect(document.body.textContent).toContain('deploy-cached');

      await clickTab('mcp');
      expect(document.body.textContent).toContain('mcp-cached');

      await clickTab('agents');
      expect(document.body.textContent).toContain('auditor-cached');

      await clickTab('plugins');
      expect(document.body.textContent).toContain('npm:cached-plugin');

      deferBackground = true;

      await clickTab('general');
      expect(document.querySelector('[data-settings-item="projects.worktree"]')).not.toBeNull();
      const piSwitch = document.querySelector<HTMLElement>('[data-settings-item="projects.trust.pi-resources"] [role="switch"]');
      expect(piSwitch).not.toBeNull();
      expect(piSwitch?.hasAttribute('disabled')).toBe(false);
      expect(piSwitch?.getAttribute('aria-disabled')).not.toBe('true');

      await clickTab('skills');
      expect(document.body.textContent).toContain('deploy-cached');
      expect(document.body.textContent).not.toContain('Loading...');
      expect(document.body.textContent).not.toContain('No skills are available.');

      await clickTab('mcp');
      expect(document.body.textContent).toContain('mcp-cached');
      expect(document.body.textContent).not.toContain('Loading...');

      await clickTab('agents');
      expect(document.body.textContent).toContain('auditor-cached');
      expect(document.body.textContent).not.toContain('Loading...');

      await clickTab('plugins');
      expect(document.body.textContent).toContain('npm:cached-plugin');
      expect(document.body.textContent).not.toContain('Loading...');

      await act(async () => {
        for (const resolve of pendingResolvers.splice(0)) resolve();
        await Promise.resolve();
      });
    } finally {
      trustSpy.mockRestore();
      skillsSpy.mockRestore();
      mcpSpy.mockRestore();
      agentsSpy.mockRestore();
      pluginsSpy.mockRestore();
      updatesSpy.mockRestore();
    }
    } finally {
      gitSpy.mockRestore();
    }
  });
});
