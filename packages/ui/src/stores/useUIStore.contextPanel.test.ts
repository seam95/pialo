import { beforeEach, describe, expect, test } from 'bun:test';

import { useFilesViewTabsStore } from './useFilesViewTabsStore';
import { useTerminalStore } from './useTerminalStore';
import { DEFAULT_CONTEXT_EDITOR_TREE_WIDTH, useUIStore } from './useUIStore';
import {
  buildBtwTabDedupeKey,
  buildPiSubagentTabDedupeKey,
  buildSessionTabDedupeKey,
} from './ui/contextTabs';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getZoneView } from '@/lib/workspace/zones';
import {
  contextPanelSessionScope,
  contextPanelSessionTabs,
  resolveVisibleZoneActiveTab,
  setContextPanelOwnerSessionId,
} from './ui/contextPanelSession';

const getContextPanelTabs = (directory: string) => useUIStore.getState().contextPanelByDirectory[directory]?.tabs ?? [];

const getTerminalTab = (directory: string) => getContextPanelTabs(directory).find((tab) => tab.mode === 'terminal');
const originalPersistOptions = useUIStore.persist.getOptions();

beforeEach(() => {
  useUIStore.setState({ contextPanelByDirectory: {}, expandedContextZone: null, contextRailOrder: [], contextZoneSizes: {} });
  useTerminalStore.getState().clearAll();
});

describe('useUIStore preview file tabs', () => {
  const fileTabs = () => getContextPanelTabs('/repo').filter((tab) => tab.mode === 'file');

  test('keeps edge spaces in file targets, navigation, and restored tab identity', async () => {
    const paths = ['/repo/report.md', '/repo/  report.md', '/repo/report.md  '];
    for (const path of paths) {
      useUIStore.getState().openContextFile('/repo', path);
      expect(useUIStore.getState().pendingFileFocusPath).toBe(path);
    }
    useUIStore.getState().openContextFileAtLine('/repo', paths[2], 12, 3);
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'file', targetPath: paths[2], dedupeKey: paths[2] });
    expect(useUIStore.getState().pendingFileNavigation).toEqual({ path: paths[2], line: 12, column: 3 });
    expect(fileTabs().map((tab) => tab.targetPath)).toEqual(paths);
    expect(fileTabs().map((tab) => tab.id)).toEqual(paths.map((path) => `file:${path}`));
    const state = useUIStore.getState();
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({ state, version: originalPersistOptions.version }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    try {
      await useUIStore.persist.rehydrate();
      expect(fileTabs().map((tab) => tab.targetPath)).toEqual(paths);
      expect(fileTabs().map((tab) => tab.id)).toEqual(paths.map((path) => `file:${path}`));
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  });

  test('a preview replaces the previous preview in its slot instead of adding a tab', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/kept.ts');
    store.openContextFile('/repo', '/repo/a.ts', { preview: true });
    store.openContextFile('/repo', '/repo/b.ts', { preview: true });

    expect(fileTabs().map((tab) => [tab.targetPath, tab.preview])).toEqual([
      ['/repo/kept.ts', false],
      ['/repo/b.ts', true],
    ]);
    expect(useUIStore.getState().contextPanelByDirectory['/repo'].activeTabId).toBe(fileTabs()[1].id);
  });

  test('a moved folder takes its file tabs along, in place, keeping the active one active', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/src/a.ts');
    store.openContextFile('/repo', '/repo/srcx/b.ts');
    store.openContextFile('/repo', '/repo/src/deep/c.ts', { preview: true });

    store.moveContextFilePaths('/repo', '/repo/src', '/repo/lib/src');

    expect(fileTabs().map((tab) => [tab.targetPath, tab.preview])).toEqual([
      ['/repo/lib/src/a.ts', false],
      ['/repo/srcx/b.ts', false],
      ['/repo/lib/src/deep/c.ts', true],
    ]);
    expect(useUIStore.getState().contextPanelByDirectory['/repo'].activeTabId).toBe(fileTabs()[2].id);
    expect(fileTabs()[2].id).toBe('file:/repo/lib/src/deep/c.ts');
  });

  test('a moved tab replaces a stale tab already open at its destination', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/lib/a.ts');
    store.openContextFile('/repo', '/repo/src/a.ts');

    store.moveContextFilePaths('/repo', '/repo/src/a.ts', '/repo/lib/a.ts');

    expect(fileTabs().map((tab) => tab.targetPath)).toEqual(['/repo/lib/a.ts']);
    expect(useUIStore.getState().contextPanelByDirectory['/repo'].activeTabId).toBe('file:/repo/lib/a.ts');
  });

  test('a regular open, an explicit pin, or a preview of an open file keeps the tab', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/a.ts', { preview: true });
    store.openContextFile('/repo', '/repo/a.ts');
    expect(fileTabs().map((tab) => tab.preview)).toEqual([false]);

    store.openContextFile('/repo', '/repo/b.ts', { preview: true });
    store.pinContextPanelTab('/repo', fileTabs()[1].id);
    store.openContextFile('/repo', '/repo/c.ts', { preview: true });
    store.openContextFile('/repo', '/repo/a.ts', { preview: true });

    expect(fileTabs().map((tab) => [tab.targetPath, tab.preview])).toEqual([
      ['/repo/a.ts', false],
      ['/repo/b.ts', false],
      ['/repo/c.ts', true],
    ]);
  });
});

