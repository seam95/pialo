import type { SessionLineage } from '@pialo/contracts';

export const MAX_SUBSESSION_DEPTH = 3;
export const NORMAL_AUTO_START_CAP = 10;
export const LEAD_AUTO_START_CAP = 30;
export const FAMILY_MAX_CONCURRENT_MANAGED = 6;

export const depthOfParentLineage = (parentLineage: SessionLineage | null | undefined): number => (
  (parentLineage?.depth ?? 0) + 1
);

export interface SubsessionCapsCheck {
  ok: boolean;
  reason?: 'start_cap' | 'concurrency_cap' | undefined;
}

export interface SubsessionCaps {
  canAutoStart: (familyRootId: string) => SubsessionCapsCheck;
  noteAutoStart: (familyRootId: string) => void;
  noteUserMessage: (familyRootId: string) => void;
  canStartManaged: (familyRootId: string) => SubsessionCapsCheck;
  noteManagedStart: (familyRootId: string, childSessionId: string) => void;
  noteManagedEnd: (familyRootId: string, childSessionId: string) => void;
  resumeWake: (familyRootId: string) => void;
  forgetRoot: (familyRootId: string) => void;
}

export function createSubsessionCaps(dependencies: {
  isLeadSession: (sessionId: string) => boolean;
  now?: (() => number) | undefined;
}): SubsessionCaps {
  const autoStarts = new Map<string, number>();
  const runningManaged = new Map<string, Set<string>>();

  const capOf = (familyRootId: string): number => (
    dependencies.isLeadSession(familyRootId) ? LEAD_AUTO_START_CAP : NORMAL_AUTO_START_CAP
  );

  const runningOf = (familyRootId: string): Set<string> => {
    const existing = runningManaged.get(familyRootId);
    if (existing) return existing;
    const fresh = new Set<string>();
    runningManaged.set(familyRootId, fresh);
    return fresh;
  };

  return {
    canAutoStart: (familyRootId) => {
      if ((autoStarts.get(familyRootId) ?? 0) >= capOf(familyRootId)) return { ok: false, reason: 'start_cap' };
      return { ok: true };
    },
    noteAutoStart: (familyRootId) => {
      autoStarts.set(familyRootId, (autoStarts.get(familyRootId) ?? 0) + 1);
    },
    noteUserMessage: (familyRootId) => {
      autoStarts.set(familyRootId, 0);
    },
    canStartManaged: (familyRootId) => {
      if (runningOf(familyRootId).size >= FAMILY_MAX_CONCURRENT_MANAGED) return { ok: false, reason: 'concurrency_cap' };
      return { ok: true };
    },
    noteManagedStart: (familyRootId, childSessionId) => {
      runningOf(familyRootId).add(childSessionId);
    },
    noteManagedEnd: (familyRootId, childSessionId) => {
      runningOf(familyRootId).delete(childSessionId);
    },
    resumeWake: (familyRootId) => {
      autoStarts.set(familyRootId, 0);
    },
    forgetRoot: (familyRootId) => {
      autoStarts.delete(familyRootId);
      runningManaged.delete(familyRootId);
    },
  };
}
