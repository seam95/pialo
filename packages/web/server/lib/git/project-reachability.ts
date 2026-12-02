import path from 'node:path';
import { directoryReachability } from '../directory-reachability/index.js';
import type { WorktreeListMemory } from './worktree-registry.js';

export interface UnreachableProjectEntry {
  directory: string;
  isGitRepository: boolean;
  status?: null;
  root?: null;
  errors: string[];
}

export interface OfflineWorktreeEntry {
  head: string;
  name: string;
  branch: string;
  path: string;
  prunable: boolean;
}

export interface OfflineWorktreeCheck {
  offline: boolean;
  worktrees: OfflineWorktreeEntry[];
}

interface WorktreeMemoryEntry {
  head?: string;
  worktree?: string;
  branch?: string;
  bare?: boolean;
  prunable?: boolean;
}

export const buildUnreachableProjectEntry = (
  directory: string,
  { wantsStatus, wantsRoot }: { wantsStatus: boolean; wantsRoot: boolean },
): UnreachableProjectEntry => {
  const entry: UnreachableProjectEntry = {
    directory,
    isGitRepository: true,
    errors: ['unreachable'],
  };
  if (wantsStatus) entry.status = null;
  if (wantsRoot) entry.root = null;
  return entry;
};

export const isDirectoryUnreachable = async (directory: string): Promise<boolean> => {
  const reachability = await directoryReachability.check(directory);
  return reachability.state === 'unreachable';
};

export const observeWorktreeTopologyIfReachable = async (
  directory: string,
  observe: (dir: string) => void,
): Promise<void> => {
  if (!(await isDirectoryUnreachable(directory))) {
    void observe(directory);
  }
};

export const listCachedWorktreesIfOffline = async <Entry extends WorktreeMemoryEntry>(
  directoryPath: string,
  worktreeListMemory: WorktreeListMemory<Entry>,
): Promise<OfflineWorktreeCheck> => {
  const reachability = await directoryReachability.check(directoryPath);
  if (reachability.state === 'missing') {
    return { offline: true, worktrees: [] };
  }
  if (reachability.state === 'unreachable') {
    const cached = worktreeListMemory.read(directoryPath) ?? [];
    return {
      offline: true,
      worktrees: cached
        .filter((candidate) => candidate.bare !== true)
        .map((entry) => ({
          head: entry.head || '',
          name: path.basename(entry.worktree || ''),
          branch: entry.branch || '',
          path: entry.worktree || '',
          prunable: entry.prunable === true,
        })),
    };
  }
  return { offline: false, worktrees: [] };
};