describe('useUIStore context panel tabs', () => {
  test('leaves the scope to the view when Changes opens without one', () => {
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'diff' });
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'file', targetPath: '/repo/README.md' });
    expect(getContextPanelTabs('/repo').find((tab) => tab.mode === 'diff')?.diffScope).toBeNull();

    useUIStore.getState().openContextPanelTab('/repo', { mode: 'diff', stagedDiff: true });
    expect(getContextPanelTabs('/repo').find((tab) => tab.mode === 'diff')?.diffScope).toBe('staged');
  });

  test('preserves Commit mode when context tabs are normalized', () => {
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'diff', diffScope: 'commit' });
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'file', targetPath: '/repo/README.md' });
    const diffTab = getContextPanelTabs('/repo').find((tab) => tab.mode === 'diff');
    expect(diffTab?.diffScope).toBe('commit');
  });

  test('updates readOnly when an existing chat tab is reopened', () => {
    const directory = '/repo';

    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'chat',
      dedupeKey: 'session:ses_1',
      label: 'Session',
      readOnly: true,
    });

    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'chat',
      dedupeKey: 'session:ses_1',
      label: 'Session',
      readOnly: false,
    });

    const tabs = useUIStore.getState().contextPanelByDirectory[directory]?.tabs ?? [];
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.readOnly).toBe(false);
  });

  test('drops persisted plan tabs: plan mode is gone', () => {
    const directory = '/repo';
    const planTab = (id: string, projectPlanId: string | null, projectPlanRef: { id: string; path: string } | null) => ({
      id,
      mode: 'plan',
      targetPath: null,
      projectPlanId,
      projectPlanRef,
      dedupeKey: id,
      label: 'Plan',
      sessionTitleFallback: null,
      readOnly: false,
      stagedDiff: false,
      diffScope: null,
      touchedAt: 1,
    });
    const persisted = {
      contextPanelByDirectory: {
        [directory]: {
          isOpen: true,
          expanded: false,
          touchedAt: 1,
          activeTabId: 'plan:proj_1:plan-1',
          tabs: [
            planTab('plan:proj_1:plan-1', 'plan-1', { id: 'proj_1', path: '/repo' }),
            planTab('plan', null, null),
          ],
        },
      },
    };

    // SAFETY: the object mirrors the persisted context-panel shape exactly;
    // setState bypasses the persist middleware's typing, not its migration.
    useUIStore.setState(persisted as never);
    // Sanitization runs whenever panel state is touched, as on rehydrate.
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });

    const tabs = useUIStore.getState().contextPanelByDirectory[directory]?.tabs ?? [];
    expect(tabs.map((tab) => tab.mode)).toEqual(['diff']);
  });

  test('stores a terminal target under the host directory without creating a target root', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'terminal',
      targetDirectory: '/repo',
    });

    const worktreeState = useUIStore.getState().contextPanelByDirectory['/repo-worktree'];
    const terminalTab = getTerminalTab('/repo-worktree');

    expect(worktreeState?.activeTabId).toBe('terminal');
    expect(worktreeState?.tabs).toHaveLength(1);
    expect(terminalTab?.targetDirectory).toBe('/repo');
    expect(useUIStore.getState().contextPanelByDirectory['/repo']).toBe(undefined);
  });

  test('normalizes terminal targets and canonicalizes same-host targets to null', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree//', {
      mode: 'terminal',
      targetDirectory: ' \\repo\\nested\\ ',
    });

    let terminalTab = getTerminalTab('/repo-worktree');
    expect(terminalTab?.targetDirectory).toBe('/repo/nested');

    useUIStore.getState().openContextPanelTab('/repo-worktree//', {
      mode: 'terminal',
      targetDirectory: '/repo-worktree',
    });

    terminalTab = getTerminalTab('/repo-worktree');
    expect(terminalTab?.targetDirectory).toBe(null);
  });

  test('a chat tab keeps its own session directory under the host directory', () => {
    useUIStore.getState().openContextPanelTab('/repo', {
      mode: 'chat',
      dedupeKey: 'session:ses_1',
      targetDirectory: '/other-project/',
    });

    const chatTab = getContextPanelTabs('/repo').find((tab) => tab.mode === 'chat');
    expect(chatTab?.targetDirectory).toBe('/other-project');
    expect(useUIStore.getState().contextPanelByDirectory['/other-project']).toBe(undefined);

    // A chat tab opened without a directory carries none, and a mode that
    // always works in the panel's own directory never does.
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'chat', dedupeKey: 'session:ses_2' });
    useUIStore.getState().openContextPanelTab('/repo', { mode: 'context', targetDirectory: '/other-project' });

    const tabs = getContextPanelTabs('/repo');
    expect(tabs.find((tab) => tab.dedupeKey === 'session:ses_2')?.targetDirectory).toBe(null);
    expect(tabs.find((tab) => tab.mode === 'context')?.targetDirectory).toBe(null);
  });

  test('persisted chat tabs keep a normalized session directory through rehydration', async () => {
    const persistedTab = {
      targetPath: null,
      label: null,
      sessionTitleFallback: null,
      readOnly: false,
      stagedDiff: false,
      diffScope: null,
      touchedAt: 1,
    };
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({
        version: 20,
        state: {
          contextPanelByDirectory: {
            '/repo': {
              isOpen: true,
              expanded: false,
              widthByMode: {},
              touchedAt: 1,
              activeTabId: 'chat:session:ses_1',
              tabs: [
                { ...persistedTab, id: 'chat:session:ses_1', mode: 'chat', dedupeKey: 'session:ses_1', targetDirectory: '/other-project/' },
                { ...persistedTab, id: 'chat:session:ses_2', mode: 'chat', dedupeKey: 'session:ses_2', targetDirectory: 42 },
                { ...persistedTab, id: 'context', mode: 'context', dedupeKey: 'context', targetDirectory: '/other-project' },
              ],
            },
          },
        },
      }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });

    try {
      useUIStore.setState(useUIStore.getInitialState(), true);
      await useUIStore.persist.rehydrate();

      const tabs = getContextPanelTabs('/repo');
      expect(tabs.find((tab) => tab.dedupeKey === 'session:ses_1')?.targetDirectory).toBe('/other-project');
      expect(tabs.find((tab) => tab.dedupeKey === 'session:ses_2')?.targetDirectory).toBe(null);
      expect(tabs.find((tab) => tab.mode === 'context')?.targetDirectory).toBe(null);
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  });

  test('reopening a terminal tab with null clears a previous target directory', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'terminal',
      targetDirectory: '/repo',
    });
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'terminal',
      targetDirectory: null,
    });

    const terminalTab = getTerminalTab('/repo-worktree');
    expect(terminalTab?.targetDirectory).toBe(null);
  });

  test('legacy terminal tabs without a target directory sanitize to null on touch', () => {
    // SAFETY: the object mirrors the persisted context-panel shape exactly;
    // setState bypasses the persist middleware's typing, not its migration.
    useUIStore.setState({
      contextPanelByDirectory: {
        '/repo-worktree': {
          isOpen: true,
          expanded: false,
          touchedAt: 1,
          activeTabId: 'terminal',
          tabs: [
            {
              id: 'terminal',
              mode: 'terminal',
              targetPath: null,
              dedupeKey: 'terminal',
              label: null,
              sessionTitleFallback: null,
              readOnly: false,
              stagedDiff: false,
              diffScope: null,
              touchedAt: 1,
            },
          ],
        },
      },
    } as never);

    useUIStore.getState().openContextPanelTab('/repo-worktree', { mode: 'diff' });

    const terminalTab = getTerminalTab('/repo-worktree');
    expect(terminalTab?.targetDirectory).toBe(null);
  });

  test('persisted terminal tabs keep a normalized target through a rehydration-like touch', () => {
    // SAFETY: the object mirrors the persisted context-panel shape exactly;
    // setState bypasses the persist middleware's typing, not its migration.
    useUIStore.setState({
      contextPanelByDirectory: {
        '/repo-worktree': {
          isOpen: true,
          expanded: false,
          touchedAt: 1,
          activeTabId: 'terminal',
          tabs: [
            {
              id: 'terminal',
              mode: 'terminal',
              targetPath: null,
              targetDirectory: ' \\repo\\nested\\ ',
              dedupeKey: 'terminal',
              label: null,
              sessionTitleFallback: null,
              readOnly: false,
              stagedDiff: false,
              diffScope: null,
              touchedAt: 1,
            },
          ],
        },
      },
    } as never);

    useUIStore.getState().openContextPanelTab('/repo-worktree', { mode: 'diff' });

    const terminalTab = getTerminalTab('/repo-worktree');
    expect(terminalTab?.targetDirectory).toBe('/repo/nested');
  });

  test('ignores targetDirectory on modes that work in the panel directory, sanitized tabs too', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'context',
      targetDirectory: '/repo',
    });

    const contextTab = getContextPanelTabs('/repo-worktree').find((tab) => tab.mode === 'context');
    expect(contextTab?.targetDirectory).toBe(null);

    // SAFETY: the object mirrors the persisted context-panel shape exactly;
    // setState bypasses the persist middleware's typing, not its migration.
    useUIStore.setState({
      contextPanelByDirectory: {
        '/repo-worktree': {
          isOpen: true,
          expanded: false,
          touchedAt: 1,
          activeTabId: 'context',
          tabs: [
            {
              id: 'context',
              mode: 'context',
              targetPath: null,
              targetDirectory: '/stale',
              dedupeKey: 'context',
              label: null,
              sessionTitleFallback: null,
              readOnly: false,
              stagedDiff: false,
              diffScope: null,
              touchedAt: 1,
            },
          ],
        },
      },
    } as never);

    useUIStore.getState().openContextPanelTab('/repo-worktree', { mode: 'terminal' });

    const sanitizedContextTab = getContextPanelTabs('/repo-worktree').find((tab) => tab.mode === 'context');
    expect(sanitizedContextTab?.targetDirectory).toBe(null);
  });
});

