import { piClient } from '@/lib/pi/client';
import { subscribeRuntimeEndpointChanged, type RuntimeEndpointChangedDetail } from '@/lib/runtime-switch';
import { disposeTerminalInputTransport } from '@/lib/terminalApi';
import { useConfigStore } from '@/stores/useConfigStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { usePermissionStore } from '@/stores/permissionStore';
import { useMessageQueueStore } from '@/stores/messageQueueStore';
import { useFileSearchStore } from '@/stores/useFileSearchStore';
import { useGitStore } from '@/stores/useGitStore';
import { useGitIdentitiesStore } from '@/stores/useGitIdentitiesStore';
import { useSessionFoldersStore } from '@/stores/useSessionFoldersStore';
import { sessionEvents } from '@/lib/sessionEvents';

import { useUIStore } from '@/stores/useUIStore';
import { useFilesViewTabsStore } from '@/stores/useFilesViewTabsStore';
import { useTerminalStore } from '@/stores/useTerminalStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { resetStreamingState } from '@/sync/streaming';
import { replaceGlobalSessionStatusById } from '@/sync/global-session-status';
import { resetGlobalBlockingRequests } from '@/sync/global-blocking-requests';
import { resetPiPendingQuestionsState } from '@/sync/pi-pending-questions';
import { resetRecoverableQuestions } from '@/sync/recoverable-questions';
import { resetBackgroundShells } from '@/sync/background-shells';
import { resetBackgroundSubagents } from '@/sync/background-subagents';
import { resetBackgroundImages } from '@/sync/background-images';
import { resetSessionLiveWork } from '@/sync/session-live-work';
import { resetSessionOrdering } from '@/sync/session-ordering';
import { resetSessionActivityTiming } from '@/sync/session-activity-timing';
import { syncDesktopSettings } from '@/lib/persistence';
import { useSessionMultiSelectStore } from '@/stores/useSessionMultiSelectStore';
import { useUsageStatsStore } from '@/stores/useUsageStatsStore';
import { useEnterprisePolicyStore } from '@/stores/useEnterprisePolicyStore';

export const reconnectAppForTransportSwitch = (): void => {
  disposeTerminalInputTransport();
  piClient.reconnectToRuntimeBaseUrl();
  resetStreamingState();
};

export const resetAppForRuntimeEndpointChange = (detail: RuntimeEndpointChangedDetail): void => {
  useSessionUIStore.getState().prepareForRuntimeSwitch(detail.previousRuntimeKey);
  disposeTerminalInputTransport();
  useTerminalStore.getState().clearAll();
  piClient.reconnectToRuntimeBaseUrl();
  useConfigStore.setState({
    providers: [],
    isConnected: false,
    isInitialized: false,
    connectionPhase: 'connecting',
    lastDisconnectReason: null,
  });
  useProjectsStore.getState().resetForRuntimeSwitch();
  useGlobalSessionsStore.getState().resetForRuntimeSwitch();
  useSessionMultiSelectStore.getState().disable();
  useUsageStatsStore.getState().reset();
  useEnterprisePolicyStore.getState().resetForRuntimeSwitch();
  replaceGlobalSessionStatusById(new Map());
  resetPiPendingQuestionsState();
  resetGlobalBlockingRequests();
  resetRecoverableQuestions();
  resetBackgroundShells();
  resetBackgroundSubagents();
  resetBackgroundImages();
  resetSessionLiveWork();
  resetSessionOrdering();
  resetSessionActivityTiming();
  usePermissionStore.getState().reset();
  useMessageQueueStore.getState().resetForRuntimeSwitch(detail.previousRuntimeKey);
  useFileSearchStore.getState().resetForRuntimeSwitch();
  useGitStore.getState().resetForRuntimeSwitch(detail.runtimeKey);
  sessionEvents.cancelPendingGitRefreshes();
  useGitIdentitiesStore.getState().resetForRuntimeSwitch(detail.runtimeKey);
  useSessionFoldersStore.getState().resetForRuntimeSwitch(detail.runtimeKey);
  useFilesViewTabsStore.getState().resetForRuntimeSwitch(detail.runtimeKey);
  useSessionUIStore.getState().restoreForRuntimeSwitch(detail.runtimeKey, detail.previousRuntimeKey);
  useSessionUIStore.setState({ worktreeDiscoveryByProject: new Map() });
  useUIStore.setState({ customProviderLogos: {} });
  resetStreamingState();
  queueMicrotask(() => void syncDesktopSettings());
};

export const isSameRuntimeEndpoint = (detail: RuntimeEndpointChangedDetail): boolean => (
  detail.runtimeKey === detail.previousRuntimeKey && detail.apiBaseUrl === detail.previousApiBaseUrl
);

export const installRuntimeEndpointReset = (): (() => void) => (
  subscribeRuntimeEndpointChanged((detail) => {
    if (isSameRuntimeEndpoint(detail)) return;
    resetAppForRuntimeEndpointChange(detail);
  })
);
