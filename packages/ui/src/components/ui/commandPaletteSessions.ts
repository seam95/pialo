import type { Session } from '@/lib/pi/model';
import type { ConversationMetadata } from '@/lib/search/conversationSearch';

export function buildCommandPaletteMetadataItems(
  activeSessions: readonly Session[],
  archivedSessions: readonly Session[],
  resolveDirectory: (session: Session) => string | null | undefined,
): ConversationMetadata[] {
  const items: ConversationMetadata[] = [];
  for (const session of activeSessions) {
    items.push({
      sessionId: session.id,
      title: session.title ?? '',
      projectLabel: null,
      worktreeLabel: null,
      directory: resolveDirectory(session) ?? null,
      archived: session.time.archived != null,
      updatedAt: session.time.updated,
    });
  }
  for (const session of archivedSessions) {
    items.push({
      sessionId: session.id,
      title: session.title ?? '',
      projectLabel: null,
      worktreeLabel: null,
      directory: resolveDirectory(session) ?? null,
      archived: session.time.archived != null,
      updatedAt: session.time.updated,
    });
  }
  return items;
}

export function selectRecentPaletteSessions(
  sessions: readonly Session[],
  limit: number,
  resolveDirectory: (session: Session) => string | null | undefined,
): Array<{ session: Session; directory: string | null | undefined }> {
  const count = Math.min(limit, sessions.length);
  const rows: Array<{ session: Session; directory: string | null | undefined }> = [];
  for (let index = 0; index < count; index += 1) {
    const session = sessions[index];
    if (!session) continue;
    rows.push({ session, directory: resolveDirectory(session) });
  }
  return rows;
}
