import React from 'react';

import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { migrateContextPanelDirectoryV35 } from '@/stores/ui/contextPanelMigration';
import { parseSessionTabDedupeKey } from '@/stores/ui/contextTabs';
import { getAllSyncSessionMap } from '@/sync/sync-refs';
import {
  contextPanelSessionScope,
  setContextPanelOwnerScope,
  type ContextPanelSessionScope,
} from '@/stores/ui/contextPanelSession';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';

export type ContextPanelSessionScopeState = ContextPanelSessionScope & {
  directory: string;
  directoryKey: string;
};

export const useContextPanelSessionScope = (): ContextPanelSessionScopeState => {
  const directory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (directory ? normalizeContextPanelDirectoryKey(directory) : ''),
    [directory],
  );
  const sessionId = useSessionUIStore((state) => state.currentSessionId ?? null);
  return React.useMemo(
    () => ({
      directory,
      directoryKey,
      ...contextPanelSessionScope(getRuntimeKey(), sessionId),
    }),
    [directory, directoryKey, sessionId],
  );
};

export const useContextPanelSessionSync = (): void => {
  const { directoryKey, ownerKey, ownerSessionId } = useContextPanelSessionScope();
  const sessionsById = useGlobalSessionsStore((state) => state.entityById);
  const previousRef = React.useRef<{ directory: string; ownerKey: string } | null>(null);
  React.useLayoutEffect(() => {
    setContextPanelOwnerScope({ ownerSessionId, ownerKey });
    const panel = directoryKey ? useUIStore.getState().contextPanelByDirectory[directoryKey] : undefined;
    const needsOwnerMigration = panel?.tabs.some((tab) => (
      tab.mode === 'chat' && tab.readOnly && parseSessionTabDedupeKey(tab.dedupeKey) !== null
    ));
    if (panel && needsOwnerMigration) {
      const migrated = migrateContextPanelDirectoryV35(
        panel,
        useUIStore.getState().contextSurfaceZones,
        (childSessionId) => sessionsById.get(childSessionId)?.parentID
          ?? getAllSyncSessionMap().get(childSessionId)?.parentID
          ?? null,
      );
      if (migrated !== panel) {
        useUIStore.setState((state) => ({
          contextPanelByDirectory: { ...state.contextPanelByDirectory, [directoryKey]: migrated },
        }));
      }
    }
    const previous = previousRef.current;
    if (previous?.ownerKey === ownerKey && previous.directory === directoryKey) return;
    useUIStore.getState().switchContextPanelOwner({
      from: previous,
      to: { directory: directoryKey, ownerKey, ownerSessionId },
    });
    previousRef.current = { directory: directoryKey, ownerKey };
  }, [directoryKey, ownerKey, ownerSessionId, sessionsById]);
};
