import { registerFsRoutes } from '../fs/routes.js';
import { createRipgrepResolver } from '../fs/ripgrep.js';
import { registerEnvironmentRoutes } from '../environment/routes.js';
import { registerGitRoutes } from '../git/routes.js';
import { createDirectoryReachabilityGate } from '../directory-reachability/route-gate.js';
import { deleteBranch, isGitRepository, removeWorktree } from '../git/service.js';
import { registerSessionFoldersRoutes } from '../session-folders/routes.js';
import { registerSessionDraftRoutes } from '../session-drafts/routes.js';
import { registerHostSessionRoutes, type HostSessionRoutesDependencies } from '../host-sessions/routes.js';
import { registerProjectDirectoryRoutes, registerProjectSetupRoutes } from '../projects/routes.js';
import { worktreeTeardownOf } from '../projects/worktree-setup.js';
import { createThemeFolderWatch } from '../appearance/theme-watch.js';
import { registerSettingsUtilityRoutes } from './core-routes.js';
import { registerProjectIconRoutes } from '../appearance/project-icon-routes.js';
import { registerProviderLogoRoutes } from '../appearance/provider-logo-routes.js';
import { registerScheduledTaskRoutes } from '../scheduled-tasks/routes.js';
import { registerSessionSearchRoutes } from '../session-search/routes.js';
import { registerPialoEventsRoutes, type PialoEventClient } from './pialo-events-routes.js';
import { registerSettingsRoutes } from '../settings/routes.js';
import { fillScheduledWorktreeBridge } from '../scheduled-tasks/worktree-bridge.js';
import { registerMarkdownImageGrantRoutes } from '../markdown-image-grants/routes.js';
import { registerVisualizationRoutes } from '../visualize/routes.js';
import { registerVizAssetsRoutes } from '../visualize/assets-routes.js';
import { applyVisualizeSettings } from '../security/visualize-policy.js';
import { registerAgentsMdRoutes } from '../pi/agents-md.js';
import { registerUsageStatsRoutes } from '../usage-stats/routes.js';
import type { Application } from '../shared/http-contracts.js';
import type { TranscriptMessage } from '@pialo/contracts';
import type { createNotificationEmitterRuntime } from '../notifications/emitter-runtime.js';
import type { createSettingsRuntime } from '../settings/settings-runtime.js';
import type { createSettingsHelpers } from '../settings/settings-helpers.js';
import type { createProjectDirectoryRuntime } from '../projects/project-directory-runtime.js';
import type { createWorktreeBootstrapStore } from '../git/worktree-bootstrap-storage.js';
import type { CommitMessageRequest } from '../git/commit-message.js';

type FsOptions = Parameters<typeof registerFsRoutes>[1];
type IconOptions = Parameters<typeof registerProjectIconRoutes>[1];
type SettingsRuntime = ReturnType<typeof createSettingsRuntime>;
type ScheduledTaskOptions = Parameters<typeof registerScheduledTaskRoutes>[1];
type EventClient = PialoEventClient;

export interface FeatureRuntimeDependencies {
  clientReloadDelayMs: number;
  sessionArchiveStore: HostSessionRoutesDependencies['archiveStore'];
  worktreeCreateBridge?: {
    current?: (directory: string, input: import('../git/service-contracts.js').WorktreeCreateInput)
      => Promise<import('../git/service-contracts.js').WorktreeCreateResult>;
  };
}

