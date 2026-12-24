import { z } from 'zod';
import { DEFAULT_PLAN_MODE_DIRECTORY } from '@pialo/contracts';

import { createProjectIdFromPath } from '../../projects/project-id.js';
import { sanitizePlanModeDirectoryOverride } from '../../projects/project-setup.js';
import { agentPlanModeEnabledOf, globalPlanModeDirectoryOf } from '../../settings/settings-agent-tools.js';
import { isRecord, isString } from '../../shared/object-guards.js';
import { integrateGit } from '../../git/integrate-git-port.js';
import { carryWorkingTreeChanges } from '../worktree-carry.js';
import { createPlanModeRoutes, type PlanModeRoutes } from './routes.js';
import { createPlanModeRuntime, type PlanModeRuntime, type PlanModeRuntimeDependencies } from './runtime.js';

export interface PlanModeSettingsPort {
  isEnabled: () => Promise<boolean>;
  planDirectoryFor: (directory: string) => Promise<string>;
  isToolAllowedToRestore: (toolName: string) => Promise<boolean>;
}

export interface PlanModeSettingsSource {
  agentPlanModeEnabled?: unknown;
  planModeDirectory?: unknown;
  agentTodosToolEnabled?: unknown;
  agentScheduleToolEnabled?: unknown;
  agentBackgroundCommandsToolEnabled?: unknown;
  agentWorktreeToolEnabled?: unknown;
  subsessionWaitsEnabled?: unknown;
  subsessionLeadEnabled?: unknown;
}

export interface PlanModeProjectSetupLike {
  personal: { planModeDirectory?: string | undefined };
}

export const createPlanModeSettingsPort = (
  readSettings: () => Promise<PlanModeSettingsSource | null | undefined>,
  readProjectSetup: (projectID: string | undefined) => Promise<PlanModeProjectSetupLike>,
  isSubagentsEnabled?: () => boolean,
  isSubsessionsEnabled?: () => boolean,
): PlanModeSettingsPort => ({
  isEnabled: async () => agentPlanModeEnabledOf(await readSettings()),
  planDirectoryFor: async (directory) => {
    const settings = await readSettings();
    const globalDir = globalPlanModeDirectoryOf(settings) ?? DEFAULT_PLAN_MODE_DIRECTORY;
    const setup = await readProjectSetup(createProjectIdFromPath(directory)).catch(() => undefined);
    const projectOverride = sanitizePlanModeDirectoryOverride(setup?.personal.planModeDirectory);
    return projectOverride ?? globalDir;
  },
  isToolAllowedToRestore: async (toolName) => {
    const settings = await readSettings();
    switch (toolName) {
      case 'TodoWrite':
        return settings?.agentTodosToolEnabled !== false;
      case 'pialo_schedule':
        return settings?.agentScheduleToolEnabled !== false;
      case 'background_command':
        return settings?.agentBackgroundCommandsToolEnabled !== false;
      case 'enter_worktree':
      case 'integrate_worktree':
        return settings?.agentWorktreeToolEnabled !== false;
      case 'session_wait':
        return settings?.subsessionWaitsEnabled !== false;
      case 'lead_brief':
      case 'lead_digest':
        return settings?.subsessionLeadEnabled !== false;
      case 'Agent':
      case 'subagent_list':
      case 'subagent_result':
      case 'subagent_send':
      case 'subagent_stop':
        return isSubagentsEnabled ? isSubagentsEnabled() : true;
      case 'start_session':
      case 'hand_off_to_session':
      case 'dismiss_task':
        return isSubsessionsEnabled ? isSubsessionsEnabled() : true;
      default:
        return true;
    }
  },
});

export interface PlanModeHostBundle {
  runtime: PlanModeRuntime;
  routes: PlanModeRoutes;
  prepareCreatedSession: (
    manager: import('@earendil-works/pi-coding-agent').SessionManager | null,
    input: { lineage?: import('@pialo/contracts').SessionLineage | undefined },
  ) => Promise<void>;
}

export interface CreatePlanModeHostBundleInput extends Omit<PlanModeRuntimeDependencies, 'isPluginEnabled' | 'getPlanDirectory' | 'isToolAllowedToRestore' | 'carryChangesBack'> {
  settingsPort?: PlanModeSettingsPort | undefined;
}

const defaultSettingsPort: PlanModeSettingsPort = {
  isEnabled: async () => true,
  planDirectoryFor: async () => DEFAULT_PLAN_MODE_DIRECTORY,
  isToolAllowedToRestore: async () => true,
};

export const createPlanModeHostBundle = (input: CreatePlanModeHostBundleInput): PlanModeHostBundle => {
  const port = input.settingsPort ?? defaultSettingsPort;
  const runtime = createPlanModeRuntime({
    ...input,
    isPluginEnabled: port.isEnabled,
    getPlanDirectory: port.planDirectoryFor,
    isToolAllowedToRestore: port.isToolAllowedToRestore,
    carryChangesBack: async (carry) => {
      const port = integrateGit();
      const targetStatus = await port.run(carry.targetDirectory, ['status', '--porcelain', '--untracked-files=all']);
      if (!port.ok(targetStatus) || port.stdout(targetStatus).trim() !== '') {
        throw new Error('Source checkout is no longer clean; refusing to overwrite uncommitted changes.');
      }
      await carryWorkingTreeChanges(carry);
    },
  });
  return {
    runtime,
    routes: createPlanModeRoutes(runtime),
    prepareCreatedSession: async (manager, input) => {
      if (manager === null) await runtime.assertCanInitializePlanSession({ lineage: input.lineage });
      else runtime.writeInitialPlanEntry(manager);
    },
  };
};

export const isBtwMetadataRecord = z.unknown().transform((metadata): boolean => (
  isRecord(metadata) && isString(metadata.btwParentSessionID) && metadata.btwParentSessionID.length > 0
)).parse;
