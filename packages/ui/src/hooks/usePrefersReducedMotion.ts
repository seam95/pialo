import React from 'react';

import { prefersReducedMotion } from '@/lib/layoutAnimation';

const subscribeMotion = (change: () => void) => {
    const query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    query?.addEventListener('change', change);
    return () => query?.removeEventListener('change', change);
};

export const usePrefersReducedMotion = (): boolean =>
    React.useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true);
