import { z } from 'zod';

import type { I18nKey } from '@/lib/i18n/messages/en';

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

export type WorkStatusPanelSectionId = WorkStatusSectionId;

const storedSectionIdSchema = z.enum(WORK_STATUS_SECTION_IDS);

const readStoredSectionId = (value: unknown): WorkStatusPanelSectionId | null => {
  const parsed = storedSectionIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

export const sanitizeWorkStatusSectionOrder = (
  value: readonly string[] | null | undefined,
  arranged = true,
): WorkStatusPanelSectionId[] => {
  if (!arranged) {
    return [...WORK_STATUS_SECTION_IDS];
  }
  const ordered = new Set<WorkStatusPanelSectionId>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = readStoredSectionId(entry);
      if (id) ordered.add(id);
    }
  }
  for (const id of WORK_STATUS_SECTION_IDS) ordered.add(id);
  return [...ordered];
};

export const isWorkStatusSectionVisible = (
  hidden: readonly string[] | null | undefined,
  id: WorkStatusPanelSectionId,
): boolean => !hidden?.includes(id);

export const areAllWorkStatusSectionsHidden = (
  hidden: readonly string[] | null | undefined,
): boolean =>
  hidden != null
  && WORK_STATUS_SECTION_IDS.every((id) => hidden.includes(id));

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

export const sanitizeWorkStatusHiddenSections = (value: unknown, explicit = true): WorkStatusPanelSectionId[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<WorkStatusPanelSectionId>();
  for (const entry of value) {
    const id = readStoredSectionId(entry);
    if (id) seen.add(id);
  }
  if (!explicit) seen.delete('telemetry');
  return [...seen];
};
