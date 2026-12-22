import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type {
  BeforeAgentStartEvent,
  ContextEvent,
  ContextEventResult,
  ExtensionAPI,
  ExtensionContext,
  InlineExtension,
  SessionEntry,
  ToolCallEvent,
  ToolCallEventResult,
  ToolResultEvent,
} from '@earendil-works/pi-coding-agent';
import { isToolCallEventType } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import { isString } from '../../shared/object-guards.js';
import { checkReadOnlyBashCommand } from '../read-only-bash.js';
import { PLAN_MODE_SECTION, PLAN_MODE_GUIDANCE, buildPlanContextBlock } from './guidance.js';
import {
  checkPlanWritePath,
  ensureVerifiedPlanParentDir,
  extractWriteEditTargetPath,
} from './path-guard.js';
import {
  PLAN_MODE_ENTRY_TYPE,
  PLAN_SUPPRESSED_ENTRY_TYPE,
  derivePlanBranchState,
  readAndHashPlanFile,
} from './state.js';

export const PLAN_MODE_EXTENSION_NAME = 'pialo-plan-mode';
export const PLAN_CONTEXT_CUSTOM_TYPE = 'pialo:plan-context';

export const PLAN_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'grep',
  'find',
  'ls',
  'ask_user_question',
  'tool_search',
  'skill_search',
]);

export const PLAN_GUARDED_TOOLS: ReadonlySet<string> = new Set([
  'write',
  'edit',
  'bash',
  'codemode',
  'Agent',
  'subagent_list',
  'subagent_result',
  'subagent_send',
  'subagent_stop',
]);

export const isToolPermittedInPlanMode = (
  name: string,
  isHostApprovedReadOnlyTool?: (toolName: string) => boolean,
): boolean => (
  PLAN_READ_ONLY_TOOLS.has(name)
  || PLAN_GUARDED_TOOLS.has(name)
  || (isHostApprovedReadOnlyTool?.(name) === true)
);

export interface PlanModeExtensionDependencies {
  sessionId: string;
  getDirectory: () => string;
  getPlanDirectory: () => Promise<string>;
  isPluginEnabled: () => Promise<boolean>;
  isToolAllowedToRestore: (toolName: string) => Promise<boolean>;
  isHostApprovedReadOnlyTool?: (toolName: string) => boolean;
  consumePendingExecutionTurn?: (sessionId: string) => boolean;
  isExecutionTurnActive?: (sessionId: string) => boolean;
  onStateChanged: (sessionId: string, branch: readonly SessionEntry[]) => void;
  onAgentEnd?: (sessionId: string, branch: readonly SessionEntry[]) => void;
}

interface PendingWriteReservation {
  toolCallId: string;
  normalizedRelativePath: string;
  isFirstBind: boolean;
}

const suppressedDataSchema = z.object({
  suppressed: z.array(z.string()),
});

const sameToolList = (left: readonly string[], right: readonly string[]): boolean => (
  left.length === right.length && left.every((name) => right.includes(name))
);

// SAFETY: Pi's custom AgentMessage variant matches these exact fields.
const makeContextMessage = (content: string): AgentMessage => ({
  role: 'custom',
  customType: PLAN_CONTEXT_CUSTOM_TYPE,
  content,
  display: false,
  timestamp: Date.now(),
}) as AgentMessage;

const injectContextOnce = (messages: readonly AgentMessage[], content: string): ContextEventResult | undefined => {
  let startIndex = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'compactionSummary') {
      startIndex = index + 1;
      break;
    }
  }
  const tail = messages.slice(startIndex);
  if (tail.some((message) => message.role === 'custom' && message.customType === PLAN_CONTEXT_CUSTOM_TYPE && message.content === content)) {
    return undefined;
  }
  const filtered = messages.filter((message) => !(message.role === 'custom' && message.customType === PLAN_CONTEXT_CUSTOM_TYPE));
  const insertAt = Math.min(startIndex, filtered.length);
  return {
    messages: [
      ...filtered.slice(0, insertAt),
      makeContextMessage(content),
      ...filtered.slice(insertAt),
    ],
  };
};

const readPlanContext = (branch: readonly SessionEntry[]) => derivePlanBranchState(branch);

