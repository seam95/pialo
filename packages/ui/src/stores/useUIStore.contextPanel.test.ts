import { beforeEach, describe, expect, test } from 'bun:test';

import { useFilesViewTabsStore } from './useFilesViewTabsStore';
import { useTerminalStore } from './useTerminalStore';
import { DEFAULT_CONTEXT_EDITOR_TREE_WIDTH, useUIStore } from './useUIStore';
import { discardFileDrafts, keepFileDraft } from '@/lib/fileDrafts';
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

  test('routes terminal open requests to bottomTerminal with targetDirectory without polluting right tabs', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree', { mode: 'diff' });
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'terminal',
      targetDirectory: '/repo',
    });

    const worktreeState = useUIStore.getState().contextPanelByDirectory['/repo-worktree'];
    expect(worktreeState?.activeTabId).toBe('diff');
    expect(worktreeState?.tabs.map((tab) => tab.mode)).toEqual(['diff']);
    expect(worktreeState?.bottomTerminal).toEqual({ isOpen: true, expanded: false, targetDirectory: '/repo' });
    expect(useUIStore.getState().contextPanelByDirectory['/repo']).toBe(undefined);
  });

  test('normalizes terminal targetDirectory and canonicalizes same-host target to null', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree//', {
      mode: 'terminal',
      targetDirectory: ' \\repo\\nested\\ ',
    });
    expect(useUIStore.getState().contextPanelByDirectory['/repo-worktree']?.bottomTerminal?.targetDirectory).toBe('/repo/nested');

    useUIStore.getState().openContextPanelTab('/repo-worktree//', {
      mode: 'terminal',
      targetDirectory: '/repo-worktree',
    });
    expect(useUIStore.getState().contextPanelByDirectory['/repo-worktree']?.bottomTerminal?.targetDirectory).toBe(null);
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

  test('reopening bottomTerminal with null clears a previous target directory', () => {
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'terminal',
      targetDirectory: '/repo',
    });
    useUIStore.getState().openContextPanelTab('/repo-worktree', {
      mode: 'terminal',
      targetDirectory: null,
    });

    expect(useUIStore.getState().contextPanelByDirectory['/repo-worktree']?.bottomTerminal?.targetDirectory).toBe(null);
  });

  test('legacy terminal tabs inside right panel are dropped on touch without breaking right tabs', () => {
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
              targetDirectory: '/repo/nested',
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

    expect(getTerminalTab('/repo-worktree')).toBeUndefined();
    expect(useUIStore.getState().contextPanelByDirectory['/repo-worktree']?.activeTabId).toBe('diff');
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

  test('toggling the terminal surface toggles bottomTerminal without touching right panel or running project-action target', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'terminal',
      targetDirectory: '/repo-target',
    });

    useUIStore.getState().openContextSurface(directory, 'terminal');
    expect(useUIStore.getState().contextPanelByDirectory[directory]?.bottomTerminal).toEqual({
      isOpen: false,
      expanded: false,
      targetDirectory: null,
    });
    expect(useUIStore.getState().contextPanelByDirectory[directory]?.activeTabId).toBe('diff');
    expect(useUIStore.getState().contextPanelByDirectory[directory]?.isOpen).toBe(true);
  });

  test('toggling the terminal surface retains targetDirectory when a running project action lives there', () => {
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
    useUIStore.getState().openContextSurface(directory, 'terminal');
    expect(useUIStore.getState().contextPanelByDirectory[directory]?.bottomTerminal).toMatchObject({
      isOpen: false,
      targetDirectory: '/repo-target',
    });
    useUIStore.getState().openContextSurface(directory, 'terminal');
    expect(useUIStore.getState().contextPanelByDirectory[directory]?.bottomTerminal).toMatchObject({
      isOpen: true,
      targetDirectory: '/repo-target',
    });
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
    const activeTabId = stateBefore?.activeTabId;
    if (!activeTabId) throw new Error('Expected active file tab');
    useUIStore.getState().closeContextPanelTab(directory, activeTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTab = state?.tabs.find((tab) => tab.id === state.activeTabId);
    expect(activeTab?.mode).toBe('file');
    expect(activeTab?.targetPath).toBe('/repo/a.ts');
    expect(state?.isOpen).toBe(true);
  });

  test('closing the last tab of the active surface closes the right panel without touching bottomTerminal', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'terminal' });
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });

    const stateBefore = useUIStore.getState().contextPanelByDirectory[directory];
    const activeTabId = stateBefore?.activeTabId;
    if (!activeTabId) throw new Error('expected an active tab');
    useUIStore.getState().closeContextPanelTab(directory, activeTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(false);
    expect(state?.tabs).toHaveLength(0);
    expect(state?.bottomTerminal?.isOpen).toBe(true);
  });

  test('closing the last file tab collapses the right panel instead of inserting an empty file placeholder', () => {
    useUIStore.getState().openContextPanelTab(directory, { mode: 'terminal' });
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');
    useUIStore.setState({ contextEditorTreeVisible: false });

    const stateBefore = useUIStore.getState().contextPanelByDirectory[directory];
    const fileTabId = stateBefore?.tabs.find((tab) => tab.mode === 'file')?.id;
    if (!fileTabId) throw new Error('expected a file tab');
    useUIStore.getState().closeContextPanelTab(directory, fileTabId);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.isOpen).toBe(false);
    expect(state?.activeTabId).toBeNull();
    expect(state?.tabs).toHaveLength(0);
    expect(state?.bottomTerminal?.isOpen).toBe(true);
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
    useUIStore.getState().openContextPanelTab(directory, { mode: 'diff' });

    const state0 = useUIStore.getState().contextPanelByDirectory[directory];
    const fileTab = state0?.tabs.find((tab) => tab.mode === 'file');
    if (!fileTab) throw new Error('Expected file tab');
    useUIStore.getState().closeContextPanelTab(directory, fileTab.id);

    const state = useUIStore.getState().contextPanelByDirectory[directory];
    expect(state?.activeTabId).toBe('diff');
    expect(state?.isOpen).toBe(true);
  });
});