describe('useUIStore openContextSurface', () => {
  const directory = '/repo';

  test('opens a fresh singleton tab when none of that mode exists', () => {
    useUIStore.getState().openContextSurface(directory, 'diff');

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(true);
    expect(state?.tabs.map((tab) => tab.mode)).toEqual(['diff']);
  });

  test('activates the existing tab of the requested mode instead of duplicating it', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });
    useUIStore.getState().openContextPanelTab(directory, { mode: 'file', targetPath: '/repo/a.ts' });

    useUIStore.getState().openContextSurface(directory, 'diff');

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.tabs.filter((tab) => tab.mode === 'diff')).toHaveLength(1);
    expect(state?.activeTabId).toBe('diff');
    expect(state?.isOpen).toBe(true);
  });

  test('toggles the panel closed when the requested mode is already active and open', () => {
    useUIStore.getState().openContextSurface(directory, 'diff');
    useUIStore.getState().openContextSurface(directory, 'diff');

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(false);
    expect(state?.tabs.map((tab) => tab.mode)).toEqual(['diff']);
  });

  test('does nothing for content-driven modes without existing content', () => {
    useUIStore.getState().openContextSurface(directory, 'chat');

    expect(useUIStore.getState().contextPanelByDirectory[directory]).toBe(undefined);
  });

  test('opens an empty editor tab that a real file later replaces', () => {
    useUIStore.getState().openContextSurface(directory, 'file');

    let state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(true);
    expect(state?.tabs.map((tab) => tab.mode)).toEqual(['file']);
    expect(state?.tabs[0]?.targetPath).toBe(null);

    useUIStore.getState().openContextFile(directory, '/repo/a.ts');

    state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.tabs.filter((tab) => tab.mode === 'file')).toHaveLength(1);
    expect(state?.tabs.find((tab) => tab.mode === 'file')?.targetPath).toBe('/repo/a.ts');
  });

  test('activates the most recently touched tab of a content-driven mode', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().openContextFile(directory, '/repo/b.ts');
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });

    useUIStore.getState().openContextSurface(directory, 'file');

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTab = state?.tabs.find((tab) => tab.id === state.activeTabId);
    expect(activeTab?.mode).toBe('file');
    expect(activeTab?.targetPath).toBe('/repo/b.ts');
  });

  test('reopening the file surface with no file open reveals the hidden file tree', () => {
    useUIStore.setState({ contextEditorTreeVisible: false });

    useUIStore.getState().openContextSurface(directory, 'file');

    expect(useUIStore.getState().contextEditorTreeVisible).toBe(true);
  });

  test('reopening the file surface with a file open keeps the file tree hidden', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });
    useUIStore.setState({ contextEditorTreeVisible: false });

    useUIStore.getState().openContextSurface(directory, 'file');

    expect(useUIStore.getState().contextEditorTreeVisible).toBe(false);
  });

  test('opening the terminal surface clears a stale target on the singleton tab', () => {
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'terminal',
      targetDirectory: '/repo-target',
    });

    useUIStore.getState().openContextSurface(directory, 'terminal');

    const terminalTab = getTerminalTab(directory);
    expect(terminalTab?.targetDirectory).toBe(null);
  });

  test('opening the terminal surface retains the target when the target directory still has a running project action', () => {
    // Revisit design: manual terminal open no longer clears a still-live
    // project-action target just to force the host shell back into view.
    useTerminalStore.getState().ensureDirectory('/repo-target');
    const targetTabId = useTerminalStore.getState().getDirectoryState('/repo-target')!.tabs[0]!.id;
    useTerminalStore.getState().setTabPurpose('/repo-target', targetTabId, {
      type: 'project-action',
      actionId: 'build',
      executionId: 'exec-1',
    });
    useTerminalStore.getState().setTabLifecycle('/repo-target', targetTabId, 'running', { expectedExecutionId: 'exec-1' });

    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'terminal',
      targetDirectory: '/repo-target',
    });
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });

    useUIStore.getState().openContextSurface(directory, 'terminal');

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    const terminalTab = getTerminalTab(directory);
    expect(state?.activeTabId).toBe('terminal');
    expect(state?.isOpen).toBe(true);
    expect(terminalTab?.targetDirectory).toBe('/repo-target');
  });

  test('opening the terminal surface retains the target for a hydrated idle project-action placeholder', () => {
    useTerminalStore.getState().ensureDirectory('/repo-target');
    const targetTabId = useTerminalStore.getState().getDirectoryState('/repo-target')!.tabs[0]!.id;
    useTerminalStore.getState().setTabPurpose('/repo-target', targetTabId, {
      type: 'project-action',
      actionId: 'build',
      executionId: null,
    });

    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'terminal',
      targetDirectory: '/repo-target',
    });

    useUIStore.getState().openContextSurface(directory, 'terminal');

    const terminalTab = getTerminalTab(directory);
    expect(terminalTab?.targetDirectory).toBe('/repo-target');
  });

  test('opening the terminal surface clears the target when every action tab in the target directory is exited', () => {
    useTerminalStore.getState().ensureDirectory('/repo-target');
    const firstTargetTabId = useTerminalStore.getState().getDirectoryState('/repo-target')!.tabs[0]!.id;
    useTerminalStore.getState().setTabPurpose('/repo-target', firstTargetTabId, {
      type: 'project-action',
      actionId: 'build',
      executionId: 'exec-1',
    });
    useTerminalStore.getState().setTabLifecycle('/repo-target', firstTargetTabId, 'exited', { expectedExecutionId: 'exec-1' });
    const secondTargetTabId = useTerminalStore.getState().createTab('/repo-target');
    useTerminalStore.getState().setTabPurpose('/repo-target', secondTargetTabId, {
      type: 'project-action',
      actionId: 'test',
      executionId: 'exec-2',
    });
    useTerminalStore.getState().setTabLifecycle('/repo-target', secondTargetTabId, 'exited', { expectedExecutionId: 'exec-2' });

    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'terminal',
      targetDirectory: '/repo-target',
    });

    useUIStore.getState().openContextSurface(directory, 'terminal');

    const terminalTab = getTerminalTab(directory);
    expect(terminalTab?.targetDirectory).toBe(null);
  });

  test('opening the terminal surface clears the target when the target directory has no terminal state', () => {
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'terminal',
      targetDirectory: '/repo-target',
    });

    useUIStore.getState().openContextSurface(directory, 'terminal');

    const terminalTab = getTerminalTab(directory);
    expect(terminalTab?.targetDirectory).toBe(null);
  });
});

describe('useUIStore file editor visibility', () => {
  const directory = '/repo';

  beforeEach(() => {
    useUIStore.setState({ contextEditorVisible: true, contextEditorTreeVisible: true });
  });

  test('hiding the editor keeps the open file tabs', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().openContextFile(directory, '/repo/b.ts');

    useUIStore.getState().toggleContextEditor();

    const state = useUIStore.getState();
    expect(state.contextEditorVisible).toBe(false);
    expect(state.contextPanelByDirectory[directory]?.tabs.filter((tab) => tab.mode === 'file')).toHaveLength(2);
  });

  test('the editor and the tree are never hidden together', () => {
    useUIStore.getState().toggleContextEditor();
    useUIStore.getState().toggleContextEditorTree();
    expect(useUIStore.getState().contextEditorTreeVisible).toBe(false);
    expect(useUIStore.getState().contextEditorVisible).toBe(true);

    useUIStore.getState().toggleContextEditor();
    expect(useUIStore.getState().contextEditorVisible).toBe(false);
    expect(useUIStore.getState().contextEditorTreeVisible).toBe(true);
  });

  test('opening a file shows a hidden editor', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().toggleContextEditor();

    useUIStore.getState().openContextFile(directory, '/repo/b.ts');

    expect(useUIStore.getState().contextEditorVisible).toBe(true);
  });

  test('picking the already active file tab shows a hidden editor', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    const activeTabId = useUIStore.getState().contextPanelByDirectory[directory]?.activeTabId;
    if (!activeTabId) throw new Error('expected an active tab');
    useUIStore.getState().toggleContextEditor();

    useUIStore.getState().setActiveContextPanelTab(directory, activeTabId);

    expect(useUIStore.getState().contextEditorVisible).toBe(true);
  });

  test('a background file upsert leaves a hidden editor hidden', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().toggleContextEditor();

    useUIStore.getState().openContextPanelTab(directory, { mode: 'file', targetPath: '/repo/b.ts' }, { reveal: false });

    expect(useUIStore.getState().contextEditorVisible).toBe(false);
  });
});

describe('useUIStore closeContextPanelTab surface stability', () => {
  const directory = '/repo';

  test('closing an active file tab activates another file tab, not another surface', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'terminal' });
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().openContextFile(directory, '/repo/b.ts');

    const stateBefore = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTabId = stateBefore?.activeTabId as string;
    useUIStore.getState().closeContextPanelTab(directory, activeTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTab = state?.tabs.find((tab) => tab.id === state.activeTabId);
    expect(activeTab?.mode).toBe('file');
    expect(activeTab?.targetPath).toBe('/repo/a.ts');
    expect(state?.isOpen).toBe(true);
  });

  test('closing the last tab of the active surface closes the panel', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'terminal' });
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });

    const stateBefore = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTabId = stateBefore?.activeTabId;
    if (!activeTabId) throw new Error('expected an active tab');
    useUIStore.getState().closeContextPanelTab(directory, activeTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(false);
    expect(state?.tabs.map((tab) => tab.mode)).toEqual(['terminal']);
  });

  test('closing the last file tab keeps the file surface on its empty editor tab', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'terminal' });
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.setState({ contextEditorTreeVisible: false });

    const stateBefore = useUIStore.getState().contextPanelByDirectory[directory];
    const fileTabId = stateBefore?.tabs.find((tab) => tab.mode === 'file')?.id;
    if (!fileTabId) throw new Error('expected a file tab');
    useUIStore.getState().closeContextPanelTab(directory, fileTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTab = state?.tabs.find((tab) => tab.id === state.activeTabId);
    expect(state?.isOpen).toBe(true);
    expect(activeTab?.mode).toBe('file');
    expect(activeTab?.targetPath).toBe(null);
    expect(state?.tabs.map((tab) => tab.mode)).toEqual(['terminal', 'file']);
    expect(useUIStore.getState().contextEditorTreeVisible).toBe(true);
  });

  test('closing the empty editor tab itself still closes the file surface', () => {
    useUIStore.getState().openContextSurface(directory, 'file');

    const stateBefore = useUIStore.getState().contextPanelByDirectory[directory];
    const fileTabId = stateBefore?.tabs.find((tab) => tab.mode === 'file')?.id;
    if (!fileTabId) throw new Error('expected a file tab');
    useUIStore.getState().closeContextPanelTab(directory, fileTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(false);
    expect(state?.tabs).toHaveLength(0);
  });

  test('closing an inactive tab keeps the active tab untouched', () => {
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.getState().openContextPanelTab(directory, { mode: 'terminal' });

    const state0 = useUIStore.getState().contextPanelByDirectory[directory];
    const fileTab = state0?.tabs.find((tab) => tab.mode === 'file');
    useUIStore.getState().closeContextPanelTab(directory, fileTab?.id as string);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.activeTabId).toBe('terminal');
    expect(state?.isOpen).toBe(true);
  });
});

