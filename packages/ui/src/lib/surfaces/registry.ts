import type { IconName } from '@/components/icon/icons';
import type { I18nKey } from '@/lib/i18n';
import type { ContextPanelMode } from '@/lib/surfaces/modes';

type BuiltInContextSurfaceId =
  | 'editor'
  | 'git'
  | 'diff'
  | 'terminal'
  | 'context'
  | 'subagents'
  | 'chat';

export type ContextSurfaceId = BuiltInContextSurfaceId;

export type ContextSurfaceDescriptor = {
  id: ContextSurfaceId;
  mode: ContextPanelMode;
  icon: IconName;
  iconSrc?: string;
  label?: string;
  labelKey: I18nKey;
  availability: 'always' | 'has-content';
  descriptionKey: I18nKey;
};

export const CONTEXT_SURFACES: readonly ContextSurfaceDescriptor[] = [
  {
    id: 'context',
    descriptionKey: 'contextRail.surface.context.description',
    mode: 'context',
    icon: 'pie-chart',
    labelKey: 'contextPanel.mode.context',
    availability: 'always',
  },
  {
    id: 'git',
    descriptionKey: 'contextRail.surface.git.description',
    mode: 'git',
    icon: 'git-branch',
    labelKey: 'layout.rightSidebar.git',
    availability: 'always',
  },
  {
    id: 'diff',
    descriptionKey: 'contextRail.surface.diff.description',
    mode: 'diff',
    icon: 'layout-column',
    labelKey: 'contextPanel.mode.diff',
    availability: 'always',
  },
  {
    id: 'editor',
    descriptionKey: 'contextRail.surface.editor.description',
    mode: 'file',
    icon: 'file-edit',
    labelKey: 'contextPanel.mode.files',
    availability: 'always',
  },
  {
    id: 'terminal',
    descriptionKey: 'contextRail.surface.terminal.description',
    mode: 'terminal',
    icon: 'terminal-box',
    labelKey: 'layout.mainTab.terminal',
    availability: 'always',
  },
  {
    id: 'subagents',
    descriptionKey: 'contextRail.surface.subagents.description',
    mode: 'subagents',
    icon: 'ai-agent',
    labelKey: 'contextPanel.mode.subagents',
    availability: 'has-content',
  },
  {
    id: 'chat',
    descriptionKey: 'contextRail.surface.chat.description',
    mode: 'chat',
    icon: 'chat-4',
    labelKey: 'contextPanel.mode.chat',
    availability: 'has-content',
  },
];

type ContextSurfaceGroup = 'context' | 'changes' | 'tools' | 'workspace';

const BUILT_IN_SURFACE_GROUPS = {
  context: 'context',
  git: 'changes',
  diff: 'changes',
  editor: 'tools',
  terminal: 'tools',
  subagents: 'workspace',
  chat: 'workspace',
} satisfies Record<BuiltInContextSurfaceId, ContextSurfaceGroup>;

export const contextSurfaceGroup = (surface: Pick<ContextSurfaceDescriptor, 'id'>): ContextSurfaceGroup => BUILT_IN_SURFACE_GROUPS[surface.id];

export const sortContextSurfaces = (
  railOrder: readonly string[],
  surfaces: readonly ContextSurfaceDescriptor[] = CONTEXT_SURFACES,
): ContextSurfaceDescriptor[] => {
  const rank = new Map(railOrder.map((id, index) => [id, index]));
  const ordered = surfaces.slice().sort((left, right) => (
    (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER)
  ));
  const groups = new Map<ContextSurfaceGroup, ContextSurfaceDescriptor[]>();
  for (const surface of ordered) {
    const group = contextSurfaceGroup(surface);
    const groupSurfaces = groups.get(group);
    if (groupSurfaces) groupSurfaces.push(surface);
    else groups.set(group, [surface]);
  }
  return [...groups.values()].flat();
};

export type ContextRailContentAvailability = {

  chat?: boolean;

  subagents?: boolean;
};

const modeHasContent = (
  mode: ContextPanelMode,
  tabs: readonly { mode: ContextPanelMode; dedupeKey?: string }[],
  content: ContextRailContentAvailability,
): boolean => {
  if (mode === 'chat') {
    return content.chat === true || tabs.some((tab) => tab.mode === 'chat');
  }
  if (mode === 'subagents') {
    return content.subagents === true
      || tabs.some((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents');
  }
  return tabs.some((tab) => tab.mode === mode);
};

export const visibleContextRailSurfaces = (
  railOrder: readonly string[],
  hiddenSurfaces: readonly string[],
  tabs: readonly { mode: ContextPanelMode; dedupeKey?: string }[],
  content: ContextRailContentAvailability = {},
): ContextSurfaceDescriptor[] => sortContextSurfaces(railOrder, CONTEXT_SURFACES.filter((surface) => (
  !hiddenSurfaces.includes(surface.id)
  && (surface.availability === 'always' || modeHasContent(surface.mode, tabs, content))
)));
