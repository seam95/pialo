import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';

import type { SessionNode } from '../types';

export const useLiveSessionNode = (node: SessionNode): Session => {
  const live = useGlobalSessionsStore((state) => state.entityById.get(node.session.id));
  return live ?? node.session;
};
