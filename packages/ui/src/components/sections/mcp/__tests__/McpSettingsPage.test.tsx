import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { McpServerView, McpStatusSnapshot, WsPush } from '@pialo/contracts';

import { configOf, draftFromConfig, hasConfiguredTransport, isValidMcpServerName, serverConfigOf } from '../mcpServerDraft';

const baseDraft = {
  scope: 'project' as const,
  name: 'demo',
  transport: 'stdio' as const,
  command: 'npx',
  args: '-y server .',
  url: '',
  headers: '',
  env: '',
};

const server = (overrides: Partial<McpServerView>): McpServerView => ({
  name: 'server',
  scope: 'user',
  source: '/home/me/.pi/agent/mcp.json',
  transport: 'stdio',
  state: 'connected',
  enabled: true,
  globalEnabled: true,
  fingerprint: 'fingerprint',
  target: 'npx server',
  ...overrides,
});

const snapshotOf = (servers: McpServerView[]): McpStatusSnapshot => ({
  directory: '/repo/alpha',
  servers,
  projectTrusted: true,
});

describe('MCP settings server draft', () => {
  test('builds a deferred stdio config with arguments and environment', () => {
    const config = configOf({
      ...baseDraft,
      env: 'TOKEN=abc\nEMPTY=',
    });
    expect(config).toEqual({
      command: 'npx',
      args: ['-y', 'server', '.'],
      exposure: 'deferred',
      env: { TOKEN: 'abc', EMPTY: '' },
    });
  });

  test('builds a deferred HTTP config with headers', () => {
    const config = configOf({
      ...baseDraft,
      scope: 'user',
      transport: 'http',
      url: 'https://docs.example/mcp',
      headers: 'Authorization=Bearer ${DOCS_TOKEN}\n',
    });
    expect(config).toEqual({
      url: 'https://docs.example/mcp',
      exposure: 'deferred',
      headers: { Authorization: 'Bearer ${DOCS_TOKEN}' },
    });
  });

  test("preserves values containing '=' in env and headers", () => {
    const env = configOf({
      ...baseDraft,
      env: 'TOKEN=abc=def==\nURL=https://example.test/?a=b',
    });
    expect(env.env).toEqual({ TOKEN: 'abc=def==', URL: 'https://example.test/?a=b' });

    const headers = configOf({
      ...baseDraft,
      transport: 'http',
      url: 'https://example.test/mcp',
      headers: 'Authorization=Bearer a=b',
    });
    expect(headers.headers).toEqual({ Authorization: 'Bearer a=b' });
  });

  test('round-trips raw config through draftFromConfig and preserves unknown fields on update', () => {
    const raw = {
      url: 'https://old.example/mcp',
      headers: { Authorization: 'Bearer old' },
      toolExposure: { mode: 'full' },
      oauth: { clientId: 'x' },
    };
    const draft = draftFromConfig('project', 'docs', serverConfigOf({ mcpServers: { docs: raw } }, 'docs'));
    expect(draft.transport).toBe('http');
    expect(draft.url).toBe('https://old.example/mcp');
    expect(draft.headers).toBe('Authorization=Bearer old');

    const updated = configOf({ ...draft, url: 'https://new.example/mcp' }, raw);
    expect(updated.url).toBe('https://new.example/mcp');
    expect(updated.toolExposure).toEqual({ mode: 'full' });
    expect(updated.oauth).toEqual({ clientId: 'x' });
  });

  test('drops fields that belong to the other transport when the transport changes', () => {
    const raw = { command: 'npx', args: ['server'], env: { TOKEN: 'x' }, exposure: 'deferred' };
    const draft = draftFromConfig('user', 'demo', raw);
    const switched = configOf({ ...draft, transport: 'http', url: 'https://example.test/mcp' }, raw);
    expect(switched).toEqual({ url: 'https://example.test/mcp', exposure: 'deferred' });

    const backToStdio = configOf(
      { ...draft, transport: 'stdio', command: 'node', args: 'server.js', env: '' },
      { url: 'https://example.test/mcp', headers: { A: 'b' } },
    );
    expect(backToStdio).toEqual({
      command: 'node',
      args: ['server.js'],
      exposure: 'deferred',
    });
  });

  test('keeps an override-only project entry free of transport fields', () => {
    const raw = { env: { TOKEN: 'p' } };
    const draft = draftFromConfig('project', 'docs', raw);
    expect(draft.transport).toBe('stdio');
    expect(configOf(draft, raw)).toEqual({ env: { TOKEN: 'p' } });
  });

  test('keeps raw arguments when the text was not changed', () => {
    const raw = { command: 'npx', args: ['-y', 'server', 'a b'] };
    const draft = draftFromConfig('user', 'docs', raw);
    expect(configOf(draft, raw).args).toEqual(['-y', 'server', 'a b']);
    expect(configOf({ ...draft, args: '-y server a b c' }, raw).args).toEqual(['-y', 'server', 'a', 'b', 'c']);
  });

  test('validates server names against the host rule', () => {
    expect(isValidMcpServerName('my_server-1')).toBe(true);
    expect(isValidMcpServerName('bad name')).toBe(false);
    expect(isValidMcpServerName('a/b')).toBe(false);
    expect(isValidMcpServerName('')).toBe(false);
  });

  test('tells a configured transport from an override-only entry', () => {
    expect(hasConfiguredTransport({ command: 'npx' })).toBe(true);
    expect(hasConfiguredTransport({ command: '   ' })).toBe(false);
    expect(hasConfiguredTransport({ url: 'https://example.test/mcp' })).toBe(true);
    expect(hasConfiguredTransport({ env: { TOKEN: 'x' } })).toBe(false);
  });
});

