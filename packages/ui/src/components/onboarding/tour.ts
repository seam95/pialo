export const REPLAY_TOUR = 'pialo:replay-tour';
export const TOUR_SEEN = 'pialo.tour.seen';

export type TourStep = 'welcome' | 'providers' | 'changes' | 'workStatus' | 'lead' | 'remote';

export type TourPolicy = {
  enterpriseMode: boolean;
  remoteAccessRestricted: boolean;
};

export function tourSteps(policy: TourPolicy): TourStep[] {
  const steps: TourStep[] = ['welcome'];
  if (!policy.enterpriseMode) {
    steps.push('providers');
  }
  steps.push('changes', 'workStatus', 'lead');
  if (!policy.remoteAccessRestricted) {
    steps.push('remote');
  }
  return steps;
}

export function canReplayTour(context: {
  known?: boolean;
  isMobile: boolean;
  isCapacitor: boolean;
  isHostedMobile: boolean;
}): boolean {
  return !context.isMobile && !context.isCapacitor && !context.isHostedMobile;
}

export function shouldOpenTour(state: {
  requested: boolean;
  autoOpen: boolean;
  policyKnown: boolean;
  policyLoading: boolean;
}): boolean {
  if (state.policyKnown) return state.requested || state.autoOpen;
  return state.requested && !state.policyLoading;
}

export function shouldAutoOpenTour(state: {
  seen: boolean;
  policyKnown: boolean;
  skipOnboarding: boolean;
  projectsReady: boolean;
  hasProjects: boolean;
  blocked: boolean;
  isMobile: boolean;
}): boolean {
  return (
    !state.seen
    && state.policyKnown
    && !state.skipOnboarding
    && state.projectsReady
    && !state.hasProjects
    && !state.blocked
    && !state.isMobile
  );
}

export function shouldMarkExistingUserSeen(state: {
  seen: boolean;
  policyKnown: boolean;
  skipOnboarding: boolean;
  projectsReady: boolean;
  hasProjects: boolean;
}): boolean {
  return !state.seen && state.policyKnown && !state.skipOnboarding && state.projectsReady && state.hasProjects;
}