interface RouteDependencies
  extends Pick<FsOptions, 'os' | 'path' | 'fsPromises' | 'spawn' | 'normalizeDirectoryPath' | 'buildAugmentedPath' | 'resolveGitBinaryForSpawn' | 'pialoUserConfigRoot'>,
  Required<Pick<FsOptions, 'managedChatsRoot'>>,
  Pick<IconOptions, 'createFsSearchRuntime' | 'pialoDataDir'>,
  Pick<SettingsRuntime, 'readSettingsFromDisk' | 'readSettingsFromDiskMigrated' | 'persistSettings' | 'persistResolvedSettings' | 'takeSetAsideSettingsFiles'>,
  Pick<ReturnType<typeof createProjectDirectoryRuntime>, 'resolveProjectDirectory' | 'resolveOptionalProjectDirectory' | 'validateDirectoryPath'>,
  Pick<Parameters<typeof registerSettingsUtilityRoutes>[1], 'readCustomThemesFromDisk' | 'saveImportedTheme' | 'deleteImportedTheme'>,
  Pick<ScheduledTaskOptions, 'projectConfigRuntime' | 'scheduledTasksRuntime' | 'sanitizeProjects'>,
  Required<Pick<ScheduledTaskOptions, 'scheduledTaskService'>> {
  clientReloadDelayMs: number;
  crypto: typeof import('node:crypto');
  fs: typeof import('node:fs');
  formatSettingsResponse: ReturnType<typeof createSettingsHelpers>['formatSettingsResponse'];
  refreshRuntimeConfiguration: () => Promise<{ external: boolean }>;
  customThemesDir?: string | null;
  environmentStore: Parameters<typeof registerEnvironmentRoutes>[1]['store'];
  environmentRuntime: NonNullable<FsOptions['environmentRuntime']>;
  listConfiguredProjects: Parameters<typeof registerEnvironmentRoutes>[1]['listProjects'];
  scheduledWorktreeBridge: Parameters<typeof fillScheduledWorktreeBridge>[0];
  getPialoEventClients: () => Set<EventClient>;
  writeSseEvent: ReturnType<typeof createNotificationEmitterRuntime>['writeSseEvent'];
  worktreeBootstrapStore: ReturnType<typeof createWorktreeBootstrapStore>;
  disposeDirectoryTree: (directory: string) => Promise<void>;
  readMessageByEntryId: (directory: string, sessionId: string, entryId: string) => Promise<TranscriptMessage | null>;
  visualizations: () => import('../visualize/store.js').VisualizationStore | null;
  sessionSearchIndex: Parameters<typeof registerSessionSearchRoutes>[1]['sessionSearchIndex'];
  usageStatsService: Parameters<typeof registerUsageStatsRoutes>[1]['usageStatsService'];
  registerPiImageRoutes?: (app: Application) => void;
  integrateSessions?: import('../git/integrate-sessions.js').IntegrateSessionManager | null;
  generateCommitMessage?: ((request: CommitMessageRequest) => Promise<string>) | null;
  isCheckoutBusy?: (directory: string, excludeSessionIds: readonly string[]) => boolean | Promise<boolean>;
}

