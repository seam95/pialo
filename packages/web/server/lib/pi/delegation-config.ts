import type {
  AgentDefinition,
  AgentDefinitionsSnapshot,
  DelegationToolCeiling,
  ModelRef,
  ResolvedDelegationConfig,
  ThinkingLevel,
  WireToolDetail,
} from '@pialo/contracts';
import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
import type { Model } from '@earendil-works/pi-ai';
import { clampThinkingLevel } from '@earendil-works/pi-ai/models';

import { isReadOnlyRoleName, READ_ONLY_ROLE_TOOLS, resolveAgentDefinition } from './agent-definitions.js';
import { PiHostError } from './errors.js';
import { z } from 'zod';

export const DELEGATION_TOOL_NAMES = [
  'Agent',
  'subagent_result',
  'subagent_send',
  'subagent_list',
  'subagent_stop',
] as const;

export const DELEGATION_TOOL_DETAILS: readonly WireToolDetail[] = [
  {
    name: 'Agent',
    description: 'Delegate a task to an isolated subagent that runs with one role. The prompt lists the roles of this turn. model and thinking default to the role, then to this session. Subagents run in the background by default; you are notified when one completes.',
  },
  {
    name: 'subagent_result',
    description: 'Read the live progress of a running subagent or the final report of a finished one. Pass wait true to block until the current run settles and return its final report directly. The final report is complete on its own; pass execution_id to read an earlier run.',
  },
  {
    name: 'subagent_send',
    description: 'Send a correction to a running subagent, or a new task to a finished one. active and queued mean the message was accepted, not that it ran. A finished subagent resumes in the background unless run_in_background is false.',
  },
  {
    name: 'subagent_list',
    description: 'List the subagents of this session with their address, status, run time and worktree. Pass include_completed false to see only queued and running tasks.',
  },
  {
    name: 'subagent_stop',
    description: 'Stop a queued or running subagent. Pass execution_id when the card you saw may be older than the current run. A finished subagent reports its status instead.',
  },
];

export const delegationToolDescription = (name: string): string =>
  DELEGATION_TOOL_DETAILS.find((detail) => detail.name === name)?.description ?? '';

export const LEGACY_DELEGATION_TOOL_NAMES = ['get_subagent_result'] as const;

const HIDDEN_TOOLS: ReadonlySet<string> = new Set<string>([
  ...DELEGATION_TOOL_NAMES,
  ...LEGACY_DELEGATION_TOOL_NAMES,
]);

export function hiddenToolCeiling(ceiling: DelegationToolCeiling): DelegationToolCeiling {
  if (ceiling.kind === 'names') {
    return { kind: 'names', names: ceiling.names.filter((name) => !HIDDEN_TOOLS.has(name)) };
  }
  const next: DelegationToolCeiling = {
    kind: 'readOnly',
    allowed: ceiling.allowed.filter((name) => !HIDDEN_TOOLS.has(name)),
  };
  if (ceiling.parentAllowed !== undefined) {
    next.parentAllowed = ceiling.parentAllowed.filter((name) => !HIDDEN_TOOLS.has(name));
  }
  return next;
}

export interface DelegationConfigInput {
  definitions: AgentDefinitionsSnapshot;
  models: readonly Model<string>[];
  parent: { model: ModelRef; thinking: ThinkingLevel; activeTools: readonly string[] };
  role?: string | undefined;
  model?: string | undefined;
  thinking?: ThinkingLevel | undefined;
}

const unique = (names: readonly string[]): string[] => [...new Set(names)];

function modelOf(reference: string, models: readonly Model<string>[]): Model<string> {
  const separator = reference.indexOf('/');
  const provider = separator > 0 ? reference.slice(0, separator) : '';
  const id = separator > 0 ? reference.slice(separator + 1) : '';
  if (provider.length === 0 || id.length === 0) {
    throw new PiHostError('INVALID_PARAMS', `A model is written as provider/modelId, not "${reference}"`);
  }
  const model = models.find((candidate) => candidate.provider === provider && candidate.id === id);
  if (!model) throw new PiHostError('MODEL_UNAVAILABLE', `Unknown or unavailable model: ${reference}`);
  return model;
}

