import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type {
  ManagedPromptView,
  ManagedSkillView,
  ProjectTrustSummary,
  SkillImportRunResult,
  SkillScanResult,
} from '@pialo/contracts';

const skill = (overrides: Partial<ManagedSkillView>): ManagedSkillView => ({
  id: 'user:skills/skill/SKILL.md',
  name: 'skill',
  description: 'Does a thing',
  path: '/repo/alpha/.pi/skills/skill/SKILL.md',
  scope: 'project',
  enabled: true,
  readOnly: false,
  shadowed: false,
  effective: true,
  admitted: true,
  globalEnabled: true,
  projectOverride: null,
  disableModelInvocation: false,
  ...overrides,
});

const prompt = (overrides: Partial<ManagedPromptView>): ManagedPromptView => ({
  id: 'user:prompts/review.md',
  name: 'review',
  description: 'Review a diff',
  path: '/home/me/.pi/agent/prompts/review.md',
  scope: 'user',
  readOnly: false,
  ...overrides,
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

const skills = [
  skill({ id: 'builtin:commit', name: 'commit', description: 'Write commits', scope: 'builtin', path: '/app/skills/commit/SKILL.md', readOnly: true }),
  skill({ id: 'user:skills/review/SKILL.md', name: 'review', description: 'Review a diff', scope: 'user', path: '/home/me/.pi/agent/skills/review/SKILL.md' }),
  skill({ id: 'project:.pi/skills/deploy/SKILL.md', name: 'deploy', description: 'Deploy the service', scope: 'project' }),
  skill({ id: 'alias:.claude/skills/helper/SKILL.md', name: 'claude-helper', description: 'Helpers from Claude', scope: 'alias', path: '/repo/alpha/.claude/skills/helper/SKILL.md', readOnly: true }),
];

describe('SkillsPage', () => {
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
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const setup = async (options: {
    directory?: string | null;
    listed?: ManagedSkillView[];
    prompts?: ManagedPromptView[];
    summary?: ProjectTrustSummary | null;
    scan?: SkillScanResult;
  } = {}) => {
    const directory = options.directory === undefined ? '/repo/alpha' : options.directory;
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
    useUIStore.setState({ settingsProjectPath: directory, settingsProjectsSelectedId: 'alpha' });

    const listManagedSkills = spyOn(piClient, 'listManagedSkills').mockImplementation(async (target?: string | null) => ({
      directory: target ?? null,
      skills: options.listed ?? skills,
    }));
    const listPrompts = spyOn(piClient, 'listPrompts').mockResolvedValue({
      directory,
      prompts: options.prompts ?? [prompt({})],
    });
    const projectTrustSummary = spyOn(piClient, 'projectTrustSummary').mockResolvedValue(options.summary ?? trust());
    const scan: SkillScanResult = options.scan ?? {
      scanId: 'scan-1',
      sources: [{ tool: 'claude-code', label: 'Claude Code', path: '~/.claude/skills', count: 1 }],
      candidates: [{
        id: 'scan-1:0',
        name: 'legacy',
        description: 'Legacy skill',
        tool: 'claude-code',
        source: 'Claude Code',
        path: '~/.claude/skills/legacy',
      }],
    };
    const outcome: SkillImportRunResult = {
      imported: [{ id: 'scan-1:0', name: 'legacy', scope: 'project', path: '/repo/alpha/.pi/skills/legacy/SKILL.md' }],
      skipped: [],
      failed: [],
      skills: options.listed ?? skills,
      refresh: { completed: [], deferred: [], failed: [] },
    };
    const scanSkills = spyOn(piClient, 'scanSkills').mockResolvedValue(scan);
    const runSkillImport = spyOn(piClient, 'runSkillImport').mockResolvedValue(outcome);
    const setSkillEnabled = spyOn(piClient, 'setSkillEnabled').mockImplementation(async (input) => ({
      directory,
      skills: (options.listed ?? skills).map((entry) => (
        entry.id === input.id ? { ...entry, enabled: input.enabled ?? entry.enabled } : entry
      )),
      refresh: { completed: [], deferred: [], failed: [] },
    }));
    const readSkill = spyOn(piClient, 'readSkill').mockImplementation(async (input) => ({
      id: input.id,
      content: '---\nname: review\n---\n',
      metadata: {
        name: 'review',
        description: 'Review a diff',
        scope: 'user',
        path: '/home/me/.pi/agent/skills/review/SKILL.md',
        readOnly: false,
        mtimeMs: 1,
        disableModelInvocation: false,
      },
    }));
    spies.push(listManagedSkills, listPrompts, projectTrustSummary, setSkillEnabled, scanSkills, runSkillImport, readSkill);
    return { piClient, listManagedSkills, listPrompts, projectTrustSummary, setSkillEnabled, scanSkills, runSkillImport };
  };

  const render = async (options: { workbench?: 'alpha' | 'beta' } = {}) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { SkillsPage, SkillsWorkbench } = await import('../SkillsPage');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const page = options.workbench === undefined
      ? <SkillsPage />
      : (
        <SkillsWorkbench
          directory={options.workbench === 'alpha' ? '/repo/alpha' : '/repo/beta'}
          tab="skills"
          onTabChange={() => undefined}
          showTabStrip={false}
        />
      );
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

  const rerender = async (options: { workbench?: 'alpha' | 'beta' } = {}) => {
    const { I18nProvider } = await import('@/lib/i18n');
    const { ThemeSystemProvider } = await import('@/contexts/ThemeSystemContext');
    const { SkillsPage, SkillsWorkbench } = await import('../SkillsPage');
    const page = options.workbench === undefined
      ? <SkillsPage />
      : (
        <SkillsWorkbench
          directory={options.workbench === 'alpha' ? '/repo/alpha' : '/repo/beta'}
          tab="skills"
          onTabChange={() => undefined}
          showTabStrip={false}
        />
      );
    await act(async () => {
      root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            {page}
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

  test('groups managed skills by scope and filters by scope chip and search query', async () => {
    await setup();
    const container = await render({ workbench: 'alpha' });
    await settle();

    expect(container.textContent).toContain('Built-in skills');
    expect(container.querySelector('[aria-label="Switch project"]')).toBeNull();
    expect(container.textContent).toContain('User skills');
    expect(container.textContent).toContain('Project skills');
    expect(container.textContent).toContain('Alias skills');
    expect(container.textContent).toContain('commit');
    expect(container.textContent).toContain('review');
    expect(container.textContent).toContain('deploy');
    expect(container.textContent).toContain('claude-helper');

    await act(async () => { button(container, 'Built-in 1').click(); });
    expect(container.textContent).toContain('commit');
    expect(container.textContent).not.toContain('deploy');

    await act(async () => { button(container, 'Project 2').click(); });
    expect(container.textContent).not.toContain('commit');
    expect(container.textContent).toContain('deploy');
    expect(container.textContent).toContain('claude-helper');

    await act(async () => { button(container, 'All 4').click(); });
    const search = container.querySelector<HTMLInputElement>('input[placeholder="Search skills"]');
    if (!search) throw new Error('Missing skill search');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(search, 'deploy');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain('deploy');
    expect(container.textContent).not.toContain('commit');
  });

  test('toggles a project skill and leaves the global switch to the global page', async () => {
    const client = await setup();
    const container = await render({ workbench: 'alpha' });
    await settle();

    const deploySwitch = container.querySelector<HTMLButtonElement>('[aria-label="Toggle deploy in this project"]');
    if (!deploySwitch) throw new Error('Missing project switch');
    await act(async () => { deploySwitch.click(); });
    expect(client.setSkillEnabled.mock.calls[0]?.[0]).toEqual({
      id: 'project:.pi/skills/deploy/SKILL.md',
      scope: 'project',
      directory: '/repo/alpha',
      enabled: false,
    });

    expect(container.querySelector('[aria-label="Toggle review in this project"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Toggle review everywhere"]')).toBeNull();
    expect(client.setSkillEnabled).toHaveBeenCalledTimes(1);
  });

  test('keeps the skill path out of the row and shows it in the editor', async () => {
    await setup();
    const container = await render({ workbench: 'alpha' });
    await settle();

    const row = Array.from(container.querySelectorAll('.tr-tile')).find((entry) => entry.textContent?.includes('review'));
    if (!row) throw new Error('Missing review row');
    expect(row.textContent).not.toContain('/home/me/.pi/agent/skills/review/SKILL.md');

    await act(async () => { button(row, 'Edit').click(); });
    await settle();
    expect(document.body.textContent).toContain('/home/me/.pi/agent/skills/review/SKILL.md');
  });

  test('shows manual-only and read-only state without a switch on package-like rows', async () => {
    await setup({
      listed: [
        skill({ id: 'user:skills/manual/SKILL.md', name: 'manual', scope: 'user', disableModelInvocation: true }),
        skill({ id: 'package:npm:toolkit:skills/locked/SKILL.md', name: 'locked', readOnly: true, packageSource: 'npm:toolkit' }),
      ],
    });
    const container = await render();
    await settle();

    expect(container.textContent).toContain('Manual only');
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(1);
    expect(container.querySelector('[data-settings-item="skills.list"]')).not.toBeNull();
  });

  test('shows the project trust notice and jumps to the project trust tab', async () => {
    await setup({ summary: trust({ piResourceTrust: 'untrusted', pendingAliasSkills: ['new-helper'] }) });
    const container = await render({ workbench: 'alpha' });
    await settle();

    expect(container.textContent).toContain('Skills are waiting for trust');
    const { useUIStore } = await import('@/stores/useUIStore');
    await act(async () => { button(container, 'Manage project trust').click(); });
    expect(useUIStore.getState().settingsProjectsSelectedId).toBe('alpha');
    expect(useUIStore.getState().settingsJumpRequest).toEqual({
      page: 'projects',
      itemId: 'projects.trust.pi-resources',
    });
  });

  test('keeps user-level skills visible without a project', async () => {
    const client = await setup({ directory: null, listed: [skill({ id: 'user:skills/review/SKILL.md', name: 'review', scope: 'user' })] });
    const container = await render();
    await settle();

    expect(client.listManagedSkills.mock.calls[0]?.[0]).toBeNull();
    expect(container.querySelector('[aria-label="Switch project"]')).toBeNull();
    expect(container.textContent).toContain('review');
    expect(container.textContent).not.toContain('Open a project to see the resources it adds.');
    expect(client.projectTrustSummary).not.toHaveBeenCalled();
  });

  test('switches to the prompt templates tab', async () => {
    await setup({ prompts: [prompt({ name: 'release', description: 'Draft release notes' })] });
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Prompt templates').click(); });
    expect(container.textContent).toContain('release');
    expect(container.textContent).toContain('Draft release notes');
    expect(container.querySelector('[data-settings-item="prompts.list"]')).not.toBeNull();
  });

  test('ignores stale skill responses after switching directories', async () => {
    const client = await setup();
    let resolveAlpha: (value: { directory: string | null; skills: ManagedSkillView[] }) => void = () => {};
    const alpha = new Promise<{ directory: string | null; skills: ManagedSkillView[] }>((resolve) => { resolveAlpha = resolve; });
    client.listManagedSkills.mockImplementation((directory?: string | null) => (
      directory === '/repo/alpha'
        ? alpha
        : Promise.resolve({ directory: '/repo/beta', skills: [skill({ id: 'project:.pi/skills/beta/SKILL.md', name: 'beta-skill' })] })
    ));

    const container = await render({ workbench: 'alpha' });
    await rerender({ workbench: 'beta' });
    await settle();
    expect(container.textContent).toContain('beta-skill');

    await act(async () => {
      resolveAlpha({ directory: '/repo/alpha', skills: [skill({ id: 'project:.pi/skills/alpha/SKILL.md', name: 'alpha-skill' })] });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('beta-skill');
    expect(container.textContent).not.toContain('alpha-skill');
  });

  test('scans another tool and imports the selected skill', async () => {
    const client = await setup();
    const container = await render({ workbench: 'alpha' });
    await settle();

    await act(async () => { button(container, 'Import from other tools').click(); });
    await settle();
    expect(document.body.textContent).toContain('Claude Code');
    expect(document.body.textContent).toContain('legacy');

    const selectAll = document.body.querySelector<HTMLInputElement>('input[aria-label="Select all"]');
    if (!selectAll) throw new Error('Missing select-all checkbox');
    await act(async () => { selectAll.click(); });
    await settle();
    await act(async () => { button(document.body, 'Import selected').click(); });
    await settle();

    expect(client.runSkillImport.mock.calls[0]?.[0]).toEqual({
      scanId: 'scan-1',
      candidateIds: ['scan-1:0'],
      scope: 'project',
      directory: '/repo/alpha',
    });
    expect(document.body.textContent).toContain('Imported');
  });

  test('marks every candidate that imports under the same folder name and leaves unique names unmarked', async () => {
    await setup({
      scan: {
        scanId: 'scan-duplicates',
        sources: [
          { tool: 'claude-code', label: 'Claude Code', path: '~/.claude/skills', count: 2 },
          { tool: 'codex', label: 'Codex', path: '~/.codex/skills', count: 3 },
        ],
        candidates: [
          {
            id: 'scan-duplicates:0',
            name: 'legacy',
            description: 'Claude skill',
            tool: 'claude-code',
            source: 'Claude Code',
            path: '~/.claude/skills/legacy',
          },
          {
            id: 'scan-duplicates:1',
            name: 'legacy',
            description: 'Codex skill',
            tool: 'codex',
            source: 'Codex',
            path: '~/.codex/skills/legacy',
          },
          {
            id: 'scan-duplicates:2',
            name: 'unique',
            description: 'Unique skill',
            tool: 'codex',
            source: 'Codex',
            path: '~/.codex/skills/unique',
          },
          {
            id: 'scan-duplicates:3',
            name: 'PDF Tools',
            description: 'Claude PDF skill',
            tool: 'claude-code',
            source: 'Claude Code',
            path: '~/.claude/skills/pdf-tools',
          },
          {
            id: 'scan-duplicates:4',
            name: 'pdf-tools',
            description: 'Codex PDF skill',
            tool: 'codex',
            source: 'Codex',
            path: '~/.codex/skills/pdf-tools',
          },
        ],
      },
    });
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Import from other tools').click(); });
    await settle();

    const duplicateRows = [
      ...Array.from(document.body.querySelectorAll<HTMLInputElement>('input[aria-label="legacy"]')),
      ...Array.from(document.body.querySelectorAll<HTMLInputElement>('input[aria-label="PDF Tools"]')),
      ...Array.from(document.body.querySelectorAll<HTMLInputElement>('input[aria-label="pdf-tools"]')),
    ].map((input) => input.closest('label'));
    expect(duplicateRows).toHaveLength(4);
    expect(duplicateRows.every((row) => row?.textContent?.includes('Duplicate name'))).toBe(true);
    const uniqueRow = document.body.querySelector<HTMLInputElement>('input[aria-label="unique"]')?.closest('label');
    expect(uniqueRow?.textContent).not.toContain('Duplicate name');
  });

  test('shows the empty message when a scan finds sources but no skills', async () => {
    await setup({
      scan: {
        scanId: 'scan-empty',
        sources: [{ tool: 'claude-code', label: 'Claude Code', path: '~/.claude/skills', count: 0 }],
        candidates: [],
      },
    });
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Import from other tools').click(); });
    await settle();

    expect(document.body.textContent).toContain('No skills were found.');
  });

  test('retains previous skills and surfaces the error when refresh fails', async () => {
    const client = await setup({ listed: [skill({ name: 'kept' })] });
    const container = await render();
    await settle();
    expect(container.textContent).toContain('kept');

    client.listManagedSkills.mockRejectedValue(new Error('host offline'));
    await act(async () => { button(container, 'Refresh').click(); });
    await settle();
    expect(container.textContent).toContain('kept');
    expect(container.textContent).toContain('host offline');
  });
});