describe('useUIStore zone sizes', () => {
  const directory = '/repo';

  test('a resize sets one clamped size for the zone using V8 minimums', () => {
    const store = useUIStore.getState();
    store.openContextPanelTab(directory, { mode: 'diff' });
    store.setContextZoneSize('right', 700.4);
    store.openContextPanelTab(directory, { mode: 'context' });

    expect(useUIStore.getState().contextZoneSizes).toEqual({ right: 700 });
    store.setContextZoneSize('right', 100);
    store.setContextZoneSize('bottom', 50);
    expect(useUIStore.getState().contextZoneSizes).toEqual({ right: 330, bottom: 165 });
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

  test('per-surface sizes saved by older builds migrate to right and bottom only', async () => {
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

    expect(sizes).toEqual({ right: 500, bottom: 250 });
    const panel = useUIStore.getState().contextPanelByDirectory[directory];
    expect(panel).not.toHaveProperty('widthByMode');
    expect(panel).not.toHaveProperty('heightByMode');
    expect(panel).not.toHaveProperty('sizeByZone');
  });

  test('zone sizes load right and bottom while dropping left', async () => {
    const sizes = await rehydrate({ [directory]: {
      isOpen: true,
      expanded: false,
      sizeByZone: { right: 610, bottom: 'tall', left: 5 },
      widthByMode: { git: 500 },
      touchedAt: 1,
      activeTabId: 'git',
      tabs: [{ id: 'git', mode: 'git', dedupeKey: 'git', touchedAt: 1 }],
    } }, {}, 25);

    expect(sizes).toEqual({ right: 610 });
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

  test('a directory-level file panel stays visible across sessions', () => {
    switchTo('A');
    openBtw('A');
    useUIStore.getState().openContextFile(directory, '/repo/a.ts');

    switchTo('B');

    expect(visibleTabs('B').filter((tab) => tab.mode === 'file').map((tab) => tab.targetPath))
      .toEqual(['/repo/a.ts']);
    expect(visibleTabs('B').some((tab) => tab.mode === 'chat')).toBe(false);
  });

  test('the subagents summary page can be closed, reordered, evicted, and reopened without being forced back', () => {
    switchTo('A');
    useUIStore.getState().openContextSurface(directory, 'subagents');
    const summary = panel().tabs.find((tab) => tab.mode === 'subagents' && tab.dedupeKey === 'subagents');
    expect(summary).toBeDefined();

    openPiDetail('A', 'child-1');
    openPiDetail('A', 'child-2');
    const detailIds = panel().tabs
      .filter((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents')
      .map((tab) => tab.id);

    useUIStore.getState().reorderContextPanelTabs(directory, detailIds[0], summary!.id);
    expect(panel().tabs[0]?.id).toBe(detailIds[0]);

    useUIStore.getState().closeContextPanelTab(directory, summary!.id);
    expect(panel().tabs.some((tab) => tab.id === summary!.id)).toBe(false);
    expect(panel().activeTabId).toBe(detailIds[1]);

    // Opening the subagents entry while only details remain reopens the summary tab instead of collapsing the panel.
    useUIStore.getState().openContextSurface(directory, 'subagents');
    expect(panel().isOpen).toBe(true);
    expect(resolveVisibleZoneActiveTab(panel(), placement(), 'right', 'A')?.dedupeKey).toBe('subagents');

    // Closing the summary tab with no other details collapses the right panel, and restore brings it back.
    useUIStore.getState().closeContextPanelTabs(directory, [summary!.id, ...detailIds]);
    expect(panel().tabs).toEqual([]);
    expect(panel().isOpen).toBe(false);

    // Closed stack is LIFO over the close request order [summary, child-1, child-2].
    expect(useUIStore.getState().restoreClosedRightTab(directory)?.id).toBe(detailIds[1]);
    expect(useUIStore.getState().restoreClosedRightTab(directory)?.id).toBe(detailIds[0]);
    const restoredSummary = useUIStore.getState().restoreClosedRightTab(directory);
    expect(restoredSummary?.id).toBe(summary!.id);
    expect(panel().isOpen).toBe(true);

    // An old summary tab can be evicted when subagents tabs exceed the per-mode limit.
    for (let index = 0; index < 14; index += 1) {
      openPiDetail('A', `child-extra-${index}`);
    }
    expect(panel().tabs.some((tab) => tab.id === summary!.id)).toBe(false);
    expect(panel().tabs.length).toBeLessThanOrEqual(12);
  });

  test('closing the last detail returns to the summary tab when it is still open', () => {
    switchTo('A');
    useUIStore.getState().openContextSurface(directory, 'subagents');
    const summaryId = panel().tabs.find((tab) => tab.mode === 'subagents' && tab.dedupeKey === 'subagents')?.id;
    expect(summaryId).toBeDefined();
    openPiDetail('A', 'child-1');
    const detailId = panel().activeTabId!;

    useUIStore.getState().closeContextPanelTab(directory, detailId);

    expect(panel().isOpen).toBe(true);
    expect(panel().activeTabId).toBe(summaryId);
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

  test('switching owner remembers each session right panel state and restores it', () => {
    switchOwner('A');
    useUIStore.getState().openContextFile(worktree, `${worktree}/plan.md`);
    expect(getZoneView(panel()!, 'right')).toMatchObject({ isOpen: true, activeTabId: `file:${worktree}/plan.md` });

    switchOwner('B');
    useUIStore.getState().closeContextZone(worktree, 'right');
    expect(getZoneView(panel()!, 'right').isOpen).toBe(false);

    switchOwner('A');
    expect(getZoneView(panel()!, 'right')).toMatchObject({ isOpen: true, activeTabId: `file:${worktree}/plan.md` });
    const remembered = panel()!.ownerViews[ownerScope('A').ownerKey];
    expect(remembered.right).toEqual({ activeTabId: `file:${worktree}/plan.md`, isOpen: true });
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

  test('closing the last file collapses the right panel cleanly', () => {
    const store = useUIStore.getState();
    store.openContextFile('/repo', '/repo/a.ts');

    store.closeContextFile('/repo', '/repo/a.ts');

    expect(panel().tabs).toHaveLength(0);
    expect(activeTab()).toBeUndefined();
    expect(panel().isOpen).toBe(false);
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

describe('useUIStore fixed dual-zone tools home and restore stack', () => {
  const directory = '/repo';
  const panel = (dir = directory) => useUIStore.getState().contextPanelByDirectory[dir];

  beforeEach(() => {
    useUIStore.setState({
      contextPanelByDirectory: {},
      closedRightTabsByDirectory: {},
      recentFilesByDirectory: {},
      contextSurfaceZones: {},
      expandedContextZone: null,
    });
  });

  test('openToolsHome reuses singleton home tab, remembers previous active tab, and yields on opening content', () => {
    const store = useUIStore.getState();
    store.openContextPanelTab(directory, { mode: 'diff' });
    store.openContextFile(directory, '/repo/a.ts');

    store.openToolsHome(directory);
    store.openToolsHome(directory);
    expect(panel()?.tabs.filter((tab) => tab.mode === 'home')).toHaveLength(1);
    expect(panel()?.activeTabId).toBe('home');
    expect(panel()?.lastActiveRightTabId).toBe('file:/repo/a.ts');

    store.dismissToolsHome(directory);
    expect(panel()?.tabs.some((tab) => tab.mode === 'home')).toBe(false);
    expect(panel()?.activeTabId).toBe('file:/repo/a.ts');

    store.openToolsHome(directory);
    store.openContextPanelTab(directory, { mode: 'context' });
    expect(panel()?.tabs.some((tab) => tab.mode === 'home')).toBe(false);
    expect(panel()?.activeTabId).toBe('context');
  });

  test('protects dirty file drafts from per-mode tab eviction', () => {
    const store = useUIStore.getState();
    const dirtyPath = '/repo/dirty.ts';
    store.openContextFile(directory, dirtyPath);
    keepFileDraft(dirtyPath, { draft: 'unsaved', lineEnding: '\n' });
    try {
      for (let i = 0; i < 15; i += 1) {
        store.openContextFile(directory, `/repo/f-${i}.ts`);
      }
      expect(panel()?.tabs.some((tab) => tab.targetPath === dirtyPath)).toBe(true);
    } finally {
      discardFileDrafts([dirtyPath]);
    }
  });

  test('tracks recent 5 files and restores closed ordinary tabs while skipping open duplicates and excluded modes', () => {
    const store = useUIStore.getState();
    for (let i = 1; i <= 7; i += 1) {
      store.openContextFile(directory, `/repo/r-${i}.ts`);
    }
    expect(useUIStore.getState().recentFilesByDirectory[directory]).toEqual([
      '/repo/r-7.ts',
      '/repo/r-6.ts',
      '/repo/r-5.ts',
      '/repo/r-4.ts',
      '/repo/r-3.ts',
    ]);

    store.openContextPanelTab(directory, { mode: 'chat', dedupeKey: buildBtwTabDedupeKey('s1'), ownerSessionId: 's1' });
    store.openContextPanelTab(directory, { mode: 'diff' });
    store.openToolsHome(directory);
    store.closeContextPanelTab(directory, 'home');
    store.closeContextPanelTab(directory, `chat:${buildBtwTabDedupeKey('s1')}`);
    store.closeContextPanelTab(directory, 'diff');
    store.openContextPanelTab(directory, { mode: 'file', targetPath: '/repo/r-7.ts' });

    const restored = store.restoreClosedRightTab(directory);
    expect(restored?.id).toBe('diff');
    expect(panel()?.activeTabId).toBe('diff');
    expect(useUIStore.getState().closedRightTabsByDirectory[directory]).toEqual([]);
  });

  test('toggleRightToolsPanel opens home when empty and restores active tab when tabs exist', () => {
    const store = useUIStore.getState();
    store.toggleRightToolsPanel(directory);
    expect(panel()?.isOpen).toBe(true);
    expect(panel()?.activeTabId).toBe('home');

    store.toggleRightToolsPanel(directory);
    expect(panel()?.isOpen).toBe(false);

    store.openContextPanelTab(directory, { mode: 'diff' });
    store.toggleRightToolsPanel(directory);
    expect(panel()?.isOpen).toBe(false);
    store.toggleRightToolsPanel(directory);
    expect(panel()?.isOpen).toBe(true);
    expect(panel()?.activeTabId).toBe('diff');
  });

  test('keeps tasks tabs scoped to ownerSessionId', () => {
    const scopeA = contextPanelSessionScope(getRuntimeKey(), 'ses-a');
    const scopeB = contextPanelSessionScope(getRuntimeKey(), 'ses-b');
    useUIStore.getState().openContextPanelTab(directory, {
      mode: 'tasks',
      dedupeKey: 'task:cmd-1',
      ownerSessionId: scopeA.ownerSessionId,
      ownerKey: scopeA.ownerKey,
    });

    expect(contextPanelSessionTabs(panel(), scopeA.ownerSessionId, scopeA.ownerKey).map((t) => t.id)).toEqual(['tasks:task:cmd-1']);
    expect(contextPanelSessionTabs(panel(), scopeB.ownerSessionId, scopeB.ownerKey)).toEqual([]);
  });

  test('v35/v37 migrations run cleanly into v43 dual-zone model', async () => {
    useUIStore.persist.setOptions({ storage: {
      getItem: () => ({
        version: 36,
        state: {
          diffFileListMode: 'flat',
          contextSurfaceZones: { git: 'left', terminal: 'bottom' },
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
        },
      }),
      setItem: () => undefined,
      removeItem: () => undefined,
    } });
    try {
      useUIStore.setState(useUIStore.getInitialState(), true);
      await useUIStore.persist.rehydrate();
      const migrated = useUIStore.getState();
      expect(migrated.diffFileListMode).toBe('tree');
      expect(migrated.contextSurfaceZones).toEqual({});
      expect(migrated.contextPanelByDirectory[directory]).toMatchObject({
        isOpen: true,
        activeTabId: 'diff',
      });
      expect(migrated.contextPanelByDirectory[directory]?.tabs[0]).toMatchObject({
        id: 'diff',
        mode: 'diff',
        diffScope: 'working',
      });
    } finally {
      useUIStore.persist.setOptions(originalPersistOptions);
    }
  });

  test('closing a maximized right panel or its last tab clears expandedContextZone', () => {
    const store = useUIStore.getState();
    store.openContextPanelTab(directory, { mode: 'diff', diffScope: 'working' });
    store.setExpandedContextZone('right');
    expect(useUIStore.getState().expandedContextZone).toBe('right');

    store.closeContextPanelTabs(directory, ['diff']);
    expect(useUIStore.getState().expandedContextZone).toBeNull();

    store.openContextPanelTab(directory, { mode: 'diff', diffScope: 'working' });
    store.setExpandedContextZone('right');
    store.closeContextZone(directory, 'right');
    expect(useUIStore.getState().expandedContextZone).toBeNull();
  });

  test('restoring a closed turn diff tab preserves its turnId', () => {
    const store = useUIStore.getState();
    store.openContextPanelTab(directory, { mode: 'diff', diffScope: 'turn', turnId: 'turn-abc' });
    store.closeContextPanelTabs(directory, ['diff']);
    expect(useUIStore.getState().contextPanelByDirectory[directory]?.tabs).toEqual([]);

    store.restoreClosedRightTab(directory);
    const restored = useUIStore.getState().contextPanelByDirectory[directory]?.tabs.find((tab) => tab.id === 'diff');
    expect(restored?.diffScope).toBe('turn');
    expect(restored?.turnId).toBe('turn-abc');
  });

  test('restoreClosedRightTab restores subagent detail without duplicating or forcing summary tab and isolates sessions', () => {
    const store = useUIStore.getState();
    const scopeA = contextPanelSessionScope(getRuntimeKey(), 'ses-a');
    const scopeB = contextPanelSessionScope(getRuntimeKey(), 'ses-b');
    const detailKey = buildPiSubagentTabDedupeKey('ses-a', 'child-1');
    const detailId = `subagents:${detailKey}`;

    setContextPanelOwnerSessionId('ses-a');
    store.openContextPanelTab(directory, { mode: 'subagents', dedupeKey: detailKey, ownerSessionId: 'ses-a', ownerKey: scopeA.ownerKey });
    expect((useUIStore.getState().contextPanelByDirectory[directory]?.tabs ?? []).some((tab) => tab.id === 'subagents')).toBe(false);
    store.closeContextPanelTab(directory, detailId);

    setContextPanelOwnerSessionId('ses-b');
    expect(store.restoreClosedRightTab(directory)).toBeNull();
    expect(useUIStore.getState().closedRightTabsByDirectory[directory]).toHaveLength(1);

    setContextPanelOwnerSessionId('ses-a');
    const restored = store.restoreClosedRightTab(directory);
    expect(restored?.id).toBe(detailId);
    const ids = (useUIStore.getState().contextPanelByDirectory[directory]?.tabs ?? []).map((tab) => tab.id);
    expect(ids.filter((id) => id === 'subagents')).toHaveLength(0);
    expect(ids.filter((id) => id === detailId)).toHaveLength(1);
    expect(scopeB.ownerKey).not.toBe(scopeA.ownerKey);
  });

  test('switching back after a directory tab was closed does not unexpectedly pop open a btw tab', () => {
    const store = useUIStore.getState();
    const scopeA = contextPanelSessionScope(getRuntimeKey(), 'ses-a');
    const scopeB = contextPanelSessionScope(getRuntimeKey(), 'ses-b');
    setContextPanelOwnerSessionId('ses-a');
    store.switchContextPanelOwner({ from: null, to: { directory, ...scopeA } });
    store.openContextPanelTab(directory, { mode: 'chat', dedupeKey: buildBtwTabDedupeKey('ses-a'), ownerSessionId: 'ses-a', ownerKey: scopeA.ownerKey });
    store.openContextPanelTab(directory, { mode: 'diff', diffScope: 'working' });

    setContextPanelOwnerSessionId('ses-b');
    store.switchContextPanelOwner({ from: { directory, ownerKey: scopeA.ownerKey }, to: { directory, ...scopeB } });
    store.closeContextPanelTab(directory, 'diff');

    setContextPanelOwnerSessionId('ses-a');
    store.switchContextPanelOwner({ from: { directory, ownerKey: scopeB.ownerKey }, to: { directory, ...scopeA } });
    expect(panel()?.isOpen).toBe(false);
  });
});
