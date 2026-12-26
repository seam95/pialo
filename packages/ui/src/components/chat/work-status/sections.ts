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

const LEGACY_WORK_STATUS_EXPANSION = {
  repository: ['project', 'branch', 'diff'],
  session: ['context', 'cost', 'images'],
  telemetry: ['stats'],
  tasks: ['plan'],
  subagents: ['agents'],
  backgroundCommands: ['jobs'],
  pinned: ['pins'],
  skills: [],
  mcp: [],
} as const satisfies Record<string, readonly WorkStatusItemId[]>;

const storedItemIdSchema = z.enum(WORK_STATUS_ITEM_IDS);
const stringArraySchema = z.array(z.string());

const readStoredItemId = (value: unknown): WorkStatusItemId | null => {
  const parsed = storedItemIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

const isLegacyExpansionKey = (value: string): value is keyof typeof LEGACY_WORK_STATUS_EXPANSION =>
  Object.hasOwn(LEGACY_WORK_STATUS_EXPANSION, value);

const expandWorkStatusEntry = (entry: string): readonly WorkStatusItemId[] => {
  const item = readStoredItemId(entry);
  if (item) return [item];
  return isLegacyExpansionKey(entry) ? LEGACY_WORK_STATUS_EXPANSION[entry] : [];
};

export const sanitizeWorkStatusItemOrder = (
  value: readonly string[] | null | undefined,
  arranged = true,
): WorkStatusItemId[] => {
  if (!arranged) return [...WORK_STATUS_ITEM_IDS];
  const ordered = new Set<WorkStatusItemId>();
  const parsed = stringArraySchema.safeParse(value);
  if (parsed.success) {
    for (const entry of parsed.data) {
      for (const id of expandWorkStatusEntry(entry)) ordered.add(id);
    }
  }
  for (const id of WORK_STATUS_ITEM_IDS) ordered.add(id);
  return [...ordered];
};

export const sanitizeWorkStatusHiddenItems = (value: unknown): WorkStatusItemId[] => {
  const parsed = stringArraySchema.safeParse(value);
  if (!parsed.success) return [];
  const seen = new Set<WorkStatusItemId>();
  for (const entry of parsed.data) {
    for (const id of expandWorkStatusEntry(entry)) seen.add(id);
  }
  return [...seen];
};

type LegacyWorkStatusMigrationState = {
  workStatusSectionOrderExplicit?: unknown;
  workStatusSectionOrder?: unknown;
  workStatusHiddenSections?: unknown;
  mobileWorkStatusHiddenSections?: unknown;
};

export const migrateWorkStatusItemsV43 = (state: LegacyWorkStatusMigrationState): void => {
  const orderExplicit = state.workStatusSectionOrderExplicit === true;
  const parsedOrder = stringArraySchema.safeParse(state.workStatusSectionOrder);
  state.workStatusSectionOrder = sanitizeWorkStatusItemOrder(parsedOrder.success ? parsedOrder.data : undefined, orderExplicit);
  state.workStatusHiddenSections = sanitizeWorkStatusHiddenItems(state.workStatusHiddenSections);
  if (Array.isArray(state.mobileWorkStatusHiddenSections)) {
    state.mobileWorkStatusHiddenSections = sanitizeWorkStatusHiddenItems(state.mobileWorkStatusHiddenSections);
  }
};

export const isWorkStatusItemVisible = (
  hidden: readonly string[] | null | undefined,
  id: WorkStatusItemId,
): boolean => !hidden?.includes(id);

export const areAllWorkStatusItemsHidden = (
  hidden: readonly string[] | null | undefined,
): boolean =>
  hidden != null
  && WORK_STATUS_ITEM_IDS.every((id) => hidden.includes(id));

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
