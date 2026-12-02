import type { Session } from '@/lib/pi/model';

type CachedKey = { plain?: string; withActivityTime?: string };

const keyCache = new WeakMap<Session, CachedKey>();

const buildKey = (session: Session, withActivityTime: boolean): string => [
  session.id,
  session.directory ?? '',
  session.parentID ?? '',
  session.title,
  session.projectID ?? '',
  session.time?.archived ? '1' : '0',
  withActivityTime ? String(session.time?.updated ?? '') : '',
].join('\u0000');

const sessionKey = (session: Session, withActivityTime: boolean): string => {
  const cached = keyCache.get(session) ?? {};
  keyCache.set(session, cached);
  if (withActivityTime) {
    cached.withActivityTime ??= buildKey(session, true);
    return cached.withActivityTime;
  }
  cached.plain ??= buildKey(session, false);
  return cached.plain;
};

export const sidebarStructureKey = (sessions: readonly Session[], withActivityTime: boolean): string => {
  const parts: string[] = [];
  for (const session of sessions) parts.push(sessionKey(session, withActivityTime));
  return parts.join('\n');
};

export const haveSameSidebarStructure = (
  previous: readonly Session[],
  next: readonly Session[],
  withActivityTime: boolean,
): boolean => {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    if (sessionKey(previous[index], withActivityTime) !== sessionKey(next[index], withActivityTime)) return false;
  }
  return true;
};
