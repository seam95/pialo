import type { ExtensionAPI, ExtensionContext, InlineExtension, ToolCallEventResult } from '@earendil-works/pi-coding-agent';
import { isToolCallEventType } from '@earendil-works/pi-coding-agent';
import type { DelegationToolCeiling } from '@pialo/contracts';
import { z } from 'zod';

import { isString } from '../../shared/object-guards.js';
import { checkReadOnlyBashCommand } from '../read-only-bash.js';
import { PLAN_DELEGATION_GUIDANCE } from '../plan-mode/guidance.js';
import { roleChangeBlock } from '../subagent-control.js';

export const DELEGATION_EXTENSION_NAME = 'pialo-delegation';
export const ROLE_CATALOG_MESSAGE_TYPE = 'pialo:role-catalog';
export const DELEGATION_CEILING_EXTENSION_NAME = 'pialo-delegation-ceiling';
export const DELEGATION_ROLE_INSTRUCTIONS_EXTENSION_NAME = 'pialo-delegation-role-instructions';
export const DELEGATION_TURN_LIMIT_EXTENSION_NAME = 'pialo-delegation-turn-limit';

export const DELEGATION_GUIDANCE = [
  'Delegate independent work, multi-file research, or a change that needs its own worktree to the Agent tool.',
  'A single lookup with a known path is faster to do yourself.',
  'Start independent tasks together in one assistant message.',
  'Subagents run in the background by default; you are notified when one completes. Pass run_in_background: false only when your very next action depends on the result and nothing else could usefully happen while it runs; otherwise leave it in the background so the user can interject.',
  'Do not guess or report a result before the subagent settles. Its final report is ready when subagent_result returns it, or when its <task-notification> arrives; a progress snapshot is not a result. Never repeat internal childSessionId or executionId values to the user.',
  'Use subagent_list to recover an address, subagent_result for live progress or a final report, subagent_send to correct or resume, and subagent_stop to cancel a task that went the wrong way.',
  'A subagent report is a statement, not proof; verify critical code changes before you report to the user.',
].join(' ');

export interface RoleAnnouncement {
  catalog: string;
  signature: Readonly<Record<string, string>>;
}

export interface DelegationExtensionDependencies {
  isEnabled: () => boolean;
  isInPlanMode?: () => boolean;
  registerTools: (pi: ExtensionAPI) => void;
  announceRoles: (initialUserMessage: boolean) => Promise<RoleAnnouncement>;
}

type RoleSignature = Readonly<Record<string, string>>;

const roleCatalogDetailsSchema = z.object({ signature: z.record(z.string(), z.string()) });

function announcedSignature(manager: ExtensionContext['sessionManager']): RoleSignature | null {
  const branch = manager.getBranch();
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry?.type !== 'custom_message' || entry.customType !== ROLE_CATALOG_MESSAGE_TYPE) continue;
    const parsed = roleCatalogDetailsSchema.safeParse(entry.details);
    return parsed.success ? parsed.data.signature : null;
  }
  return null;
}

export function createDelegationExtension(dependencies: DelegationExtensionDependencies): InlineExtension {
  return {
    name: DELEGATION_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI): void => {
      pi.on('before_agent_start', async (event, ctx) => {
        if (!dependencies.isEnabled()) return;
        const announcement = await dependencies.announceRoles(event.messageType === 'user');
        const previous = announcedSignature(ctx.sessionManager);
        const changes = previous === null ? '' : roleChangeBlock(previous, announcement.signature);
        const guidance = dependencies.isInPlanMode?.() === true ? PLAN_DELEGATION_GUIDANCE : DELEGATION_GUIDANCE;
        const systemPrompt = `${event.systemPrompt}\n\n${guidance}`;
        if (previous !== null && changes.length === 0) return { systemPrompt };
        return {
          systemPrompt,
          message: {
            customType: ROLE_CATALOG_MESSAGE_TYPE,
            content: previous === null ? announcement.catalog : `${announcement.catalog}\n\n${changes}`,
            display: false,
            details: { signature: announcement.signature },
          },
        };
      });
      if (!dependencies.isEnabled()) return;
      dependencies.registerTools(pi);
    },
  };
}

interface ReadOnlyHint {
  readOnlyHint?: boolean;
}

const permits = (ceiling: DelegationToolCeiling, name: string, hint: ReadOnlyHint | undefined): boolean => {
  if (ceiling.kind === 'names') return ceiling.names.includes(name);
  if (ceiling.allowed.includes(name)) return true;
  if (hint?.readOnlyHint !== true) return false;
  return ceiling.parentAllowed === undefined || ceiling.parentAllowed.includes(name);
};

export function createDelegationRoleInstructions(prompt: string, isEnabled: () => boolean): InlineExtension {
  return {
    name: DELEGATION_ROLE_INSTRUCTIONS_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI): void => {
      const trimmed = prompt.trim();
      pi.on('before_agent_start', (event) => {
        if (!isEnabled() || trimmed.length === 0) return;
        return { systemPrompt: `${event.systemPrompt}\n\n${trimmed}` };
      });
    },
  };
}

export interface DelegationCeilingOptions {
  activation: 'limit' | 'exact';
}

export function createDelegationToolCeiling(ceiling: DelegationToolCeiling, options: DelegationCeilingOptions): InlineExtension {
  return {
    name: DELEGATION_CEILING_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI): void => {
      const hintOf = (name: string): ReadOnlyHint | undefined => pi.getAllTools().find((tool) => tool.name === name)?.annotations;
      pi.on('before_agent_start', (event) => {
        const active = pi.getActiveTools();
        const kept = options.activation === 'exact'
          ? pi.getAllTools()
            .filter((tool) => (tool.exposure === 'direct' || tool.exposure === 'model-only') && permits(ceiling, tool.name, tool.annotations))
            .map((tool) => tool.name)
          : active.filter((name) => permits(ceiling, name, hintOf(name)));
        if (kept.length === active.length && kept.every((name) => active.includes(name))) return;
        pi.setActiveTools(kept);
        event.systemPromptOptions.selectedTools = pi.getActiveTools();
      });
      pi.on('tool_call', (event): ToolCallEventResult | undefined => {
        if (!permits(ceiling, event.toolName, hintOf(event.toolName))) {
          return { block: true, reason: `The "${event.toolName}" tool is outside this role's tool range.` };
        }
        if (ceiling.kind === 'readOnly' && isToolCallEventType('bash', event)) {
          const command = event.input.command;
          if (!isString(command)) return { block: true, reason: 'Read-only role blocked bash command: the command must be a string.' };
          const decision = checkReadOnlyBashCommand(command);
          if (!decision.allowed) return { block: true, reason: `Read-only role blocked bash command: ${decision.reason}` };
        }
        return undefined;
      });
    },
  };
}

export function createDelegationTurnLimit(maxTurns: number): InlineExtension {
  return {
    name: DELEGATION_TURN_LIMIT_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI): void => {
      let requests = 0;
      pi.on('before_agent_start', () => {
        requests = 0;
      });
      pi.on('turn_start', () => {
        requests += 1;
      });
      pi.on('tool_call', () => (requests < maxTurns
        ? undefined
        : {
          block: true,
          terminate: true,
          reason: `This subagent reached its ${maxTurns}-turn limit. The last assistant message is its final answer.`,
        }));
    },
  };
}
