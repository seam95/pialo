import React from 'react';
import type { ProjectRef } from '@/lib/pialoConfig';
import { ProjectActionsSection } from './ProjectActionsSection';
import { ProjectPlanModeSection } from './ProjectPlanModeSection';
import { ProjectWorktreesSection } from './ProjectWorktreesSection';
import type { ProjectSetupState } from './useProjectSetup';

export const ProjectWorkflowTab: React.FC<{
  projectRef: ProjectRef;
  setupState: ProjectSetupState;
  onOpenWorktrees?: () => void;
}> = ({ projectRef, setupState, onOpenWorktrees }) => (
  <>
    <ProjectActionsSection setupState={setupState} />
    <ProjectWorktreesSection projectRef={projectRef} setupState={setupState} onOpenWorktrees={onOpenWorktrees} />
    <ProjectPlanModeSection projectRef={projectRef} setupState={setupState} />
  </>
);
