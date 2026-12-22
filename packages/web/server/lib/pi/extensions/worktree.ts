import type { ToolCallEvent, ToolCallEventResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import { applyToolSettingGate, type ToolGateContext, type ToolGateEvent, type ToolLoadoutApi } from './tool-setting-gate.js';

export const WORKTREE_EXTENSION_NAME = 'pialo-worktree';
export const WORKTREE_TOOL_NAMES = ['enter_worktree', 'integrate_worktree'] as const;
const WORKTREE_TOOLS_ENTRY = 'pialo-worktree-tools';

const enterParameters = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    from: { type: 'string', minLength: 1, maxLength: 250 },
  },
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON Schema through TypeBox, whose schema type is structural.
const enterToolParameters = enterParameters as ToolDefinition['parameters'];

const integrateParameters = {
  type: 'object',
  properties: {
    target_branch: { type: 'string', minLength: 1, maxLength: 250 },
    delete_worktree: { type: 'boolean' },
  },
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON Schema through TypeBox, whose schema type is structural.
const integrateToolParameters = integrateParameters as ToolDefinition['parameters'];

const enterArguments = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  from: z.string().trim().min(1).max(250).optional(),
}).strict();

const integrateArguments = z.object({
  target_branch: z.string().trim().min(1).max(250).optional(),
  delete_worktree: z.boolean().optional(),
}).strict();

export interface EnterWorktreeInspection {
  dirty: boolean;
  files: readonly string[];
  totalFiles: number;
  dirtySubmodules: boolean;
  blockedReason?: string | undefined;
}

export type EnterWorktreeOutcome =
  | { ok: true; path: string; branch: string; carriedChanges: boolean }
  | { ok: false; message: string };

export interface IntegrateWorktreePlan {
  sourceBranch: string;
  targetBranch: string;
  worktreePath: string;
  commits: readonly string[];
  summaries: readonly string[];
}

export type IntegrateWorktreePlanResult =
  | { kind: 'ready'; plan: IntegrateWorktreePlan }
  | { kind: 'noop'; message: string }
  | { kind: 'error'; message: string };

export type IntegrateWorktreeOutcome =
  | { kind: 'success'; moved: number; deleteWorktree: boolean }
  | { kind: 'conflict'; files: readonly string[]; message: string }
  | { kind: 'noop'; message: string }
  | { kind: 'failed'; message: string };

export interface EnterWorktreeRequest {
  name?: string;
  from?: string;
  carryChanges: boolean;
}

export interface IntegratePlanRequest {
  targetBranch?: string;
}

export interface WorktreeToolUi {
  select?: ((title: string, message: string, options: string[]) => Promise<string | undefined>) | undefined;
  confirm?: ((title: string, message: string) => Promise<boolean>) | undefined;
}

export interface WorktreeExtensionDependencies {
  isEnabled: () => Promise<boolean>;
  isInPlanMode?: () => boolean;
  hasPendingTransition: () => boolean;
  isAutomatedTurn: () => boolean;
  hasActiveClient: () => boolean;
  ui: WorktreeToolUi;
  inspect: () => Promise<EnterWorktreeInspection>;
  enter: (input: EnterWorktreeRequest) => Promise<EnterWorktreeOutcome>;
  planIntegrate: (input: IntegratePlanRequest) => Promise<IntegrateWorktreePlanResult>;
  integrate: (
    plan: IntegrateWorktreePlan,
    input: { deleteWorktree: boolean },
  ) => Promise<IntegrateWorktreeOutcome>;
  log?: { warn: (message: string, error?: Error) => void } | undefined;
}

export interface WorktreeExtensionApi extends ToolLoadoutApi {
  registerTool: (tool: ToolDefinition) => void;
  on(event: 'before_agent_start', handler: (event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>): void;
  on(event: 'tool_call', handler: (event: ToolCallEvent, ctx: ToolGateContext) => Promise<ToolCallEventResult | undefined>): void;
}

interface WorktreeToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: unknown;
  isError?: true;
  terminate?: boolean;
}

const textResult = <Details>(text: string, details: Details): WorktreeToolResult => ({
  content: [{ type: 'text' as const, text }],
  details,
});

