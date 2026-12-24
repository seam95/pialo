import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { ProgressGlyph } from '@/components/ui/progress-glyph';
import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { cn } from '@/lib/utils';

function subscribeMotion(change: () => void) {
  const query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  query?.addEventListener('change', change);
  return () => query?.removeEventListener('change', change);
}

export function PendingRequestIcon({ kind, className }: { kind: 'permission' | 'form'; className?: string }) {
  const animated = useSessionDisplayStore((state) => state.animatedActivityIndicators);
  const reduced = React.useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true);
  return animated && !reduced
    ? <ProgressGlyph state={kind === 'permission' ? 'permission' : 'question'} className={className} />
    : <Icon name={kind === 'permission' ? 'shield' : 'question'} className={cn('size-3', className)} />;
}
