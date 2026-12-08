import type { Session } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { isOperatorChildSession, permissionsAfterTakeOver } from '@/lib/sessionOperatorChild';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { patchSessionMetadata } from './session-actions';
import { takeOverSubsession } from '@/lib/pi/host-api';
import { withSessionWorkState } from '@/lib/sessionWorkMetadata';

export const takeOverSession = async (sessionId: string, directory: string | null): Promise<Session | null> => {
  const runtimeKeyAtClick = getRuntimeKey();
  try {
    const current = await piClient.getSession(sessionId, directory);
    if (getRuntimeKey() !== runtimeKeyAtClick) return null;
    if (!isOperatorChildSession(current)) return current;
    const effectiveDirectory = directory ?? current.directory ?? '';
    await piClient.setSessionPermissions(sessionId, permissionsAfterTakeOver(current.permissions), directory);
    await takeOverSubsession(piClient, sessionId, effectiveDirectory);
    return await patchSessionMetadata(sessionId, directory, (metadata) => withSessionWorkState(metadata, 'open', Date.now()), runtimeKeyAtClick);
  } catch (error) {
    if (getRuntimeKey() !== runtimeKeyAtClick) return null;
    throw error;
  }
};

export const takeOverSessions = async (sessions: readonly Session[], directoryOf: (session: Session) => string | null): Promise<string[]> => {
  const failed: string[] = [];
  const runtimeKey = getRuntimeKey();
  for (const session of sessions) {
    if (getRuntimeKey() !== runtimeKey) break;
    try {
      await takeOverSession(session.id, directoryOf(session));
    } catch {
      failed.push(session.id);
    }
  }
  return failed;
};
