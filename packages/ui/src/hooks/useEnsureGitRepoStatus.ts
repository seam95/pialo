import React from 'react';

import type { GitAPI } from '@/lib/api/types';
import { useGitStore } from '@/stores/useGitStore';

export const useEnsureGitRepoStatus = (
  enabled: boolean,
  directory: string | null,
  isGitRepoRaw: boolean | null,
  git: GitAPI | undefined,
): void => {
  React.useEffect(() => {
    if (!enabled || !directory || isGitRepoRaw !== null || !git) return;
    void useGitStore.getState().ensureStatus(directory, git);
  }, [directory, enabled, git, isGitRepoRaw]);
};
