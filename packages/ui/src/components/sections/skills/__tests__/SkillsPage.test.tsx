import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type {
  GithubSkillScanResult,
  ManagedPromptView,
  ManagedSkillView,
  ProjectTrustSummary,
  SkillImportRunResult,
  SkillScanResult,
  SkillSettingsSnapshot,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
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
    for (const spy of spies.splice(0)) spy.mockRestore();
    restoreStores();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const githubCandidate = {
    id: 'gh-1:0',
    name: 'gh-skill',
    description: 'From GitHub',
    tool: 'github' as const,
    source: 'acme/skills',
    path: 'skills/gh-skill',
    slug: 'gh-skill',
    alreadyExists: false,
    repository: 'acme/skills',
    ref: 'main',
    commit: '0123456789abcdef0123456789abcdef01234567',
  };

  const setup = async (options: {
    directory?: string | null;
    listed?: ManagedSkillView[];
    prompts?: ManagedPromptView[];
    summary?: ProjectTrustSummary | null;
    scan?: SkillScanResult;
    githubScan?: GithubSkillScanResult;
    updates?: SkillUpdatesCheckResult;
    updateOutcomes?: SkillUpdateFromSourceResult[];
    sourcesStatus?: 'ok' | 'unreadable';
    sourcesError?: string;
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

    const listManagedSkills = spyOn(piClient, 'listManagedSkills').mockImplementation(async (target?: string | null) => {
      const snapshot: SkillSettingsSnapshot = {
        directory: target ?? null,
        skills: options.listed ?? skills,
        sourcesStatus: options.sourcesStatus ?? 'ok',
      };
      if (options.sourcesError !== undefined) snapshot.sourcesError = options.sourcesError;
      return snapshot;
    });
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
    const githubScan: GithubSkillScanResult = options.githubScan ?? {
      scanId: 'gh-1',
      repository: 'acme/skills',
      ref: 'main',
      commit: githubCandidate.commit,
      subpath: null,
      discoveryMode: 'scan',
      totalCount: 1,
      truncated: false,
      warnings: [],
      candidates: [githubCandidate],
    };
    const scanGithubSkills = spyOn(piClient, 'scanGithubSkills').mockResolvedValue(githubScan);
    const updates: SkillUpdatesCheckResult = options.updates ?? { checkedAt: 1, sourcesStatus: 'ok', items: [] };
    const checkSkillUpdates = spyOn(piClient, 'checkSkillUpdates').mockResolvedValue(updates);
    const outcomes = [...(options.updateOutcomes ?? [])];
    const updateSkillFromSource = spyOn(piClient, 'updateSkillFromSource').mockImplementation(async (input) => (
      outcomes.shift() ?? {
        status: 'up-to-date',
        id: input.id,
        name: 'review',
        commit: '0123456789abcdef0123456789abcdef01234567',
        skills: options.listed ?? skills,
      }
    ));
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
    spies.push(
      listManagedSkills,
      listPrompts,
      projectTrustSummary,
      setSkillEnabled,
      scanSkills,
      runSkillImport,
      readSkill,
      scanGithubSkills,
      checkSkillUpdates,
      updateSkillFromSource,
    );
    return {
      piClient,
      listManagedSkills,
      listPrompts,
      projectTrustSummary,
      setSkillEnabled,
      scanSkills,
      runSkillImport,
      scanGithubSkills,
      checkSkillUpdates,
      updateSkillFromSource,
    };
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

  const openRow = async (container: ParentNode, name: string) => {
    const row = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile')).find((entry) => (
      Array.from(entry.querySelectorAll('span')).some((span) => span.textContent?.trim() === name)
    ));
    if (!row) throw new Error(`Missing row: ${name}`);
    const trigger = row.matches('button') ? row : row.querySelector<HTMLButtonElement>('button[type="button"]');
    if (!trigger) throw new Error(`Missing trigger button in row: ${name}`);
    await act(async () => { trigger.click(); });
    await settle();
  };

  test('keeps the skill path out of the row and shows it in the detail', async () => {
    await setup();
    const container = await render({ workbench: 'alpha' });
    await settle();

    const row = Array.from(container.querySelectorAll<HTMLElement>('.tr-tile')).find((entry) => entry.textContent?.includes('review'));
    if (!row) throw new Error('Missing review row');
    expect(row.textContent).not.toContain('/home/me/.pi/agent/skills/review/SKILL.md');
    expect(row.querySelector('use[href="#tr-arrow-right-s"]')).not.toBeNull();

    await openRow(container, 'review');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('/home/me/.pi/agent/skills/review/SKILL.md');
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="SKILL.md"]')?.value).toContain('name: review');
  });

  test('opens a read-only skill in read-only detail and confirms discarding unsaved edits on back', async () => {
    await setup();
    const { resetCapabilityDetails } = await import('@/hooks/useCapabilityDetail');
    const container = await render({ workbench: 'alpha' });
    await settle();

    await openRow(container, 'commit');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="SKILL.md"]')?.readOnly).toBe(true);
    expect(Array.from(container.querySelectorAll('button')).some((entry) => entry.textContent?.trim() === 'Save')).toBe(false);
    await act(async () => { button(container, 'Skills').click(); });
    await settle();
    expect(container.textContent).toContain('Built-in skills');

    await act(async () => { button(container, 'New skill').click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const nameInput = container.querySelector<HTMLInputElement>('[aria-label="Slug"]');
    if (!nameInput) throw new Error('Missing skill name input');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(nameInput, 'draft-skill');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(container, 'Skills').click(); });
    await settle();
    const confirmDialog = document.querySelector('[role="dialog"]');
    expect(confirmDialog?.textContent).toContain('Discard unsaved changes?');
    await act(async () => { button(confirmDialog as ParentNode, 'Discard').click(); });
    await settle();
    expect(container.textContent).toContain('Built-in skills');

    await openRow(container, 'review');
    await act(async () => { resetCapabilityDetails(); });
    await settle();
    expect(container.textContent).toContain('Built-in skills');
  });

  test('guards unsaved edits before updating from GitHub and shows toggle errors inside the detail', async () => {
    const tracked = skill({
      id: 'user:skills/review/SKILL.md',
      name: 'review',
      scope: 'user',
      path: '/home/me/.pi/agent/skills/review/SKILL.md',
      origin: {
        kind: 'github',
        repository: 'acme/skills',
        ref: 'main',
        commit: '0123456789abcdef0123456789abcdef01234567',
        repoPath: 'skills/review',
        importedAt: 1,
        updatedAt: 1,
      },
    });
    const client = await setup({
      listed: [tracked],
      updates: {
        checkedAt: 2,
        sourcesStatus: 'ok',
        items: [{
          id: tracked.id,
          name: 'review',
          scope: 'user',
          repository: 'acme/skills',
          ref: 'main',
          currentCommit: '0123456789abcdef0123456789abcdef01234567',
          latestCommit: 'fedcba9876543210fedcba9876543210fedcba98',
          status: 'update-available',
        }],
      },
    });
    const container = await render({ workbench: 'alpha' });
    await settle();
    await act(async () => { button(container, 'Check for updates').click(); });
    await settle();

    await openRow(container, 'review');
    const editor = container.querySelector<HTMLTextAreaElement>('[aria-label="SKILL.md"]');
    if (!editor) throw new Error('Missing skill textarea');
    const setTextarea = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set;
    if (!setTextarea) throw new Error('Missing textarea setter');
    await act(async () => {
      setTextarea.call(editor, '---\nname: review\n---\nlocal draft');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(container, 'Update').click(); });
    await settle();
    const confirmDialog = document.querySelector('[role="dialog"]');
    expect(confirmDialog?.textContent).toContain('Discard unsaved changes?');
    await act(async () => { button(confirmDialog as ParentNode, 'Cancel').click(); });
    await settle();
    expect(client.updateSkillFromSource).toHaveBeenCalledTimes(0);
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="SKILL.md"]')?.value).toContain('local draft');

    client.setSkillEnabled.mockRejectedValue(new Error('cannot save skill toggle'));
    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Toggle review in this project"]');
    if (!toggle) throw new Error('Missing detail skill switch');
    await act(async () => { toggle.click(); });
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('cannot save skill toggle');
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

  test('switches to the prompt templates tab and opens a prompt in detail', async () => {
    const client = await setup({ prompts: [prompt({ name: 'release', description: 'Draft release notes' })] });
    spies.push(spyOn(client.piClient, 'readPrompt').mockResolvedValue({
      id: 'user:prompts/review.md',
      content: '---\ndescription: Draft release notes\n---\n\nWrite release notes.\n',
      metadata: {
        name: 'release',
        description: 'Draft release notes',
        scope: 'user',
        path: '/home/me/.pi/agent/prompts/review.md',
        readOnly: false,
        mtimeMs: 1,
      },
    }));
    const container = await render();
    await settle();

    await act(async () => { button(container, 'Prompt templates').click(); });
    expect(container.textContent).toContain('release');
    expect(container.textContent).toContain('Draft release notes');
    expect(container.querySelector('[data-settings-item="prompts.list"]')).not.toBeNull();

    await openRow(container, 'release');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toContain('Write release notes.');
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

    await act(async () => { button(container, 'Import skills').click(); });
    await settle();
    await act(async () => { button(document.body, 'Local tools').click(); });
    await settle();
    expect(document.body.textContent).toContain('Claude Code');
    expect(document.body.textContent).toContain('legacy');

    const selectAll = document.body.querySelector<HTMLElement>('[aria-label="Select all"]');
    if (!selectAll) throw new Error('Missing select-all checkbox');
    await act(async () => { selectAll.click(); });
    await settle();
    await act(async () => { button(document.body, 'Import selected (1)').click(); });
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

    await act(async () => { button(container, 'Import skills').click(); });
    await settle();
    await act(async () => { button(document.body, 'Local tools').click(); });
    await settle();

    const cards = Array.from(document.body.querySelectorAll<HTMLElement>('.tr-tile[role="checkbox"]'));
    const rowsFor = (name: string) => cards.filter((card) => card.getAttribute('aria-label') === name);
    const duplicateRows = [...rowsFor('legacy'), ...rowsFor('PDF Tools'), ...rowsFor('pdf-tools')];
    expect(duplicateRows).toHaveLength(4);
    expect(duplicateRows.every((row) => row.textContent?.includes('Duplicate name'))).toBe(true);
    const uniqueRow = rowsFor('unique')[0];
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

    await act(async () => { button(container, 'Import skills').click(); });
    await settle();
    await act(async () => { button(document.body, 'Local tools').click(); });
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
  test('scans a GitHub repository and imports the checked candidates', async () => {
    const client = await setup();
    const container = await render({ workbench: 'alpha' });
    await settle();

    await act(async () => { button(container, 'Import skills').click(); });
    await settle();

    const source = document.body.querySelector<HTMLInputElement>('input[placeholder="owner/repo or https://github.com/owner/repo"]');
    if (!source) throw new Error('Missing GitHub source input');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(source, 'acme/skills');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(document.body, 'Scan').click(); });
    await settle();

    expect(client.scanGithubSkills.mock.calls[0]?.[0]).toEqual({ source: 'acme/skills', directory: '/repo/alpha' });
    expect(document.body.textContent).toContain('acme/skills');
    expect(document.body.textContent).toContain('1 skills');
    expect(document.body.textContent).toContain('skills/gh-skill');

    const selectAll = document.body.querySelector<HTMLElement>('[aria-label="Select all"]');
    if (!selectAll) throw new Error('Missing select-all checkbox');
    await act(async () => { selectAll.click(); });
    await settle();
    expect(document.body.textContent).toContain('1 of 1 selected');

    await act(async () => { button(document.body, 'Import selected (1)').click(); });
    await settle();
    expect(client.runSkillImport.mock.calls[0]?.[0]).toEqual({
      scanId: 'gh-1',
      candidateIds: ['gh-1:0'],
      scope: 'project',
      directory: '/repo/alpha',
    });
    expect(document.body.textContent).toContain('0 skipped');
  });

  test('marks existing GitHub candidates and duplicate folder names before import', async () => {
    await setup({
      githubScan: {
        scanId: 'gh-dup',
        repository: 'acme/skills',
        ref: 'main',
        commit: '0123456789abcdef0123456789abcdef01234567',
        subpath: null,
        discoveryMode: 'scan',
        totalCount: 3,
        truncated: false,
        warnings: [],
        candidates: [
          {
            id: 'gh-dup:0',
            name: 'gh-skill',
            description: 'Already imported',
            tool: 'github',
            source: 'acme/skills',
            path: 'skills/gh-skill',
            slug: 'gh-skill',
            alreadyExists: true,
          },
          {
            id: 'gh-dup:1',
            name: 'PDF Tools',
            description: 'One of two',
            tool: 'github',
            source: 'acme/skills',
            path: 'skills/pdf-tools',
            slug: 'pdf-tools',
          },
          {
            id: 'gh-dup:2',
            name: 'pdf-tools',
            description: 'Two of two',
            tool: 'github',
            source: 'acme/skills',
            path: 'other/pdf-tools',
            slug: 'pdf-tools',
          },
        ],
      },
    });
    const container = await render({ workbench: 'alpha' });
    await settle();
    await act(async () => { button(container, 'Import skills').click(); });
    await settle();
    const source = document.body.querySelector<HTMLInputElement>('input[placeholder="owner/repo or https://github.com/owner/repo"]');
    if (!source) throw new Error('Missing GitHub source input');
    const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');
    await act(async () => {
      setValue.call(source, 'acme/skills');
      source.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(document.body, 'Scan').click(); });
    await settle();

    const cards = Array.from(document.body.querySelectorAll<HTMLElement>('.tr-tile[role="checkbox"]'));
    const existing = cards.find((card) => card.getAttribute('aria-label') === 'gh-skill');
    expect(existing?.textContent).toContain('Already exists');
    const duplicates = cards.filter((card) => (
      card.getAttribute('aria-label') === 'PDF Tools' || card.getAttribute('aria-label') === 'pdf-tools'
    ));
    expect(duplicates).toHaveLength(2);
    expect(duplicates.every((card) => card.textContent?.includes('Duplicate name'))).toBe(true);
  });

  test('checks tracked skills on request and confirms overwriting local changes', async () => {
    const tracked = skill({
      id: 'user:skills/review/SKILL.md',
      name: 'review',
      scope: 'user',
      path: '/home/me/.pi/agent/skills/review/SKILL.md',
      origin: {
        kind: 'github',
        repository: 'acme/skills',
        ref: 'main',
        commit: '0123456789abcdef0123456789abcdef01234567',
        repoPath: 'skills/review',
        importedAt: 1,
        updatedAt: 1,
      },
    });
    const client = await setup({
      listed: [tracked],
      updates: {
        checkedAt: 2,
        sourcesStatus: 'ok',
        items: [{
          id: tracked.id,
          name: 'review',
          scope: 'user',
          repository: 'acme/skills',
          ref: 'main',
          currentCommit: '0123456789abcdef0123456789abcdef01234567',
          latestCommit: 'fedcba9876543210fedcba9876543210fedcba98',
          status: 'update-available',
        }],
      },
      updateOutcomes: [
        {
          status: 'local-changes-conflict',
          id: tracked.id,
          name: 'review',
          currentCommit: '0123456789abcdef0123456789abcdef01234567',
          latestCommit: 'fedcba9876543210fedcba9876543210fedcba98',
        },
        {
          status: 'updated',
          id: tracked.id,
          name: 'review',
          previousCommit: '0123456789abcdef0123456789abcdef01234567',
          commit: 'fedcba9876543210fedcba9876543210fedcba98',
          skills: [tracked],
          refresh: { completed: [], deferred: [], failed: [] },
        },
      ],
    });
    const container = await render({ workbench: 'alpha' });
    await settle();

    expect(container.textContent).toContain('acme/skills');
    expect(container.textContent).toContain('@main');
    expect(container.textContent).not.toContain('/home/me/.pi/agent/skills/review/SKILL.md');

    await act(async () => { button(container, 'Check for updates').click(); });
    await settle();
    expect(client.checkSkillUpdates.mock.calls[0]?.[0]).toBe('/repo/alpha');
    expect(container.textContent).toContain('Update available');
    expect(container.textContent).toContain('0123456 -> fedcba9');
    expect(container.textContent).toContain('1 skills can be updated');

    await openRow(container, 'review');
    await act(async () => { button(container, 'Update').click(); });
    await settle();
    const dialog = document.body.querySelector('[data-slot="dialog-content"]');
    if (!dialog) throw new Error('Missing confirmation dialog');
    const confirmButton = Array.from(dialog.querySelectorAll('button')).find((entry) => entry.textContent?.trim() === 'Update');
    if (!confirmButton) throw new Error('Missing confirmation action');
    await act(async () => { confirmButton.click(); });
    await settle();

    expect(client.updateSkillFromSource.mock.calls[0]?.[0]).toEqual({
      id: tracked.id,
      scope: 'user',
      directory: '/repo/alpha',
    });
    expect(client.updateSkillFromSource.mock.calls[1]?.[0]).toEqual({
      id: tracked.id,
      scope: 'user',
      directory: '/repo/alpha',
      overwriteLocalChanges: true,
    });
  });

  test('hides the update check without tracked skills and reports an unreadable source store', async () => {
    const container = await render({ workbench: 'alpha' });
    await settle();
    expect(container.textContent).not.toContain('Check for updates');

    await setup({ sourcesStatus: 'unreadable', sourcesError: 'The skill source records are not valid JSON.' });
    const unreadable = await render({ workbench: 'alpha' });
    await settle();
    expect(unreadable.textContent).toContain('Skill source records cannot be read');
    expect(unreadable.textContent).toContain('The skill source records are not valid JSON.');
  });

});
