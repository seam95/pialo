import type { Server as HttpServer } from 'node:http';

import type { HostEnvironmentRuntime } from './host-env.js';
import type { createArchiveStore } from '../host-sessions/archive-store.js';
import { createSessionTitleStore } from '../host-sessions/session-title-store.js';
import type { createSessionMetadataStore } from '../host-sessions/session-metadata-store.js';
import { createPiHost, type PiHost, type PiHostOptions } from './server-wiring.js';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';
import type { WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';
import { readSessionArchive } from './session-summary-state.js';
import type { createScheduledTaskService } from '../scheduled-tasks/service.js';
import { createScheduleExtension } from './extensions/schedule.js';
import { createPlanModeSettingsPort, type PlanModeSettingsSource } from './plan-mode/wiring.js';

export interface PiHostIntegrationDependencies {
  server: HttpServer;
  dataDir: string;
  appVersion: string;
  hostEnvironment: HostEnvironmentRuntime;
  validateDirectoryPath: PiHostOptions['validateDirectoryPath'];
  getUiAuthController: () => NonNullable<PiHostOptions['uiAuthController']> | null;
  tunnelAuthController: WsUpgradeTunnelAuth;
  isRequestOriginAllowed: PiHostOptions['isRequestOriginAllowed'];
  rejectWebSocketUpgrade: PiHostOptions['rejectWebSocketUpgrade'];
  getTrashFile: () => ((target: string) => Promise<void>) | null;
  onSessionState?: PiHostOptions['onSessionState'];
  onSessionDeleted?: PiHostOptions['onSessionDeleted'];
  sessionMetadataStore: Pick<
    ReturnType<typeof createSessionMetadataStore>,
    'get' | 'setSessionMetadata' | 'setSessionMetadataIfCurrent' | 'updateSessionMetadata'
  >;
  sessionSearchIndex?: PiHostOptions['sessionSearchIndex'];
  sessionArchive: Pick<ReturnType<typeof createArchiveStore>, 'load' | 'getAll' | 'archive'>;
  extraExtensionFactories?: PiHostOptions['extraExtensionFactories'];
  isScheduleToolEnabled?: () => Promise<boolean>;
  isBackgroundCommandsToolEnabled?: () => Promise<boolean>;
  isTodosToolEnabled?: () => Promise<boolean>;
  readSettings?: () => Promise<PlanModeSettingsSource | null | undefined>;
  worktree?: PiHostOptions['worktree'];
  getSubsessionNewTaskPrompt?: () => Promise<SubsessionNewTaskPrompt>;
  isSubsessionWaitsEnabled?: () => Promise<boolean>;
  isSubsessionLeadEnabled?: () => Promise<boolean>;
  isSubsessionLeadWakeImmediately?: () => Promise<boolean>;
  isSubsessionLeadModelApproval?: () => Promise<boolean>;
  getSessionTitleModel?: () => Promise<string | undefined>;
  scheduledTaskService: Pick<
    ReturnType<typeof createScheduledTaskService>,
    'resolveProjectID' | 'list' | 'upsert' | 'remove' | 'run'
  >;
  log?: { warn: (message: string, error?: Error) => void };
}

const integrationLogger = (prefix: string, log: PiHostIntegrationDependencies['log']) => log ?? {
  warn: (message: string, error?: Error) => {
    console.warn(`[${prefix}] ${message}${error ? ` (${error.message})` : ''}`);
  },
};

export const createPiHostIntegrations = (dependencies: PiHostIntegrationDependencies) => ({
  createHost: (): PiHost => {
    const uiAuthController = dependencies.getUiAuthController();
    if (!uiAuthController) throw new Error('UI auth controller is not ready');
    const trashFile = dependencies.getTrashFile();
    const options: PiHostOptions = {
      server: dependencies.server,
      dataDir: dependencies.dataDir,
      appVersion: dependencies.appVersion,
      hostEnvironment: dependencies.hostEnvironment,
      validateDirectoryPath: dependencies.validateDirectoryPath,
      uiAuthController,
      tunnelAuthController: dependencies.tunnelAuthController,
      isRequestOriginAllowed: dependencies.isRequestOriginAllowed,
      rejectWebSocketUpgrade: dependencies.rejectWebSocketUpgrade,
      readArchivedSessions: readSessionArchive(dependencies.sessionArchive),
    };
    if (trashFile) options.trashFile = trashFile;
    if (dependencies.onSessionState) options.onSessionState = dependencies.onSessionState;
    if (dependencies.onSessionDeleted) options.onSessionDeleted = dependencies.onSessionDeleted;
    if (dependencies.isTodosToolEnabled) options.isTodosToolEnabled = dependencies.isTodosToolEnabled;
    if (dependencies.isBackgroundCommandsToolEnabled) options.isBackgroundCommandsToolEnabled = dependencies.isBackgroundCommandsToolEnabled;
    if (dependencies.getSubsessionNewTaskPrompt) options.getSubsessionNewTaskPrompt = dependencies.getSubsessionNewTaskPrompt;
    if (dependencies.worktree) options.worktree = dependencies.worktree;
    if (dependencies.readSettings && dependencies.worktree?.readProjectSetup) {
      options.planMode = createPlanModeSettingsPort(dependencies.readSettings, dependencies.worktree.readProjectSetup);
    }
    if (dependencies.isSubsessionWaitsEnabled) options.isSubsessionWaitsEnabled = dependencies.isSubsessionWaitsEnabled;
    if (dependencies.isSubsessionLeadEnabled) options.isSubsessionLeadEnabled = dependencies.isSubsessionLeadEnabled;
    if (dependencies.isSubsessionLeadWakeImmediately) options.isSubsessionLeadWakeImmediately = dependencies.isSubsessionLeadWakeImmediately;
    if (dependencies.isSubsessionLeadModelApproval) options.isSubsessionLeadModelApproval = dependencies.isSubsessionLeadModelApproval;
    if (dependencies.getSessionTitleModel) options.getSessionTitleModel = dependencies.getSessionTitleModel;
    options.sessionTitleStore = createSessionTitleStore(dependencies.sessionMetadataStore);
    options.sessionMetadataStore = dependencies.sessionMetadataStore;
    if (dependencies.sessionSearchIndex) options.sessionSearchIndex = dependencies.sessionSearchIndex;
    options.archiveSessions = (ids) => dependencies.sessionArchive.archive(ids.map((id) => ({ id, archivedAt: Date.now() })));
    options.extraExtensionFactories = (sessionId, directory) => [
      { name: 'pialo-schedule', hidden: true, factory: createScheduleExtension(scheduleDependencies(directory, dependencies)) },
      ...(dependencies.extraExtensionFactories?.(sessionId, directory) ?? []),
    ];
    const host = createPiHost(options);
    host.attachWebSocket(dependencies.server);
    return host;
  },
});

const scheduleDependencies = (
  directory: string,
  dependencies: PiHostIntegrationDependencies,
): Parameters<typeof createScheduleExtension>[0] => {
  const schedule: Parameters<typeof createScheduleExtension>[0] = {
    directory,
    scheduledTaskService: dependencies.scheduledTaskService,
    log: integrationLogger('pi-schedule', dependencies.log),
  };
  if (dependencies.isScheduleToolEnabled) schedule.isEnabled = dependencies.isScheduleToolEnabled;
  return schedule;
};

export const createPiHostFactory = ({ onCreate, ...dependencies }: Omit<PiHostIntegrationDependencies, 'server'> & { onCreate?: () => void }) => (
  (server: HttpServer): PiHost => {
    onCreate?.();
    return createPiHostIntegrations({ ...dependencies, server }).createHost();
  }
);
