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
  let useMcpSwitchModeStore: typeof import('@/stores/useMcpSwitchModeStore')['useMcpSwitchModeStore'];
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
    const modeStoreModule = await import('@/stores/useMcpSwitchModeStore');
    const sectionModule = await import('./WorkStatusMcpSection');
    act = reactModule.act;
    I18nProvider = i18nModule.I18nProvider;
    piClient = clientModule.piClient;
    useMcpSwitchModeStore = modeStoreModule.useMcpSwitchModeStore;
    WorkStatusMcpSection = sectionModule.WorkStatusMcpSection;
    useMcpSwitchModeStore.setState({ runtimeOnly: false });
    host = document.createElement('div');
    document.body.append(host);
    root = reactDomClient.createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    for (const spy of spies.splice(0)) spy.mockRestore();
    useMcpSwitchModeStore.setState({ runtimeOnly: false });
    await dom.happyDOM.abort();
    dom.close();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    descriptors.clear();
  });

  test('shows active servers, folds disabled servers, and sends temporary toggles when enabled', async () => {
    const snapshot: McpStatusSnapshot = {
      directory: '/repo',
      projectTrusted: true,
      servers: [
        {
          name: 'docs',
          scope: 'project',
          source: '/repo/.agents/mcp.json',
          transport: 'http',
          state: 'connected',
          enabled: true,
          globalEnabled: true,
          temporary: true,
          fingerprint: 'fp-1',
          target: 't-1',
        },
        {
          name: 'legacy',
          scope: 'project',
          source: '/repo/.agents/mcp.json',
          transport: 'stdio',
          state: 'disabled',
          enabled: false,
          globalEnabled: true,
          fingerprint: 'fp-2',
          target: 't-2',
        },
      ],
    };
    const toggleCalls: Array<unknown[]> = [];
    const pushSpy = spyOn(piClient, 'subscribePushes');
    pushSpy.mockReturnValue(() => undefined);
    const statusSpy = spyOn(piClient, 'subscribeStatus');
    statusSpy.mockReturnValue(() => undefined);
    spies.push(
      spyOn(piClient, 'mcpStatus').mockResolvedValue(snapshot),
      pushSpy,
      statusSpy,
      spyOn(piClient, 'mcpSetServerEnabled').mockImplementation(async (...args) => {
        toggleCalls.push(args);
        return snapshot;
      }),
    );
    useMcpSwitchModeStore.setState({ runtimeOnly: true });

    await act(async () => {
      root.render(
        <I18nProvider>
          <WorkStatusMcpSection sessionId="ses-1" directory="/repo" />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.textContent).toContain('docs');
    expect(host.textContent).toContain('Temporary');
    expect(host.textContent).not.toContain('legacy');
    expect(host.textContent).toContain('Show 1 disabled');

    const docsSwitch = host.querySelector<HTMLButtonElement>('[aria-label="Toggle docs"]');
    if (!docsSwitch) throw new Error('Missing MCP toggle switch');
    await act(async () => {
      docsSwitch.click();
      await Promise.resolve();
    });
    expect(toggleCalls).toEqual([['/repo', 'docs', false, 'project', true]]);

    const expandButton = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
      .find((button) => {
        const labelledBy = button.getAttribute('aria-labelledby');
        return labelledBy ? document.getElementById(labelledBy)?.textContent?.includes('Show 1 disabled') : false;
      });
    if (!expandButton) throw new Error('Missing disabled fold button');
    await act(async () => {
      expandButton.click();
    });
    expect(host.textContent).toContain('legacy');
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
          <WorkStatusMcpSection sessionId="ses-1" directory="/repo" />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    expect(host.textContent).toBe('');
  });
});
