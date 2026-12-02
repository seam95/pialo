import React from 'react';

import { useShownAfter } from '@/hooks/useShownAfter';

type SessionSelection = { sessionId: string | null; directory: string | null };

const STARVED_SWITCH_MS = 300;

export const useShownSessionSelection = <T extends SessionSelection>(target: T): T => {
    const deferred = React.useDeferredValue(target);
    const lastShownRef = React.useRef<T>(target);
    const settled = deferred.sessionId === target.sessionId
      || (deferred.sessionId === null && target.sessionId !== null);
    const starved = useShownAfter(!settled && target.sessionId !== null, STARVED_SWITCH_MS);

    let shown: T;
    if (settled || (starved && target.sessionId !== null)) {
      shown = target;
    } else if (deferred.sessionId !== lastShownRef.current.sessionId) {
      shown = lastShownRef.current;
    } else {
      shown = deferred;
    }

    React.useLayoutEffect(() => {
      lastShownRef.current = shown;
    }, [shown]);

    return shown;
};
