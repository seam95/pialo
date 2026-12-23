import React from 'react';

import { WorkStatusPrimaryGroup } from './WorkStatusPrimaryGroup';
import { WorkStatusTelemetrySection } from './WorkStatusTelemetrySection';
import { WorkStatusSubagentsSection } from './WorkStatusSubagentsSection';
import { WorkStatusBackgroundCommandsSection } from './WorkStatusBackgroundCommandsSection';
import { WorkStatusPinnedSection } from './WorkStatusPinnedSection';
import { WorkStatusMcpSection } from './WorkStatusMcpSection';
import { WorkStatusTasksSection } from './WorkStatusTasksSection';
import { isWorkStatusSectionVisible, type WorkStatusSectionId } from './sections';
import { WorkStatusSettleKeyContext } from './settleContext';
import type { WorkStatusSectionLayout } from './useWorkStatusSectionLayout';

export const WorkStatusSectionList: React.FC<{
  sessionId: string | null;
  directory: string | null;
  repositoryEnabled: boolean;
  layout: WorkStatusSectionLayout;
  visible?: boolean;
}> = ({ sessionId, directory, repositoryEnabled, layout, visible = true }) => {
  const { sectionOrder, hiddenSections } = layout;
  const sectionVisible = (id: WorkStatusSectionId) => isWorkStatusSectionVisible(hiddenSections, id);
  const showRepository = repositoryEnabled && sectionVisible('repository');
  const visibleOrder = sectionOrder.filter((id) => sectionVisible(id));
  const sessionAt = visibleOrder.indexOf('session');
  const repositoryAt = visibleOrder.indexOf('repository');
  const mergedAt = showRepository && sessionAt !== -1 && repositoryAt !== -1 && Math.abs(sessionAt - repositoryAt) === 1
    ? (sessionAt < repositoryAt ? 'session' : 'repository')
    : null;

  const secondarySections = {
    tasks: <WorkStatusTasksSection sessionId={sessionId} directory={directory} />,
    telemetry: <WorkStatusTelemetrySection sessionId={sessionId} directory={directory} />,
    subagents: <WorkStatusSubagentsSection sessionId={sessionId} directory={directory} />,
    backgroundCommands: <WorkStatusBackgroundCommandsSection sessionId={sessionId} directory={directory} />,
    pinned: <WorkStatusPinnedSection sessionId={sessionId} directory={directory} />,
    mcp: <WorkStatusMcpSection sessionId={sessionId} directory={directory} />,
  } satisfies Record<Exclude<WorkStatusSectionId, 'session' | 'repository'>, React.ReactNode>;

  return (
    <WorkStatusSettleKeyContext.Provider value={visible ? sessionId ?? '' : null}>
      <WorkStatusPrimaryGroup
        sessionId={sessionId}
        directory={directory}
        showSession={sectionVisible('session')}
        showRepository={showRepository}
        mergedAt={mergedAt}
      >
        {(primary) => sectionOrder.map((id) => {
          if (id === 'session' || id === 'repository') {
            return <React.Fragment key={id}>{primary[id]}</React.Fragment>;
          }
          if (!sectionVisible(id)) return null;
          return <React.Fragment key={id}>{secondarySections[id]}</React.Fragment>;
        })}
      </WorkStatusPrimaryGroup>
    </WorkStatusSettleKeyContext.Provider>
  );
};
