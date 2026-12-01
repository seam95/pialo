const CONTEXT_PANEL_MODES = [
  'diff',
  'file',
  'context',
  'chat',
  'git',
  'terminal',
  'subagents',
] as const;

export type ContextPanelMode = (typeof CONTEXT_PANEL_MODES)[number];

const CONTEXT_PANEL_MODE_SET = new Set<string>(CONTEXT_PANEL_MODES);

export const isContextPanelMode = (mode: string): mode is ContextPanelMode => CONTEXT_PANEL_MODE_SET.has(mode);
