export interface SelectableTool {
  name: string;
  readOnly: boolean;
}

export const SELECTABLE_TOOLS: readonly SelectableTool[] = [
  { name: 'read', readOnly: true },
  { name: 'grep', readOnly: true },
  { name: 'find', readOnly: true },
  { name: 'ls', readOnly: true },
  { name: 'bash', readOnly: true },
  { name: 'edit', readOnly: false },
  { name: 'write', readOnly: false },
];

export const READ_ONLY_SELECTABLE_TOOLS: readonly SelectableTool[] = SELECTABLE_TOOLS.filter((tool) => tool.readOnly);
