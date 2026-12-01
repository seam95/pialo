import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ProjectTrustSummary } from '@pialo/contracts';
import type { ProjectSetup } from '@/lib/pialoConfig';
import type { ProjectSetupState } from './useProjectSetup';

const summaryOf = (overrides: Partial<ProjectTrustSummary> = {}): ProjectTrustSummary => ({
  directory: '/repo/alpha',
  piResourceTrust: 'untrusted',
  trusted: true,
  acknowledgedSkills: [],
  pendingPiResources: [],
  pendingAliasSkills: [],
  deferred: false,
  ...overrides,
});

const setupOf = (overrides: { hash?: string | null; trusted?: boolean } = {}): ProjectSetup => ({
  trust: {
    hash: overrides.hash === undefined ? null : overrides.hash,
    trusted: overrides.trusted ?? true,
  },
  setupWorktree: [],
  setupWorktreeWait: false,
  teardownWorktree: [],
  projectActions: [],
  projectActionsPrimaryId: null,
  draftStarters: [],
  shared: {
    status: overrides.hash ? 'ok' : 'missing',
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

const makeSetupState = (setup: ProjectSetup, reload: () => Promise<void> = async () => undefined): ProjectSetupState => ({
  load: { state: 'ready', setup },
  reload,
  write: {
    personalActions: async () => true,
    sharedActions: async () => true,
    hiddenSharedActionIds: async () => true,
    personalCommands: async () => true,
    sharedCommands: async () => true,
    personalTeardownCommands: async () => true,
    sharedTeardownCommands: async () => true,
  },
});

describe('ProjectTrustSection', () => {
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
      fetch: async () => new Response('{}', { status: 200 }),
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

  const render = async (directory: string, setupState: ProjectSetupState = makeSetupState(setupOf())) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { ProjectTrustSection } = await import('./ProjectTrustSection');

    const initialUI = useUIStore.getState();
    restoreStores = () => useUIStore.setState(initialUI, true);

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustSection directory={directory} projectRef={{ id: 'alpha', path: directory }} setupState={setupState} />
        </I18nProvider>,
      );
    });
    return container;
  };

  const rerender = async (directory: string, setupState: ProjectSetupState = makeSetupState(setupOf())) => {
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProjectTrustSection } = await import('./ProjectTrustSection');
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustSection directory={directory} projectRef={{ id: 'alpha', path: directory }} setupState={setupState} />
        </I18nProvider>,
      );
    });
  };

  const settle = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const button = (container: HTMLElement, text: string): HTMLButtonElement => {
    const found = Array.from(container.querySelectorAll('button')).find((entry) => entry.textContent?.trim() === text);
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };

  const switchByLabel = (container: HTMLElement, label: string): HTMLButtonElement => {
    const found = container.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`);
    if (!found) throw new Error(`Missing switch: ${label}`);
    return found;
  };

  const spyClient = async () => {
    const { piClient } = await import('@/lib/pi/client');
    const projectTrustSummary = spyOn(piClient, 'projectTrustSummary');
    const setPiResourceTrust = spyOn(piClient, 'setPiResourceTrust');
    const setAliasSkillTrust = spyOn(piClient, 'setAliasSkillTrust');
    const acknowledgeAliasSkills = spyOn(piClient, 'acknowledgeAliasSkills');
    spies.push(projectTrustSummary, setPiResourceTrust, setAliasSkillTrust, acknowledgeAliasSkills);
    return { piClient, projectTrustSummary, setPiResourceTrust, setAliasSkillTrust, acknowledgeAliasSkills };
  };

  test('grants and revokes .pi resource trust via switch for the selected project', async () => {
    const client = await spyClient();
    client.projectTrustSummary.mockResolvedValue(summaryOf({ pendingPiResources: ['settings.json', 'skills/demo'] }));
    client.setPiResourceTrust.mockResolvedValueOnce(summaryOf({ piResourceTrust: 'granted', pendingPiResources: [] }))
      .mockResolvedValueOnce(summaryOf({ piResourceTrust: 'untrusted', pendingPiResources: [] }));

    const container = await render('/repo/alpha');
    await settle();
    expect(container.textContent).toContain('Waiting for trust: settings.json, skills/demo');

    const piSwitch = switchByLabel(container, 'Project resources');
    await act(async () => { piSwitch.click(); });
    await settle();
    expect(client.setPiResourceTrust.mock.calls[0]).toEqual(['/repo/alpha', 'granted']);
    expect(piSwitch.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).not.toContain('Waiting for trust');

    await act(async () => { piSwitch.click(); });
    await settle();
    expect(client.setPiResourceTrust.mock.calls.at(-1)).toEqual(['/repo/alpha', 'untrusted']);
    expect(piSwitch.getAttribute('aria-checked')).toBe('false');
  });

  test('toggles alias skill trust, acknowledges pending skills, and hides acknowledged list when empty', async () => {
    const client = await spyClient();
    const pending = summaryOf({ pendingAliasSkills: ['one', 'two'], acknowledgedSkills: [] });
    client.projectTrustSummary.mockResolvedValue(pending);
    client.setAliasSkillTrust.mockResolvedValue(pending);
    client.acknowledgeAliasSkills.mockResolvedValue(summaryOf({ pendingAliasSkills: [], acknowledgedSkills: ['one', 'two'] }));

    const container = await render('/repo/alpha');
    await settle();
    expect(container.textContent).not.toContain('Acknowledged skills:');

    const toggle = switchByLabel(container, 'Trust alias skills');
    await act(async () => { toggle.click(); });
    await settle();
    expect(client.setAliasSkillTrust.mock.calls[0]).toEqual(['/repo/alpha', false]);

    await act(async () => { button(container, 'one').click(); });
    await settle();
    expect(client.acknowledgeAliasSkills.mock.calls[0]).toEqual(['/repo/alpha', ['one']]);
    expect(container.textContent).toContain('Acknowledged skills: one, two');
  });

  test('acknowledges all pending alias skills in one action', async () => {
    const client = await spyClient();
    const pending = summaryOf({ pendingAliasSkills: ['one', 'two'] });
    client.projectTrustSummary.mockResolvedValue(pending);
    client.acknowledgeAliasSkills.mockResolvedValue(summaryOf({ acknowledgedSkills: ['one', 'two'] }));

    const container = await render('/repo/alpha');
    await settle();
    await act(async () => { button(container, 'Acknowledge all').click(); });
    await settle();
    expect(client.acknowledgeAliasSkills.mock.calls[0]).toEqual(['/repo/alpha', ['one', 'two']]);
  });

  test('shows team command trust row only when hash is present and handles review and revoke', async () => {
    const client = await spyClient();
    client.projectTrustSummary.mockResolvedValue(summaryOf({ piResourceTrust: 'granted' }));

    const container = await render('/repo/alpha', makeSetupState(setupOf({ hash: null })));
    await settle();
    expect(container.textContent).not.toContain('Team commands');

    let reloadCount = 0;
    const reload = async () => { reloadCount += 1; };
    await rerender('/repo/alpha', makeSetupState(setupOf({ hash: 'abc123', trusted: false }), reload));
    await settle();
    expect(container.textContent).toContain('Team commands');
    expect(container.textContent).toContain("Team commands are new or changed in the repository. They won't run here until you review them.");

    const confirmation = await import('@/lib/sharedTrustConfirmation');
    const reviewButton = button(container, 'Review');
    await act(async () => {
      reviewButton.click();
      await Promise.resolve();
    });
    expect(confirmation.getSharedTrustConfirmationSnapshot()?.project.path).toBe('/repo/alpha');
    confirmation.settleSharedTrustConfirmation('skip');
    await settle();
    expect(reloadCount).toBe(1);

    const pialoConfig = await import('@/lib/pialoConfig');
    const updateSpy = spyOn(pialoConfig, 'updateProjectSetup').mockResolvedValue(true);
    spies.push(updateSpy);
    await rerender('/repo/alpha', makeSetupState(setupOf({ hash: 'abc123', trusted: true }), reload));
    await settle();
    expect(container.textContent).toContain('Team commands are allowed to run on this machine.');
    await act(async () => { button(container, 'Revoke').click(); });
    await settle();
    expect(updateSpy.mock.calls[0]?.[1]).toEqual({ sharedTrustHash: null });
    expect(reloadCount).toBe(2);
  });

  test('ignores stale trust responses after switching directories', async () => {
    const client = await spyClient();
    let resolveAlpha: (value: ProjectTrustSummary) => void = () => {};
    const alpha = new Promise<ProjectTrustSummary>((resolve) => { resolveAlpha = resolve; });
    client.projectTrustSummary.mockImplementation((directory: string) => (
      directory === '/repo/alpha'
        ? alpha
        : Promise.resolve(summaryOf({ directory: '/repo/beta', piResourceTrust: 'granted' }))
    ));

    const container = await render('/repo/alpha');
    await rerender('/repo/beta');
    await settle();
    expect(switchByLabel(container, 'Project resources').getAttribute('aria-checked')).toBe('true');

    await act(async () => {
      resolveAlpha(summaryOf({ directory: '/repo/alpha', pendingPiResources: ['settings.json'] }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(switchByLabel(container, 'Project resources').getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).not.toContain('Waiting for trust');
  });

  test('keeps the previous summary and shows the error when a mutation fails', async () => {
    const client = await spyClient();
    client.projectTrustSummary.mockResolvedValue(summaryOf({ pendingPiResources: ['settings.json'] }));
    client.setPiResourceTrust.mockRejectedValue(new Error('permission denied'));

    const container = await render('/repo/alpha');
    await settle();
    await act(async () => { switchByLabel(container, 'Project resources').click(); });
    await settle();
    expect(container.textContent).toContain('Waiting for trust: settings.json');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('permission denied');
  });
});

describe('ProjectTrustBanner', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];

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
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  test('omits the no-pending-.pi phrase when only alias skills are pending and hides when empty', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { piClient } = await import('@/lib/pi/client');
    const { ProjectTrustBanner } = await import('./ProjectTrustBanner');

    let summary = summaryOf({ pendingAliasSkills: ['helper'] });
    const spy = spyOn(piClient, 'projectTrustSummary').mockImplementation(async () => summary);
    spies.push(spy);

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustBanner directory="/repo/alpha" />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Alias skills: helper');
    expect(container.textContent).not.toContain('No `.pi` resources are pending');
    expect(container.textContent).not.toContain('Open MCP settings');

    summary = summaryOf();
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustBanner directory="/repo/beta" />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toBe('');
  });
});
