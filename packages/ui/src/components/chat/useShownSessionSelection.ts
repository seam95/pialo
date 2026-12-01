import React from 'react';

import { useShownAfter } from '@/hooks/useShownAfter';

type SessionSelection = { sessionId: string | null; directory: string | null };

const STARVED_SWITCH_MS = 300;

export const useShownSessionSelection = <T extends SessionSelection>(target: T): T => {
    const deferred = React.useDeferredValue(target);
    const settled = deferred.sessionId === target.sessionId
      || (deferred.sessionId === null && target.sessionId !== null);
    const starved = useShownAfter(!settled, STARVED_SWITCH_MS);
    if (settled || (starved && target.sessionId !== null)) return target;
    return deferred;
};
