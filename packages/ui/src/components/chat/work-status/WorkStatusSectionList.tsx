import React from 'react';

import { WorkStatusPrimaryGroup } from './WorkStatusPrimaryGroup';
import { WorkStatusTelemetrySection } from './WorkStatusTelemetrySection';
import { WorkStatusSubagentsSection } from './WorkStatusSubagentsSection';
import { WorkStatusBackgroundCommandsSection } from './WorkStatusBackgroundCommandsSection';
import { WorkStatusPinnedSection } from './WorkStatusPinnedSection';
import { WorkStatusTasksSection } from './WorkStatusTasksSection';
import { isWorkStatusSectionVisible, type WorkStatusSectionId } from './sections';
import type { WorkStatusSectionLayout } from './useWorkStatusSectionLayout';

export const WorkStatusSectionList: React.FC<{
  sessionId: string | null;
  directory: string | null;
  repositoryEnabled: boolean;
  layout: WorkStatusSectionLayout;
  visible?: boolean;
}> = ({ sessionId, directory, repositoryEnabled, layout }) => {
  const { sectionOrder, hiddenSections } = layout;
  const sectionVisible = (id: WorkStatusSectionId) => isWorkStatusSectionVisible(hiddenSections, id);

  const secondarySections = {
    tasks: <WorkStatusTasksSection sessionId={sessionId} directory={directory} />,
    telemetry: <WorkStatusTelemetrySection sessionId={sessionId} directory={directory} />,
    subagents: <WorkStatusSubagentsSection sessionId={sessionId} directory={directory} />,
    backgroundCommands: <WorkStatusBackgroundCommandsSection sessionId={sessionId} directory={directory} />,
    pinned: <WorkStatusPinnedSection sessionId={sessionId} directory={directory} />,
  } satisfies Record<Exclude<WorkStatusSectionId, 'session' | 'repository'>, React.ReactNode>;

  return (
    <WorkStatusPrimaryGroup
      sessionId={sessionId}
      directory={directory}
      showSession={sectionVisible('session')}
      showRepository={repositoryEnabled && sectionVisible('repository')}
    >
      {(primary) => sectionOrder.map((id) => {
        if (id === 'session' || id === 'repository') {
          return <React.Fragment key={id}>{primary[id]}</React.Fragment>;
        }
        if (!sectionVisible(id)) return null;
        return <React.Fragment key={id}>{secondarySections[id]}</React.Fragment>;
      })}
    </WorkStatusPrimaryGroup>
  );
};