export const createFeatureRoutesRuntime = (dependencies: FeatureRuntimeDependencies) => {
  const { clientReloadDelayMs, sessionArchiveStore } = dependencies;
  let themeFolderWatch: ReturnType<typeof createThemeFolderWatch> | null = null;

  const registerRoutes = async (app: Application, routeDependencies: RouteDependencies) => {
    const {
      crypto,
      fs,
      os,
      path,
      fsPromises,
      spawn,
      resolveGitBinaryForSpawn,
      createFsSearchRuntime,
      pialoDataDir,
      pialoUserConfigRoot,
      managedChatsRoot,
      normalizeDirectoryPath,
      resolveProjectDirectory,
      resolveOptionalProjectDirectory,
      validateDirectoryPath,
      customThemesDir = null,
      readCustomThemesFromDisk,
      saveImportedTheme,
      deleteImportedTheme,
      refreshRuntimeConfiguration,
      formatSettingsResponse,
      readSettingsFromDisk,
      readSettingsFromDiskMigrated,
      persistSettings,
      persistResolvedSettings,
      takeSetAsideSettingsFiles,
      sanitizeProjects,
      buildAugmentedPath,
      environmentStore,
      environmentRuntime,
      listConfiguredProjects,
      projectConfigRuntime,
      scheduledTasksRuntime,
      scheduledTaskService,
      getPialoEventClients,
      writeSseEvent,
      worktreeBootstrapStore,
      disposeDirectoryTree,
      readMessageByEntryId,
      sessionSearchIndex,
      usageStatsService,
      integrateSessions,
      generateCommitMessage,
    } = routeDependencies;

    registerSettingsUtilityRoutes(app, {
      readCustomThemesFromDisk,
      saveImportedTheme,
      deleteImportedTheme,
      refreshRuntimeConfiguration,
      clientReloadDelayMs,
    });

    registerSettingsRoutes(app, {
      formatSettingsResponse,
      readSettingsFromDiskMigrated,
      persistSettings,
      takeSetAsideSettingsFiles,
      onSettingsPersisted: applyVisualizeSettings,
    });
    registerPialoEventsRoutes(app, {
      getPialoEventClients,
      writeSseEvent,
    });

    registerProjectIconRoutes(app, {
      fsPromises,
      path,
      crypto,
      pialoDataDir,
      sanitizeProjects,
      readSettingsFromDiskMigrated,
      persistSettings,
      persistResolvedSettings,
      createFsSearchRuntime,
      spawn,
      resolveGitBinaryForSpawn,
    });

    registerProviderLogoRoutes(app, {
      fsPromises,
      path,
      crypto,
      pialoDataDir,
      readSettingsFromDiskMigrated,
      persistResolvedSettings,
    });

    registerScheduledTaskRoutes(app, {
      readSettingsFromDiskMigrated,
      sanitizeProjects,
      projectConfigRuntime,
      scheduledTasksRuntime,
      scheduledTaskService,
    });

    registerMarkdownImageGrantRoutes(app, {
      fsPromises,
      path,
      crypto,
      validateDirectoryPath,
      readMessageByEntryId,
    });
    registerVisualizationRoutes(app, {
      store: () => routeDependencies.visualizations(),
      validateDirectoryPath,
    });
    registerVizAssetsRoutes(app, { fs, path, env: process.env });

    app.use('/api/git', createDirectoryReachabilityGate());
    const gitWorktreeCreation = registerGitRoutes(app, {
      worktreeBootstrapStore,
      integrateSessions: integrateSessions ?? null,
      generateCommitMessage: generateCommitMessage ?? null,
      disposeDirectoryTree,
      worktreeCleanup: {
        cleanupDependencies: {
          readTeardownCommand: async (projectID: string, projectPath: string) => (
            worktreeTeardownOf(await routeDependencies.projectConfigRuntime.readProjectSetup(projectID), projectPath)
            || undefined
          ),
          projectRoots: async () => (await routeDependencies.listConfiguredProjects()).map((project) => project.path),
          isCheckoutBusy: routeDependencies.isCheckoutBusy,
          bootstrapStore: worktreeBootstrapStore,
        },
      },
    });

    if (dependencies.worktreeCreateBridge) {
      dependencies.worktreeCreateBridge.current = gitWorktreeCreation.createWorktree;
    }

    fillScheduledWorktreeBridge(routeDependencies.scheduledWorktreeBridge, {
      createWorktree: gitWorktreeCreation.createWorktree,
      disposeInstance: gitWorktreeCreation.createWorktreeInstanceDisposer({ disposeDirectoryTree }),
      removeWorktree,
      deleteBranch,
      isGitRepository,
      bootstrapStore: worktreeBootstrapStore,
    });

    registerProjectDirectoryRoutes(app, {
      fsPromises,
      validateDirectoryPath,
      readSettingsFromDisk,
      sanitizeProjects,
      persistSettings,
    });
    registerProjectSetupRoutes(app, { projectConfigRuntime });

    registerSessionFoldersRoutes(app, {
      fsPromises,
      path,
      pialoDataDir,
      onChanged: (updatedAt) => {
        const clients = getPialoEventClients();
        for (const client of clients) {
          try {
            writeSseEvent(client, { type: 'pialo:session-folders-changed', properties: { updatedAt } });
          } catch {
            clients.delete(client);
          }
        }
      },
    });
    registerSessionDraftRoutes(app, {
      fsPromises,
      path,
      pialoDataDir,
      onChanged: (updatedAt) => {
        const clients = getPialoEventClients();
        for (const client of clients) {
          try {
            writeSseEvent(client, { type: 'pialo:session-drafts-changed', properties: { updatedAt } });
          } catch {
            clients.delete(client);
          }
        }
      },
    });
    registerHostSessionRoutes(app, {
      archiveStore: sessionArchiveStore,
      onArchived: ({ sessionID, archivedAt }) => {
        const clients = getPialoEventClients();
        for (const client of clients) {
          try {
            writeSseEvent(client, { type: 'pialo:session-archived', properties: { sessionID, archivedAt } });
          } catch {
            clients.delete(client);
          }
        }
      },
    });
    const { resolveRipgrepBinary } = createRipgrepResolver({ fs, path, buildSearchPath: buildAugmentedPath });
    registerFsRoutes(app, {
      os,
      path,
      fsPromises,
      spawn,
      crypto,
      normalizeDirectoryPath,
      resolveProjectDirectory,
      buildAugmentedPath,
      resolveGitBinaryForSpawn,
      resolveRipgrepBinary,
      pialoUserConfigRoot,
      managedChatsRoot,
      environmentRuntime,
      cloneRepository: gitWorktreeCreation.cloneRepository,
      projectRealpath: (target) => new Promise((resolve, reject) => {
        fs.realpath(target, (error, resolved) => (error ? reject(error) : resolve(resolved)));
      }),
    });
    registerEnvironmentRoutes(app, { store: environmentStore, runtime: environmentRuntime, listProjects: listConfiguredProjects });
    registerSessionSearchRoutes(app, { sessionSearchIndex });
    registerUsageStatsRoutes(app, { usageStatsService });
    routeDependencies.registerPiImageRoutes?.(app);
    registerAgentsMdRoutes(app, { resolveOptionalProjectDirectory });

    const announceChange = (type: string) => {
      const clients = getPialoEventClients();
      for (const client of clients) {
        try {
          writeSseEvent(client, { type, properties: {} });
        } catch {
          clients.delete(client);
        }
      }
    };
    themeFolderWatch?.stop();
    themeFolderWatch = customThemesDir
      ? createThemeFolderWatch({
        fsPromises,
        path,
        themesDir: customThemesDir,
        onChange: () => announceChange('pialo:themes-changed'),
      })
      : null;

    return { refreshRuntimeConfiguration };
  };

  return {
    registerRoutes,
    stopFolderWatches: () => {
      themeFolderWatch?.stop();
      themeFolderWatch = null;
    },
  };
};
