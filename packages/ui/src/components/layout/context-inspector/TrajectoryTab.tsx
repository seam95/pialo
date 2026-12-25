import React from 'react';
import type { SessionContextBreakdown } from '@pialo/contracts';
import { useSessionContextRequest } from '@/hooks/useSessionContextRequest';
import { useTrajectoryController } from '@/hooks/useTrajectoryController';
import type { SessionMessageRecord } from './contextInspectorModel';
import type { RequestInspectTarget } from './trajectoryTypes';
import { TrajectoryTable } from './TrajectoryTable';
import { TrajectoryTimeline } from './TrajectoryTimeline';
import { TrajectoryToolbar } from './TrajectoryToolbar';

type Props = {
  sessionId: string;
  directory: string | null;
  records: readonly SessionMessageRecord[];
  serverBreakdown: SessionContextBreakdown | null;
  sessionModel: { providerName: string; modelName: string } | null;
  systemPrompt: string;
  isWideLayout: boolean;
  pendingFocus: RequestInspectTarget | null;
  onFocusConsumed: () => void;
};

export const TrajectoryTab: React.FC<Props> = ({
  sessionId,
  directory,
  records,
  serverBreakdown,
  sessionModel,
  systemPrompt,
  isWideLayout,
  pendingFocus,
  onFocusConsumed,
}) => {
  const controller = useTrajectoryController({
    sessionId,
    directory,
    records,
    serverBreakdown,
    sessionModel,
    systemPrompt,
    pendingFocus,
    onFocusConsumed,
  });

  const { snapshot, loading, error } = useSessionContextRequest(sessionId, directory, {
    enabled: controller.needsServerRequestDetails,
    stepId: 'current',
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TrajectoryToolbar
        actualDuration={controller.actualDuration}
        onActualDurationChange={controller.setActualDuration}
        allTurnsCollapsed={controller.allTurnsCollapsed}
        onToggleAllTurns={controller.toggleAllTurns}
        allAssistantsCollapsed={controller.allAssistantsCollapsed}
        onToggleAllAssistants={controller.toggleAllAssistants}
        allSubCallsCollapsed={controller.allSubCallsCollapsed}
        onToggleAllSubCalls={controller.toggleAllSubCalls}
        searchQuery={controller.searchQuery}
        onSearchQueryChange={controller.setSearchQuery}
      />

      <TrajectoryTimeline
        model={controller.timelineModel}
        mode={controller.timelineMode}
        range={controller.timelineRange}
        hasEarlierRecords={controller.hasOlderHistory}
        loadingEarlier={controller.olderServerLoading}
        onLoadEarlier={() => {
          void controller.loadEarlier();
        }}
        selectedIndex={controller.selectedIndex}
        searchMatchIndexes={controller.searchMatchIndexes}
        onRangeChange={controller.setTimelineRange}
        onRecordSelect={(index) => controller.selectRecordByIndex(index, false)}
        onRecordFocus={(index) => controller.selectRecordByIndex(index, false)}
      />

      <TrajectoryTable
        layout={controller.layout}
        isWideLayout={isWideLayout}
        collapsedTurns={controller.collapsedTurns}
        collapsedAssistants={controller.collapsedAssistants}
        collapsedTools={controller.collapsedTools}
        timelineFocusIndexes={controller.timelineFocusIndexes}
        searchMatchIndexes={controller.searchMatchIndexes}
        selectedRecord={controller.selectedRecord}
        selectedRequest={controller.selectedRequest}
        activeTab={controller.activeTab}
        onTabChange={controller.setActiveTab}
        codeWrapLines={controller.codeWrapLines}
        onToggleCodeWrap={() => controller.setCodeWrapLines((value) => !value)}
        showUnixTime={controller.showUnixTime}
        onToggleUnixTime={() => controller.setShowUnixTime((value) => !value)}
        serverSnapshot={snapshot}
        serverLoading={loading}
        serverError={error}
        fallbackSystemPrompt={systemPrompt}
        hasOlderHistory={controller.hasOlderHistory}
        olderBusy={controller.olderServerLoading}
        onLoadOlder={controller.loadEarlier}
        focusScrollIndex={controller.focusScrollIndex}
        onFocusScrollHandled={controller.clearFocusScrollIndex}
        onToggleTurn={controller.toggleTurn}
        onToggleAssistant={controller.toggleAssistant}
        onToggleTool={controller.toggleTool}
        onSelectRecord={controller.selectRecordById}
        onSelectRequest={controller.selectRequestById}
        onOpenCall={controller.openCallByCallId}
        onClearSelection={controller.clearSelection}
      />
    </div>
  );
};