describe('useUIStore zone sizes', () => {
  const directory = '/repo';

  test('a resize sets one clamped size for the zone, whatever surface it shows', () => {
    const store = useUIStore.getState();
    store.openContextPanelTab(directory, { mode: 'diff' });
    store.setContextZoneSize('right', 700.4);
    store.openContextPanelTab(directory, { mode: 'context' });

    expect(useUIStore.getState().contextZoneSizes).toEqual({ right: 700 });
    store.setContextZoneSize('right', 100);
    store.setContextZoneSize('bottom', 50);
    expect(useUIStore.getState().contextZoneSizes).toEqual({ right: 320, bottom: 160 });
  });

  test('another project or worktree opens the zone at the same size', () => {
    const store = useUIStore.getState();
    store.openContextPanelTab(directory, { mode: 'diff' });
    store.setContextZoneSize('right', 760);
    store.openContextPanelTab('/repo-worktree', { mode: 'context' });

    expect(useUIStore.getState().contextZoneSizes.right).toBe(760);
    expect(useUIStore.getState().contextPanelByDirectory['/repo-worktree']).not.toHaveProperty('sizeByZone');
  });

  test('tree resizing and visibility changes preserve the zone width', () => {
    const store = useUIStore.getState();
    store.setContextZoneSize('right', 800);
    store.openContextFile(directory, '/repo/a.ts');
    store.setContextEditorTreeWidth(260);
    store.toggleContextEditor();
    expect(useUIStore.getState().contextEditorTreeWidth).toBe(260);
    store.setContextEditorTreeWidth(300);
    store.openContextFile(directory, '/repo/b.ts');
    expect(useUIStore.getState().contextEditorTreeWidth).toBe(300);
    const fileIds = useUIStore.getState().contextPanelByDirectory[directory]?.tabs.map((tab) => tab.id) ?? [];
    store.closeContextPanelTabs(directory, fileIds);

    expect(useUIStore.getState().contextEditorTreeWidth).toBe(300);
    expect(useUIStore.getState().contextZoneSizes).toEqual({ right: 800 });
  });

  type SavedZoneView = { isOpen: boolean; expanded: boolean; activeTabId: string | null };
  // What older builds wrote per directory, malformed values included.
  type SavedPanel = {
    isOpen: boolean;
    expanded: boolean;
    touchedAt: number;
    activeTabId: string | null;
    tabs: { id: string; mode: string; dedupeKey: string; touchedAt: number; label?: string | null; readOnly?: boolean; ownerSessionId?: string | null }[];
    zones?: { left: SavedZoneView; bottom: SavedZoneView };
    sizeByZone?: { left?: number; right?: number; bottom?: number | string };
    widthByMode?: { [mode: string]: number };
    heightByMode?: { [mode: string]: number };
  };
  const rehydrate = async (
    panels: Record<string, SavedPanel>,
    extra: { contextEditorTreeWidth?: number } = {},
    version = 24,
  ) => {
    useUIStore.persist.setOptions({
      storage: {
        getItem: () => ({ version, state: { ...extra, contextPanelByDirectory: panels } }),
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    });
    try {
      useUIStore.setState(useUIStore.getInitialState(), true);
      await useUIStore.persist.rehydrate();
      return useUIStore.getState().contextZoneSizes;
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  };

  test('per-surface sizes saved by older builds become the size of the surface each zone showed', async () => {
    const tab = (id: string, mode: string) => ({ id, mode, dedupeKey: id, touchedAt: 1 });
    const sizes = await rehydrate({ [directory]: {
      isOpen: true,
      expanded: false,
      widthByMode: { git: 500, terminal: 700, diff: 900 },
      heightByMode: { terminal: 400, diff: 250 },
      touchedAt: 1,
      activeTabId: 'git',
      tabs: [tab('git', 'git'), tab('terminal', 'terminal'), tab('editor', 'editor'), tab('diff', 'diff')],
      zones: {
        left: { isOpen: true, expanded: false, activeTabId: 'terminal' },
        bottom: { isOpen: false, expanded: false, activeTabId: 'diff' },
      },
    } });

    expect(sizes).toEqual({ left: 700, right: 500, bottom: 250 });
    const panel = useUIStore.getState().contextPanelByDirectory[directory];
    expect(panel).not.toHaveProperty('widthByMode');
    expect(panel).not.toHaveProperty('heightByMode');
    expect(panel).not.toHaveProperty('sizeByZone');
  });

  test('zone sizes load as saved and win over per-surface sizes', async () => {
    const sizes = await rehydrate({ [directory]: {
      isOpen: true,
      expanded: false,
      sizeByZone: { right: 610, bottom: 'tall', left: 5 },
      widthByMode: { git: 500 },
      touchedAt: 1,
      activeTabId: 'git',
      tabs: [{ id: 'git', mode: 'git', dedupeKey: 'git', touchedAt: 1 }],
    } }, {}, 25);

    expect(sizes).toEqual({ right: 610, left: 320 });
  });

  test('the folder worked in last gives the sizes every folder shares', async () => {
    const panel = (touchedAt: number, sizeByZone: SavedPanel['sizeByZone']): SavedPanel => ({
      isOpen: true, expanded: false, touchedAt, activeTabId: null, tabs: [], sizeByZone,
    });
    const sizes = await rehydrate({
      '/old': panel(1, { right: 500 }),
      '/latest': panel(3, { right: 900 }),
      '/untouched': panel(5, {}),
    }, {}, 25);

    expect(sizes).toEqual({ right: 900 });
  });

  test('restores the shared tree width and ignores obsolete tree-only panel widths', async () => {
    const sizes = await rehydrate({ [directory]: {
      isOpen: true,
      expanded: false,
      widthByMode: { 'file-tree': 400, file: 800 },
      touchedAt: 1,
      activeTabId: null,
      tabs: [],
    } }, { contextEditorTreeWidth: 260 });

    expect(useUIStore.getState().contextEditorTreeWidth).toBe(260);
    expect(sizes).toEqual({});
  });

  test('the old default tree width moves to the new one; a width the user set stays', async () => {
    await rehydrate({}, { contextEditorTreeWidth: 240 }, 28);
    expect(useUIStore.getState().contextEditorTreeWidth).toBe(DEFAULT_CONTEXT_EDITOR_TREE_WIDTH);
    await rehydrate({}, { contextEditorTreeWidth: 260 }, 28);
    expect(useUIStore.getState().contextEditorTreeWidth).toBe(260);
    await rehydrate({}, { contextEditorTreeWidth: 240 }, 29);
    expect(useUIStore.getState().contextEditorTreeWidth).toBe(240);
  });
});

describe('useUIStore contextRailOrder', () => {
  test('setContextRailOrder drops empty and duplicate ids', () => {
    useUIStore.getState().setContextRailOrder(['diff', 'diff', '', 'editor']);
    expect(useUIStore.getState().contextRailOrder).toEqual(['diff', 'editor']);
  });
});

describe('useUIStore session-scoped context tabs', () => {
  const directory = '/repo';
  const panel = () => useUIStore.getState().contextPanelByDirectory[directory];
  const placement = () => useUIStore.getState().contextSurfaceZones;
  const visibleTabs = (ownerSessionId: string | null) => contextPanelSessionTabs(panel(), ownerSessionId);
  const switchTo = (ownerSessionId: string | null) => {
    const scope = contextPanelSessionScope(getRuntimeKey(), ownerSessionId);
    setContextPanelOwnerSessionId(ownerSessionId);
    const previous = useUIStore.getState().contextPanelOwnerKey;
    useUIStore.getState().switchContextPanelOwner({
      from: previous === null ? null : { directory, ownerKey: previous },
      to: { directory, ...scope },
    });
  };

  beforeEach(() => {
    useUIStore.setState({ contextSurfaceZones: {}, contextPanelOwnerKey: null });
    setContextPanelOwnerSessionId(null);
  });

  const openBtw = (ownerSessionId: string, reveal = true) => useUIStore.getState().openContextPanelTab(directory, {
    mode: 'chat',
    dedupeKey: buildBtwTabDedupeKey(ownerSessionId),
    ownerSessionId,
  }, { reveal });

  const openPiDetail = (ownerSessionId: string, childSessionId: string, reveal = true) => useUIStore.getState().openContextPanelTab(directory, {
    mode: 'subagents',
    dedupeKey: buildPiSubagentTabDedupeKey(ownerSessionId, childSessionId),
    ownerSessionId,
  }, { reveal });

  test('another main session never resolves the tabs, zone contents or active tab of the first', () => {
    switchTo('A');
    openBtw('A');
    openPiDetail('A', 'child-1');

    switchTo('B');

    expect(visibleTabs('B')).toEqual([]);
    expect(resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'B')).toBeNull();
    expect(panel().tabs.some((tab) => tab.ownerSessionId === 'A')).toBe(true);
    expect(visibleTabs('A').length).toBeGreaterThanOrEqual(2);
    expect(visibleTabs('A').every((tab) => tab.ownerSessionId === 'A')).toBe(true);
  });

  test('the target session opens its own tab once its data arrives', () => {
    switchTo('A');
    openBtw('A');
    switchTo('B');

    openBtw('B');

    expect(visibleTabs('B').map((tab) => tab.dedupeKey)).toContain(buildBtwTabDedupeKey('B'));
    expect(resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'B')?.dedupeKey).toBe(buildBtwTabDedupeKey('B'));
    expect(visibleTabs('B').some((tab) => tab.ownerSessionId === 'A')).toBe(false);
  });

  test('a restored btw keeps the right zone open when no subagent tab shares it', () => {
    switchTo('A');
    openBtw('A');
    switchTo('B');
    openBtw('B');
    switchTo('A');
    switchTo('B');

    expect(getZoneView(panel(), 'right').isOpen).toBe(true);
    expect(getZoneView(panel(), 'right').activeTabId).toBe(`chat:${buildBtwTabDedupeKey('B')}`);
  });

  test('closing the btw tab on screen closes the zone instead of activating another session btw', () => {
    switchTo('A');
    openBtw('A');
    openBtw('B');
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });
    useUIStore.getState().setActiveContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('A')}`);

    expect(getZoneView(panel(), 'right').activeTabId).toBe(`chat:${buildBtwTabDedupeKey('A')}`);

    useUIStore.getState().closeContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('A')}`);

    expect(getZoneView(panel(), 'right').isOpen).toBe(false);
    expect(getZoneView(panel(), 'right').activeTabId).not.toBe(`chat:${buildBtwTabDedupeKey('B')}`);
  });

  test('closing the last visible chat tab clears the zone instead of the hidden btw of another session', () => {
    switchTo('A');
    openBtw('A');
    openBtw('B');
    useUIStore.getState().setActiveContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('A')}`);

    useUIStore.getState().closeContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('A')}`);

    expect(getZoneView(panel(), 'right').isOpen).toBe(false);
    expect(getZoneView(panel(), 'right').activeTabId).toBe(null);
  });

  test('a close that lands on another session still closes the zone that owned the tab', () => {
    switchTo('A');
    openBtw('A');
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });
    useUIStore.getState().setActiveContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('A')}`);
    setContextPanelOwnerSessionId('B');

    useUIStore.getState().closeContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('A')}`);

    expect(getZoneView(panel(), 'right').isOpen).toBe(false);
    expect(getZoneView(panel(), 'right').activeTabId).toBe(null);
  });

  test('switching to a session with no panel of its own leaves a directory-level file panel open', () => {
    switchTo('A');
    useUIStore.getState().openContextPanelTab(directory, { mode: 'file', targetPath: '/repo/a.ts' });
    switchTo('B');

    expect(getZoneView(panel(), 'right')).toMatchObject({ isOpen: true, activeTabId: 'file:/repo/a.ts' });
  });

  test('the same session id on another runtime never resolves its tabs', () => {
    const first = contextPanelSessionScope('runtime-a', 'shared-id');
    const second = contextPanelSessionScope('runtime-b', 'shared-id');
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'chat',
      dedupeKey: buildBtwTabDedupeKey('shared-id'),
      ownerSessionId: first.ownerSessionId,
      ownerKey: first.ownerKey,
    });

    expect(contextPanelSessionTabs(panel(), second.ownerSessionId, second.ownerKey)).toEqual([]);
    expect(contextPanelSessionTabs(panel(), first.ownerSessionId, first.ownerKey).length).toBe(1);
  });

  test('a surface the user opened while the session loaded stays in front of arriving data', () => {
    switchTo('A');
    openBtw('A');
    switchTo('B');

    useUIStore.getState().openContextSurface(directory, 'diff');
    openBtw('B', false);
    openPiDetail('B', 'child-2', false);

    expect(resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'B')?.mode).toBe('diff');
  });

  test('coming back through an empty draft restores the first session tabs, order and active tab', () => {
    switchTo('A');
    openBtw('A');
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'chat',
      dedupeKey: buildSessionTabDedupeKey('read-only-child'),
    });
    openPiDetail('A', 'child-1');
    const order = visibleTabs('A').map((tab) => tab.id);
    const active = resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'A');

    switchTo(null);
    expect(visibleTabs(null).some((tab) => tab.ownerSessionId === 'A')).toBe(false);
    expect(visibleTabs(null).map((tab) => tab.dedupeKey)).toContain(buildSessionTabDedupeKey('read-only-child'));

    switchTo('A');

    expect(visibleTabs('A').map((tab) => tab.id)).toEqual(order);
    expect(resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'A')?.id).toBe(active?.id);
  });

  test('the chat entry prefers the current btw over an ordinary tab used later', async () => {
    const { useSessionUIStore } = await import('@/sync/session-ui-store');
    useSessionUIStore.setState({ currentSessionId: 'A' });
    switchTo('A');
    openBtw('A');
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'chat',
      dedupeKey: buildSessionTabDedupeKey('read-only-child'),
      ownerSessionId: 'A',
    });
    useUIStore.getState().openContextSurface(directory, 'subagents');
    useUIStore.getState().openContextSurface(directory, 'chat');

    const active = resolveVisibleZoneActiveTab(panel(), placement(), useUIStore.getState().contextSurfaceZones.chat ?? 'right', 'A');
    expect(active?.dedupeKey).toBe(buildBtwTabDedupeKey('A'));
    useSessionUIStore.setState({ currentSessionId: null });
  });

  test('the subagents entry activates the summary page while a detail is open', () => {
    switchTo('A');
    useUIStore.getState().openContextSurface(directory, 'subagents');
    openPiDetail('A', 'child-1');

    useUIStore.getState().openContextSurface(directory, 'subagents');

    expect(resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'A')?.dedupeKey).toBe('subagents');
  });

  test('a directory-level file panel in another zone stays visible across sessions', () => {
    switchTo('A');
    openBtw('A');
    useUIStore.getState().moveContextSurfaceToZone('file', 'left');
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');

    switchTo('B');

    expect(visibleTabs('B').filter((tab) => tab.mode === 'file').map((tab) => tab.targetPath))
      .toEqual(['/repo/a.ts']);
    expect(visibleTabs('B').some((tab) => tab.mode === 'chat')).toBe(false);
  });

  test('the fixed summary page survives close, batch close, reorder and eviction, and the last detail returns to it', () => {
    switchTo('A');
    useUIStore.getState().openContextSurface(directory, 'subagents');
    const summary = panel().tabs.find((tab) => tab.mode === 'subagents' && tab.dedupeKey === 'subagents');
    expect(summary).toBeDefined();
    expect(panel().tabs[0]?.id).toBe(summary?.id);

    openPiDetail('A', 'child-1');
    openPiDetail('A', 'child-2');

    useUIStore.getState().closeContextPanelTab(directory, summary!.id);
    expect(panel().tabs.some((tab) => tab.id === summary!.id)).toBe(true);

    const detailIds = panel().tabs
      .filter((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents')
      .map((tab) => tab.id);
    useUIStore.getState().closeContextPanelTabs(directory, [summary!.id, ...detailIds]);

    expect(panel().tabs.map((tab) => tab.id)).toEqual([summary!.id]);
    expect(panel().activeTabId).toBe(summary!.id);

    openPiDetail('A', 'child-3');
    useUIStore.getState().reorderContextPanelTabs(directory, detailIds[0] ?? panel().tabs[1].id, summary!.id);
    expect(panel().tabs[0]?.id).toBe(summary!.id);

    for (let index = 0; index < 14; index += 1) {
      openPiDetail('A', `child-extra-${index}`);
    }
    expect(panel().tabs[0]?.id).toBe(summary!.id);
    expect(panel().tabs.length).toBeLessThanOrEqual(12);

    const lastDetail = panel().activeTabId && panel().activeTabId !== summary!.id
      ? panel().activeTabId!
      : panel().tabs.find((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents')?.id;
    if (lastDetail && lastDetail !== summary!.id) useUIStore.getState().closeContextPanelTab(directory, lastDetail);
    expect(panel().tabs.some((tab) => tab.id === summary!.id)).toBe(true);
    expect(panel().activeTabId).toBe(summary!.id);
  });
});

describe('useUIStore context panel owner views across directories', () => {
  const worktree = '/repo/.worktrees/feature';
  const ownerScope = (sessionId: string | null) => contextPanelSessionScope(getRuntimeKey(), sessionId);
  const panel = () => useUIStore.getState().contextPanelByDirectory[worktree];
  const switchOwner = (sessionId: string | null) => {
    const scope = ownerScope(sessionId);
    setContextPanelOwnerSessionId(sessionId);
    const previous = useUIStore.getState().contextPanelOwnerKey;
    useUIStore.getState().switchContextPanelOwner({
      from: previous === null ? null : { directory: worktree, ownerKey: previous },
      to: { directory: worktree, ...scope },
    });
  };

  beforeEach(() => {
    useUIStore.setState({ contextSurfaceZones: {}, contextPanelOwnerKey: null });
    setContextPanelOwnerSessionId(null);
  });

  test('a directory file panel is not remembered as the session subagents view', () => {
    switchOwner(null);
    useUIStore.getState().openContextSurface(worktree, 'subagents');
    useUIStore.getState().openContextFile(worktree, `${worktree}/plan.md`);
    switchOwner('A');
    useUIStore.getState().closeContextZone(worktree, 'right');

    switchOwner(null);

    expect(getZoneView(panel()!, 'right').isOpen).toBe(false);
    const remembered = panel()!.ownerViews[ownerScope(null).ownerKey];
    expect(remembered.chat).toEqual({ activeTabId: null, isOpen: false });
    expect(remembered.subagents).toEqual({ activeTabId: null, isOpen: false });
  });

  test('a stored view that points at a directory surface keeps the session panel closed', () => {
    switchOwner(null);
    useUIStore.getState().openContextSurface(worktree, 'subagents');
    const fileId = `file:${worktree}/plan.md`;
    useUIStore.getState().openContextFile(worktree, `${worktree}/plan.md`);
    useUIStore.setState((state) => {
      const current = state.contextPanelByDirectory[worktree]!;
      return {
        contextPanelByDirectory: {
          ...state.contextPanelByDirectory,
          [worktree]: {
            ...current,
            isOpen: false,
            activeTabId: fileId,
            ownerViews: {
              ...current.ownerViews,
              [ownerScope(null).ownerKey]: {
                chat: { activeTabId: fileId, isOpen: true },
                subagents: { activeTabId: fileId, isOpen: true },
                touchedAt: Date.now(),
              },
            },
          },
        },
      };
    });

    switchOwner(null);

    expect(getZoneView(panel()!, 'right').isOpen).toBe(false);
  });
});

describe('useUIStore closeContextFile (the editor\'s Cmd/Ctrl+W)', () => {
  const panel = () => useUIStore.getState().contextPanelByDirectory['/repo'];
  const activeTab = () => panel().tabs.find((tab) => tab.id === panel().activeTabId);
  const editorOpenPaths = () => useFilesViewTabsStore.getState().byRoot['/repo']?.openPaths ?? [];

  beforeEach(() => {
    useFilesViewTabsStore.setState({ byRoot: {} });
  });

  test('closes the active file\'s tab and activates the next file, as the close button does', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/a.ts');
    store.openContextFile('/repo', '/repo/b.ts');
    useFilesViewTabsStore.getState().addOpenPath('/repo', '/repo/a.ts');
    useFilesViewTabsStore.getState().addOpenPath('/repo', '/repo/b.ts');

    store.closeContextFile('/repo', '/repo/b.ts');

    expect(panel().tabs.map((tab) => tab.targetPath)).toEqual(['/repo/a.ts']);
    expect(activeTab()?.targetPath).toBe('/repo/a.ts');
    expect(panel().isOpen).toBe(true);
    expect(editorOpenPaths()).toEqual(['/repo/a.ts']);
  });

  test('closing the last file leaves the file surface on its tree, panel open', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/a.ts');

    store.closeContextFile('/repo', '/repo/a.ts');

    expect(panel().tabs.some((tab) => tab.targetPath === '/repo/a.ts')).toBe(false);
    expect(activeTab()?.mode).toBe('file');
    expect(activeTab()?.targetPath ?? null).toBe(null);
    expect(panel().isOpen).toBe(true);
  });

  test('a path with no tab leaves the tabs alone and still leaves the editor\'s open files', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/a.ts');
    useFilesViewTabsStore.getState().addOpenPath('/repo', '/repo/stray.ts');
    const before = panel().tabs;

    store.closeContextFile('/repo', '/repo/stray.ts');

    expect(panel().tabs).toBe(before);
    expect(editorOpenPaths()).not.toContain('/repo/stray.ts');
  });
});