const restoreSuppressedTools = async (
  pi: ExtensionAPI,
  event: BeforeAgentStartEvent,
  branch: readonly SessionEntry[],
  isToolAllowedToRestore: (toolName: string) => Promise<boolean>,
): Promise<void> => {
  const derived = readPlanContext(branch);
  if (derived.suppressedTools.length === 0) return;
  const registered = new Set(pi.getAllTools().map((tool) => tool.name));
  const active = pi.getActiveTools();
  const restored: string[] = [];
  for (const name of derived.suppressedTools) {
    if (!registered.has(name) || active.includes(name)) continue;
    if (await isToolAllowedToRestore(name)) restored.push(name);
  }
  if (restored.length > 0) {
    const next = [...active, ...restored];
    pi.setActiveTools(next);
    event.systemPromptOptions.selectedTools = pi.getActiveTools();
  }
  pi.appendEntry(PLAN_SUPPRESSED_ENTRY_TYPE, { suppressed: [] });
};

const writePlanModeEntry = (
  pi: ExtensionAPI,
  derived: ReturnType<typeof derivePlanBranchState>,
  normalizedRelativePath: string,
  planRevision: number,
): void => {
  pi.appendEntry(PLAN_MODE_ENTRY_TYPE, {
    status: 'planning',
    branchEntryId: derived.branchEntryId,
    planPath: normalizedRelativePath,
    planRevision,
    updatedAt: Date.now(),
  });
};

