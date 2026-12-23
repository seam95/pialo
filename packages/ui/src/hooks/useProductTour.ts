import React from 'react';
import { REPLAY_TOUR, shouldAutoOpenTour, shouldMarkExistingUserSeen, shouldOpenTour, TOUR_SEEN } from '@/components/onboarding/tour';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useEnterprisePolicyStore } from '@/stores/useEnterprisePolicyStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';
import { getSafeStorage } from '@/stores/utils/safeStorage';

const loadTour = () => import('@/components/onboarding/ProductTour').then((module) => module.ProductTour);

export function useProductTour({ blocked, runtimeEpoch = 0 }: { blocked: boolean; runtimeEpoch?: number }) {
  const [requested, setRequested] = React.useState(false);
  const [seen, setSeen] = React.useState(() => getSafeStorage().getItem(TOUR_SEEN) === '1');
  const policyStatus = useEnterprisePolicyStore((state) => state.status);
  const loadedRuntimeKey = useEnterprisePolicyStore((state) => state.loadedRuntimeKey);
  const skipOnboarding = useEnterprisePolicyStore((state) => state.skipOnboarding);
  const projectsReady = useProjectsStore((state) => state.hasServerSnapshot && !state.serverSnapshotFailed);
  const hasProjects = useProjectsStore((state) => state.projects.length > 0);
  const isSettingsDialogOpen = useUIStore((state) => state.isSettingsDialogOpen);
  const isMobile = useUIStore((state) => state.isMobile);
  const runtimeKey = getRuntimeKey();
  const policyKnown = policyStatus === 'known' && loadedRuntimeKey === runtimeKey;
  const policyLoading = policyStatus === 'loading';

  React.useEffect(() => {
    void useEnterprisePolicyStore.getState().loadPolicy();
  }, [runtimeEpoch, runtimeKey]);

  React.useEffect(() => {
    const onReplay = () => {
      setRequested(true);
      if (useEnterprisePolicyStore.getState().status !== 'known') {
        void useEnterprisePolicyStore.getState().loadPolicy();
      }
    };
    window.addEventListener(REPLAY_TOUR, onReplay);
    return () => window.removeEventListener(REPLAY_TOUR, onReplay);
  }, []);

  React.useEffect(() => {
    if (shouldMarkExistingUserSeen({ seen, policyKnown, skipOnboarding, projectsReady, hasProjects })) {
      getSafeStorage().setItem(TOUR_SEEN, '1');
      setSeen(true);
    }
  }, [hasProjects, policyKnown, projectsReady, seen, skipOnboarding]);

  const close = React.useCallback(() => {
    setRequested(false);
    setSeen(true);
    getSafeStorage().setItem(TOUR_SEEN, '1');
  }, []);

  const autoOpen = shouldAutoOpenTour({
    seen,
    policyKnown,
    skipOnboarding,
    projectsReady,
    hasProjects,
    blocked: blocked || isSettingsDialogOpen,
    isMobile,
  });

  const needed = shouldOpenTour({ requested, autoOpen, policyKnown, policyLoading });
  const Tour = useOnDemandComponent(needed, loadTour, () => {
    setRequested(false);
  });

  return {
    Tour: needed ? Tour : null,
    hidden: isSettingsDialogOpen || (blocked && !requested),
    close,
  };
}
