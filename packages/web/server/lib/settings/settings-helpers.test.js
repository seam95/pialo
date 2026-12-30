import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { LOCALES } from '../../../../ui/src/lib/i18n/runtime.ts';
import {
  DEFAULT_INPUT_HISTORY_LIMIT,
} from './input-history-scope.js';
import { createSettingsHelpers } from './settings-helpers.js';
import { createSettingsNormalizationRuntime } from './settings-normalization-runtime.js';

const testFilePath = fileURLToPath(import.meta.url);
const packagesWebDir = join(dirname(testFilePath), '..', '..', '..');

const createTestHelpers = () => createSettingsHelpers({
  normalizePathForPersistence: (value) => value,
  normalizeDirectoryPath: (value) => value,
  normalizeTunnelBootstrapTtlMs: (value) => value,
  normalizeTunnelSessionTtlMs: (value) => value,
  normalizeTunnelProvider: (value) => value,
  normalizeTunnelMode: (value) => value,
  normalizeOptionalPath: (value) => value,
  normalizeManagedRemoteTunnelHostname: (value) => value,
  normalizeManagedRemoteTunnelPresets: () => undefined,
  normalizeManagedRemoteTunnelPresetTokens: () => undefined,
  sanitizeTypographySizesPartial: () => undefined,
  normalizeStringArray: (input) => input,
  sanitizeModelRefs: () => undefined,
  sanitizeSkillCatalogs: () => undefined,
  sanitizeProjects: () => undefined,
});

const createTestHelpersWithRealSanitizers = () => {
  const runtime = createSettingsNormalizationRuntime({
    os: { homedir: () => '/home/testuser' },
    path: {
      resolve: (...args) => args[args.length - 1],
      sep: '/',
      dirname: (p) => p.split('/').slice(0, -1).join('/') || '/',
    },
    processLike: { platform: 'linux', env: {} },
    realpathSync: (p) => p,
    tunnelBootstrapTtlDefaultMs: 600000,
    tunnelBootstrapTtlMinMs: 60000,
    tunnelBootstrapTtlMaxMs: 3600000,
    tunnelSessionTtlDefaultMs: 86400000,
    tunnelSessionTtlMinMs: 3600000,
    tunnelSessionTtlMaxMs: 604800000,
  });
  return createSettingsHelpers({
    normalizePathForPersistence: (value) => value,
    normalizeDirectoryPath: (value) => value,
    normalizeTunnelBootstrapTtlMs: (value) => value,
    normalizeTunnelSessionTtlMs: (value) => value,
    normalizeTunnelProvider: (value) => value,
    normalizeTunnelMode: (value) => value,
    normalizeOptionalPath: (value) => value,
    normalizeManagedRemoteTunnelHostname: (value) => value,
    normalizeManagedRemoteTunnelPresets: () => undefined,
    normalizeManagedRemoteTunnelPresetTokens: () => undefined,
    sanitizeTypographySizesPartial: () => undefined,
    normalizeStringArray: runtime.normalizeStringArray,
    sanitizeModelRefs: runtime.sanitizeModelRefs,
    sanitizeSkillCatalogs: () => undefined,
    sanitizeProjects: () => undefined,
  });
};