describe('useUIStore workspace zones', () => {
  beforeEach(() => {
    useUIStore.setState({ contextSurfaceZones: {} });
  });

  const panel = (directory = '/repo') => useUIStore.getState().contextPanelByDirectory[directory];

  test('with nothing moved every surface opens in the right zone, as before zones', () => {
    const store = useUIStore.getState();
    store.openContextSurface('/repo', 'diff');

    expect(panel()?.isOpen).toBe(true);
    expect(panel()?.activeTabId).toBe('diff');
    expect(panel()?.zones.left.isOpen).toBe(false);
    expect(panel()?.zones.bottom.isOpen).toBe(false);
  });

  test('a moved surface opens in its zone and toggles there, beside the right zone', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('terminal', 'bottom');
    store.openContextSurface('/repo', 'diff');
    store.openContextSurface('/repo', 'terminal');

    expect(panel()?.isOpen).toBe(true);
    expect(panel()?.activeTabId).toBe('diff');
    expect(panel()?.zones.bottom).toMatchObject({ isOpen: true, activeTabId: 'terminal' });

    store.openContextSurface('/repo', 'terminal');
    expect(panel()?.zones.bottom.isOpen).toBe(false);
    expect(panel()?.isOpen).toBe(true);
  });

  test('moving the surface on screen carries it to the new zone in every project', () => {
    const store = useUIStore.getState();
    store.openContextSurface('/a', 'diff');
    store.openContextSurface('/b', 'diff');
    store.moveContextSurfaceToZone('diff', 'left');

    for (const directory of ['/a', '/b']) {
      expect(panel(directory)?.isOpen).toBe(false);
      expect(panel(directory)?.zones.left).toMatchObject({ isOpen: true, activeTabId: 'diff' });
    }
    expect(useUIStore.getState().contextSurfaceZones).toEqual({ diff: 'left' });

    store.moveContextSurfaceToZone('diff', 'right');
    expect(useUIStore.getState().contextSurfaceZones).toEqual({});
    expect(panel('/a')?.isOpen).toBe(true);
    expect(panel('/a')?.zones.left.isOpen).toBe(false);
  });

  test('a background open fills its zone without opening it', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('file', 'left');
    store.openContextPanelTab('/repo', { mode: 'file', targetPath: '/repo/example.md', dedupeKey: '/repo/example.md' }, { reveal: false });

    expect(panel()?.zones.left.isOpen).toBe(false);
    expect(panel()?.zones.left.activeTabId).toBe('file:/repo/example.md');
    expect(panel()?.isOpen).toBe(false);
  });

  test('closing the last tab of a zone closes that zone only', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('terminal', 'bottom');
    store.openContextSurface('/repo', 'diff');
    store.openContextSurface('/repo', 'terminal');
    store.closeContextPanelTab('/repo', 'terminal');

    expect(panel()?.zones.bottom.isOpen).toBe(false);
    expect(panel()?.isOpen).toBe(true);
    expect(panel()?.activeTabId).toBe('diff');
  });

  test('closing the last file in a moved zone falls back to the file tree there', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('file', 'left');
    store.openContextFile('/repo', '/repo/a.ts');
    const fileTab = panel()?.tabs.find((tab) => tab.targetPath === '/repo/a.ts');
    store.closeContextPanelTab('/repo', fileTab?.id ?? '');

    const placeholder = panel()?.tabs.find((tab) => tab.mode === 'file');
    expect(placeholder?.targetPath).toBeNull();
    expect(panel()?.zones.left).toMatchObject({ isOpen: true, activeTabId: placeholder?.id });
  });

  test('one zone is expanded at a time and persists across directory switches without surviving reload', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('terminal', 'bottom');
    store.openContextSurface('/repo', 'diff');
    store.openContextSurface('/other', 'diff');
    store.openContextSurface('/repo', 'terminal');
    store.toggleContextPanelExpanded('/repo');
    store.toggleContextPanelExpanded('/repo', 'bottom');

    expect(useUIStore.getState().expandedContextZone).toBe('bottom');
    store.toggleContextPanelExpanded('/other', 'right');
    expect(useUIStore.getState().expandedContextZone).toBe('right');
    const persisted = originalPersistOptions.partialize?.(useUIStore.getState());
    expect(Object.hasOwn(persisted ?? {}, 'expandedContextZone')).toBe(false);
  });

  test('a file opened expanded spreads the zone that shows files, and a second one keeps it spread', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/a.png', { expanded: true });
    expect(panel()?.isOpen).toBe(true);
    expect(useUIStore.getState().expandedContextZone).toBe('right');

    store.moveContextSurfaceToZone('file', 'left');
    store.openContextFile('/repo', '/repo/b.png', { expanded: true });
    store.openContextFile('/repo', '/repo/c.png', { expanded: true });
    expect(panel()?.zones.left.isOpen).toBe(true);
    expect(useUIStore.getState().expandedContextZone).toBe('left');
  });

  test('state saved before zones loads with every surface on the right', async () => {
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({
        version: 23,
        state: {
          contextPanelByDirectory: {
            '/repo': {
              isOpen: true,
              expanded: false,
              widthByMode: {},
              touchedAt: 1,
              activeTabId: 'git',
              tabs: [{ id: 'git', mode: 'git', dedupeKey: 'git', touchedAt: 1 }],
            },
          },
        },
      }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });

    try {
      useUIStore.setState(useUIStore.getInitialState(), true);
      await useUIStore.persist.rehydrate();

      expect(useUIStore.getState().contextSurfaceZones).toEqual({});
      expect(panel()).toMatchObject({ isOpen: true, activeTabId: 'diff' });
      expect(panel()?.zones.left.isOpen).toBe(false);
      expect(panel()?.zones.bottom.isOpen).toBe(false);
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  });
});

