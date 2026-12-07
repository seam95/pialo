import React from 'react';

import { shortcutRegistry } from '@/lib/shortcuts';

export function useShortcutSuspension(active: boolean): void {
  React.useEffect(() => {
    if (!active) return undefined;
    return shortcutRegistry.suspend();
  }, [active]);
}
