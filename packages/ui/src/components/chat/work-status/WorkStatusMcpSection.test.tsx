import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { McpStatusSnapshot } from '@pialo/contracts';
import type { Root } from 'react-dom/client';

describe('WorkStatusMcpSection', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root;
  let act: typeof import('react')['act'];
  let I18nProvider: typeof import('@/lib/i18n')['I18nProvider'];
  let piClient: typeof import('@/lib/pi/client')['piClient'];
  let useUIStore: typeof import('@/stores/useUIStore')['useUIStore'];
  let useProjectsStore: typeof import('@/stores/useProjectsStore')['useProjectsStore'];
  let useSessionUIStore: typeof import('@/sync/session-ui-store')['useSessionUIStore'];
  let useMcpPendingSelectionStore: typeof import('@/components/sections/mcp/mcpPendingSelection')['useMcpPendingSelectionStore'];
  let useProjectCapabilityViewStore: typeof import('@/components/sections/projects/projectSettingsTabs')['useProjectCapabilityViewStore'];
  let WorkStatusMcpSection: typeof import('./WorkStatusMcpSection')['WorkStatusMcpSection'];
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(async () => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      sessionStorage: dom.sessionStorage,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      ResizeObserver: dom.ResizeObserver,
      MutationObserver: dom.MutationObserver,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    descriptors.clear();
    for (const [name, value] of Object.entries(values)) {
      descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    const reactModule = await import('react');
    const reactDomClient = await import('react-dom/client');
    const i18nModule = await import('@/lib/i18n');
    const clientModule = await import('@/lib/pi/client');
    const uiModule = await import('@/stores/useUIStore');
    const projectsModule = await import('@/stores/useProjectsStore');
    const sessionUiModule = await import('@/sync/session-ui-store');
    const pendingModule = await import('@/components/sections/mcp/mcpPendingSelection');
    const projectTabsModule = await import('@/components/sections/projects/projectSettingsTabs');
    const sectionModule = await import('./WorkStatusMcpSection');
    act = reactModule.act;
    I18nProvider = i18nModule.I18nProvider;
    piClient = clientModule.piClient;
    useUIStore = uiModule.useUIStore;
    useProjectsStore = projectsModule.useProjectsStore;
    useSessionUIStore = sessionUiModule.useSessionUIStore;
    useMcpPendingSelectionStore = pendingModule.useMcpPendingSelectionStore;
    useProjectCapabilityViewStore = projectTabsModule.useProjectCapabilityViewStore;
    WorkStatusMcpSection = sectionModule.WorkStatusMcpSection;
    useMcpPendingSelectionStore.getState().clear();
    useProjectsStore.setState({ projects: [{ id: 'proj-1', path: '/repo', label: 'Repo' }] });
    useSessionUIStore.setState({
      availableWorktreesByProject: new Map([
        ['/repo', [{ path: '/repo-wt', projectDirectory: '/repo', branch: 'feat', label: 'wt' }]],
      ]),
    });
    host = document.createElement('div');
    document.body.append(host);
    root = reactDomClient.createRoot(host);
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    for (const spy of spies.splice(0)) spy.mockRestore();
    useMcpPendingSelectionStore.getState().clear();
    await dom.happyDOM.abort();
    dom.close();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    descriptors.clear();
  });

  test('lists every server without switches and opens matching global or project settings detail', async () => {
    const snapshot: McpStatusSnapshot = {
      directory: '/repo-wt',
      projectTrusted: true,
      servers: [
        {
          name: 'engram',
          scope: 'user',
          source: '/home/.agents/mcp.json',
          transport: 'stdio',
          state: 'connected',
          enabled: true,
          globalEnabled: true,
          fingerprint: 'fp-1',
          target: 't-1',
        },
        {
          name: 'docs',
          scope: 'project',
          source: '/repo/.agents/mcp.json',
          transport: 'http',
          state: 'disabled',
          enabled: false,
          globalEnabled: true,
          fingerprint: 'fp-2',
          target: 't-2',
        },
      ],
    };
    const pushSpy = spyOn(piClient, 'subscribePushes');
    pushSpy.mockReturnValue(() => undefined);
    const statusSpy = spyOn(piClient, 'subscribeStatus');
    statusSpy.mockReturnValue(() => undefined);
    spies.push(
      spyOn(piClient, 'mcpStatus').mockResolvedValue(snapshot),
      pushSpy,
      statusSpy,
    );

    const openSettingsAt = spyOn(useUIStore.getState(), 'openSettingsAt');
    const setSelectedProject = spyOn(useUIStore.getState(), 'setSettingsProjectsSelectedId');
    spies.push(openSettingsAt, setSelectedProject);

    await act(async () => {
      root.render(
        <I18nProvider>
          <WorkStatusMcpSection directory="/repo-wt" />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host.textContent).toContain('engram');
    expect(host.textContent).toContain('docs');
    expect(host.textContent).toContain('Global');
    expect(host.textContent).toContain('Project');

    const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')];
    const engramButton = buttons.find((button) => {
      const labelledBy = button.getAttribute('aria-labelledby');
      return labelledBy ? document.getElementById(labelledBy)?.textContent?.includes('engram') : false;
    });
    const docsButton = buttons.find((button) => {
      const labelledBy = button.getAttribute('aria-labelledby');
      return labelledBy ? document.getElementById(labelledBy)?.textContent?.includes('docs') : false;
    });
    if (!engramButton || !docsButton) throw new Error('Missing MCP row buttons');

    await act(async () => {
      engramButton.click();
    });
    expect(useMcpPendingSelectionStore.getState().pending).toEqual({
      scope: 'user',
      name: 'engram',
      directory: null,
    });
    expect(openSettingsAt.mock.calls.at(-1)).toEqual(['mcp']);

    await act(async () => {
      docsButton.click();
    });
    expect(useMcpPendingSelectionStore.getState().pending).toEqual({
      scope: 'project',
      name: 'docs',
      directory: '/repo',
    });
    expect(setSelectedProject.mock.calls.at(-1)).toEqual(['proj-1']);
    expect(openSettingsAt.mock.calls.at(-1)).toEqual(['projects', 'projects.capability.mcp']);
    expect(useProjectCapabilityViewStore.getState().view).toBe('mcp');
  });

  test('renders nothing when the directory has no MCP servers', async () => {
    const pushSpy = spyOn(piClient, 'subscribePushes');
    pushSpy.mockReturnValue(() => undefined);
    const statusSpy = spyOn(piClient, 'subscribeStatus');
    statusSpy.mockReturnValue(() => undefined);
    spies.push(
      spyOn(piClient, 'mcpStatus').mockResolvedValue({
        directory: '/repo',
        projectTrusted: true,
        servers: [],
      }),
      pushSpy,
      statusSpy,
    );

    await act(async () => {
      root.render(
        <I18nProvider>
          <WorkStatusMcpSection directory="/repo" />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    expect(host.textContent).toBe('');
  });
});
