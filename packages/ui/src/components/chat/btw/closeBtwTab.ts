import { cancelBtwOperation, btwPendingComposerKey, destroyBtwSession, waitForBtwOperation } from '@/lib/btw';
import { clearChatDraft, createChatDraftIdentity, getChatDraftIdentityKey } from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getBtwSessionID } from '@/lib/sessionBtwMetadata';
import { getAllSyncSessionMap } from '@/sync/sync-refs';
import { useInputStore } from '@/sync/input-store';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useBtwStore } from '@/stores/useBtwStore';
import { useUIStore } from '@/stores/useUIStore';
import { buildBtwTabDedupeKey, buildContextPanelTabID } from '@/stores/ui/contextTabs';

export async function closeBtwTab(directory: string, parentSessionId: string): Promise<boolean> {
  if (!directory || !parentSessionId) return false;
  const expectedRuntimeKey = getRuntimeKey();
  const tabID = buildContextPanelTabID('chat', buildBtwTabDedupeKey(parentSessionId));

  const store = useBtwStore.getState();
  const panel = store.byParent[parentSessionId];

  if (panel?.destroying && !panel.destroyFailed) return false;
  if (!useGlobalSessionsStore.getState().entityById.has(parentSessionId)) return false;

  useInputStore.getState().consumePendingBtwComposerRequest(parentSessionId);

  const clearPendingDraft = () => {
    const pendingIdentity = createChatDraftIdentity(expectedRuntimeKey, directory, btwPendingComposerKey(parentSessionId));
    if (pendingIdentity && getChatDraftIdentityKey(pendingIdentity)) {
      clearChatDraft(pendingIdentity, true);
    }
  };

  if (panel?.creating) {
    if (panel.cancelRequested) return false;
    const hadExistingFork = Boolean(panel.replacing || getBtwSessionID(getAllSyncSessionMap().get(parentSessionId)));
    cancelBtwOperation(parentSessionId);
    if (!hadExistingFork) {
      useUIStore.getState().closeContextPanelTab(directory, tabID);
      return true;
    }
    await waitForBtwOperation(parentSessionId);
    if (getRuntimeKey() !== expectedRuntimeKey) return false;
  }

  const forkSessionId = getBtwSessionID(getAllSyncSessionMap().get(parentSessionId));
  if (forkSessionId) {
    const removed = await destroyBtwSession({ parentSessionId, btwSessionId: forkSessionId, directory });
    if (!removed || getRuntimeKey() !== expectedRuntimeKey) return false;
    clearPendingDraft();
    useUIStore.getState().closeContextPanelTab(directory, tabID);
    return true;
  }

  clearPendingDraft();
  store.clearPanelState(parentSessionId);
  useUIStore.getState().closeContextPanelTab(directory, tabID);
  return true;
}
