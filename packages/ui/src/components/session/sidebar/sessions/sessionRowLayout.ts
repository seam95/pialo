import { isMultiLineTimelineContext, type SessionSidebarRenderContext } from '../sessionSidebarRowModel';

export const resolveSessionRowLines = (renderContext: SessionSidebarRenderContext, detailed: boolean) => {
  const isOneLineTimelineRow = renderContext === 'tree-chat' || renderContext === 'mixed-compact';
  const isDetailedTreeRow = detailed && renderContext === 'project';
  const isTwoLineRow = isMultiLineTimelineContext(renderContext) || isDetailedTreeRow;
  const isTimelineRow = isTwoLineRow || isOneLineTimelineRow;
  const isZoneRow = renderContext === 'timeline-mixed' || renderContext === 'mixed-compact';
  return { isOneLineTimelineRow, isTwoLineRow, isTimelineRow, isZoneRow };
};

type SessionRowActionLayoutInput = {
  alwaysShowActions: boolean;
  archivedBucket: boolean;
  mobileVariant: boolean;
  canPin: boolean;
  isSessionMenuOpen: boolean;
};

export const resolveSessionRowActionLayout = ({
  alwaysShowActions,
  archivedBucket,
  mobileVariant,
  canPin,
  isSessionMenuOpen,
}: SessionRowActionLayoutInput) => {
  const revealOnHoverClass = 'group-hover:opacity-100 group-hover:pointer-events-auto group-has-[:focus-visible]:opacity-100 group-has-[:focus-visible]:pointer-events-auto';
  const showQuickPinAction = canPin && !archivedBucket && !mobileVariant;
  const showQuickArchiveAction = !archivedBucket && !mobileVariant;
  const extraHoverActions = (showQuickPinAction ? 1 : 0) + (showQuickArchiveAction ? 1 : 0);
  const showMenuButton = alwaysShowActions;
  const hoverButtons = extraHoverActions + (showMenuButton ? 1 : 0);
  const alwaysActionPaddingClass = extraHoverActions === 2 ? 'pe-23' : showQuickArchiveAction ? 'pe-15' : 'pe-7';
  const actionsReserveClass = hoverButtons === 0
    ? undefined
    : ['[--tr-actions-reserve:1.5rem]', '[--tr-actions-reserve:3.25rem]', '[--tr-actions-reserve:5rem]', '[--tr-actions-reserve:6.75rem]'][hoverButtons - 1];
  const actionsMaskClass = alwaysShowActions || hoverButtons === 0
    ? undefined
    : isSessionMenuOpen
      ? 'tr-actions-mask'
      : 'group-hover:tr-actions-mask group-has-[:focus-visible]:tr-actions-mask';
  const actionButtonSizeClass = 'h-6 w-6';
  const actionIconSizeClass = 'h-3.5 w-3.5';
  return {
    revealOnHoverClass,
    showQuickPinAction,
    showQuickArchiveAction,
    alwaysActionPaddingClass,
    actionsReserveClass,
    actionsMaskClass,
    actionButtonSizeClass,
    actionIconSizeClass,
  };
};