describe('McpSettingsPage', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];
  let restoreStores = () => {};
  let pushHandler: ((push: WsPush) => void) | null = null;

  const statusServers = [
    server({ name: 'user-server', scope: 'user', transport: 'http', fingerprint: 'user-fingerprint', target: 'https://old.example/mcp' }),
    server({
      name: 'project-server',
      scope: 'project',
      source: '/repo/alpha/.pi/mcp.json',
      transport: 'http',
      state: 'connecting',
      fingerprint: 'project-fingerprint',
      target: 'https://project.example/mcp',
    }),
  ];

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
    pushHandler = null;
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

  const setup = async (options: { directory?: string | null; servers?: McpServerView[] } = {}) => {
    const directory = options.directory === undefined ? '/repo/alpha' : options.directory;
    const servers = options.servers ?? statusServers;
    const { piClient } = await import('@/lib/pi/client');
    const hostApi = await import('@/lib/pi/host-api');
    const { useProjectsStore } = await import('@/stores/useProjectsStore');
    const { useUIStore } = await import('@/stores/useUIStore');

    const initialProjects = useProjectsStore.getState();
    const initialUI = useUIStore.getState();
    restoreStores = () => {
      useProjectsStore.setState(initialProjects, true);
      useUIStore.setState(initialUI, true);
    };
    useProjectsStore.setState({
      projects: directory ? [{ id: 'alpha', path: '/repo/alpha', label: 'Alpha' }] : [],
      activeProjectId: directory ? 'alpha' : null,
    });
    useUIStore.setState({ settingsProjectPath: directory, settingsProjectsSelectedId: 'alpha' });

    const status = snapshotOf(servers);
    const mcpStatus = spyOn(piClient, 'mcpStatus').mockResolvedValue(status);
    const subscribePushes = spyOn(piClient, 'subscribePushes').mockImplementation((handler: (push: WsPush) => void) => {
      pushHandler = handler;
      return () => {};
    });
    const mcpGetConfig = spyOn(piClient, 'mcpGetConfig').mockResolvedValue({
      scope: 'user',
      path: '/home/me/.pi/agent/mcp.json',
      directory,
      exists: true,
      raw: {
        mcpServers: {
          'user-server': {
            url: 'https://old.example/mcp',
            headers: { Authorization: 'Bearer old' },
            toolExposure: { mode: 'full' },
            oauth: { clientId: 'x' },
          },
        },
      },
    });
    const mcpUpdateServer = spyOn(piClient, 'mcpUpdateServer').mockResolvedValue({ status });
    const mcpAddServer = spyOn(piClient, 'mcpAddServer').mockResolvedValue({ status });
    const mcpRemoveServer = spyOn(piClient, 'mcpRemoveServer').mockResolvedValue({ status });
    const mcpReload = spyOn(piClient, 'mcpReload').mockResolvedValue(status);
    const mcpSetServerEnabled = spyOn(piClient, 'mcpSetServerEnabled').mockResolvedValue(status);
    const mcpRevokeToolGrants = spyOn(piClient, 'mcpRevokeToolGrants').mockResolvedValue(status);
    const mcpTestServer = spyOn(piClient, 'mcpTestServer').mockResolvedValue({
      scope: 'user',
      directory,
      name: 'user-server',
      fingerprint: 'user-fingerprint',
      ok: true,
      status: 'ok',
      durationMs: 12,
      toolCount: 0,
      tools: [],
    });
    const mcpSignIn = spyOn(piClient, 'mcpSignIn').mockResolvedValue({ started: true, loginId: 'mcplogin_1' });
    const mcpSignOut = spyOn(piClient, 'mcpSignOut').mockResolvedValue(undefined);
    const providerLoginReply = spyOn(hostApi, 'providerLoginReply').mockResolvedValue(undefined);
    const providerLoginCancel = spyOn(hostApi, 'providerLoginCancel').mockResolvedValue(false);
    const scanMcp = spyOn(piClient, 'scanMcp').mockResolvedValue({ scanId: 'scan', sources: [], candidates: [] });
    spies.push(
      mcpStatus, subscribePushes, mcpGetConfig, mcpUpdateServer, mcpAddServer, mcpRemoveServer,
      mcpReload, mcpSetServerEnabled, mcpRevokeToolGrants, mcpTestServer, mcpSignIn, mcpSignOut,
      providerLoginReply, providerLoginCancel, scanMcp,
    );

    return {
      piClient, hostApi, status, mcpStatus, mcpGetConfig, mcpUpdateServer, mcpAddServer,
      mcpRemoveServer, mcpSetServerEnabled, mcpTestServer, mcpSignIn, providerLoginReply, providerLoginCancel, scanMcp,
    };
  };

  const render = async (options: { workbench?: boolean } = {}) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { McpSettingsPage, McpWorkbench } = await import('../McpSettingsPage');

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = options.workbench
      ? <McpWorkbench directory="/repo/alpha" />
      : <McpSettingsPage />;
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            {page}
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    return container;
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

  const openServer = async (container: ParentNode, name: string) => {
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile'))
      .find((entry) => Array.from(entry.querySelectorAll('span')).some((span) => span.textContent?.trim() === name));
    const trigger = row?.querySelector<HTMLButtonElement>('button[type="button"]');
    if (!trigger) throw new Error(`Missing server row: ${name}`);
    await act(async () => { trigger.click(); });
    await settle();
  };

  const openJsonMode = async () => {
    const chip = Array.from(document.querySelectorAll<HTMLButtonElement>('#mcp-editor-mode button'))
      .find((entry) => entry.textContent?.trim() === 'JSON');
    if (!chip) throw new Error('Missing JSON mode');
    await act(async () => { chip.click(); });
    await settle();
  };

  const setTextareaValue = async (element: HTMLTextAreaElement, value: string) => {
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing textarea value setter');
    await act(async () => {
      setValue.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const flush = async () => {
    await act(async () => {
      for (let index = 0; index < 8; index += 1) await Promise.resolve();
    });
  };

  test('filters servers by scope and search query and groups them into User and Project sections', async () => {
    await setup();
    const container = await render({ workbench: true });
    await settle();

    expect(container.textContent).toContain('User servers');
    expect(container.querySelector('[aria-label="Switch project"]')).toBeNull();
    expect(container.textContent).toContain('Project servers');
    expect(container.textContent).toContain('user-server');
    expect(container.textContent).toContain('project-server');

    await act(async () => { button(container, 'User 1').click(); });
    expect(container.textContent).toContain('user-server');
    expect(container.textContent).not.toContain('project-server');

    await act(async () => { button(container, 'Project 1').click(); });
    expect(container.textContent).not.toContain('user-server');
    expect(container.textContent).toContain('project-server');

    await act(async () => { button(container, 'All 2').click(); });
    const search = container.querySelector<HTMLInputElement>('input[placeholder="Search servers"]');
    if (!search) throw new Error('Missing server search');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(search, 'project');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).not.toContain('user-server');
    expect(container.textContent).toContain('project-server');
  });

  test('loads raw config inside the server detail and sends expectedFingerprint to mcpUpdateServer', async () => {
    const client = await setup();
    const container = await render();
    await settle();

    const row = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile'))
      .find((entry) => entry.textContent?.includes('user-server'));
    expect(row?.querySelector('use[href="#tr-arrow-right-s"]')).not.toBeNull();

    await openServer(container, 'user-server');
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    expect(client.mcpGetConfig).toHaveBeenCalledTimes(1);
    const url = container.querySelector<HTMLInputElement>('#mcp-url');
    if (!url) throw new Error('Missing URL field');
    expect(url.value).toBe('https://old.example/mcp');

    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(url, 'https://new.example/mcp');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const save = button(container, 'Save');
    await act(async () => { save.click(); });
    await settle();

    expect(client.mcpUpdateServer).toHaveBeenCalledTimes(1);
    const input = client.mcpUpdateServer.mock.calls[0]?.[0];
    expect(input?.expectedFingerprint).toBe('user-fingerprint');
    expect(input?.name).toBe('user-server');
    expect(input?.config).toMatchObject({
      url: 'https://new.example/mcp',
      toolExposure: { mode: 'full' },
      oauth: { clientId: 'x' },
    });
    expect(container.textContent).toContain('User servers');
  });

  test('edits an override-only project entry without inventing a transport', async () => {
    const client = await setup();
    client.mcpGetConfig.mockResolvedValue({
      scope: 'project',
      path: '/repo/alpha/.pi/mcp.json',
      directory: '/repo/alpha',
      exists: true,
      raw: { mcpServers: { 'project-server': { env: { TOKEN: 'p' } } } },
    });
    const container = await render({ workbench: true });
    await settle();

    await openServer(container, 'project-server');
    expect(container.textContent).toContain('This project entry overrides the user-level server.');
    const command = container.querySelector<HTMLInputElement>('#mcp-command');
    if (!command) throw new Error('Missing command field');
    expect(command.value).toBe('');
    const env = container.querySelector<HTMLTextAreaElement>('#mcp-env');
    if (!env) throw new Error('Missing env field');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing textarea value setter');
    await act(async () => {
      setValue.call(env, 'TOKEN=${TOKEN}');
      env.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const save = button(container, 'Save');
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); });
    await settle();

    const input = client.mcpUpdateServer.mock.calls[0]?.[0];
    expect(input?.expectedFingerprint).toBe('project-fingerprint');
    expect(input?.config).toEqual({ env: { TOKEN: '${TOKEN}' } });
  });

  test('closes the login dialog when the sign-in flow finishes', async () => {
    let finish: () => void = () => {};
    const client = await setup({ servers: [server({ name: 'docs', state: 'needs-auth', transport: 'http', fingerprint: 'docs' })] });
    client.mcpSignIn.mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve({ started: true, loginId: 'mcplogin_1' });
    }));
    const container = await render();
    await settle();
    expect(container.textContent).toContain('Sign in to authorize this server before its tools can run.');

    await act(async () => { button(container, 'Sign in').click(); });
    await act(async () => {
      pushHandler?.({
        channel: 'provider.login',
        data: {
          loginId: 'mcplogin_1',
          provider: 'docs',
          method: 'oauth',
          status: 'pending',
          authUrl: 'https://example.test/authorize',
        },
      });
      await Promise.resolve();
    });
    expect(document.body.textContent).toContain('https://example.test/authorize');

    await act(async () => {
      finish();
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle();
    expect(document.body.textContent).not.toContain('https://example.test/authorize');
    expect(client.mcpStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  test('asks for inline confirmation before removing a server from its detail and passes expectedFingerprint', async () => {
    const client = await setup();
    const container = await render({ workbench: true });
    await settle();

    await openServer(container, 'project-server');
    await act(async () => { button(container, 'Delete').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const inlineConfirm = container.querySelector('[data-settings-inline-confirm]');
    expect(inlineConfirm?.textContent).toContain('Delete project-server?');
    if (!inlineConfirm) throw new Error('Missing inline delete confirmation');
    expect(container.querySelectorAll('button').length).toBeGreaterThan(0);
    const deleteButtonsWhileConfirming = Array.from(container.querySelectorAll('button'))
      .filter((el) => el.textContent?.trim() === 'Delete');
    expect(deleteButtonsWhileConfirming).toHaveLength(1);
    await act(async () => { button(inlineConfirm, 'Cancel').click(); });
    expect(container.querySelector('[data-settings-inline-confirm]')).toBeNull();
    expect(document.activeElement?.textContent?.trim()).toBe('Delete');
    expect(client.mcpRemoveServer).toHaveBeenCalledTimes(0);

    await act(async () => { button(container, 'Delete').click(); });
    await settle();
    const confirmArea = container.querySelector('[data-settings-inline-confirm]');
    if (!confirmArea) throw new Error('Missing inline delete confirmation');
    await act(async () => { button(confirmArea, 'Delete').click(); });
    await settle();

    expect(client.mcpRemoveServer).toHaveBeenCalledTimes(1);
    expect(client.mcpRemoveServer.mock.calls[0]?.[0]).toEqual({
      scope: 'project',
      directory: '/repo/alpha',
      name: 'project-server',
      expectedFingerprint: 'project-fingerprint',
    });
  });

  test('loads server logs inline, guards unsaved edits on back, and exits on detail reset', async () => {
    const client = await setup();
    spies.push(spyOn(client.piClient, 'mcpGetServerLog').mockResolvedValue({
      lines: ['started stdio bridge'],
    }));
    const { resetCapabilityDetails } = await import('@/hooks/useCapabilityDetail');
    const container = await render();
    await settle();

    await openServer(container, 'user-server');
    await act(async () => { button(container, 'View log').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('started stdio bridge');

    const url = container.querySelector<HTMLInputElement>('#mcp-url');
    if (!url) throw new Error('Missing URL field');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(url, 'https://unsaved.example/mcp');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(container, 'MCP').click(); });
    await settle();
    const confirmDialog = document.querySelector('[role="dialog"]');
    expect(confirmDialog?.textContent).toContain('Discard unsaved changes?');
    await act(async () => { button(confirmDialog as ParentNode, 'Discard').click(); });
    await settle();
    expect(container.textContent).toContain('User servers');

    await openServer(container, 'user-server');
    await act(async () => { resetCapabilityDetails(); });
    await settle();
    expect(container.textContent).toContain('User servers');
  });

  test('keeps the locked fingerprint across live status pushes while editing and tracks Form/JSON dirty state accurately', async () => {
    const client = await setup();
    const container = await render();
    await settle();

    await openServer(container, 'user-server');

    await openJsonMode();
    const formChip = Array.from(container.querySelectorAll<HTMLButtonElement>('#mcp-editor-mode button'))
      .find((entry) => entry.textContent?.trim() === 'Form');
    if (!formChip) throw new Error('Missing form mode');
    await act(async () => { formChip.click(); });
    await settle();
    await act(async () => { button(container, 'MCP').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('User servers');

    await openServer(container, 'user-server');
    expect(container.querySelector('[data-mcp-dirty-save-bar]')?.getAttribute('data-mcp-dirty-save-bar')).toBe('clean');
    expect(button(container, 'Save').disabled).toBe(true);
    expect(button(container, 'Discard').disabled).toBe(true);
    const url = container.querySelector<HTMLInputElement>('#mcp-url');
    if (!url) throw new Error('Missing URL field');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(url, 'https://mine.example/mcp');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelector('[data-mcp-dirty-save-bar]')?.getAttribute('data-mcp-dirty-save-bar')).toBe('dirty');
    expect(button(container, 'Save').disabled).toBe(false);

    await act(async () => {
      pushHandler?.({
        channel: 'mcp.status',
        data: {
          directory: null,
          status: {
            directory: null,
            servers: [
              server({
                name: 'user-server',
                scope: 'user',
                transport: 'http',
                fingerprint: 'external-fingerprint-v2',
                target: 'https://external.example/mcp',
              }),
            ],
            projectTrusted: true,
          },
        },
      });
      await Promise.resolve();
    });
    await settle();

    await act(async () => { button(container, 'Save').click(); });
    await settle();
    expect(client.mcpUpdateServer.mock.calls[0]?.[0]?.expectedFingerprint).toBe('user-fingerprint');
  });

  test('surfaces removal failure inside the server detail', async () => {
    const client = await setup();
    client.mcpRemoveServer.mockRejectedValue(new Error('fingerprint mismatch on delete'));
    const container = await render({ workbench: true });
    await settle();

    await openServer(container, 'project-server');
    await act(async () => { button(container, 'Delete').click(); });
    await settle();
    const confirmArea = container.querySelector('[data-settings-inline-confirm]');
    if (!confirmArea) throw new Error('Missing inline delete confirmation');
    await act(async () => { button(confirmArea, 'Delete').click(); });
    await settle();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('fingerprint mismatch on delete');
  });

  test('handles an mcplogin_ push independently inside the MCP page', async () => {
    const client = await setup({ servers: [server({ name: 'docs', state: 'needs-auth', transport: 'http', fingerprint: 'docs' })] });
    const container = await render();
    await settle();

    await act(async () => {
      pushHandler?.({
        channel: 'provider.login',
        data: {
          loginId: 'mcplogin_1',
          provider: 'docs',
          method: 'oauth',
          status: 'pending',
          authUrl: 'https://example.test/authorize',
        },
      });
      await Promise.resolve();
    });
    expect(document.body.textContent).toContain('https://example.test/authorize');
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input, .tr-tile input');
    if (!input) throw new Error('Missing callback URL input');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(input, 'http://localhost/callback?code=abc');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(container, 'Continue').click(); });
    await settle();
    expect(client.providerLoginReply.mock.calls[0]).toEqual([client.piClient, 'mcplogin_1', 'http://localhost/callback?code=abc']);

    await act(async () => { button(container, 'Cancel').click(); });
    await settle();
    expect(client.providerLoginCancel.mock.calls[0]).toEqual([client.piClient, 'mcplogin_1']);
  });

  test('opens JSON mode from an empty create form without an error', async () => {
    await setup();
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    expect(textarea?.value).toBe('');
    expect(document.body.textContent).not.toContain('The JSON is not a valid MCP configuration.');
  });

  test('opens JSON mode for an override-only project entry', async () => {
    const client = await setup();
    client.mcpGetConfig.mockResolvedValue({
      scope: 'project',
      path: '/repo/alpha/.pi/mcp.json',
      directory: '/repo/alpha',
      exists: true,
      raw: { mcpServers: { 'project-server': { env: { TOKEN: '${TOKEN}' } } } },
    });
    const container = await render({ workbench: true });
    await settle();

    await openServer(container, 'project-server');
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    expect(textarea?.value).toContain('mcpServers');
    expect(textarea?.value).toContain('${TOKEN}');
    expect(document.body.textContent).not.toContain('The JSON is not a valid MCP configuration.');
  });

  test('keeps JSON-only fields when saving from the form after a JSON edit', async () => {
    const client = await setup();
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({
      name: 'docs',
      url: 'https://docs.example/mcp',
      toolExposure: { mode: 'full' },
    }));
    await settle();

    const formChip = Array.from(document.querySelectorAll<HTMLButtonElement>('#mcp-editor-mode button'))
      .find((entry) => entry.textContent?.trim() === 'Form');
    if (!formChip) throw new Error('Missing form mode');
    await act(async () => { formChip.click(); });
    await settle();

    const save = button(document, 'Save');
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); });
    await flush();

    expect(client.mcpAddServer).toHaveBeenCalledTimes(1);
    expect(client.mcpAddServer.mock.calls[0]?.[0]).toMatchObject({
      scope: 'project',
      name: 'docs',
      config: {
        url: 'https://docs.example/mcp',
        toolExposure: { mode: 'full' },
      },
    });
  });

  test('retries only the failed entries after a partial batch save', async () => {
    const client = await setup();
    client.mcpAddServer.mockImplementation((input) => (
      input.name === 'alpha'
        ? Promise.resolve({ status: client.status })
        : Promise.reject(new Error('already exists'))
    ));
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({
      mcpServers: {
        alpha: { command: 'npx', args: ['-y', 'alpha'] },
        beta: { url: 'https://beta.example/mcp' },
      },
    }));
    await settle();

    const save = button(document, 'Save 2 servers');
    await act(async () => { save.click(); });
    await flush();

    expect(client.mcpAddServer.mock.calls.map((call) => call[0]?.name)).toEqual(['alpha', 'beta']);
    expect(document.body.textContent).toContain('Failed');
    const remaining = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    expect(remaining?.value).toContain('beta');
    expect(remaining?.value).not.toContain('alpha');

    client.mcpAddServer.mockResolvedValue({ status: client.status });
    if (!remaining) throw new Error('Missing remaining JSON');
    await setTextareaValue(remaining, JSON.stringify({
      mcpServers: { beta: { url: 'https://beta.example/mcp' } },
    }));
    await settle();
    const retry = button(document, 'Save');
    await act(async () => { retry.click(); });
    await flush();

    expect(client.mcpAddServer.mock.calls.map((call) => call[0]?.name)).toEqual(['alpha', 'beta', 'beta']);
  });

  test('keeps the form switch disabled when JSON renames an edited server', async () => {
    await setup();
    const container = await render();
    await settle();

    await openServer(container, 'user-server');
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({
      mcpServers: { renamed: { url: 'https://renamed.example/mcp' } },
    }));
    await settle();

    const formChip = Array.from(document.querySelectorAll<HTMLButtonElement>('#mcp-editor-mode button'))
      .find((entry) => entry.textContent?.trim() === 'Form');
    expect(formChip?.disabled).toBe(true);
    expect(document.body.textContent).toContain('Editing keeps the server name "user-server".');
  });

  test('adds servers from a pasted mcpServers object', async () => {
    const client = await setup();
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({
      mcpServers: {
        alpha: { command: 'npx', args: ['-y', 'alpha'] },
        beta: { url: 'https://beta.example/mcp' },
      },
    }));
    await settle();

    expect(document.body.textContent).toContain('Recognized: 2');
    const formChip = Array.from(document.querySelectorAll<HTMLButtonElement>('#mcp-editor-mode button'))
      .find((entry) => entry.textContent?.trim() === 'Form');
    expect(formChip?.disabled).toBe(true);

    const save = button(document, 'Save 2 servers');
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); });
    await flush();

    expect(client.mcpAddServer).toHaveBeenCalledTimes(2);
    expect(client.mcpAddServer.mock.calls[0]?.[0]).toMatchObject({
      scope: 'project',
      name: 'alpha',
      config: { command: 'npx', args: ['-y', 'alpha'] },
    });
    expect(client.mcpAddServer.mock.calls[1]?.[0]).toMatchObject({
      scope: 'project',
      name: 'beta',
      config: { url: 'https://beta.example/mcp' },
    });
    expect(document.querySelector('#mcp-json')).toBeNull();
  });

  test('asks for a name when a pasted object has none', async () => {
    const client = await setup();
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({ command: 'uvx', args: ['tool'] }));
    await settle();

    expect(document.body.textContent).toContain('This object has no name. Enter one.');
    const name = document.querySelector<HTMLInputElement>('#mcp-json-name');
    if (!name) throw new Error('Missing JSON name');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(name, 'solo');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const save = button(document, 'Save');
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); });
    await flush();

    expect(client.mcpAddServer).toHaveBeenCalledTimes(1);
    expect(client.mcpAddServer.mock.calls[0]?.[0]).toMatchObject({
      scope: 'project',
      name: 'solo',
      config: { command: 'uvx', args: ['tool'] },
    });
  });

  test('refuses a server object without a command or URL', async () => {
    await setup();
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({ mcpServers: { empty: { description: 'x' } } }));
    await settle();

    expect(document.body.textContent).toContain('Each server needs a command or a URL.');
    expect(button(document, 'Save').disabled).toBe(true);
  });

  test('edits a server from its full JSON and keeps the fingerprint', async () => {
    const client = await setup();
    const container = await render();
    await settle();

    await openServer(container, 'user-server');
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    expect(textarea.value).toContain('https://old.example/mcp');
    await setTextareaValue(textarea, JSON.stringify({
      url: 'https://new.example/mcp',
      headers: { Authorization: 'Bearer new' },
      toolExposure: { mode: 'full' },
      oauth: { clientId: 'x' },
    }));
    await settle();

    const save = button(document, 'Save');
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); });
    await flush();

    expect(client.mcpUpdateServer).toHaveBeenCalledTimes(1);
    expect(client.mcpUpdateServer.mock.calls[0]?.[0]).toMatchObject({
      expectedFingerprint: 'user-fingerprint',
      name: 'user-server',
      config: {
        url: 'https://new.example/mcp',
        headers: { Authorization: 'Bearer new' },
        toolExposure: { mode: 'full' },
        oauth: { clientId: 'x' },
      },
    });
  });

  test('keeps unknown JSON fields when switching to the form and back', async () => {
    await setup();
    const container = await render({ workbench: true });
    await settle();

    await act(async () => { button(container, 'Add server').click(); });
    await settle();
    await openJsonMode();

    const textarea = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!textarea) throw new Error('Missing JSON editor');
    await setTextareaValue(textarea, JSON.stringify({
      name: 'docs',
      url: 'https://docs.example/mcp',
      toolExposure: { mode: 'full' },
    }));
    await settle();

    const formChip = Array.from(document.querySelectorAll<HTMLButtonElement>('#mcp-editor-mode button'))
      .find((entry) => entry.textContent?.trim() === 'Form');
    if (!formChip) throw new Error('Missing form mode');
    await act(async () => { formChip.click(); });
    await settle();
    expect(document.querySelector<HTMLInputElement>('#mcp-url')?.value).toBe('https://docs.example/mcp');

    await openJsonMode();
    const next = document.querySelector<HTMLTextAreaElement>('#mcp-json');
    if (!next) throw new Error('Missing JSON editor');
    expect(next.value).toContain('"toolExposure"');
  });

  test('import panel scans tools without a paste JSON tab', async () => {
    const client = await setup();
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Import MCP servers').click(); });
    await settle();

    expect(client.scanMcp).toHaveBeenCalledTimes(1);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Scan other tools for MCP servers');
    expect(dialog?.textContent).not.toContain('Paste JSON');
    expect(dialog?.querySelector('#mcp-json')).toBeNull();
  });

  test('disables project scope in the add dialog when no project is open', async () => {
    const client = await setup({ directory: null });
    const container = await render();
    await settle();
    expect(client.mcpStatus.mock.calls[0]).toEqual([null]);
    expect(container.querySelector('[aria-label="Switch project"]')).toBeNull();

    await act(async () => { button(container, 'Add server').click(); });
    const scope = document.querySelector<HTMLElement>('#mcp-scope');
    if (!scope) throw new Error('Missing scope selector');
    expect(button(scope, 'User').getAttribute('aria-pressed')).toBe('true');
    expect(button(scope, 'Project').disabled).toBe(true);
  });

  test('tests an enabled server directly without an approval button or confirmation dialog', async () => {
    const client = await setup({
      directory: null,
      servers: [server({ name: 'user-server', scope: 'user', state: 'connecting', fingerprint: 'user-fingerprint' })],
    });
    const container = await render();
    await settle();

    expect(Array.from(container.querySelectorAll('button')).some((entry) => entry.textContent?.trim() === 'Approve')).toBe(false);
    await openServer(container, 'user-server');
    await act(async () => { button(container, 'Test').click(); });
    await settle();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(client.mcpTestServer.mock.calls[0]).toEqual([{
      scope: 'user',
      directory: null,
      name: 'user-server',
      expectedFingerprint: 'user-fingerprint',
    }]);
  });

  test('locks the project switch when the global switch is off', async () => {
    await setup({
      servers: [server({ name: 'shared', scope: 'project', enabled: false, globalEnabled: false })],
    });
    const container = await render({ workbench: true });
    await settle();

    expect(container.textContent).toContain('Disabled globally');
    const toggle = container.querySelector('[role="switch"]');
    expect(toggle?.getAttribute('aria-disabled')).toBe('true');

    await act(async () => { button(container, 'Global settings').click(); });
    const { useUIStore } = await import('@/stores/useUIStore');
    expect(useUIStore.getState().settingsJumpRequest?.page).toBe('mcp');
  });

  test('keeps project switches disabled when the host omits the global state', async () => {
    await setup({
      servers: [server({ name: 'shared', scope: 'project', globalEnabled: undefined })],
    });
    const container = await render({ workbench: true });
    await settle();

    expect(container.textContent).toContain('This host does not report the global switch');
    const toggle = container.querySelector('[role="switch"]');
    expect(toggle?.getAttribute('aria-disabled')).toBe('true');
  });

  test('renders idle, connected tool counts, and failed details cleanly on cards', async () => {
    await setup({
      servers: [
        server({ name: 'idle-server', state: 'idle' }),
        server({ name: 'ready-server', state: 'connected', tools: ['search', 'fetch'] }),
        server({ name: 'broken-server', state: 'failed', detail: 'ECONNREFUSED' }),
      ],
    });
    const container = await render({ workbench: true });
    await settle();

    expect(container.textContent).toContain('Not connected');
    expect(container.textContent).toContain('2 tools');
    expect(container.textContent).toContain('ECONNREFUSED');
  });

  test('renders temporary badge and forwards temporary when runtime-only mode is checked', async () => {
    const { useMcpSwitchModeStore } = await import('@/stores/useMcpSwitchModeStore');
    const previous = useMcpSwitchModeStore.getState().runtimeOnly;
    useMcpSwitchModeStore.setState({ runtimeOnly: false });
    try {
      const { mcpSetServerEnabled } = await setup({
        servers: [
          server({ name: 'temp-server', state: 'connected', temporary: true }),
        ],
      });
      const container = await render({ workbench: true });
      await settle();

      expect(container.textContent).toContain('Temporary');
      const checkbox = container.querySelector<HTMLButtonElement>('[data-settings-item="mcp.switchRuntimeOnly"] [role="checkbox"]');
      if (!checkbox) throw new Error('Missing temporary switch checkbox');
      await act(async () => {
        checkbox.click();
      });
      expect(useMcpSwitchModeStore.getState().runtimeOnly).toBe(true);

      const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]');
      if (!toggle) throw new Error('Missing MCP server toggle');
      await act(async () => {
        toggle.click();
        await Promise.resolve();
      });
      expect(mcpSetServerEnabled.mock.calls).toEqual([['/repo/alpha', 'temp-server', false, 'project', true]]);
    } finally {
      await act(async () => {
        useMcpSwitchModeStore.setState({ runtimeOnly: previous });
      });
    }
  });

  test('opens pending server detail once the matching directory status arrives', async () => {
    const { useMcpPendingSelectionStore } = await import('@/components/sections/mcp/mcpPendingSelection');
    useMcpPendingSelectionStore.getState().request({
      scope: 'project',
      name: 'docs',
      directory: '/repo/alpha',
    });
    try {
      await setup({
        servers: [
          server({ name: 'docs', state: 'connected', scope: 'project' }),
        ],
      });
      const container = await render({ workbench: true });
      await settle();

      expect(container.textContent).toContain('docs');
      expect(useMcpPendingSelectionStore.getState().pending).toBeNull();
      expect(container.textContent).toContain('Test');
      expect(container.textContent).not.toContain('Add server');
    } finally {
      useMcpPendingSelectionStore.getState().clear();
    }
  });

  test('clears a pending server that belongs to another directory after status loads', async () => {
    const { useMcpPendingSelectionStore } = await import('@/components/sections/mcp/mcpPendingSelection');
    useMcpPendingSelectionStore.getState().request({
      scope: 'project',
      name: 'docs',
      directory: '/repo/other',
    });
    try {
      await setup({
        servers: [
          server({ name: 'docs', state: 'connected', scope: 'project' }),
        ],
      });
      const container = await render({ workbench: true });
      await settle();

      expect(useMcpPendingSelectionStore.getState().pending).toBeNull();
      expect(container.textContent).toContain('Add server');
    } finally {
      useMcpPendingSelectionStore.getState().clear();
    }
  });
});

