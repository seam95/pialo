import type {
  AgentDefinition,
  AgentDefinitionFields,
  RemoveAgentDefinitionInput,
  SaveAgentDefinitionInput,
  ThinkingLevel,
  WireModel,
} from '@pialo/contracts';

export const ALL_THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export type AgentDefinitionFileScope = 'user' | 'project';

export type AgentEditorTarget =
  | { kind: 'create'; scope: AgentDefinitionFileScope; directory: string | null }
  | { kind: 'edit'; scope: AgentDefinitionFileScope; definition: AgentDefinition; directory: string | null };

export interface AgentEditorDraft {
  name: string;
  description: string;
  prompt: string;
  model: string | null;
  thinking: ThinkingLevel | null;
  tools: string[] | null;
}

export const modelThinkingLevelsOf = (model: WireModel | null): readonly ThinkingLevel[] => {
  if (model === null) return ALL_THINKING_LEVELS;
  if (!model.reasoning) return [];
  return model.thinkingLevels;
};

export type ThinkingClearedReason = 'unsupported-model' | 'unsupported-level' | null;

export interface ThinkingForModelChange {
  thinking: ThinkingLevel | null;
  clearedReason: ThinkingClearedReason;
}

export const resolveThinkingForModelChange = (
  current: ThinkingLevel | null,
  nextModel: WireModel | null,
): ThinkingForModelChange => {
  const levels = modelThinkingLevelsOf(nextModel);
  if (nextModel !== null && levels.length === 0) {
    return { thinking: null, clearedReason: current !== null ? 'unsupported-model' : null };
  }
  if (current !== null && !levels.includes(current)) {
    return { thinking: null, clearedReason: 'unsupported-level' };
  }
  return { thinking: current, clearedReason: null };
};

export const agentEditorTargetOf = (
  definition: AgentDefinition,
  scope: AgentDefinitionFileScope,
  directory: string | null,
): AgentEditorTarget => (
  definition.scope === 'builtin'
    ? { kind: 'edit', scope, definition, directory }
    : { kind: 'edit', scope: definition.scope, definition, directory }
);

export const removableDefinitionOf = (target: AgentEditorTarget): { name: string; version: string } | null => {
  if (target.kind !== 'edit' || target.definition.scope === 'builtin' || target.definition.version === null) return null;
  return { name: target.definition.name, version: target.definition.version };
};

export const agentRemoveInputOf = (
  target: AgentEditorTarget,
  removable: { name: string; version: string },
  directory: string | null,
): RemoveAgentDefinitionInput => ({
  scope: target.scope,
  ...(directory !== null ? { directory } : {}),
  sourceName: removable.name,
  expectedVersion: removable.version,
});

export const agentSaveInputOf = (target: AgentEditorTarget, draft: AgentEditorDraft): SaveAgentDefinitionInput => {
  const source = target.kind === 'edit' ? target.definition : null;
  const fields: AgentDefinitionFields = { name: draft.name.trim(), description: draft.description.trim(), prompt: draft.prompt };
  if (draft.model !== null) fields.model = draft.model;
  if (draft.thinking !== null) fields.thinking = draft.thinking;
  if (draft.tools !== null) fields.tools = draft.tools;
  if (source?.maxTurns !== undefined) fields.maxTurns = source.maxTurns;
  const input: SaveAgentDefinitionInput = { scope: target.scope, definition: fields };
  if (target.directory !== null) input.directory = target.directory;
  if (source !== null && source.scope !== 'builtin') {
    input.sourceName = source.name;
    if (source.version !== null) input.expectedVersion = source.version;
  }
  return input;
};