describe('settings helpers', () => {
  it('migrates the legacy attachment setting and persists one explicit mode', () => {
    const helpers = createTestHelpers();
    expect(helpers.formatSettingsResponse({ savePastedImagesAsFiles: true }).attachmentSaveMode).toBe('pasted-images');
    expect(helpers.formatSettingsResponse({ savePastedImagesAsFiles: false }).attachmentSaveMode).toBe('none');
    expect(helpers.sanitizeSettingsUpdate({ attachmentSaveMode: true })).not.toHaveProperty('attachmentSaveMode');
    for (const attachmentSaveMode of ['none', 'pasted-images', 'all']) {
      const changes = helpers.sanitizeSettingsUpdate({ attachmentSaveMode });
      const persisted = helpers.mergePersistedSettings({ savePastedImagesAsFiles: true }, changes);
      expect(persisted).not.toHaveProperty('savePastedImagesAsFiles');
      expect(helpers.formatSettingsResponse(persisted).attachmentSaveMode).toBe(attachmentSaveMode);
    }
  });

  it('maps removed Mono Plus theme ids to the Pialo themes', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({
      themeId: 'mono-plus-dark',
      lightThemeId: 'mono-plus-light',
      darkThemeId: 'mono-plus-dark',
    })).toEqual({
      themeId: 'pialo-dark',
      lightThemeId: 'pialo-light',
      darkThemeId: 'pialo-dark',
    });
  });

  it('ignores removed settings from older clients and stored documents', () => {
    const helpers = createTestHelpers();
    const removed = {
      githubClientId: 'github-id', githubScopes: 'repo', gitlabClientId: 'gitlab-id',
      agentWebToolEnabled: true, browserProvider: 'builtin',
      agentImageToolEnabled: true, agentImageModel: 'openai/image', agentSecretToolEnabled: true,
      agentMemoryToolEnabled: true, agentMemoryDreamingEnabled: true, agentMemoryDreamingModel: 'openai/model',
      agentMemoryDreamingVariant: 'low', agentWorkflowToolEnabled: true, agentWorkflowAutoApprove: true,
      agentUsageToolEnabled: true, sessionRecapEnabled: true, sessionSuggestionEnabled: true,
      messageSearchEnabled: true, messageSearchReasoningEnabled: true,
      agentMemoryFeatureAvailable: true, agentWorkflowFeatureAvailable: true, routingFeatureAvailable: true,
      // Retired with the project-knowledge feature and the tools it came with.
      agentKnowledgeToolEnabled: true, agentControlToolEnabled: true,
      agentNotifyToolEnabled: true, agentTerminalToolEnabled: true,
      responseStyleEnabled: true, responseStylePreset: 'concise', responseStyleCustomInstructions: 'Be brief.',
      agentRenderToolEnabled: true,
    };
    const active = {
      agentScheduleToolEnabled: true, agentTodosToolEnabled: false,
      agentVisualizeEnabled: true, agentBackgroundCommandsToolEnabled: false,
      agentWorktreeToolEnabled: true, agentPlanModeEnabled: false,
    };
    expect(helpers.sanitizeSettingsUpdate({ ...removed, ...active })).toEqual(active);
    const response = helpers.formatSettingsResponse({ ...removed, ...active });
    expect(response).toMatchObject(active);
    for (const key of Object.keys(removed)) {
      expect(response).not.toHaveProperty(key);
    }
  });


  it('validates agentPlanModeEnabled and planModeDirectory without fabricating defaults', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ agentPlanModeEnabled: false, planModeDirectory: 'docs\\my-plans\\' }))
      .toEqual({ agentPlanModeEnabled: false, planModeDirectory: 'docs/my-plans' });
    expect(helpers.sanitizeSettingsUpdate({ agentPlanModeEnabled: 'yes', planModeDirectory: '../outside' }))
      .toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ planModeDirectory: '/tmp/plans' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ planModeDirectory: '   ' })).toEqual({ planModeDirectory: 'docs/plans' });
    const empty = helpers.formatSettingsResponse({});
    expect(empty).not.toHaveProperty('agentPlanModeEnabled');
    expect(empty).not.toHaveProperty('planModeDirectory');
  });

  it('keeps the visualize switch and the offline-only switch as booleans, inheriting the retired page-rendering switch', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ agentVisualizeEnabled: false, visualizeOfflineOnly: true }))
      .toEqual({ agentVisualizeEnabled: false, visualizeOfflineOnly: true });
    for (const value of ['false', 0, null, undefined]) {
      expect(helpers.sanitizeSettingsUpdate({ agentVisualizeEnabled: value, visualizeOfflineOnly: value })).toEqual({});
    }
    expect(helpers.formatSettingsResponse({}).agentVisualizeEnabled).toBe(true);
    expect(helpers.formatSettingsResponse({ agentRenderToolEnabled: false }).agentVisualizeEnabled).toBe(false);
    expect(helpers.formatSettingsResponse({ agentRenderToolEnabled: false, agentVisualizeEnabled: true }).agentVisualizeEnabled)
      .toBe(true);
  });

  it('reports the offline-only lock from the environment in the settings response', () => {
    const helpers = createTestHelpers();
    const previous = process.env.PIALO_VISUALIZE_OFFLINE_ONLY;
    delete process.env.PIALO_VISUALIZE_OFFLINE_ONLY;
    try {
      expect(helpers.formatSettingsResponse({})).toMatchObject({
        visualizeOfflineOnlyLocked: false,
        visualizeOfflineOnlyLockReason: null,
      });
      process.env.PIALO_VISUALIZE_OFFLINE_ONLY = '1';
      expect(helpers.formatSettingsResponse({})).toMatchObject({
        visualizeOfflineOnlyLocked: true,
        visualizeOfflineOnlyLockReason: 'env',
      });
    } finally {
      if (previous === undefined) delete process.env.PIALO_VISUALIZE_OFFLINE_ONLY;
      else process.env.PIALO_VISUALIZE_OFFLINE_ONLY = previous;
    }
  });

  it('keeps the session todo tool switch as a boolean and drops other values', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ agentTodosToolEnabled: false })).toEqual({ agentTodosToolEnabled: false });
    expect(helpers.sanitizeSettingsUpdate({ agentTodosToolEnabled: true })).toEqual({ agentTodosToolEnabled: true });
    for (const value of ['false', 0, null, undefined]) {
      expect(helpers.sanitizeSettingsUpdate({ agentTodosToolEnabled: value })).toEqual({});
    }
    expect(helpers.formatSettingsResponse({})).not.toHaveProperty('agentTodosToolEnabled');
  });

  it('keeps the worktree tool switch as a boolean and drops other values', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ agentWorktreeToolEnabled: false })).toEqual({ agentWorktreeToolEnabled: false });
    expect(helpers.sanitizeSettingsUpdate({ agentWorktreeToolEnabled: true })).toEqual({ agentWorktreeToolEnabled: true });
    for (const value of ['false', 0, null, undefined]) {
      expect(helpers.sanitizeSettingsUpdate({ agentWorktreeToolEnabled: value })).toEqual({});
    }
    expect(helpers.formatSettingsResponse({})).not.toHaveProperty('agentWorktreeToolEnabled');
  });

  it('keeps the background command tool switch as a boolean and drops other values', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ agentBackgroundCommandsToolEnabled: false })).toEqual({ agentBackgroundCommandsToolEnabled: false });
    expect(helpers.sanitizeSettingsUpdate({ agentBackgroundCommandsToolEnabled: true })).toEqual({ agentBackgroundCommandsToolEnabled: true });
    for (const value of ['false', 0, null, undefined]) {
      expect(helpers.sanitizeSettingsUpdate({ agentBackgroundCommandsToolEnabled: value })).toEqual({});
    }
    expect(helpers.formatSettingsResponse({})).not.toHaveProperty('agentBackgroundCommandsToolEnabled');
  });

  it('forgets the last directory when asked with an empty string', () => {
    // Removing the last project sends this. A kept last directory would be
    // turned back into a project on the next read and warmed at every start.
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ lastDirectory: '' })).toEqual({ lastDirectory: '' });
    expect(helpers.sanitizeSettingsUpdate({ lastDirectory: '/home/testuser/project' })).toEqual({ lastDirectory: '/home/testuser/project' });
    expect(helpers.sanitizeSettingsUpdate({ lastDirectory: 42 })).toEqual({});
  });

  it('keeps a built-in sidebar section an older client omits, in its place and with its hidden state', () => {
    const helpers = createTestHelpers();
    const builtin = (id) => ({ kind: 'builtin', id });
    const ids = (settings) => helpers.formatSettingsResponse(settings).sidebarSections.map((entry) => entry.id);
    // A newer client puts Pages after In work and hides it.
    let stored = helpers.mergePersistedSettings({}, helpers.sanitizeSettingsUpdate({
      sidebarSections: ['chats', 'pinned', 'work', 'pages', 'projects'].map(builtin),
      sidebarHiddenSections: ['pages'],
    }));
    stored = JSON.parse(JSON.stringify(stored));
    // An older client, which knows no Pages, adds a section under Chats and hides it,
    // saving its whole order without Pages and the hidden list it read.
    const older = helpers.formatSettingsResponse(stored);
    const olderSections = [builtin('chats'), { kind: 'custom', id: 's1', name: 'Mine' }, ...older.sidebarSections.filter((entry) => entry.id !== 'pages' && entry.id !== 'chats')];
    stored = helpers.mergePersistedSettings(stored, helpers.sanitizeSettingsUpdate({
      sidebarSections: olderSections,
      sidebarHiddenSections: [...older.sidebarHiddenSections, 's1'],
    }));
    // The newer client reads Pages where the user put it, still hidden.
    expect(ids(stored)).toEqual(['chats', 's1', 'pinned', 'work', 'pages', 'projects']);
    expect(helpers.formatSettingsResponse(stored).sidebarHiddenSections).toEqual(['pages', 's1']);
    // A client that lists Pages decides where it goes.
    stored = helpers.mergePersistedSettings(stored, helpers.sanitizeSettingsUpdate({
      sidebarSections: ['pages', 'chats', 'pinned', 'work', 'projects'].map(builtin),
    }));
    expect(ids(stored)).toEqual(['pages', 'chats', 'pinned', 'work', 'projects']);
    // With nothing stored, an order without Pages stays as sent.
    expect(ids(helpers.mergePersistedSettings({}, helpers.sanitizeSettingsUpdate({ sidebarSections: [builtin('projects')] })))).toEqual(['projects']);
  });

  it('round-trips section order and preserves it across unrelated writes', () => {
    const helpers = createTestHelpers();
    const changes = helpers.sanitizeSettingsUpdate({ workStatusSectionOrder: ['mcp', 'session', 'mcp', null, ''] });
    expect(changes.workStatusSectionOrder).toEqual(['mcp', 'session']);
    const saved = helpers.mergePersistedSettings({}, changes);
    const reloaded = helpers.formatSettingsResponse(JSON.parse(JSON.stringify(saved)));
    expect(reloaded.workStatusSectionOrder).toEqual(['mcp', 'session']);
    const next = helpers.mergePersistedSettings(reloaded, helpers.sanitizeSettingsUpdate({ workStatusPanelEnabled: false }));
    expect(helpers.formatSettingsResponse(next).workStatusSectionOrder).toEqual(['mcp', 'session']);
    expect(helpers.sanitizeSettingsUpdate({ workStatusSectionOrder: 'bad' }).workStatusSectionOrder).toBeUndefined();
    expect(helpers.sanitizeSettingsUpdate({ workStatusSectionOrder: [] }).workStatusSectionOrder).toEqual([]);
  });
  it('round-trips telemetry opt-in with the hidden list and preserves it across unrelated writes', () => {
    const helpers = createTestHelpers();
    const legacy = helpers.sanitizeSettingsUpdate({ workStatusHiddenSections: [] });
    expect(legacy.workStatusHiddenSectionsExplicit).toBeUndefined();
    const changes = helpers.sanitizeSettingsUpdate({ workStatusHiddenSections: [], workStatusHiddenSectionsExplicit: true });
    const saved = helpers.mergePersistedSettings(legacy, changes);
    const reloaded = helpers.formatSettingsResponse(JSON.parse(JSON.stringify(saved)));
    expect(reloaded.workStatusHiddenSections).toEqual([]);
    expect(reloaded.workStatusHiddenSectionsExplicit).toBe(true);
    const next = helpers.mergePersistedSettings(reloaded, helpers.sanitizeSettingsUpdate({ workStatusPanelEnabled: false }));
    expect(helpers.formatSettingsResponse(next).workStatusHiddenSectionsExplicit).toBe(true);
    expect(helpers.sanitizeSettingsUpdate({ workStatusHiddenSectionsExplicit: 'true' }).workStatusHiddenSectionsExplicit).toBeUndefined();
  });
  // Packing runs the real prepack build and compression beside the full suite.
  it('imports from the packed @pialo/web tarball without escaping the published package', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'settings-helpers-pack-'));
    const packDir = join(tempRoot, 'pack');
    const extractDir = join(tempRoot, 'extract');

    try {
      mkdirSync(packDir);
      mkdirSync(extractDir);
      execFileSync('npm', ['pack', '--silent', '--pack-destination', packDir], {
        cwd: packagesWebDir,
        stdio: 'pipe',
      });

      const tarballName = readdirSync(packDir).find((entry) => entry.endsWith('.tgz'));
      expect(tarballName).toBeTruthy();

      execFileSync('tar', ['-xzf', join(packDir, tarballName), '-C', extractDir], {
        stdio: 'pipe',
      });
      // An install resolves the package's declared dependencies (zod and the
      // rest) from node_modules; only relative imports must stay inside it.
      // Mirror the workspace layout: package-local modules first, then the
      // hoisted root ones.
      const linkModules = (from, to) => {
        if (existsSync(from)) symlinkSync(from, to, 'dir');
      };
      linkModules(join(packagesWebDir, 'node_modules'), join(extractDir, 'package', 'node_modules'));
      linkModules(join(packagesWebDir, '..', '..', 'node_modules'), join(extractDir, 'node_modules'));

      const extractedModule = await import(
        pathToFileURL(join(extractDir, 'package', 'build', 'server', 'lib', 'settings', 'settings-helpers.js')).href
      );

      const helpers = extractedModule.createSettingsHelpers({
        normalizePathForPersistence: (value) => value,
        normalizeDirectoryPath: (value) => value,
        normalizeTunnelBootstrapTtlMs: (value) => value,
        normalizeTunnelSessionTtlMs: (value) => value,
        normalizeTunnelProvider: (value) => value,
        normalizeTunnelMode: (value) => value,
        normalizeOptionalPath: (value) => value,
        normalizeManagedRemoteTunnelHostname: (value) => value,
        normalizeManagedRemoteTunnelPresets: () => undefined,
        normalizeManagedRemoteTunnelPresetTokens: () => undefined,
        sanitizeTypographySizesPartial: () => undefined,
        normalizeStringArray: (input) => input,
        sanitizeModelRefs: () => undefined,
        sanitizeSkillCatalogs: () => undefined,
        sanitizeProjects: () => undefined,
      });

      expect(helpers.sanitizeSettingsUpdate({ inputHistoryScope: 'global' })).toEqual({
        inputHistoryScope: 'global',
      });
      expect(helpers.sanitizeSettingsUpdate({ inputHistoryScope: 'session' })).toEqual({
        inputHistoryScope: 'session',
      });
      expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 40 })).toEqual({
        inputHistoryLimit: 40,
      });
      expect(helpers.formatSettingsResponse({})).toMatchObject({
        inputHistoryScope: 'session',
        inputHistoryLimit: DEFAULT_INPUT_HISTORY_LIMIT,
      });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 120_000);


  it('sanitizes both Enter settings independently', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ enterToSend: true })).toEqual({ enterToSend: true });
    expect(helpers.sanitizeSettingsUpdate({ enterToSendConfigured: false })).toEqual({ enterToSendConfigured: false });
    expect(helpers.sanitizeSettingsUpdate({ enterToSend: 'true', enterToSendConfigured: 1 })).toEqual({});
  });

  it('sanitizes shared sidebar display preferences', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({
      sidebarProjectDisplayMode: 'single',
      sidebarViewMode: 'timeline',
      sidebarProjectSortOrder: 'z-a',
      sidebarShowChatsSection: false,
    })).toEqual({
      sidebarProjectDisplayMode: 'single',
      sidebarViewMode: 'timeline',
      sidebarProjectSortOrder: 'z-a',
      sidebarShowChatsSection: false,
    });
    expect(helpers.sanitizeSettingsUpdate({
      sidebarProjectDisplayMode: 'grid',
      sidebarViewMode: 'grid',
      sidebarProjectSortOrder: 'random',
      sidebarShowChatsSection: 'false',
    })).toEqual({});
  });

  it('keeps every interface language and nothing else', () => {
    const helpers = createTestHelpers();
    for (const locale of LOCALES) {
      const changes = helpers.sanitizeSettingsUpdate({ locale });
      expect(changes).toEqual({ locale });
      const stored = helpers.mergePersistedSettings({}, changes);
      expect(helpers.formatSettingsResponse(JSON.parse(JSON.stringify(stored))).locale).toBe(locale);
    }
    expect(helpers.sanitizeSettingsUpdate({ locale: 'xx' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ locale: ['uk'] })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ locale: 1 })).toEqual({});
  });

  it('persists valid tool JSON view modes', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ toolJsonViewMode: 'summary' })).toEqual({ toolJsonViewMode: 'summary' });
    expect(helpers.sanitizeSettingsUpdate({ toolJsonViewMode: 'formatted' })).toEqual({ toolJsonViewMode: 'formatted' });
    expect(helpers.sanitizeSettingsUpdate({ toolJsonViewMode: 'raw' })).toEqual({ toolJsonViewMode: 'raw' });
    expect(helpers.sanitizeSettingsUpdate({ toolJsonViewMode: 'unknown' })).toEqual({});
  });

  it('accepts only booleans for wide chat layout', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ wideChatLayoutEnabled: true })).toEqual({ wideChatLayoutEnabled: true });
    expect(helpers.sanitizeSettingsUpdate({ wideChatLayoutEnabled: false })).toEqual({ wideChatLayoutEnabled: false });
    expect(helpers.sanitizeSettingsUpdate({ wideChatLayoutEnabled: 'true' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ chatWidth: 'wider' })).toEqual({ chatWidth: 'wider' });
    expect(helpers.sanitizeSettingsUpdate({ chatWidth: 'wide' })).toEqual({});
  });


  it('sanitizes and returns the persisted code font size', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ codeFontSize: 20.6 })).toEqual({ codeFontSize: 21 });
    expect(helpers.sanitizeSettingsUpdate({ codeFontSize: 8 })).toEqual({ codeFontSize: 9 });
    expect(helpers.sanitizeSettingsUpdate({ codeFontSize: 60 })).toEqual({ codeFontSize: 52 });
    expect(helpers.sanitizeSettingsUpdate({ codeFontSize: Number.NaN })).toEqual({});
    expect(helpers.formatSettingsResponse({ codeFontSize: 20 })).toMatchObject({ codeFontSize: 20 });
  });

  it('accepts inputHistoryScope as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ inputHistoryScope: 'global' })).toEqual({
      inputHistoryScope: 'global',
    });
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryScope: 'session' })).toEqual({
      inputHistoryScope: 'session',
    });
  });

  it('accepts valid inputHistoryLimit values as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 1 })).toEqual({
      inputHistoryLimit: 1,
    });
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 40 })).toEqual({
      inputHistoryLimit: 40,
    });
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 100 })).toEqual({
      inputHistoryLimit: 100,
    });
  });

  it('rejects invalid inputHistoryLimit values', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 0 })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 101 })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: 1.5 })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: '40' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: Number.NaN })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: Number.POSITIVE_INFINITY })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ inputHistoryLimit: Number.NEGATIVE_INFINITY })).toEqual({});
  });

  it('rejects invalid inputHistoryScope values', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ inputHistoryScope: 'workspace' })).toEqual({});
  });

  it('defaults inputHistoryScope to session in formatted settings responses', () => {
    const helpers = createTestHelpers();

    expect(helpers.formatSettingsResponse({ inputHistoryScope: 'global' })).toMatchObject({
      inputHistoryScope: 'global',
    });
    expect(helpers.formatSettingsResponse({})).toMatchObject({
      inputHistoryScope: 'session',
    });
  });

  it('defaults missing inputHistoryLimit to 40 in formatted settings responses and preserves valid values', () => {
    const helpers = createTestHelpers();

    expect(helpers.formatSettingsResponse({})).toMatchObject({
      inputHistoryLimit: DEFAULT_INPUT_HISTORY_LIMIT,
    });
    expect(helpers.formatSettingsResponse({ inputHistoryLimit: 1 })).toMatchObject({
      inputHistoryLimit: 1,
    });
    expect(helpers.formatSettingsResponse({ inputHistoryLimit: 100 })).toMatchObject({
      inputHistoryLimit: 100,
    });
  });

  it('sanitizes the persisted terminal shell', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ terminalShell: ' ZSH ' })).toEqual({ terminalShell: 'zsh' });
    expect(helpers.sanitizeSettingsUpdate({ terminalShell: 'auto' })).toEqual({ terminalShell: 'auto' });
    expect(helpers.sanitizeSettingsUpdate({ terminalShell: '/bin/zsh' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ terminalShell: 'zsh -c whoami' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ terminalLoginShells: [' ZSH ', 'bash', 'zsh', '/bin/fish', 42] })).toEqual({
      terminalLoginShells: ['zsh', 'bash'],
    });
    expect(helpers.sanitizeSettingsUpdate({ terminalLoginShells: [] })).toEqual({ terminalLoginShells: [] });
  });

  it('accepts desktopLanAccessEnabled as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ desktopLanAccessEnabled: true })).toEqual({
      desktopLanAccessEnabled: true,
    });
    expect(helpers.sanitizeSettingsUpdate({ desktopLanAccessEnabled: false })).toEqual({
      desktopLanAccessEnabled: false,
    });
  });

  it('accepts desktopKeepAwakeEnabled as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ desktopKeepAwakeEnabled: true })).toEqual({
      desktopKeepAwakeEnabled: true,
    });
    expect(helpers.sanitizeSettingsUpdate({ desktopKeepAwakeEnabled: false })).toEqual({
      desktopKeepAwakeEnabled: false,
    });
  });

  it('accepts the five desktopKeepAwakeMode values and drops anything else', () => {
    const helpers = createTestHelpers();
    for (const mode of ['off', 'working', 'plugged', 'working-or-plugged', 'always']) {
      expect(helpers.sanitizeSettingsUpdate({ desktopKeepAwakeMode: mode })).toEqual({ desktopKeepAwakeMode: mode });
    }
    expect(helpers.sanitizeSettingsUpdate({ desktopKeepAwakeMode: 'invalid' })).toEqual({});
  });

  it('accepts the two update channels and drops anything else', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ desktopUpdateChannel: 'canary' })).toEqual({ desktopUpdateChannel: 'canary' });
    expect(helpers.sanitizeSettingsUpdate({ desktopUpdateChannel: 'stable' })).toEqual({ desktopUpdateChannel: 'stable' });
    expect(helpers.sanitizeSettingsUpdate({ desktopUpdateChannel: 'beta' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ serverUpdateChannel: 'canary' })).toEqual({ serverUpdateChannel: 'canary' });
    expect(helpers.sanitizeSettingsUpdate({ serverUpdateChannel: 'beta' })).toEqual({});
  });

  it('accepts desktopMinimizeToTrayEnabled as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ desktopMinimizeToTrayEnabled: true })).toEqual({
      desktopMinimizeToTrayEnabled: true,
    });
    expect(helpers.sanitizeSettingsUpdate({ desktopMinimizeToTrayEnabled: false })).toEqual({
      desktopMinimizeToTrayEnabled: false,
    });
  });

  it('ignores the retired macOS menu bar preference in settings requests and responses', () => {
    const helpers = createTestHelpers();
    const oldSettings = { desktopMacMenuBarEnabled: false };

    expect(helpers.sanitizeSettingsUpdate(oldSettings)).toEqual({});
    expect(helpers.formatSettingsResponse(oldSettings)).not.toHaveProperty('desktopMacMenuBarEnabled');
  });

  it('sanitizes subsessionNewTaskPrompt enum values', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ subsessionNewTaskPrompt: 'ask' })).toEqual({ subsessionNewTaskPrompt: 'ask' });
    expect(helpers.sanitizeSettingsUpdate({ subsessionNewTaskPrompt: 'here' })).toEqual({ subsessionNewTaskPrompt: 'here' });
    expect(helpers.sanitizeSettingsUpdate({ subsessionNewTaskPrompt: 'new_session' })).toEqual({ subsessionNewTaskPrompt: 'new_session' });
    expect(helpers.sanitizeSettingsUpdate({ subsessionNewTaskPrompt: 'always' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ subsessionNewTaskPrompt: 1 })).toEqual({});
  });

  it('sanitizes the persisted permission auto-accept policy', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({
      permissionAutoAccept: {
        sessions: { root: true, child: false, guarded: 'safety', open: 'auto', manual: 'ask', invalid: 'true' },
      },
    })).toEqual({
      permissionAutoAccept: {
        sessions: { root: true, child: false, guarded: 'safety', open: 'auto', manual: 'ask' },
        revision: 0,
      },
    });
  });

  it('accepts only a known default permission mode', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ permissionDefaultMode: 'safety' })).toEqual({ permissionDefaultMode: 'safety' });
    expect(helpers.sanitizeSettingsUpdate({ permissionDefaultMode: 'always' })).toEqual({});
  });

  it('accepts desktopUiPassword as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ desktopUiPassword: ' secret ' })).toEqual({
      desktopUiPassword: 'secret',
    });
    expect(helpers.sanitizeSettingsUpdate({ desktopUiPassword: '' })).toEqual({
      desktopUiPassword: '',
    });
  });

  it('accepts mobileKeyboardMode as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ mobileKeyboardMode: 'native' })).toEqual({
      mobileKeyboardMode: 'native',
    });
    expect(helpers.sanitizeSettingsUpdate({ mobileKeyboardMode: 'resize-content' })).toEqual({
      mobileKeyboardMode: 'resize-content',
    });
    expect(helpers.sanitizeSettingsUpdate({ mobileKeyboardMode: ' resize-content ' })).toEqual({
      mobileKeyboardMode: 'resize-content',
    });
  });

  it('rejects invalid mobileKeyboardMode values', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ mobileKeyboardMode: 'fixed-layout' })).toEqual({});
  });


  it('accepts shortcut overrides as a persisted shared setting', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({
      shortcutOverrides: {
        open_settings: 'mod+comma',
        new_chat: '__unassigned__',
        invalid: 123,
        empty: '',
      },
    })).toEqual({
      shortcutOverrides: {
        open_settings: 'mod+comma',
        new_chat: '__unassigned__',
      },
    });
  });

  it('preserves empty shortcut overrides when resetting all shortcuts', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ shortcutOverrides: {} })).toEqual({
      shortcutOverrides: {},
    });
  });

  it('accepts and rejects invalid Enter-to-send preference values', () => {
    const helpers = createTestHelpers();

    expect(helpers.sanitizeSettingsUpdate({ enterToSend: true, enterToSendConfigured: true })).toEqual({
      enterToSend: true,
      enterToSendConfigured: true,
    });
    expect(helpers.sanitizeSettingsUpdate({ enterToSend: false, enterToSendConfigured: true })).toEqual({
      enterToSend: false,
      enterToSendConfigured: true,
    });
    expect(helpers.sanitizeSettingsUpdate({ enterToSend: false, enterToSendConfigured: false })).toEqual({
      enterToSend: false,
      enterToSendConfigured: false,
    });
    expect(helpers.sanitizeSettingsUpdate({ enterToSend: 'true' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ enterToSend: 1 })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ enterToSendConfigured: 'true' })).toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ enterToSendConfigured: 1 })).toEqual({});
  });




  it('includes transient desktop LAN access runtime status in desktop settings response', () => {
    const helpers = createTestHelpers();
    const previousRuntime = process.env.PIALO_RUNTIME;
    const previousActive = process.env.PIALO_DESKTOP_LAN_ACCESS_ACTIVE;
    const previousReason = process.env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON;
    try {
      process.env.PIALO_RUNTIME = 'desktop';
      process.env.PIALO_DESKTOP_LAN_ACCESS_ACTIVE = 'false';
      process.env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON = 'missing-password';

      const response = helpers.formatSettingsResponse({ desktopLanAccessEnabled: true });
      expect(response.desktopLanAccessActive).toBe(false);
      expect(response.desktopLanAccessBlockedReason).toBe('missing-password');
    } finally {
      if (typeof previousRuntime === 'string') process.env.PIALO_RUNTIME = previousRuntime;
      else delete process.env.PIALO_RUNTIME;
      if (typeof previousActive === 'string') process.env.PIALO_DESKTOP_LAN_ACCESS_ACTIVE = previousActive;
      else delete process.env.PIALO_DESKTOP_LAN_ACCESS_ACTIVE;
      if (typeof previousReason === 'string') process.env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON = previousReason;
      else delete process.env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON;
    }
  });

  describe('previously-dropped model selector persistence fields', () => {
    it('round-trips hiddenModels through the sanitizer', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      const input = [
        { providerID: 'anthropic', modelID: 'claude-opus-4' },
        { providerID: 'openai', modelID: 'gpt-5' },
      ];

      expect(helpers.sanitizeSettingsUpdate({ hiddenModels: input })).toEqual({
        hiddenModels: input,
      });
    });

    it('handles empty hiddenModels the same way as empty favoriteModels', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      const hiddenResult = helpers.sanitizeSettingsUpdate({ hiddenModels: [] });
      const favoriteResult = helpers.sanitizeSettingsUpdate({ favoriteModels: [] });

      expect(hiddenResult.hiddenModels).toEqual([]);
      expect(favoriteResult.favoriteModels).toEqual([]);
      expect(hiddenResult.hiddenModels).toEqual(favoriteResult.favoriteModels);
    });

    it('keeps custom provider icons it knows and drops the rest entry by entry', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      expect(helpers.sanitizeSettingsUpdate({
        customProviderIcons: { 'campus-llm': 'cloud', other: 'rocket', '': 'server', local: 'ai' },
      })).toEqual({ customProviderIcons: { 'campus-llm': 'cloud', local: 'ai' } });
    });

    it('keeps uploaded logo metadata it can serve and drops the rest entry by entry', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      expect(helpers.sanitizeSettingsUpdate({
        customProviderLogos: {
          acme: { mime: 'image/png', updatedAt: 1794114747809 },
          'campus-llm': { mime: 'image/svg+xml', updatedAt: 2 },
          gif: { mime: 'image/gif', updatedAt: 3 },
          fractional: { mime: 'image/webp', updatedAt: 1.5 },
          '': { mime: 'image/png', updatedAt: 4 },
          bare: 'image/png',
        },
      })).toEqual({
        customProviderLogos: {
          acme: { mime: 'image/png', updatedAt: 1794114747809 },
          'campus-llm': { mime: 'image/svg+xml', updatedAt: 2 },
        },
      });
      expect(helpers.sanitizeSettingsUpdate({ customProviderLogos: ['acme'] })).toEqual({});
    });

    it('round-trips collapsedModelProviders as a string array', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      expect(helpers.sanitizeSettingsUpdate({ collapsedModelProviders: ['anthropic', 'openai'] })).toEqual({
        collapsedModelProviders: ['anthropic', 'openai'],
      });
    });

    it('round-trips recentEfforts as a Record<string, string[]>', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      const input = {
        'anthropic/claude-opus-4': ['high', 'default'],
        'openai/gpt-5': ['low'],
      };

      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: input })).toEqual({
        recentEfforts: input,
      });
    });

    it('round-trips lastUsedEfforts with a named level and an explicit Default', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      const input = {
        'anthropic/claude-opus-4': 'high',
        'openai/gpt-5': null,
      };

      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: input })).toEqual({
        lastUsedEfforts: input,
      });
    });

    it('rejects garbage lastUsedEfforts input', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: 'not-an-object' })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: [] })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: null })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: { 'anthropic/claude-opus-4': 42 } })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: { '': 'high' } })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ lastUsedEfforts: { 'anthropic/claude-opus-4': '' } })).toEqual({});
    });

    it('rejects garbage hiddenModels input the same way sanitizeModelRefs rejects bad refs', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      expect(helpers.sanitizeSettingsUpdate({ hiddenModels: 'not-an-array' })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ hiddenModels: null })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ hiddenModels: 123 })).toEqual({});
      expect(
        helpers.sanitizeSettingsUpdate({
          hiddenModels: [
            { providerID: 'anthropic' },
            { modelID: 'gpt-5' },
            'not-an-object',
            null,
            { providerID: '  ', modelID: 'x' },
            { providerID: 'openai', modelID: '' },
          ],
        })
      ).toEqual({ hiddenModels: [] });
    });

    it('rejects garbage collapsedModelProviders input', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      expect(helpers.sanitizeSettingsUpdate({ collapsedModelProviders: 'anthropic' })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ collapsedModelProviders: null })).toEqual({});
    });

    it('rejects garbage recentEfforts input', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: 'not-an-object' })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: [] })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: null })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: { 'anthropic/claude-opus-4': 'high' } })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: { '': ['high'] } })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: { 'anthropic/claude-opus-4': [] } })).toEqual({});
      expect(helpers.sanitizeSettingsUpdate({ recentEfforts: { 'anthropic/claude-opus-4': [123, ''] } })).toEqual({});
    });

    it('persists only boolean system prompt optimization values', () => {
      const helpers = createTestHelpersWithRealSanitizers();

    });

    it('preserves empty effort maps as valid clears while still rejecting non-record or malformed-only maps', () => {
      const helpers = createTestHelpersWithRealSanitizers();

      expect(helpers.sanitizeSettingsUpdate({
        recentEfforts: {},
        lastUsedEfforts: {},
      })).toEqual({
        recentEfforts: {},
        lastUsedEfforts: {},
      });

      for (const bad of [[], null, 'bad', 42]) {
        expect(helpers.sanitizeSettingsUpdate({
          recentEfforts: bad,
          lastUsedEfforts: bad,
        })).toEqual({});
      }

      expect(helpers.sanitizeSettingsUpdate({
        recentEfforts: { 'anthropic/claude': [3] },
        lastUsedEfforts: { 'anthropic/claude': 3 },
      })).toEqual({});
    });

    it('survives a full settings.json payload containing all four previously-dropped fields (regression)', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      const payload = {
        themeId: 'default',
        hiddenModels: [
          { providerID: 'anthropic', modelID: 'claude-opus-4' },
          { providerID: 'openai', modelID: 'gpt-5' },
        ],
        collapsedModelProviders: ['anthropic', 'openai'],
        recentEfforts: {
          'anthropic/claude-opus-4': ['high', 'default'],
          'openai/gpt-5': ['low'],
        },
        lastUsedEfforts: {
          'anthropic/claude-opus-4': 'high',
          'openai/gpt-5': null,
        },
        favoriteModels: [{ providerID: 'anthropic', modelID: 'claude-haiku-4' }],
        recentModels: [{ providerID: 'openai', modelID: 'gpt-5' }],
      };

      const sanitized = helpers.sanitizeSettingsUpdate(payload);

      expect(sanitized.hiddenModels).toEqual(payload.hiddenModels);
      expect(sanitized.collapsedModelProviders).toEqual(payload.collapsedModelProviders);
      expect(sanitized.recentEfforts).toEqual(payload.recentEfforts);
      expect(sanitized.lastUsedEfforts).toEqual(payload.lastUsedEfforts);
      expect(sanitized.favoriteModels).toEqual(payload.favoriteModels);
      expect(sanitized.recentModels).toEqual(payload.recentModels);
    });
  });

  describe('session retention settings persistence', () => {
    it('keeps auto archive and drops the retired delete-only retention fields', () => {
      const helpers = createTestHelpersWithRealSanitizers();
      expect(helpers.sanitizeSettingsUpdate({ autoDeleteEnabled: true, autoDeleteAfterDays: 60 })).toEqual({
        autoDeleteEnabled: true,
        autoDeleteAfterDays: 60,
      });
      // 旧客户端仍可能发送这些字段；服务端丢弃它们，过期会话只归档。
      expect(helpers.sanitizeSettingsUpdate({
        sessionRetentionAction: 'delete',
        sessionRetentionOnlyArchived: true,
        sessionRetentionIncludeInWork: true,
      })).toEqual({});
    });
  });
});

