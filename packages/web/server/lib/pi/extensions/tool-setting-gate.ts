import type { SessionEntry } from '@earendil-works/pi-coding-agent';

interface SuppressionRecord {
  suppressed: string[];
}

export interface ToolLoadoutApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string }>;
  setActiveTools(toolNames: string[]): void;
  appendEntry(customType: string, data: SuppressionRecord): void;
}

export interface ToolGateContext {
  sessionManager: { getBranch(): SessionEntry[] };
}

export interface ToolGateEvent {
  systemPromptOptions: { selectedTools: string[] };
}

export interface ToolSettingGate {
  enabled: Promise<boolean>;
  toolNames: readonly string[];
  entryType: string;
  skipRestore?: () => boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const suppressedNamesOf = (entry: SessionEntry, entryType: string): string[] | null => {
  if (entry.type !== 'custom' || entry.customType !== entryType || !isRecord(entry.data)) return null;
  const { suppressed } = entry.data;
  return Array.isArray(suppressed) ? suppressed.filter((name): name is string => typeof name === 'string') : [];
};

const lastSuppressedNames = (branch: readonly SessionEntry[], entryType: string): string[] | null => {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry: SessionEntry | undefined = branch[index];
    if (!entry) continue;
    const names = suppressedNamesOf(entry, entryType);
    if (names !== null) return names;
  }
  return null;
};

export const applyToolSettingGate = async <Event extends ToolGateEvent>(
  pi: ToolLoadoutApi,
  event: Event,
  ctx: ToolGateContext,
  gate: ToolSettingGate,
): Promise<void> => {
  const applyLoadout = (toolNames: string[]) => {
    pi.setActiveTools(toolNames);
    event.systemPromptOptions.selectedTools = pi.getActiveTools();
  };
  const isOwn = (name: string) => gate.toolNames.includes(name);

  if (!(await gate.enabled)) {
    const active = pi.getActiveTools();
    const suppressed = active.filter(isOwn);
    if (suppressed.length === 0) return;
    applyLoadout(active.filter((name) => !isOwn(name)));
    pi.appendEntry(gate.entryType, { suppressed });
    return;
  }

  if (gate.skipRestore?.() === true) return;
  const recorded = lastSuppressedNames(ctx.sessionManager.getBranch(), gate.entryType);
  if (recorded === null || recorded.length === 0) return;
  const registered = new Set(pi.getAllTools().map((tool) => tool.name));
  const active = pi.getActiveTools();
  const restored = recorded.filter((name) => registered.has(name) && !active.includes(name));
  if (restored.length > 0) applyLoadout([...active, ...restored]);
  pi.appendEntry(gate.entryType, { suppressed: [] });
};