export function createPlanModeExtension(dependencies: PlanModeExtensionDependencies): InlineExtension {
  return {
    name: PLAN_MODE_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI): void => {
      let pendingFirstBind: PendingWriteReservation | null = null;
      const pendingByCallId = new Map<string, PendingWriteReservation>();
      let executionTurnBypass = false;
      let cachedPlanDir = 'docs/plans';
      let cachedPluginEnabled = true;

      const clearReservations = (): void => {
        pendingFirstBind = null;
        pendingByCallId.clear();
      };

      const isProtected = (ctx: ExtensionContext): boolean => {
        if (executionTurnBypass || dependencies.isExecutionTurnActive?.(dependencies.sessionId) === true) {
          return false;
        }
        return readPlanContext(ctx.sessionManager.getBranch()).status === 'planning';
      };

      pi.on('before_agent_start', async (event, ctx) => {
        clearReservations();
        executionTurnBypass = dependencies.consumePendingExecutionTurn?.(dependencies.sessionId) === true;
        const branch = ctx.sessionManager.getBranch();
        if (executionTurnBypass) {
          delete event.systemPromptOptions.sections[PLAN_MODE_SECTION];
          await restoreSuppressedTools(pi, event, branch, dependencies.isToolAllowedToRestore);
          return undefined;
        }
        const derived = readPlanContext(branch);
        if (derived.status !== 'planning') {
          delete event.systemPromptOptions.sections[PLAN_MODE_SECTION];
          await restoreSuppressedTools(pi, event, branch, dependencies.isToolAllowedToRestore);
          return undefined;
        }
        try {
          cachedPlanDir = await dependencies.getPlanDirectory();
          cachedPluginEnabled = await dependencies.isPluginEnabled();
        } catch {
          cachedPluginEnabled = false;
        }
        const active = pi.getActiveTools();
        const allowed = active.filter((name) => isToolPermittedInPlanMode(name, dependencies.isHostApprovedReadOnlyTool));
        const newlySuppressed = active.filter((name) => !allowed.includes(name));
        if (!sameToolList(active, allowed)) {
          pi.setActiveTools(allowed);
          event.systemPromptOptions.selectedTools = pi.getActiveTools();
        }
        if (newlySuppressed.length > 0) {
          const merged = [...new Set([...derived.suppressedTools, ...newlySuppressed])];
          const parsedExisting = suppressedDataSchema.safeParse({ suppressed: derived.suppressedTools });
          const unchanged = parsedExisting.success && sameToolList(parsedExisting.data.suppressed, merged);
          if (!unchanged) pi.appendEntry(PLAN_SUPPRESSED_ENTRY_TYPE, { suppressed: merged });
        }
        event.systemPromptOptions.sections[PLAN_MODE_SECTION] = PLAN_MODE_GUIDANCE;
        return undefined;
      });

      pi.on('context', async (event: ContextEvent, ctx): Promise<ContextEventResult | undefined> => {
        if (!isProtected(ctx)) return undefined;
        const derived = readPlanContext(ctx.sessionManager.getBranch());
        let planDirectory = cachedPlanDir;
        let pluginEnabled = cachedPluginEnabled;
        try {
          planDirectory = await dependencies.getPlanDirectory();
          pluginEnabled = await dependencies.isPluginEnabled();
        } catch {
          pluginEnabled = false;
        }
        let mismatch: string | null = null;
        if (derived.planPath !== null) {
          const file = readAndHashPlanFile(dependencies.getDirectory(), planDirectory, derived.planPath);
          if (!file.ok && file.error.includes('outside')) mismatch = file.error;
        }
        const contextText = buildPlanContextBlock({
          planDirectory,
          planPath: derived.planPath,
          pluginDisabled: !pluginEnabled,
          planDirectoryMismatch: mismatch,
        });
        return injectContextOnce(event.messages, contextText);
      });

      pi.on('tool_call', async (event: ToolCallEvent, ctx): Promise<ToolCallEventResult | undefined> => {
        if (!isProtected(ctx)) return undefined;
        if (!isToolPermittedInPlanMode(event.toolName, dependencies.isHostApprovedReadOnlyTool)) {
          return {
            block: true,
            reason: `Tool "${event.toolName}" is disabled in Plan mode.`,
          };
        }
        if (isToolCallEventType('bash', event)) {
          const command = event.input.command;
          if (!isString(command)) {
            return { block: true, reason: 'Plan mode blocked bash command: command must be a string.' };
          }
          const decision = checkReadOnlyBashCommand(command);
          if (!decision.allowed) {
            return { block: true, reason: `Plan mode blocked bash command: ${decision.reason}` };
          }
          return undefined;
        }
        if (event.toolName === 'write' || event.toolName === 'edit') {
          let planDirectory: string;
          try {
            planDirectory = await dependencies.getPlanDirectory();
          } catch {
            return { block: true, reason: 'Plan mode could not verify the configured plan directory.' };
          }
          const extracted = extractWriteEditTargetPath(event.input);
          if (!extracted.ok) {
            return { block: true, reason: extracted.reason };
          }
          const derived = readPlanContext(ctx.sessionManager.getBranch());
          const effectiveBoundPath = derived.planPath ?? pendingFirstBind?.normalizedRelativePath ?? null;
          const decision = checkPlanWritePath({
            sessionDirectory: dependencies.getDirectory(),
            planDirectory,
            planPath: effectiveBoundPath,
            rawTargetPath: extracted.rawPath,
            toolName: event.toolName,
          });
          if (!decision.allowed) {
            return { block: true, reason: decision.reason };
          }
          const isFirstBind = derived.planPath === null && pendingFirstBind === null;
          if (event.toolName === 'write') {
            const ensured = ensureVerifiedPlanParentDir(
              dependencies.getDirectory(),
              planDirectory,
              decision.normalizedRelativePath,
            );
            if (!ensured.ok) {
              return { block: true, reason: ensured.reason };
            }
          }
          const reservation: PendingWriteReservation = {
            toolCallId: event.toolCallId,
            normalizedRelativePath: decision.normalizedRelativePath,
            isFirstBind,
          };
          pendingByCallId.set(event.toolCallId, reservation);
          if (isFirstBind) pendingFirstBind = reservation;
        }
        return undefined;
      });

      pi.on('tool_result', async (event: ToolResultEvent, ctx) => {
        const reservation = pendingByCallId.get(event.toolCallId);
        pendingByCallId.delete(event.toolCallId);
        if (!reservation) return undefined;
        if (pendingFirstBind?.toolCallId === event.toolCallId) {
          pendingFirstBind = null;
        }
        if (event.isError || !isProtected(ctx)) return undefined;
        if (event.toolName !== 'write' && event.toolName !== 'edit') return undefined;
        const derived = readPlanContext(ctx.sessionManager.getBranch());
        if (derived.status !== 'planning') return undefined;
        const target = derived.planPath ?? reservation.normalizedRelativePath;
        const nextRevision = derived.planPath === null ? 1 : derived.planRevision + 1;
        writePlanModeEntry(pi, derived, target, nextRevision);
        dependencies.onStateChanged(dependencies.sessionId, ctx.sessionManager.getBranch());
        return undefined;
      });

      pi.on('turn_end', (_event, ctx) => {
        dependencies.onStateChanged(dependencies.sessionId, ctx.sessionManager.getBranch());
        return undefined;
      });

      pi.on('agent_end', (_event, ctx) => {
        clearReservations();
        executionTurnBypass = false;
        const branch = ctx.sessionManager.getBranch();
        if (dependencies.onAgentEnd) dependencies.onAgentEnd(dependencies.sessionId, branch);
        else dependencies.onStateChanged(dependencies.sessionId, branch);
      });

      pi.on('session_tree', (_event, ctx) => {
        clearReservations();
        dependencies.onStateChanged(dependencies.sessionId, ctx.sessionManager.getBranch());
      });

      pi.on('session_start', (_event, ctx) => {
        clearReservations();
        dependencies.onStateChanged(dependencies.sessionId, ctx.sessionManager.getBranch());
      });
    },
  };
}
