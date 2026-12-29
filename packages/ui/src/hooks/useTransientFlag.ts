import React from 'react';
import { afterDelay } from '@/lib/timing/afterDelay';

export function useTransientFlag(durationMs: number): [boolean, () => void] {
  const [active, setActive] = React.useState(false);
  const [triggerNonce, setTriggerNonce] = React.useState(0);

  const trigger = React.useCallback(() => {
    setActive(true);
    setTriggerNonce((nonce) => nonce + 1);
  }, []);

  React.useEffect(() => {
    if (triggerNonce === 0) return;
    return afterDelay(durationMs, () => setActive(false));
  }, [durationMs, triggerNonce]);

  return [active, trigger];
}
