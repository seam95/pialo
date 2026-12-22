import type {
  AgentSession,
  AgentToolUpdateCallback,
  ExtensionAPI,
  ModelRuntime,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type {
  AgentDefinitionsSnapshot,
  ResolvedDelegationConfig,
  SubagentExecutionResult,
  SubagentProgress,
  SubagentStatus,
  SubagentStoppedBy,
  ThinkingLevel,
  TranscriptMessage,
  WireSubagentSummary,
} from '@pialo/contracts';

import { isNumber, isRecord, isString } from '../shared/object-guards.js';
import { DELEGATION_TOOL_NAMES, delegationToolDescription, resolveDelegationConfig } from './delegation-config.js';
import { PiHostError } from './errors.js';
import { formatSubagentHandback, formatSubagentProgress } from './subagent-handback.js';

const THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const SUBAGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED_NAMES = /^(main|parent|user)$/i;
const [AGENT_TOOL, RESULT_TOOL, SEND_TOOL, LIST_TOOL, STOP_TOOL] = DELEGATION_TOOL_NAMES;

export interface SubagentParent {
  session: AgentSession;
  runtime: ModelRuntime;
}

export interface StartSubagentInput {
  parentSessionId: string;
  directory: string;
  task: string;
  description: string;
  background: boolean;
  config: ResolvedDelegationConfig;
  name?: string | undefined;
  toolCallId?: string | undefined;
  contextMode?: 'fresh' | 'fork' | undefined;
  isolation?: 'worktree' | undefined;
}

export interface ResumeSubagentInput {
  parentSessionId: string;
  childSessionId: string;
  task: string;
  description?: string | undefined;
  model?: string | undefined;
  thinking?: ThinkingLevel | undefined;
  background?: boolean | undefined;
}

export interface SendSubagentInput {
  parentSessionId: string;
  target: string;
  message: string;
  delivery?: 'steer' | 'follow_up' | undefined;
  model?: string | undefined;
  thinking?: ThinkingLevel | undefined;
  background?: boolean | undefined;
}

export interface ForegroundTicket {
  released: boolean;
  sessionId: string;
}

export interface SubagentRun {
  childSessionId: string;
  executionId: string;
  summary: WireSubagentSummary;
  entries: TranscriptMessage[];
  completed: Promise<void> | null;
  delivery?: 'active' | 'queued' | 'resumed_background';
}

export interface SubagentResultSnapshot {
  result: SubagentExecutionResult;
  settled: boolean;
}

export interface SubagentResultRead {
  toolCallId: string;
  executionId: string;
  report: string;
  signal?: AbortSignal | undefined;
}

export interface SubagentToolsDependencies {
  disabled: () => boolean;
  getParent: (sessionId: string) => SubagentParent | undefined;
  loadDefinitions: (sessionId: string, directory: string) => Promise<AgentDefinitionsSnapshot>;
  start: (input: StartSubagentInput) => Promise<SubagentRun>;
  resume: (input: ResumeSubagentInput) => Promise<SubagentRun>;
  readResult: (sessionId: string, childSessionId: string, executionId?: string) => Promise<SubagentResultSnapshot | null>;
  trackResultRead: (read: SubagentResultRead) => void;
  resolve: (sessionId: string, target: string) => Promise<WireSubagentSummary | null>;
  listAll: (sessionId: string) => Promise<WireSubagentSummary[]>;
  progress: (sessionId: string, childSessionId: string, executionId?: string, tailSteps?: number) => SubagentProgress | null;
  historyReadable: (sessionId: string) => Promise<boolean>;
  send: (input: SendSubagentInput) => Promise<SubagentRun>;
  expectForeground: (sessionId: string) => ForegroundTicket;
  holdForeground: (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
  ) => Promise<'settled' | 'backgrounded'>;
  waitForExecution: (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
    signal?: AbortSignal,
  ) => Promise<'settled' | 'backgrounded' | 'aborted'>;
  releaseForeground: (executionId: string, ticket: ForegroundTicket) => void;
  stop: (sessionId: string, childSessionId: string, executionId?: string, stoppedBy?: 'agent' | 'user' | 'system') => boolean;
  publishResources: (sessionId: string) => void;
}

const agentParameters = {
  type: 'object',
  properties: {
    role: { type: 'string' },
    task: { type: 'string' },
    description: { type: 'string', description: 'A short label of three to eight words for the task card and notifications.' },
    name: { type: 'string', description: 'A short address for subagent in this session. Letters, digits, dots, underscores and dashes; up to 64 characters. main, parent and user are reserved.' },
    context: { type: 'string', enum: ['fresh', 'fork'], description: 'fresh starts with only the task. fork starts from this conversation up to the dispatch point.' },
    isolation: { type: 'string', enum: ['worktree'], description: 'Runs the subagent in its own git worktree. A clean worktree is removed at the end; one with changes is kept and reported.' },
    model: { type: 'string', description: 'Written as provider/modelId. Defaults to the role model, then the parent session model.' },
    thinking: { type: 'string', enum: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], description: 'Defaults to the role setting, then the parent session level.' },
    run_in_background: { type: 'boolean', description: 'Subagents run in the background by default, and a notification arrives when one completes. Pass false only when your very next action depends on the result and nothing else could usefully happen while it runs; otherwise leave it in the background so the user can interject. Never predict a pending subagent result: the notification is never something you write yourself, and if the user asks before it arrives, say it is still running.' },
    resumeChildSessionId: { type: 'string', description: 'Runs one more task in an earlier subagent session. role cannot be combined with this.' },
  },
  required: ['task'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const agentToolParameters = agentParameters as ToolDefinition['parameters'];

const resultParameters = {
  type: 'object',
  properties: {
    target: { type: 'string', description: 'A subagent name or childSessionId.' },
    execution_id: { type: 'string', description: 'Reads one earlier run. Defaults to the latest run.' },
    wait: { type: 'boolean', description: 'Block until the current run settles and return its final report instead of live progress. Defaults to false.' },
    tail_steps: { type: 'number', description: 'Steps shown for a running subagent. Defaults to 10 and accepts 1 to 30.' },
  },
  required: ['target'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const resultToolParameters = resultParameters as ToolDefinition['parameters'];

const listParameters = {
  type: 'object',
  properties: {
    include_completed: { type: 'boolean', description: 'Include finished subagents. Defaults to true.' },
  },
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const listToolParameters = listParameters as ToolDefinition['parameters'];

const stopParameters = {
  type: 'object',
  properties: {
    target: { type: 'string', description: 'A subagent name or childSessionId.' },
    execution_id: { type: 'string', description: 'Stops only when this is still the active run.' },
  },
  required: ['target'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const stopToolParameters = stopParameters as ToolDefinition['parameters'];

const sendParameters = {
  type: 'object',
  properties: {
    target: { type: 'string', description: 'A subagent name or childSessionId.' },
    message: { type: 'string', description: 'A correction for a running subagent, or the task for a new run.' },
    delivery: { type: 'string', enum: ['steer', 'follow_up'], description: 'steer acts at the next safe boundary; follow_up waits for the current turn to finish. Defaults to steer.' },
    model: { type: 'string', description: 'Only for a finished subagent; a running subagent keeps its model.' },
    thinking: { type: 'string', enum: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], description: 'Only for a finished subagent.' },
    run_in_background: { type: 'boolean', description: 'Only for a finished subagent. Defaults to true.' },
  },
  required: ['target', 'message'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const sendToolParameters = sendParameters as ToolDefinition['parameters'];

interface SubagentToolDetails {
  kind?: 'subagent' | 'subsession';
  childSessionId?: string;
  executionId?: string;
  name?: string;
  status?: SubagentStatus;
  stoppedBy?: SubagentStoppedBy;
  background?: boolean;
  backgrounded?: boolean;
  live?: boolean;
  toolUses?: number;
  worktreePath?: string;
  worktreeBranch?: string;
  delivery?: 'active' | 'queued' | 'resumed_background';
  wakeWhenDone?: boolean;
  subagents?: WireSubagentSummary[];
}

export interface SubagentToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: SubagentToolDetails;
  isError?: true;
}

const unavailable = { content: [{ type: 'text' as const, text: 'Subagent delegation is unavailable for this turn.' }], details: {}, isError: true as const };
const UNKNOWN_SUBAGENT_TARGET = 'Unknown subagent. Pass a subagent name or childSessionId, or call subagent_list to find it.';

const fail = (text: string): SubagentToolResult => ({
  content: [{ type: 'text' as const, text }],
  details: {},
  isError: true as const,
});

const durationOf = (summary: WireSubagentSummary): number => summary.durationMs
  ?? Math.max(0, (summary.endedAt ?? Date.now()) - summary.startedAt);

const activeStatus = (summary: WireSubagentSummary): boolean =>
  summary.status === 'queued' || summary.status === 'running';

function toolError(error: Error | string, fallback: string): SubagentToolResult {
  return fail(error instanceof PiHostError ? error.message : fallback);
}

export function registerSubagentTools(
  pi: ExtensionAPI,
  parentSessionId: string,
  directory: string,
  dependencies: SubagentToolsDependencies,
): void {
  const configOf = async (args: {
    role?: unknown;
    model?: unknown;
    thinking?: unknown;
  }): Promise<ResolvedDelegationConfig> => {
    const parent = dependencies.getParent(parentSessionId);
    const parentModel = parent?.session.model;
    if (!parent || !parentModel) throw new PiHostError('INVALID_PARAMS', 'The parent session has no model.');
    return resolveDelegationConfig({
      definitions: await dependencies.loadDefinitions(parentSessionId, directory),
      role: isString(args.role) ? args.role : undefined,
      model: isString(args.model) ? args.model : undefined,
      thinking: THINKING_LEVELS.find((level) => level === args.thinking),
      parent: {
        model: { provider: parentModel.provider, id: parentModel.id },
        thinking: parent.session.thinkingLevel,
        activeTools: parent.session.getActiveToolNames(),
      },
      models: parent.runtime.getAvailableSnapshot(),
    });
  };

  const backgroundReceiptLines = (run: SubagentRun, intro: string, waitNotice: string): string[] => {
    const summary = run.summary;
    const target = summary.name ?? run.childSessionId;
    return [
      intro,
      'This receipt is internal metadata. Do not repeat these ids to the user.',
      `childSessionId: ${run.childSessionId}`,
      ...(summary.name !== undefined ? [`name: ${summary.name}`] : []),
      `executionId: ${run.executionId}`,
      waitNotice,
      `Use target "${target}" with subagent_result for progress, subagent_send to correct it, and subagent_stop to stop it.`,
    ];
  };

  const awaitForeground = async (
    run: SubagentRun,
    signal: AbortSignal | undefined,
    onUpdate: AgentToolUpdateCallback<unknown> | undefined,
    ticket: ForegroundTicket,
  ): Promise<SubagentToolResult> => {
    const summary = run.summary;
    const updateDetails: SubagentToolDetails = {
      childSessionId: run.childSessionId,
      executionId: run.executionId,
      status: summary.status,
    };
    if (summary.name !== undefined) updateDetails.name = summary.name;
    onUpdate?.({ content: [{ type: 'text', text: '' }], details: updateDetails });
    const handleAbort = () => {
      dependencies.stop(parentSessionId, run.childSessionId, run.executionId, 'user');
      dependencies.publishResources(parentSessionId);
    };
    if (signal?.aborted) handleAbort();
    else signal?.addEventListener('abort', handleAbort, { once: true });
    const outcome = await dependencies.holdForeground(parentSessionId, run.childSessionId, run.executionId, ticket);
    signal?.removeEventListener('abort', handleAbort);
    dependencies.releaseForeground(run.executionId, ticket);
    if (outcome === 'backgrounded') {
      return {
        content: [{
          type: 'text' as const,
          text: backgroundReceiptLines(
            run,
            `Subagent "${summary.description}" moved to the background because the user sent a new message.`,
            'A <task-notification> arrives when it settles; do not guess the outcome.',
          ).join('\n'),
        }],
        details: {
          kind: 'subagent',
          childSessionId: run.childSessionId,
          executionId: run.executionId,
          status: summary.status,
          background: true,
          backgrounded: true,
        },
      };
    }
    if (dependencies.disabled()) {
      return {
        content: [{ type: 'text' as const, text: 'This subagent run is available in session history.' }],
        details: {
          childSessionId: run.childSessionId,
          executionId: run.executionId,
          status: summary.status,
        },
        isError: true as const,
      };
    }
    const execution = (await dependencies.readResult(parentSessionId, run.childSessionId, run.executionId))?.result;
    const details: SubagentToolDetails = {
      childSessionId: run.childSessionId,
      executionId: run.executionId,
      status: summary.status,
    };
    if (summary.name !== undefined) details.name = summary.name;
    if (summary.stoppedBy !== undefined) details.stoppedBy = summary.stoppedBy;
    if (execution?.worktree !== undefined) {
      details.worktreePath = execution.worktree.path;
      if (execution.worktree.branch !== null) details.worktreeBranch = execution.worktree.branch;
    }
    const text = execution
      ? formatSubagentHandback(execution)
      : summary.error ?? `Subagent finished with ${summary.status}.`;
    const result: SubagentToolResult = { content: [{ type: 'text', text }], details };
    if (summary.status === 'failed') result.isError = true;
    return result;
  };

  const backgroundReceipt = (run: SubagentRun, resumed: boolean): SubagentToolResult => {
    const summary = run.summary;
    const details: SubagentToolDetails = {
      kind: 'subagent',
      childSessionId: run.childSessionId,
      executionId: run.executionId,
      background: true,
    };
    if (summary.name !== undefined) details.name = summary.name;
    return {
      content: [{
        type: 'text',
        text: backgroundReceiptLines(
          run,
          `Subagent "${summary.description}" ${resumed ? 'resumed' : 'started'} in the background.`,
          'No result exists yet. Read the final report with subagent_result once it settles, or wait for its <task-notification>. Do not guess the outcome.',
        ).join('\n'),
      }],
      details,
    };
  };

  pi.registerTool<typeof agentParameters, unknown>({
    name: AGENT_TOOL,
    label: 'Subagent',
    description: delegationToolDescription(AGENT_TOOL),
    parameters: agentToolParameters,
    async execute(_toolCallId, rawArguments, signal, onUpdate) {
      if (dependencies.disabled()) return unavailable;
      // SAFETY: the tool schema validates these argument fields before execute runs.
      const args = rawArguments as {
        role?: string;
        task?: string;
        description?: string;
        name?: string;
        model?: string;
        thinking?: string;
        run_in_background?: boolean;
        resumeChildSessionId?: string;
        context?: string;
        isolation?: string;
      };
      const task = isString(args.task) ? args.task.trim() : '';
      if (task.length === 0) return fail('A task is required.');
      if (dependencies.disabled()) return unavailable;
      const resumeChildSessionId = isString(args.resumeChildSessionId) ? args.resumeChildSessionId : undefined;
      const name = isString(args.name) ? args.name.trim() : undefined;
      if (name !== undefined) {
        if (!SUBAGENT_NAME.test(name)) {
          return fail('A subagent name starts with a letter or digit and uses up to 64 letters, digits, dots, underscores or dashes.');
        }
        if (RESERVED_NAMES.test(name)) return fail(`"${name}" is a reserved name. Choose another name.`);
      }
      if (resumeChildSessionId !== undefined && (isString(args.role) || name !== undefined)) {
        return fail('role and name cannot be combined with resumeChildSessionId.');
      }
      if (resumeChildSessionId !== undefined && args.context === 'fork') {
        return fail('context cannot be combined with resumeChildSessionId.');
      }
      if (resumeChildSessionId !== undefined && args.isolation !== undefined) {
        return fail('isolation cannot be combined with resumeChildSessionId.');
      }
      const foregroundTicket = args.run_in_background === false
        ? dependencies.expectForeground(parentSessionId)
        : undefined;
      let run: SubagentRun;
      try {
        run = resumeChildSessionId !== undefined
          ? await dependencies.resume({
            parentSessionId,
            childSessionId: resumeChildSessionId,
            task,
            description: isString(args.description) ? args.description : '',
            model: isString(args.model) ? args.model : undefined,
            thinking: THINKING_LEVELS.find((level) => level === args.thinking),
            background: args.run_in_background !== false,
          })
          : await dependencies.start({
            parentSessionId,
            directory,
            task,
            description: isString(args.description) ? args.description : '',
            background: args.run_in_background !== false,
            config: await configOf(args),
            name,
            toolCallId: _toolCallId,
            contextMode: args.context === 'fork' ? 'fork' : 'fresh',
            isolation: args.isolation === 'worktree' ? 'worktree' : undefined,
          });
      } catch (error) {
        if (foregroundTicket !== undefined) dependencies.releaseForeground('', foregroundTicket);
        return toolError(error instanceof Error ? error : String(error), 'The task could not be prepared for a subagent.');
      }
      if (dependencies.disabled()) {
        if (foregroundTicket !== undefined) dependencies.releaseForeground('', foregroundTicket);
        return unavailable;
      }
      if (args.run_in_background !== false) return backgroundReceipt(run, resumeChildSessionId !== undefined);
      return awaitForeground(run, signal, onUpdate, foregroundTicket ?? dependencies.expectForeground(parentSessionId));
    },
  });

  pi.registerTool<typeof resultToolParameters, unknown>({
    name: RESULT_TOOL,
    label: 'Subagent result',
    description: delegationToolDescription(RESULT_TOOL),
    parameters: resultToolParameters,
    async execute(_toolCallId, rawArguments, signal) {
      if (dependencies.disabled()) return unavailable;
      const target = isRecord(rawArguments) && isString(rawArguments.target) ? rawArguments.target : '';
      const executionId = isRecord(rawArguments) && isString(rawArguments.execution_id) ? rawArguments.execution_id : undefined;
      const wait = isRecord(rawArguments) && rawArguments.wait === true;
      const tailSteps = isRecord(rawArguments) && isNumber(rawArguments.tail_steps)
        ? rawArguments.tail_steps
        : undefined;
      const summary = await dependencies.resolve(parentSessionId, target);
      if (!summary) return fail(UNKNOWN_SUBAGENT_TARGET);
      const details: SubagentToolDetails = {
        childSessionId: summary.childSessionId,
        executionId: executionId ?? summary.executionId,
        status: summary.status,
      };
      if (summary.name !== undefined) details.name = summary.name;
      const live = dependencies.progress(parentSessionId, summary.childSessionId, executionId, tailSteps);
      if (live && activeStatus(live.summary) && !wait) {
        details.status = live.summary.status;
        details.live = true;
        details.toolUses = live.toolUses;
        return {
          content: [{ type: 'text' as const, text: formatSubagentProgress(live) }],
          details,
        };
      }
      const readFinal = async (requestedExecutionId: string | undefined): Promise<SubagentToolResult> => {
        const snapshot = await dependencies.readResult(parentSessionId, summary.childSessionId, requestedExecutionId);
        if (dependencies.disabled()) return unavailable;
        if (!snapshot) return fail('Unknown subagent or execution.');
        const result = snapshot.result;
        details.status = result.execution.status;
        details.childSessionId = result.childSessionId;
        const actualExecutionId = result.execution.executionId;
        if (actualExecutionId !== undefined) details.executionId = actualExecutionId;
        if (result.execution.stoppedBy !== undefined) details.stoppedBy = result.execution.stoppedBy;
        if (result.worktree !== undefined) {
          details.worktreePath = result.worktree.path;
          if (result.worktree.branch !== null) details.worktreeBranch = result.worktree.branch;
        }
        const text = formatSubagentHandback(result);
        if (actualExecutionId !== undefined && snapshot.settled) {
          dependencies.trackResultRead({
            toolCallId: _toolCallId,
            executionId: actualExecutionId,
            report: text,
            signal,
          });
        }
        return {
          content: [{ type: 'text' as const, text }],
          details,
        };
      };
      if (wait && live !== null) {
        const targetExecutionId = live.summary.executionId ?? executionId ?? '';
        const ticket = dependencies.expectForeground(parentSessionId);
        let outcome: 'settled' | 'backgrounded' | 'aborted';
        try {
          outcome = await dependencies.waitForExecution(parentSessionId, summary.childSessionId, targetExecutionId, ticket, signal);
        } finally {
          dependencies.releaseForeground(targetExecutionId, ticket);
        }
        if (dependencies.disabled()) return unavailable;
        if (outcome === 'settled') return await readFinal(targetExecutionId || undefined);
        const refreshed = dependencies.progress(parentSessionId, summary.childSessionId, targetExecutionId || executionId, tailSteps);
        const latest = refreshed ?? live;
        details.live = true;
        details.executionId = targetExecutionId || latest.summary.executionId;
        if (outcome === 'backgrounded') details.backgrounded = true;
        details.status = latest.summary.status;
        details.toolUses = latest.toolUses;
        const note = outcome === 'backgrounded'
          ? 'The subagent moved back to the background while you were waiting. The <task-notification> arrives when it finishes.'
          : 'The wait was cancelled. The subagent keeps running in the background; the <task-notification> still arrives when it finishes.';
        return {
          content: [{ type: 'text' as const, text: `${formatSubagentProgress(latest)}\n\n${note}` }],
          details,
        };
      }
      return await readFinal(executionId);
    },
  });

  pi.registerTool<typeof listToolParameters, unknown>({
    name: LIST_TOOL,
    label: 'Subagent list',
    description: delegationToolDescription(LIST_TOOL),
    parameters: listToolParameters,
    async execute(_toolCallId, rawArguments) {
      if (dependencies.disabled()) return unavailable;
      const includeCompleted = !(isRecord(rawArguments) && rawArguments.include_completed === false);
      const all = await dependencies.listAll(parentSessionId);
      if (dependencies.disabled()) return unavailable;
      const items = includeCompleted ? all : all.filter(activeStatus);
      const readable = await dependencies.historyReadable(parentSessionId);
      if (items.length === 0) {
        return {
          content: [{
            type: 'text' as const,
            text: readable ? 'No subagents in this session.' : 'Session history could not be read; only in-memory tasks are available.',
          }],
          details: {},
        };
      }
      const counts = new Map<string, number>();
      for (const item of items) {
        if (item.name === undefined) continue;
        counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
      }
      const lines = items.map((item) => {
        const address = item.name === undefined
          ? item.childSessionId
          : (counts.get(item.name) ?? 0) > 1
            ? `${item.name} [${item.childSessionId}]`
            : `${item.name} (${item.childSessionId})`;
        const fields = [
          address,
          `status=${item.status}`,
          `role=${item.role}`,
          `executionId=${item.executionId ?? 'none'}`,
          `tools=${item.toolUses ?? 0}`,
          `elapsed=${durationOf(item)}ms`,
          `description=${JSON.stringify(item.description)}`,
        ];
        if (item.worktree !== undefined) {
          fields.push(`worktree=${item.worktree.branch ?? 'detached'} at ${item.worktree.path}`);
        }
        if (item.promotedSessionId !== undefined) fields.push(`promoted=${item.promotedSessionId}`);
        return `- ${fields.join(' ')}`;
      });
      const prefix = readable ? '' : 'Session history could not be read; only in-memory tasks are listed.\n';
      return { content: [{ type: 'text' as const, text: `${prefix}${lines.join('\n')}` }], details: { subagents: items } };
    },
  });

  pi.registerTool<typeof stopToolParameters, unknown>({
    name: STOP_TOOL,
    label: 'Subagent stop',
    description: delegationToolDescription(STOP_TOOL),
    parameters: stopToolParameters,
    async execute(_toolCallId, rawArguments) {
      if (dependencies.disabled()) return unavailable;
      const target = isRecord(rawArguments) && isString(rawArguments.target) ? rawArguments.target : '';
      const executionId = isRecord(rawArguments) && isString(rawArguments.execution_id) ? rawArguments.execution_id : undefined;
      const summary = await dependencies.resolve(parentSessionId, target);
      if (!summary) return fail(UNKNOWN_SUBAGENT_TARGET);
      if (!activeStatus(summary)) {
        return {
          content: [{ type: 'text' as const, text: `Subagent "${summary.description}" already finished with status ${summary.status}.` }],
          details: {
            childSessionId: summary.childSessionId,
            executionId: summary.executionId,
            status: summary.status,
            name: summary.name,
          },
        };
      }
      try {
        dependencies.stop(parentSessionId, summary.childSessionId, executionId, 'agent');
      } catch (error) {
        return toolError(error instanceof Error ? error : String(error), 'The subagent could not be stopped.');
      }
      if (dependencies.disabled()) return unavailable;
      dependencies.publishResources(parentSessionId);
      return {
        content: [{ type: 'text' as const, text: `Subagent "${summary.description}" was stopped.` }],
        details: {
          childSessionId: summary.childSessionId,
          executionId: executionId ?? summary.executionId,
          status: 'stopped',
          stoppedBy: 'agent',
          name: summary.name,
        },
      };
    },
  });

  pi.registerTool<typeof sendToolParameters, unknown>({
    name: SEND_TOOL,
    label: 'Subagent send',
    description: delegationToolDescription(SEND_TOOL),
    parameters: sendToolParameters,
    async execute(_toolCallId, rawArguments, signal, onUpdate) {
      if (dependencies.disabled()) return unavailable;
      // SAFETY: Pi validates the tool arguments against the JSON schema before execute runs.
      const args = rawArguments as {
        target?: string;
        message?: string;
        delivery?: string;
        model?: string;
        thinking?: string;
        run_in_background?: boolean;
      };
      const target = isString(args.target) ? args.target : '';
      const message = isString(args.message) ? args.message.trim() : '';
      if (target.length === 0) return fail('A target is required.');
      if (message.length === 0) return fail('A message is required.');
      const foregroundTicket = args.run_in_background === false ? dependencies.expectForeground(parentSessionId) : undefined;
      let run: SubagentRun;
      try {
        run = await dependencies.send({
          parentSessionId,
          target,
          message,
          delivery: args.delivery === 'follow_up' ? 'follow_up' : args.delivery === 'steer' ? 'steer' : undefined,
          model: isString(args.model) ? args.model : undefined,
          thinking: THINKING_LEVELS.find((level) => level === args.thinking),
          background: args.run_in_background,
        });
      } catch (error) {
        if (foregroundTicket !== undefined) dependencies.releaseForeground('', foregroundTicket);
        if (error instanceof PiHostError && error.code === 'SESSION_NOT_FOUND' && error.message === 'Unknown subagent') {
          return fail(UNKNOWN_SUBAGENT_TARGET);
        }
        return toolError(error instanceof Error ? error : String(error), 'The message could not be delivered.');
      }
      if (dependencies.disabled()) {
        if (foregroundTicket !== undefined) dependencies.releaseForeground('', foregroundTicket);
        return unavailable;
      }
      const details: SubagentToolDetails = {
        childSessionId: run.childSessionId,
        executionId: run.executionId,
        status: run.summary.status,
      };
      if (run.summary.name !== undefined) details.name = run.summary.name;
      if (run.delivery !== undefined) details.delivery = run.delivery;
      if (run.delivery === 'resumed_background') {
        return backgroundReceipt(run, true);
      }
      if (run.delivery !== undefined) {
        const outcome = run.delivery === 'active'
          ? 'The message reached the running turn. It has not finished.'
          : 'The message is queued. It has not run yet.';
        return {
          content: [{ type: 'text' as const, text: `Message accepted by subagent "${run.summary.description}". ${outcome}` }],
          details,
        };
      }
      return awaitForeground(run, signal, onUpdate, foregroundTicket ?? dependencies.expectForeground(parentSessionId));
    },
  });
}
