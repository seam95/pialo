import { NARROW_SINGLE_VIEW_MAX_WIDTH, WORKSPACE_DUAL_PANE_MIN_WIDTH } from './zones';

export const computeWorkspaceLayoutMode = ({
  viewportWidth,
  workspaceWidth,
  isSidebarOpen,
  sidebarFoldedForExpandedZone,
  rightToolsOpen,
}: {
  viewportWidth: number;
  workspaceWidth: number;
  isSidebarOpen: boolean;
  sidebarFoldedForExpandedZone: boolean;
  rightToolsOpen: boolean;
}) => {
  const narrowViewport = viewportWidth > 0 && viewportWidth <= NARROW_SINGLE_VIEW_MAX_WIDTH;
  const tightWorkspace = workspaceWidth > 0 && workspaceWidth < WORKSPACE_DUAL_PANE_MIN_WIDTH;
  const shouldFoldSidebar = !narrowViewport && rightToolsOpen && tightWorkspace && isSidebarOpen && !sidebarFoldedForExpandedZone;
  const narrowSingleView = narrowViewport || (rightToolsOpen && tightWorkspace && (!isSidebarOpen || sidebarFoldedForExpandedZone));
  return { shouldFoldSidebar, narrowSingleView };
};