describe('useUIStore v35 subagent panel migration', () => {
  const directory = '/repo';
  const migrate = async (panels: unknown, placement: Record<string, string> = {}) => {
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({ version: 34, state: { contextPanelByDirectory: panels, contextSurfaceZones: placement } }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    try {
      useUIStore.setState(useUIStore.getInitialState(), true);
      await useUIStore.persist.rehydrate();
      return useUIStore.getState().contextPanelByDirectory[directory];
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  };

  test('moves old chat subagent details into the subagents panel and restores their parent', async () => {
    const detailId = 'chat:pi-subagent:parent-1:child-1';
    const panel = await migrate({ [directory]: {
      isOpen: true,
      expanded: false,
      touchedAt: 1,
      activeTabId: detailId,
      tabs: [{ id: detailId, mode: 'chat', dedupeKey: 'pi-subagent:parent-1:child-1', label: 'Explore auth', readOnly: true, touchedAt: 1 }],
    } });

    expect(panel?.tabs.map((tab) => [tab.mode, tab.dedupeKey, tab.ownerSessionId])).toEqual([
      ['subagents', 'subagents', 'parent-1'],
      ['subagents', 'pi-subagent:parent-1:child-1', 'parent-1'],
    ]);
    expect(panel?.activeTabId).toBe('subagents:pi-subagent:parent-1:child-1');
  });

  test('keeps file and ordinary session tabs and rebuilds the active tab in every docked zone', async () => {
    const detailId = 'chat:pi-subagent:parent-1:child-1';
    const panel = await migrate({
      [directory]: {
        isOpen: true,
        expanded: false,
        touchedAt: 1,
        activeTabId: 'chat:session:side-chat',
        tabs: [
          { id: 'subagents', mode: 'subagents', dedupeKey: 'subagents', touchedAt: 0 },
          { id: detailId, mode: 'chat', dedupeKey: 'pi-subagent:parent-1:child-1', readOnly: true, touchedAt: 1 },
          { id: 'chat:session:side-chat', mode: 'chat', dedupeKey: 'session:side-chat', touchedAt: 2 },
          { id: 'file:/repo/a.ts', mode: 'file', dedupeKey: '/repo/a.ts', touchedAt: 3 },
        ],
        zones: {
          left: { isOpen: true, expanded: false, activeTabId: detailId },
          bottom: { isOpen: true, expanded: false, activeTabId: 'subagents' },
        },
      },
    }, { chat: 'left', subagents: 'bottom' });

    expect(panel?.tabs.map((tab) => tab.id)).toEqual([
      'subagents',
      'subagents:pi-subagent:parent-1:child-1',
      'chat:session:side-chat',
      'file:/repo/a.ts',
    ]);
    expect(panel?.zones.left).toMatchObject({ isOpen: true, activeTabId: 'chat:session:side-chat' });
    expect(panel?.zones.bottom).toMatchObject({ isOpen: true, activeTabId: 'subagents' });
  });

  test('migrates an old read-only child once its parent is known and leaves ordinary side sessions alone', async () => {
    const { createContextPanelTab } = await import('./ui/contextTabs');
    const { migrateContextPanelDirectoryV35 } = await import('./ui/contextPanelMigration');
    const { CLOSED_ZONE_VIEW } = await import('@/lib/workspace/zones');
    const panel = {
      isOpen: false,
      expanded: false,
      touchedAt: 1,
      activeTabId: null,
      tabs: [
        createContextPanelTab({ mode: 'chat', dedupeKey: 'session:child-1', readOnly: true }),
        createContextPanelTab({ mode: 'chat', dedupeKey: 'session:side-chat', readOnly: true }),
      ],
      zones: { left: CLOSED_ZONE_VIEW, bottom: CLOSED_ZONE_VIEW },
      ownerViews: {},
    };

    const migrated = migrateContextPanelDirectoryV35(
      panel,
      {},
      (childSessionId) => (childSessionId === 'child-1' ? 'parent-1' : null),
    );
    const byKey = new Map(migrated.tabs.map((tab) => [tab.dedupeKey, tab]));
    expect(byKey.get('subagent-session:child-1')).toMatchObject({ mode: 'subagents', ownerSessionId: 'parent-1' });
    expect(byKey.get('session:side-chat')).toMatchObject({ mode: 'chat', ownerSessionId: null });
  });

  test('an unloaded read-only child stays in place until its parent is known', async () => {
    const childId = 'chat:session:child-1';
    const panel = await migrate({ [directory]: {
      isOpen: true,
      expanded: false,
      touchedAt: 1,
      activeTabId: childId,
      tabs: [{ id: childId, mode: 'chat', dedupeKey: 'session:child-1', readOnly: true, touchedAt: 1 }],
    } });

    expect(panel?.tabs.map((tab) => tab.dedupeKey)).toEqual(['session:child-1']);
    expect(panel?.tabs[0]?.mode).toBe('chat');
  });

});

describe('useUIStore v37 unified changes panel migration', () => {
  const directory = '/repo';
  interface V36PersistedSlice {
    diffFileListMode?: 'flat' | 'tree';
    contextSurfaceZones?: Record<string, string | number>;
    contextRailOrder?: Array<string | number>;
    contextRailHiddenSurfaces?: Array<string | number>;
    contextPanelByDirectory?: Record<string, {
      isOpen: boolean;
      expanded: boolean;
      mode?: string;
      touchedAt: number;
      activeTabId: string | null;
      tabs?: Array<{ id: string; mode: string; dedupeKey: string; label?: string | null; diffScope?: string; touchedAt: number }>;
      zones?: {
        left: { isOpen: boolean; expanded: boolean; activeTabId: string | null };
        bottom: { isOpen: boolean; expanded: boolean; activeTabId: string | null };
      };
    }>;
  }
  const rehydrateV36 = async (state: V36PersistedSlice) => {
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({ version: 36, state }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    try {
      useUIStore.setState(useUIStore.getInitialState(), true);
      await useUIStore.persist.rehydrate();
      return useUIStore.getState();
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  };

  test('migrates a legacy git tab, zone placement, rail order, and file list default into unified diff', async () => {
    const migrated = await rehydrateV36({
      diffFileListMode: 'flat',
      contextSurfaceZones: { git: 'left', terminal: 'bottom' },
      contextRailOrder: ['git', 'editor', 'diff', 'terminal'],
      contextRailHiddenSurfaces: ['git'],
      contextPanelByDirectory: {
        [directory]: {
          isOpen: false,
          expanded: false,
          touchedAt: 5,
          activeTabId: null,
          tabs: [{ id: 'git', mode: 'git', dedupeKey: 'git', touchedAt: 5 }],
          zones: {
            left: { isOpen: true, expanded: false, activeTabId: 'git' },
            bottom: { isOpen: false, expanded: false, activeTabId: null },
          },
        },
      },
    });

    expect(migrated.diffFileListMode).toBe('tree');
    expect(migrated.contextSurfaceZones).toEqual({ diff: 'left', terminal: 'bottom' });
    expect(migrated.contextRailOrder).toEqual(['diff', 'editor', 'terminal']);
    expect(migrated.contextRailHiddenSurfaces).toEqual([]);
    const panel = migrated.contextPanelByDirectory[directory];
    expect(panel?.tabs).toHaveLength(1);
    expect(panel?.tabs[0]).toMatchObject({ id: 'diff', mode: 'diff', diffScope: 'working' });
    expect(panel?.zones.left).toMatchObject({ isOpen: true, activeTabId: 'diff' });
  });

  test('deduplicates when both git and diff tabs existed and hides diff only when both surfaces were hidden', async () => {
    const migrated = await rehydrateV36({
      contextSurfaceZones: { diff: 'left' },
      contextRailHiddenSurfaces: ['git', 'diff', 'terminal'],
      contextPanelByDirectory: {
        [directory]: {
          isOpen: true,
          expanded: false,
          touchedAt: 8,
          activeTabId: 'git',
          tabs: [
            { id: 'git', mode: 'git', dedupeKey: 'git', touchedAt: 8 },
            { id: 'diff', mode: 'diff', dedupeKey: 'diff', diffScope: 'branch', touchedAt: 4 },
          ],
          zones: {
            left: { isOpen: false, expanded: false, activeTabId: 'diff' },
            bottom: { isOpen: false, expanded: false, activeTabId: null },
          },
        },
      },
    });

    expect(migrated.contextRailHiddenSurfaces).toEqual(['terminal', 'diff']);
    const panel = migrated.contextPanelByDirectory[directory];
    expect(panel?.tabs.map((tab) => tab.id)).toEqual(['diff']);
    expect(panel?.isOpen).toBe(false);
    expect(panel?.zones.left).toMatchObject({ isOpen: true, activeTabId: 'diff' });
  });

  test('tolerates malformed entries, clears stale git labels, and migrates legacy single-mode git panels', async () => {
    const migrated = await rehydrateV36({
      contextSurfaceZones: { git: 'bottom', invalid: 123 },
      contextRailOrder: ['git', 42, 'editor'],
      contextRailHiddenSurfaces: ['git', 99],
      contextPanelByDirectory: {
        '/legacy-single': {
          isOpen: true,
          expanded: false,
          mode: 'git',
          touchedAt: 9,
          activeTabId: null,
        },
        [directory]: {
          isOpen: true,
          expanded: false,
          touchedAt: 10,
          activeTabId: 'git',
          tabs: [
            { id: 'git', mode: 'git', dedupeKey: 'git', label: 'Old Git', touchedAt: 10 },
          ],
          zones: {
            left: { isOpen: false, expanded: false, activeTabId: null },
            bottom: { isOpen: false, expanded: false, activeTabId: null },
          },
        },
      },
    });

    expect(migrated.contextSurfaceZones).toEqual({ diff: 'bottom' });
    expect(migrated.contextRailOrder).toEqual(['diff', 'editor']);
    expect(migrated.contextRailHiddenSurfaces).toEqual([]);
    expect(migrated.contextPanelByDirectory['/legacy-single']?.tabs[0]).toMatchObject({
      id: 'diff',
      mode: 'diff',
      diffScope: 'working',
      label: null,
    });
    expect(migrated.contextPanelByDirectory[directory]?.tabs[0]).toMatchObject({
      id: 'diff',
      mode: 'diff',
      label: null,
    });
  });
});

describe('context rail dock', () => {
  const panel = (dir = '/repo') => useUIStore.getState().contextPanelByDirectory[dir];

  beforeEach(() => {
    useUIStore.setState({
      contextPanelByDirectory: {},
      contextSurfaceZones: {},
      expandedContextZone: null,
    });
  });

  test('with the rail at the bottom, a surface nobody moved opens under the chat', () => {
    const store = useUIStore.getState();
    store.setContextRailDock('bottom');
    store.openContextSurface('/repo', 'diff');

    expect(panel()?.isOpen).toBe(false);
    expect(panel()?.zones.bottom).toMatchObject({ isOpen: true, activeTabId: 'diff' });

    store.openContextSurface('/repo', 'diff');
    expect(panel()?.zones.bottom.isOpen).toBe(false);
  });

  test('moving the rail carries open surfaces along and keeps hand-placed ones in place', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('terminal', 'left');
    store.openContextSurface('/repo', 'diff');
    store.openContextSurface('/repo', 'terminal');

    store.setContextRailDock('bottom');
    expect(panel()?.isOpen).toBe(false);
    expect(panel()?.zones.bottom).toMatchObject({ isOpen: true, activeTabId: 'diff' });
    expect(panel()?.zones.left).toMatchObject({ isOpen: true, activeTabId: 'terminal' });

    store.setContextRailDock('right');
    expect(panel()).toMatchObject({ isOpen: true, activeTabId: 'diff' });
    expect(panel()?.zones.bottom.isOpen).toBe(false);
    expect(panel()?.zones.left).toMatchObject({ isOpen: true, activeTabId: 'terminal' });
    expect(useUIStore.getState().contextSurfaceZones).toEqual({ terminal: 'left' });
  });

  test('a surface placed at the bottom by hand survives moving the rail to the bottom and back', () => {
    const store = useUIStore.getState();
    store.moveContextSurfaceToZone('terminal', 'bottom');
    store.openContextSurface('/repo', 'terminal');

    store.setContextRailDock('bottom');
    store.setContextRailDock('right');

    expect(useUIStore.getState().contextSurfaceZones).toEqual({ terminal: 'bottom' });
    expect(panel()?.zones.bottom).toMatchObject({ isOpen: true, activeTabId: 'terminal' });
  });

  test('with the rail at the bottom a surface can move to right and back to follow the rail', () => {
    const store = useUIStore.getState();
    store.setContextRailDock('bottom');
    store.openContextSurface('/repo', 'diff');

    store.moveContextSurfaceToZone('diff', 'right');
    expect(panel()).toMatchObject({ isOpen: true, activeTabId: 'diff' });
    expect(useUIStore.getState().contextSurfaceZones).toEqual({ '*': 'bottom', diff: 'right' });

    store.moveContextSurfaceToZone('diff', 'bottom');
    expect(panel()?.zones.bottom).toMatchObject({ isOpen: true, activeTabId: 'diff' });
    expect(useUIStore.getState().contextSurfaceZones).toEqual({ '*': 'bottom' });
  });
});
