import { create } from 'zustand';
import { piClient } from '@/lib/pi/client';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { refreshSessionBackgroundCommands, useBackgroundShellsStore } from '@/sync/background-shells';

type StoppingState = {
  ids: ReadonlySet<string>;
};

const useStoppingStore = create<StoppingState>(() => ({ ids: new Set() }));

const stopInSession = async (sessionId: string, ids: Set<string>): Promise<void> => {
  const isCurrent = captureRuntimeInstance();
  const results = await Promise.allSettled([...ids].map((id) => (
    runBackgroundNetworkTask(() => piClient.stopBackgroundCommand(sessionId, id), 'active-session')
  )));
  if (!isCurrent()) return;
  const answered = results.some((result) => result.status === 'fulfilled' && result.value !== undefined);
  if (answered) {
    await refreshSessionBackgroundCommands(sessionId, (target) => piClient.sessionResources(target));
  }
  if (!isCurrent()) return;
  const failed = results.some((result) => result.status === 'rejected' && piClient.errorCodeOf(result.reason) !== 'HOST_CHANGED');
  const { byId } = useBackgroundShellsStore.getState();
  if (failed || (answered && [...ids].some((id) => byId.has(id)))) {
    throw new Error('A background command could not be confirmed stopped.');
  }
};

export const stopBackgroundCommands = async (
  commands: readonly { sessionId: string; commandId: string }[],
): Promise<void> => {
  const pending = new Map<string, Set<string>>();
  const ids = new Set(useStoppingStore.getState().ids);
  for (const { sessionId, commandId } of commands) {
    if (ids.has(commandId)) continue;
    ids.add(commandId);
    const group = pending.get(sessionId);
    if (group) group.add(commandId);
    else pending.set(sessionId, new Set([commandId]));
  }
  if (!pending.size) return;
  useStoppingStore.setState({ ids });
  const results = await Promise.allSettled([...pending].map(async ([sessionId, group]) => {
    try {
      await stopInSession(sessionId, group);
    } finally {
      const remaining = new Set(useStoppingStore.getState().ids);
      for (const id of group) remaining.delete(id);
      useStoppingStore.setState({ ids: remaining });
    }
  }));
  if (results.some((result) => result.status === 'rejected')) throw new Error('A background command did not stop.');
};

export const useBackgroundCommandStopping = (commandId: string): boolean => (
  useStoppingStore((state) => state.ids.has(commandId))
);

export const useBackgroundCommandStoppingIds = (): ReadonlySet<string> => (
  useStoppingStore((state) => state.ids)
);

export const resetBackgroundCommandStopping = (): void => {
  useStoppingStore.setState({ ids: new Set() });
};