describe('useProviderAuth MCP login isolation', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];
  let pushHandler: ((push: WsPush) => void) | null = null;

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
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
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
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  test('a provider login push keeps its state and an mcplogin_ push does not replace it', async () => {
    const { piClient } = await import('@/lib/pi/client');
    const hostApi = await import('@/lib/pi/host-api');
    const { createRoot } = await import('react-dom/client');
    const { useProviderAuth } = await import('@/hooks/useProviderAuth');

    spies.push(
      spyOn(hostApi, 'providerStatus').mockResolvedValue([]),
      spyOn(piClient, 'subscribePushes').mockImplementation((handler: (push: WsPush) => void) => {
        pushHandler = handler;
        return () => {};
      }),
    );

    const Harness = () => {
      const auth = useProviderAuth();
      return <span data-login={auth.login?.loginId ?? 'none'} />;
    };
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root?.render(<Harness />); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.querySelector('span')?.dataset.login).toBe('none');

    await act(async () => {
      pushHandler?.({
        channel: 'provider.login',
        data: { loginId: 'provider_1', provider: 'openai', method: 'oauth', status: 'pending' },
      });
      await Promise.resolve();
    });
    expect(container.querySelector('span')?.dataset.login).toBe('provider_1');

    await act(async () => {
      pushHandler?.({
        channel: 'provider.login',
        data: { loginId: 'mcplogin_1', provider: 'docs', method: 'oauth', status: 'pending', authUrl: 'https://example.test' },
      });
      await Promise.resolve();
    });
    expect(container.querySelector('span')?.dataset.login).toBe('provider_1');
  });
});
