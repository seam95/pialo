import type { SimpleGit } from 'simple-git';
import { literalPathspec } from './index-snapshot.js';

type RawGit = Pick<SimpleGit, 'raw'>;

const COMBINED_OR_UNMERGED_PATH_DIFF = /^(?:diff --cc |\* Unmerged path )/m;

export const readPathDiffShowingConflictAgainstHead = async (git: RawGit, diffArgs: string[], pathspecs: string[]) => {
  const diff = await git.raw([...diffArgs, ...pathspecs]);
  if (pathspecs.length === 0 || !COMBINED_OR_UNMERGED_PATH_DIFF.test(diff)) return diff;
  return git.raw([...diffArgs.filter((arg) => arg !== '--cached'), 'HEAD', ...pathspecs]);
};

export const isPathMergeConflicted = async (git: RawGit, repoPath: string) => Boolean(
  (await git.raw(['ls-files', '--unmerged', '--', literalPathspec(repoPath)])).trim(),
);

export const assertPathHasNoMergeConflict = async (git: RawGit, repoPath: string) => {
  if (await isPathMergeConflicted(git, repoPath)) {
    throw new Error('Resolve the merge conflict in this file before staging, unstaging or reverting its hunks.');
  }
};
