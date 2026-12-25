import { z } from 'zod';

import type { I18nKey } from '@/lib/i18n/messages/en';

export const WORK_STATUS_ITEM_IDS = [
  'project',
  'branch',
  'diff',
  'context',
  'cost',
  'images',
  'stats',
  'plan',
  'agents',
  'jobs',
  'pins',
] as const;

export type WorkStatusItemId = (typeof WORK_STATUS_ITEM_IDS)[number];

export const WORK_STATUS_ITEM_LABEL_KEYS = {
  project: 'chat.workStatus.item.project',
  branch: 'chat.workStatus.item.branch',
  diff: 'chat.workStatus.item.diff',
  context: 'chat.workStatus.item.context',
  cost: 'chat.workStatus.item.cost',
  images: 'chat.workStatus.item.images',
  stats: 'chat.workStatus.item.stats',
  plan: 'chat.workStatus.item.plan',
  agents: 'chat.workStatus.item.agents',
  jobs: 'chat.workStatus.item.jobs',
  pins: 'chat.workStatus.item.pins',
} as const satisfies Record<WorkStatusItemId, I18nKey>;

export const WORK_STATUS_SECTION_IDS = [
  'repository',
  'session',
  'tasks',
  'subagents',
  'backgroundCommands',
  'pinned',
  'telemetry',
  'skills',
  'mcp',
] as const;

export type WorkStatusSectionId = (typeof WORK_STATUS_SECTION_IDS)[number];

export type WorkStatusCategory = 'context' | 'execution' | 'info';

export const WORK_STATUS_SECTION_CATEGORY = {
  repository: 'context',
  session: 'context',
  tasks: 'execution',
  subagents: 'execution',
  backgroundCommands: 'execution',
  pinned: 'execution',
  telemetry: 'info',
  skills: 'info',
  mcp: 'info',
} as const satisfies Record<WorkStatusSectionId, WorkStatusCategory>;

export const WORK_STATUS_SECTION_LABEL_KEYS = {
  repository: 'chat.workStatus.section.project',
  session: 'chat.workStatus.section.session',
  tasks: 'chat.workStatus.section.tasks',
  telemetry: 'chat.workStatus.section.telemetry',
  subagents: 'chat.workStatus.section.subagents',
  backgroundCommands: 'chat.workStatus.section.backgroundCommands',
  pinned: 'chat.workStatus.section.pinned',
  skills: 'chat.workStatus.section.skills',
  mcp: 'chat.workStatus.section.mcp',
} as const satisfies Record<WorkStatusSectionId, I18nKey>;

export type WorkStatusPanelSectionId = WorkStatusItemId | WorkStatusSectionId;

const LEGACY_WORK_STATUS_EXPANSION: Readonly<Record<string, readonly WorkStatusItemId[]>> = {
  repository: ['project', 'branch', 'diff'],
  session: ['context', 'cost', 'images'],
  telemetry: ['stats'],
  tasks: ['plan'],
  subagents: ['agents'],
  backgroundCommands: ['jobs'],
  pinned: ['pins'],
  skills: [],
  mcp: [],
};

const storedItemIdSchema = z.enum(WORK_STATUS_ITEM_IDS);

const readStoredItemId = (value: unknown): WorkStatusItemId | null => {
  const parsed = storedItemIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

const expandWorkStatusEntry = (entry: string): readonly WorkStatusItemId[] => {
  const item = readStoredItemId(entry);
  if (item) return [item];
  return LEGACY_WORK_STATUS_EXPANSION[entry] ?? [];
};

export const sanitizeWorkStatusItemOrder = (
  value: readonly string[] | null | undefined,
  arranged = true,
): WorkStatusItemId[] => {
  if (!arranged) return [...WORK_STATUS_ITEM_IDS];
  const ordered = new Set<WorkStatusItemId>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry !== 'string') continue;
      for (const id of expandWorkStatusEntry(entry)) ordered.add(id);
    }
  }
  for (const id of WORK_STATUS_ITEM_IDS) ordered.add(id);
  return [...ordered];
};

export const sanitizeWorkStatusHiddenItems = (value: unknown): WorkStatusItemId[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<WorkStatusItemId>();
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    for (const id of expandWorkStatusEntry(entry)) seen.add(id);
  }
  return [...seen];
};

export const migrateWorkStatusItemsV43 = (state: Record<string, unknown>): void => {
  const orderExplicit = state.workStatusSectionOrderExplicit === true;
  const rawOrder = Array.isArray(state.workStatusSectionOrder)
    ? state.workStatusSectionOrder.filter((entry): entry is string => typeof entry === 'string')
    : undefined;
  state.workStatusSectionOrder = sanitizeWorkStatusItemOrder(rawOrder, orderExplicit);
  state.workStatusHiddenSections = sanitizeWorkStatusHiddenItems(state.workStatusHiddenSections);
  if (Array.isArray(state.mobileWorkStatusHiddenSections)) {
    state.mobileWorkStatusHiddenSections = sanitizeWorkStatusHiddenItems(state.mobileWorkStatusHiddenSections);
  }
};

export const sanitizeWorkStatusSectionOrder = (
  value: readonly string[] | null | undefined,
  arranged = true,
): WorkStatusItemId[] => sanitizeWorkStatusItemOrder(value, arranged);

export const isWorkStatusItemVisible = (
  hidden: readonly string[] | null | undefined,
  id: WorkStatusItemId,
): boolean => !hidden?.includes(id);

export const isWorkStatusSectionVisible = (
  hidden: readonly string[] | null | undefined,
  id: WorkStatusPanelSectionId,
): boolean => !hidden?.includes(id);

export const areAllWorkStatusItemsHidden = (
  hidden: readonly string[] | null | undefined,
): boolean =>
  hidden != null
  && WORK_STATUS_ITEM_IDS.every((id) => hidden.includes(id));

export const areAllWorkStatusSectionsHidden = (
  hidden: readonly string[] | null | undefined,
): boolean => areAllWorkStatusItemsHidden(hidden);

export const getWorkStatusPanelPresentation = ({
  visible,
  contentMounted,
  renderedSections,
  allSectionsHidden,
}: {
  visible: boolean;
  contentMounted: boolean;
  renderedSections: number;
  allSectionsHidden: boolean;
}): { interactive: boolean; showEmptyState: boolean } => ({
  interactive: visible && (renderedSections > 0 || allSectionsHidden),
  showEmptyState: contentMounted && allSectionsHidden,
});

export const sanitizeWorkStatusHiddenSections = (value: unknown, _explicit = true): WorkStatusItemId[] =>
  sanitizeWorkStatusHiddenItems(value);