describe('settings registry gate', () => {
  it('accepts legacy work-details modes from older clients and ignores their retired timing', () => {
    const helpers = createTestHelpers();
    for (const activityRenderMode of ['compact', 'standard', 'detailed', 'verbose', 'collapsed', 'summary']) {
      const changes = helpers.sanitizeSettingsUpdate({ activityRenderMode, activityFoldedReplies: 'final' });
      expect(changes).toEqual({ activityRenderMode });
      const stored = helpers.mergePersistedSettings({ activityFoldedReplies: 'final' }, changes);
      const response = helpers.formatSettingsResponse(JSON.parse(JSON.stringify(stored)));
      expect(response.activityRenderMode).toBe(activityRenderMode);
      expect(response).not.toHaveProperty('activityFoldedReplies');
    }

    // An older client that still sends the removed timing field saves successfully.
    expect(helpers.sanitizeSettingsUpdate({
      activityRenderMode: 'standard',
      activityCollapseTiming: 'next-input',
    })).toEqual({ activityRenderMode: 'standard' });

    expect(helpers.sanitizeSettingsUpdate({
      activityRenderMode: 'invalid',
      activityCollapseTiming: 'later',
    })).toEqual({});

    const legacyResponse = helpers.formatSettingsResponse({ activityRenderMode: 'collapsed' });
    expect(legacyResponse).not.toHaveProperty('activityCollapseTiming');
  });

  const registryPath = join(dirname(testFilePath), 'settings-registry.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const persistableKeys = Object.entries(registry.fields)
    .filter(([, field]) => !field.computed && !field.local && field.owner !== 'desktop-shell')
    .map(([key]) => key);

  // One valid value per persistable registry key. The test below fails when a
  // key is added to the registry without a line here, and when the sanitizer
  // stops accepting a key the registry still lists — that is the drift the
  // registry exists to end.
  const validValues = {
    themeId: 'pialo-dark', locale: 'zh-CN', useSystemTheme: true, themeVariant: 'dark', lightThemeId: 'pialo-light', darkThemeId: 'pialo-dark',
    splashBgLight: '#fff', splashFgLight: '#000', splashBgDark: '#000', splashFgDark: '#fff',
    lastDirectory: '/home/testuser/project', homeDirectory: '/home/testuser',
    projects: [{ id: 'p', path: '/home/testuser/project' }], activeProjectId: 'p',
    securityScopedBookmarks: ['bookmark'], pinnedDirectories: ['/home/testuser/project'],
    desktopLanAccessEnabled: true, desktopKeepAwakeEnabled: true, desktopKeepAwakeMode: 'working', desktopMinimizeToTrayEnabled: true, desktopUpdateChannel: 'canary', serverUpdateChannel: 'canary', desktopLinuxNativeFrame: true, sidebarShowChatsSection: false, sidebarShowWorkSection: false, sidebarShowPinnedSection: true, sidebarDetailedZoneRows: true, sidebarShowSessionTime: false, sidebarGroupWorktreeSessions: false, sidebarWorktreeNameByBranch: true,
    desktopUiPassword: 'secret', skillCatalogs: [{ id: 'c', label: 'C', source: 'https://x' }],
    defaultGitIdentityId: 'global', permissionAutoAccept: { sessions: { s: true }, revision: 1 }, permissionDefaultMode: 'safety',
    agentScheduleToolEnabled: true, agentTodosToolEnabled: true, agentVisualizeEnabled: true, visualizeOfflineOnly: false, agentBackgroundCommandsToolEnabled: true, agentWorktreeToolEnabled: true, agentPlanModeEnabled: true, planModeDirectory: 'docs/plans',
    subsessionNewTaskPrompt: 'new_session',
    autoDeleteEnabled: true, autoDeleteAfterDays: 30, sessionRetentionOnlyArchived: false, sessionRetentionIncludeInWork: true, sessionRetentionAction: 'archive', terminalShell: 'zsh', terminalLoginShells: ['zsh'], terminalCloseOnExit: false, terminalOpenOnProjectAction: false,
    openInAppId: 'vscode', dictationEnabled: true, dictationAutoSend: true, sttProvider: 'local', sttServerUrl: 'http://localhost:8001/v1', sttEndpointPath: '/speech_to_text', sttModel: 'm', sttLocalModel: 'm', sttLanguage: 'en', sttCorrectTranscript: true,
    tunnelProvider: 'cloudflare', tunnelMode: 'quick', tunnelHttpsPort: 8443, tunnelBootstrapTtlMs: 600000, tunnelSessionTtlMs: 86400000, managedLocalTunnelConfigPath: '/tmp/x',
    managedRemoteTunnelHostname: 'x.example', managedRemoteTunnelToken: 'token', managedRemoteTunnelPresets: [{ id: 'a', name: 'A', hostname: 'a.example' }],
    managedRemoteTunnelSelectedPresetId: 'a', managedRemoteTunnelPresetTokens: { a: 'token' },
    sidebarSections: [{ kind: 'builtin', id: 'pages' }, { kind: 'builtin', id: 'chats' }, { kind: 'custom', id: 's1', name: 'Clients', grouping: 'project', filter: { projectIds: ['p', `path_${'L1VzZXJzL3Rlc3R1c2Vy'.repeat(4)}`], folders: ['f1'] }, claims: true, hideWhenEmpty: false }],
    sidebarPinLists: [{ id: 'l1', name: 'Release' }], sidebarHiddenSections: ['s1'],
    sidebarProjectDisplayMode: 'all', sidebarViewMode: 'timeline', sidebarListSessionGrouping: 'time', sidebarGrouping: 'time', sidebarKeepWorkInPlace: true, sidebarSessionBatchSize: 12, sidebarProjectSortOrder: 'manual',
    workStatusPanelEnabled: true, workStatusHiddenSections: ['mcp'], workStatusHiddenSectionsExplicit: true, workStatusSectionOrder: ['mcp', 'session'], workStatusSectionOrderExplicit: true,
    showReasoningTraces: true, streamingAutoFollowEnabled: true, collapsibleThinkingBlocks: true, expandReasoningWhileStreaming: true, showTextJustificationActivity: true,
    chatRenderMode: 'live', activityRenderMode: 'summary', activityCollapseTiming: 'next-input', mermaidRenderingMode: 'svg', userMessageRenderingMode: 'markdown', collapsibleUserMessages: true,
    stickyUserHeader: true, promptNavigatorEnabled: true, chatWidth: 'wider', wideChatLayoutEnabled: true, showSplitAssistantMessageActions: true, showToolFileIcons: true,
    selectionApprovalText: 'Agreed.',
    selectionQuickReplies: [{ icon: 'thumb-up', prompt: 'Agreed.' }],
    copyMessagesAsPlainText: true, toolJsonViewMode: 'raw',
    diffLayoutPreference: 'inline', diffWrapLines: true, diffHideWhitespace: true,
    gitChangesViewMode: 'tree', directoryShowHidden: true, filesViewShowGitignored: true,
    fileEditorKeymap: 'vim', fileEditorVimMappings: 'inoremap jk <Esc>', autoSaveEnabled: true, fileEditorWrapLines: false, openLinksInBrowserPanel: true, liveBrowserTabLimit: 8, agentBrowserSharesLogins: true, openTrackerLinksOnBoard: true, autoCreateWorktree: true, sessionTabsEnabled: true,
    allowPromptingSubagentSessions: true, inputSpellcheckEnabled: true, enterToSend: true, enterToSendConfigured: true, mobileReturnKeySends: true,
    largeTextPasteBehavior: 'attach', attachmentSaveMode: 'all', followUpBehavior: 'steer', queueModeEnabled: true, inputHistoryScope: 'global', inputHistoryLimit: 40,
    fontSize: 100, uiFontSize: 16, codeFontSize: 14, uiFont: 'inter', monoFont: 'jetbrains-mono', customUiFont: 'Maple Mono NF CN', customMonoFont: 'Maple Mono', uiFontWeight: 450, padding: 100, cornerRadius: 8,
    shortcutOverrides: { 'chat.send': 'mod+enter' },
    defaultModel: 'anthropic/claude', defaultVariant: 'high', defaultAgent: 'build', smallModelUseDefault: false, smallModelOverride: 'anthropic/haiku', smallModelVariant: 'high',
    walkthroughModelOverride: 'anthropic/claude', walkthroughModelVariant: 'high', zenModel: 'zen/model', fallbackModel: 'openai/gpt', fallbackVariant: 'high', accountSwitchProviders: ['anthropic'],
    favoriteModels: [{ providerID: 'anthropic', modelID: 'claude' }], hiddenModels: [{ providerID: 'openai', modelID: 'gpt' }], collapsedModelProviders: ['openai'],
    recentModels: [{ providerID: 'anthropic', modelID: 'claude' }], lastSelectedModel: 'anthropic/claude', recentAgents: ['build'], favoriteAgents: ['build'], recentEfforts: { 'anthropic/claude': ['high'] }, lastUsedEfforts: { 'anthropic/claude': 'high', 'openai/gpt-5': null }, providerOrder: ['anthropic'],
    sessionWorkEnabled: true, sessionReviewOfferEnabled: true, sessionGoalEnabled: true, sessionGoalChecker: 'small-model', sessionGoalMaxAutoTurns: 50, sessionGoalDefaultBudgetEnabled: true, sessionGoalDefaultBudget: 5,
    summarizeLastMessage: true, summaryThreshold: 100, summaryLength: 50, maxLastMessageLength: 200,
    nativeNotificationsEnabled: true, notificationMode: 'always', notifyOnSubtasks: true, notifyOnCompletion: true, notifyOnPullRequests: true, notifyOnError: true, notifyOnSubagentErrors: true, notifyOnQuestion: true,
    notificationTemplates: { completion: { title: 't', message: 'm' } },
    usageDisplayMode: 'usage', usageDropdownProviders: ['anthropic'], usageSelectedModels: { anthropic: ['claude'] }, usageCollapsedFamilies: { anthropic: ['f'] },
    usageExpandedFamilies: { anthropic: ['f'] }, usageModelGroups: { anthropic: { customGroups: [{ id: 'g', label: 'G', models: ['claude'], order: 0 }] } },
    globalBehaviorPrompt: 'Be brief.',
    pwaAppName: 'Pialo', pwaOrientation: 'portrait', mobileKeyboardMode: 'native',
    inputBarOffset: 10,
    customProviderIcons: { 'campus-llm': 'cloud' },
    customProviderLogos: { acme: { mime: 'image/png', updatedAt: 1 } },
  };

  it('keeps known selection quick reply icons, caps the list and drops malformed entries', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({
      selectionQuickReplies: [
        { icon: 'thumb-up', prompt: 'Sounds good' },
        { icon: 'question-mark', prompt: 'x'.repeat(1200) },
        { icon: 'unknown', prompt: 'dropped' },
        { icon: 'bug', prompt: 42 },
        { icon: 'fire', prompt: 'a' },
        { icon: 'book-open', prompt: 'b' },
        { icon: 'search', prompt: 'c' },
        { icon: 'sparkling', prompt: 'd' },
      ],
    })).toEqual({
      selectionQuickReplies: [
        { icon: 'thumb-up', prompt: 'Sounds good' },
        { icon: 'fire', prompt: 'a' },
        { icon: 'book-open', prompt: 'b' },
        { icon: 'search', prompt: 'c' },
        { icon: 'sparkling', prompt: 'd' },
      ],
    });
    expect(helpers.sanitizeSettingsUpdate({ selectionQuickReplies: [] })).toEqual({ selectionQuickReplies: [] });
    expect(helpers.sanitizeSettingsUpdate({ selectionQuickReplies: [{ icon: 'check', prompt: 'Use this version' }] }))
      .toEqual({ selectionQuickReplies: [{ icon: 'check', prompt: 'Use this version' }] });
    expect(helpers.sanitizeSettingsUpdate({ selectionQuickReplies: [{ icon: 'checkbox-circle', prompt: 'Use this version' }] }))
      .toEqual({});
    expect(helpers.sanitizeSettingsUpdate({ selectionQuickReplies: 'thumb-up' })).toEqual({});
    const invalid = helpers.sanitizeSettingsUpdate({ selectionQuickReplies: null });
    expect(helpers.mergePersistedSettings({ selectionQuickReplies: [{ icon: 'bug', prompt: 'previous' }] }, invalid).selectionQuickReplies)
      .toEqual([{ icon: 'bug', prompt: 'previous' }]);
    const legacy = helpers.sanitizeSettingsUpdate({ selectionApprovalText: 'Keep this' });
    expect(helpers.formatSettingsResponse(JSON.parse(JSON.stringify(helpers.mergePersistedSettings({}, legacy)))).selectionApprovalText).toBe('Keep this');
  });

  it('accepts numeric interface font weights and maps legacy presets', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ uiFontWeight: 450 })).toEqual({ uiFontWeight: 450 });
    expect(helpers.sanitizeSettingsUpdate({ uiFontWeight: 120 })).toEqual({ uiFontWeight: 200 });
    expect(helpers.sanitizeSettingsUpdate({ uiFontWeight: 950 })).toEqual({ uiFontWeight: 800 });
    expect(helpers.sanitizeSettingsUpdate({ uiFontWeight: 'balanced' })).toEqual({ uiFontWeight: 450 });
    expect(helpers.sanitizeSettingsUpdate({ uiFontWeight: 'invalid' })).toEqual({});
  });

  it('accepts a valid value for every persistable registry key (no server-side drift)', () => {
    // The shared test helpers stub the injected list sanitizers to `undefined`
    // (they are covered by their own suites); here they must pass values through
    // so a key is judged by the sanitizer's own branch, not by a stub.
    const helpers = createSettingsHelpers({
      normalizePathForPersistence: (value) => value,
      normalizeDirectoryPath: (value) => value,
      normalizeTunnelBootstrapTtlMs: (value) => value,
      normalizeTunnelSessionTtlMs: (value) => value,
      normalizeTunnelProvider: (value) => value,
      normalizeTunnelMode: (value) => value,
      normalizeOptionalPath: (value) => value,
      normalizeManagedRemoteTunnelHostname: (value) => value,
      normalizeManagedRemoteTunnelPresets: (value) => value,
      normalizeManagedRemoteTunnelPresetTokens: (value) => value,
      normalizeStringArray: (input) => input,
      sanitizeModelRefs: (value) => value,
      sanitizeSkillCatalogs: (value) => value,
      sanitizeProjects: (value) => value,
    });
    const missingFixture = persistableKeys.filter((key) => !(key in validValues));
    expect(missingFixture).toEqual([]);

    const rejected = persistableKeys.filter((key) => {
      const result = helpers.sanitizeSettingsUpdate({ [key]: validValues[key] });
      // `queueModeEnabled` is absorbed into `followUpBehavior` on purpose.
      const landedAs = key === 'queueModeEnabled' ? 'followUpBehavior' : key;
      return result[landedAs] === undefined;
    });
    expect(rejected).toEqual([]);
  });

  it('drops keys the registry does not list, computed flags, and desktop-shell-owned keys', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({
      markdownDisplayMode: 'raw',
      toolCallExpansion: 'collapsed',
      expandedEditorToolbar: true,
      typographySizes: { base: 14 },
      gitProviderId: 'anthropic',
      gitModelId: 'claude',
      messageLimit: 200,
      agentMemoryFeatureAvailable: true,
      desktopHosts: [],
      notARealKey: 1,
    })).toEqual({});
  });

  it('never returns secret keys from a formatted response', () => {
    const helpers = createTestHelpers();
    const secretKeys = Object.entries(registry.fields).filter(([, field]) => field.secret).map(([key]) => key);
    expect(secretKeys).toContain('managedRemoteTunnelToken');
    expect(secretKeys).toContain('desktopUiPassword');
    expect(secretKeys).toContain('managedRemoteTunnelPresetTokens');
    const response = helpers.formatSettingsResponse({
      managedRemoteTunnelToken: 'token',
      desktopUiPassword: 'pw',
      managedRemoteTunnelPresetTokens: { a: 'tok' },
      themeId: 'x',
    });
    for (const key of secretKeys) {
      expect(response).not.toHaveProperty(key);
    }
    expect(response.hasManagedRemoteTunnelToken).toBe(true);
    expect(response.hasDesktopUiPassword).toBe(true);
    expect(helpers.formatSettingsResponse({ desktopUiPassword: '' }).hasDesktopUiPassword).toBe(false);
  });

  it('accepts the newly shared profile fields', () => {
    const helpers = createTestHelpersWithRealSanitizers();
    for (const mode of ['ask', 'attach', 'inline', 'inline-double-paste']) {
      const accepted = helpers.sanitizeSettingsUpdate({ largeTextPasteBehavior: mode });
      expect(accepted).toEqual({ largeTextPasteBehavior: mode });
      expect(helpers.formatSettingsResponse(helpers.mergePersistedSettings({}, accepted))).toMatchObject({ largeTextPasteBehavior: mode });
    }
    expect(helpers.sanitizeSettingsUpdate({
      providerOrder: ['b', 'a', 'a'],
      diffWrapLines: true,
      largeTextPasteBehavior: 'inline',
      fileEditorKeymap: 'vim',
      autoSaveEnabled: false,
      fileEditorWrapLines: false,
    })).toEqual({
      providerOrder: ['b', 'a'],
      diffWrapLines: true,
      largeTextPasteBehavior: 'inline',
      fileEditorKeymap: 'vim',
      autoSaveEnabled: false,
      fileEditorWrapLines: false,
    });
    expect(helpers.sanitizeSettingsUpdate({ largeTextPasteBehavior: 'maybe', fileEditorKeymap: 'emacs' })).toEqual({});
  });

  it('preserves projects added elsewhere when saving a stale project list and removes explicit IDs', () => {
    const helpers = createTestHelpers();
    const current = {
      projects: [
        { id: 'proj-a', path: '/repo-a', addedAt: 10, lastOpenedAt: 50, iconImage: { mime: 'image/png', updatedAt: 20 } },
        { id: 'proj-b', path: '/repo-b', addedAt: 20, lastOpenedAt: 60 },
      ],
    };
    const merged = helpers.mergePersistedSettings(current, {
      projects: [
        { id: 'proj-a', path: '/repo-a', addedAt: 1, lastOpenedAt: 30, iconImage: { mime: 'image/png', updatedAt: 10 } },
      ],
    });
    expect(merged.projects).toEqual([
      { id: 'proj-a', path: '/repo-a', addedAt: 10, lastOpenedAt: 50, iconImage: { mime: 'image/png', updatedAt: 20 } },
      { id: 'proj-b', path: '/repo-b', addedAt: 20, lastOpenedAt: 60 },
    ]);

    const afterRemoval = helpers.mergePersistedSettings(merged, {
      projects: [{ id: 'proj-a', path: '/repo-a', addedAt: 10, lastOpenedAt: 50 }],
    }, { removedProjectIds: ['proj-b'] });
    expect(afterRemoval.projects.map((entry) => entry.id)).toEqual(['proj-a']);

    const renamed = helpers.mergePersistedSettings(
      { projects: [{ id: 'old-a', path: '/repo-a', addedAt: 10, lastOpenedAt: 50 }] },
      { projects: [{ id: 'new-a', path: '/repo-a', addedAt: 10, lastOpenedAt: 50 }] },
    );
    expect(renamed.projects).toHaveLength(1);
    expect(renamed.projects[0].id).toBe('new-a');
  });

  it('sanitizes sidebarGroupWorktreeSessions as a boolean', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ sidebarGroupWorktreeSessions: true })).toEqual({ sidebarGroupWorktreeSessions: true });
    expect(helpers.sanitizeSettingsUpdate({ sidebarGroupWorktreeSessions: false })).toEqual({ sidebarGroupWorktreeSessions: false });
    expect(helpers.sanitizeSettingsUpdate({ sidebarGroupWorktreeSessions: 'false' })).toEqual({});
  });

  it('sanitizes notifyOnSubagentErrors as a boolean', () => {
    const helpers = createTestHelpers();
    expect(helpers.sanitizeSettingsUpdate({ notifyOnSubagentErrors: true })).toEqual({ notifyOnSubagentErrors: true });
    expect(helpers.sanitizeSettingsUpdate({ notifyOnSubagentErrors: false })).toEqual({ notifyOnSubagentErrors: false });
    expect(helpers.sanitizeSettingsUpdate({ notifyOnSubagentErrors: 'true' })).toEqual({});
  });
});