const failure = (tool: string, message: string): WorktreeToolResult => ({
  content: [{ type: 'text' as const, text: `${tool} failed: ${message}` }],
  details: { error: message },
  isError: true,
});

const CHOICE_MOVE_ONLY = 'Move session only';
const CHOICE_MOVE_AND_CARRY = 'Move session and carry all changes';
const CHOICE_CANCEL = 'Cancel';

const dirtyMessageOf = (inspection: EnterWorktreeInspection): string => {
  const shown = inspection.files.map((file) => `  ${file}`).join('\n');
  const more = inspection.totalFiles > inspection.files.length
    ? `\n  …and ${inspection.totalFiles - inspection.files.length} more`
    : '';
  const submodules = inspection.dirtySubmodules
    ? '\nA submodule has uncommitted changes; they cannot be carried automatically.'
    : '';
  return `${inspection.totalFiles} file(s) have uncommitted changes:\n${shown}${more}${submodules}`;
};

export const createWorktreeExtension = (dependencies: WorktreeExtensionDependencies) => (
  (pi: WorktreeExtensionApi): void => {
    const isEnabled = () => dependencies.isEnabled();

    const enterWorktree = async (
      _toolCallId: string,
      rawArguments: z.input<typeof enterArguments>,
    ): Promise<WorktreeToolResult> => {
      if (!(await isEnabled())) return failure('enter_worktree', 'The worktree tool is turned off in settings');
      const parsed = enterArguments.safeParse(rawArguments);
      if (!parsed.success) {
        return failure('enter_worktree', parsed.error.issues.map((issue) => issue.message).join('; '));
      }
      try {
        const inspection = await dependencies.inspect();
        if (inspection.blockedReason !== undefined) {
          return failure('enter_worktree', inspection.blockedReason);
        }
        let carryChanges = false;
        if (inspection.dirty) {
          if (dependencies.isAutomatedTurn() || !dependencies.hasActiveClient() || dependencies.ui.select === undefined) {
            return failure(
              'enter_worktree',
              'Uncommitted changes need an interactive choice; commit or stash them first',
            );
          }
          const choices = inspection.dirtySubmodules
            ? [CHOICE_MOVE_ONLY, CHOICE_CANCEL]
            : [CHOICE_MOVE_ONLY, CHOICE_MOVE_AND_CARRY, CHOICE_CANCEL];
          const choice = await dependencies.ui.select(
            'Uncommitted changes in current workspace',
            dirtyMessageOf(inspection),
            choices,
          );
          if (choice === undefined || choice === CHOICE_CANCEL) {
            return textResult('The move was cancelled; no worktree was created.', { cancelled: true });
          }
          carryChanges = choice === CHOICE_MOVE_AND_CARRY;
        }
        const enterInput: EnterWorktreeRequest = { carryChanges };
        if (parsed.data.name !== undefined) enterInput.name = parsed.data.name;
        if (parsed.data.from !== undefined) enterInput.from = parsed.data.from;
        const outcome = await dependencies.enter(enterInput);
        if (!outcome.ok) return failure('enter_worktree', outcome.message);
        return {
          content: [{
            type: 'text',
            text: `Created worktree ${outcome.path} on branch ${outcome.branch}. The session moves there now.`,
          }],
          details: outcome,
          terminate: true,
        };
      } catch (error) {
        return failure('enter_worktree', error instanceof Error ? error.message : String(error));
      }
    };

    const integrateWorktree = async (
      _toolCallId: string,
      rawArguments: z.input<typeof integrateArguments>,
    ): Promise<WorktreeToolResult> => {
      if (!(await isEnabled())) return failure('integrate_worktree', 'The worktree tool is turned off in settings');
      const parsed = integrateArguments.safeParse(rawArguments);
      if (!parsed.success) {
        return failure('integrate_worktree', parsed.error.issues.map((issue) => issue.message).join('; '));
      }
      if (dependencies.isAutomatedTurn() || !dependencies.hasActiveClient()) {
        return failure('integrate_worktree', 'Integrating a worktree needs an interactive confirmation');
      }
      try {
        const planInput: IntegratePlanRequest = {};
        if (parsed.data.target_branch !== undefined) planInput.targetBranch = parsed.data.target_branch;
        const planned = await dependencies.planIntegrate(planInput);
        if (planned.kind === 'error') return failure('integrate_worktree', planned.message);
        if (planned.kind === 'noop') return textResult(planned.message, { kind: 'noop' });
        if (dependencies.ui.confirm === undefined) {
          return failure('integrate_worktree', 'Integrating a worktree needs an interactive confirmation');
        }
        const deleteWorktree = parsed.data.delete_worktree !== false;
        const lines = [
          `Source branch: ${planned.plan.sourceBranch}`,
          `Target branch: ${planned.plan.targetBranch}`,
          `Commits to integrate: ${planned.plan.commits.length}`,
          ...planned.plan.summaries.slice(0, 5).map((summary) => `  ${summary}`),
          deleteWorktree
            ? 'After integrating, the worktree and its local branch are removed and the session moves back.'
            : 'The worktree is kept after integrating.',
        ];
        const confirmed = await dependencies.ui.confirm(
          `Integrate ${planned.plan.sourceBranch} into ${planned.plan.targetBranch}?`,
          lines.join('\n'),
        );
        if (!confirmed) return textResult('The integration was cancelled.', { cancelled: true });
        const outcome = await dependencies.integrate(planned.plan, { deleteWorktree });
        if (outcome.kind === 'success') {
          return textResult(
            `Integrated ${outcome.moved} commit(s) into ${planned.plan.targetBranch}.`
              + (outcome.deleteWorktree ? ' The worktree is cleaned up after this turn.' : ' The worktree was kept.'),
            outcome,
          );
        }
        if (outcome.kind === 'conflict') {
          return failure(
            'integrate_worktree',
            `${outcome.message} Resolve the conflicts in the Git panel; the worktree is kept.`,
          );
        }
        if (outcome.kind === 'noop') return textResult(outcome.message, outcome);
        return failure('integrate_worktree', outcome.message);
      } catch (error) {
        return failure('integrate_worktree', error instanceof Error ? error.message : String(error));
      }
    };

    pi.registerTool({
      name: 'enter_worktree',
      label: 'Enter a worktree',
      description:
        'Create a managed git worktree for this session and move the session into it at the end of the turn. '
        + 'Use it when the user asks to continue work in an isolated worktree.',
      promptSnippet: 'Create a managed git worktree and continue this session inside it.',
      promptGuidelines: [
        'Call enter_worktree when the user asks to continue the current work in a separate worktree; the session moves there after this turn.',
        'enter_worktree asks the user how to handle uncommitted changes; never discard their changes to avoid the question.',
      ],
      parameters: enterToolParameters,
      executionMode: 'sequential',
      execute: enterWorktree,
    });

    pi.registerTool({
      name: 'integrate_worktree',
      label: 'Integrate the worktree',
      description:
        'Integrate the current linked worktree back into a target branch after the user confirms. '
        + 'Use it only when the session runs inside a linked worktree.',
      promptSnippet: 'Integrate this session\'s worktree commits back into a target branch after confirmation.',
      promptGuidelines: [
        'Call integrate_worktree only when the session runs inside a linked worktree and the user asks to merge it back.',
        'integrate_worktree always asks the user to confirm the source branch, target branch and commits before it touches git.',
      ],
      parameters: integrateToolParameters,
      executionMode: 'sequential',
      execute: integrateWorktree,
    });

    pi.on('tool_call', async (): Promise<ToolCallEventResult | undefined> => {
      if (!dependencies.hasPendingTransition()) return undefined;
      return {
        block: true,
        terminate: true,
        reason: 'The session is moving to its worktree; no further tools run in this turn.',
      };
    });

    pi.on('before_agent_start', async (event, ctx): Promise<void> => {
      try {
        const gate: Parameters<typeof applyToolSettingGate>[3] = {
          enabled: isEnabled(),
          toolNames: [...WORKTREE_TOOL_NAMES],
          entryType: WORKTREE_TOOLS_ENTRY,
        };
        if (dependencies.isInPlanMode) gate.skipRestore = dependencies.isInPlanMode;
        await applyToolSettingGate(pi, event, ctx, gate);
      } catch (error) {
        dependencies.log?.warn('Worktree tool gate failed', error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
);