function toolCeilingOf(definition: AgentDefinition, parentTools: readonly string[]): DelegationToolCeiling {
  const parent = new Set(parentTools);
  const scoped = definition.tools === undefined
    ? unique(parentTools)
    : unique(definition.tools.filter((name) => parent.has(name)));
  if (isReadOnlyRoleName(definition.name)) {
    const { tools: declared } = definition;
    return {
      kind: 'readOnly',
      allowed: declared === undefined ? [...READ_ONLY_ROLE_TOOLS] : READ_ONLY_ROLE_TOOLS.filter((name) => declared.includes(name)),
      parentAllowed: scoped,
    };
  }
  return { kind: 'names', names: scoped };
}

export function resolveDelegationConfig(input: DelegationConfigInput): ResolvedDelegationConfig {
  const role = resolveAgentDefinition(input.definitions, input.role?.trim() || 'General-purpose');
  if ('error' in role) throw new PiHostError('INVALID_PARAMS', role.error);
  const reference = input.model ?? role.definition.model ?? `${input.parent.model.provider}/${input.parent.model.id}`;
  const model = modelOf(reference, input.models);
  return {
    role: role.definition,
    model: { provider: model.provider, id: model.id },
    thinking: clampThinkingLevel(model, input.thinking ?? role.definition.thinking ?? input.parent.thinking),
    toolCeiling: toolCeilingOf(role.definition, input.parent.activeTools),
    maxTurns: role.definition.maxTurns,
  };
}

export interface ResumeDelegationConfigInput {
  saved: ResolvedDelegationConfig;
  models: readonly Model<string>[];
  parentActiveTools: readonly string[];
  model?: string | undefined;
  thinking?: ThinkingLevel | undefined;
}

export function resumeDelegationConfig(input: ResumeDelegationConfigInput): ResolvedDelegationConfig {
  const savedRef = input.saved.model;
  const reference = input.model ?? `${savedRef.provider}/${savedRef.id}`;
  const model = modelOf(reference, input.models);
  const parent = new Set(input.parentActiveTools);
  const ceiling = input.saved.toolCeiling;
  const toolCeiling: DelegationToolCeiling = ceiling.kind === 'names'
    ? { kind: 'names', names: unique(ceiling.names.filter((name) => parent.has(name))) }
    : {
      kind: 'readOnly',
      allowed: ceiling.allowed.filter((name) => READ_ONLY_ROLE_TOOLS.includes(name)),
      parentAllowed: unique((ceiling.parentAllowed ?? input.parentActiveTools).filter((name) => parent.has(name))),
    };
  return {
    role: input.saved.role,
    model: { provider: model.provider, id: model.id },
    thinking: clampThinkingLevel(model, input.thinking ?? input.saved.thinking),
    toolCeiling,
    maxTurns: input.saved.maxTurns,
  };
}

export const DELEGATION_CONFIG_ENTRY_TYPE = 'pialo:delegation-config';

export const thinkingLevel = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const savedEntrySchema = z.object({
  version: z.literal(1),
  config: z.object({
    role: z.object({
      source: z.string(),
      scope: z.enum(['builtin', 'user', 'project']),
      file: z.string().nullable(),
      name: z.string(),
      description: z.string(),
      prompt: z.string(),
      model: z.string().optional(),
      thinking: thinkingLevel.optional(),
      tools: z.array(z.string()).optional(),
      maxTurns: z.number().int().min(1).optional(),
      version: z.string().nullable(),
      effective: z.boolean(),
    }),
    model: z.object({ provider: z.string(), id: z.string() }),
    thinking: thinkingLevel,
    toolCeiling: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('names'), names: z.array(z.string()) }),
      z.object({ kind: z.literal('readOnly'), allowed: z.array(z.string()), parentAllowed: z.array(z.string()).optional() }),
    ]),
    maxTurns: z.number().int().min(1).optional(),
  }),
});

export function appendDelegationConfig(manager: SessionManager, config: ResolvedDelegationConfig): void {
  manager.appendCustomEntry(DELEGATION_CONFIG_ENTRY_TYPE, { version: 1, config });
}

export function readDelegationConfig(branch: readonly SessionEntry[]): ResolvedDelegationConfig | null {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry: SessionEntry | undefined = branch[index];
    if (entry?.type !== 'custom' || entry.customType !== DELEGATION_CONFIG_ENTRY_TYPE) continue;
    const parsed = savedEntrySchema.safeParse(entry.data);
    if (!parsed.success) {
      throw new PiHostError('SESSION_CONFLICT', 'The saved role configuration of this chat cannot be read');
    }
    // SAFETY: the schema mirrors ResolvedDelegationConfig field by field; only its optional properties also accept an explicit undefined.
    return parsed.data.config as ResolvedDelegationConfig;
  }
  return null;
}
