type NestedRepoDiscoveryEntry = string[] | null | 'unsupported';

interface NestedRepoSelectionState {
  directories: ReadonlyMap<string, { isGitRepo: boolean | null; repoUnreadable: string | null }>;
  nestedReposByRoot: ReadonlyMap<string, NestedRepoDiscoveryEntry>;
  nestedRepoSelection: ReadonlyMap<string, string>;
  staleClearedSelections: ReadonlyMap<string, ReadonlySet<string>>;
}

export const selectAutoNestedRepoExclusions = (state: NestedRepoSelectionState, root: string): ReadonlySet<string> | null => {
  if (state.nestedRepoSelection.has(root) || state.directories.get(root)?.isGitRepo !== false) return null;
  const repositories = state.nestedReposByRoot.get(root);
  if (!Array.isArray(repositories)) return null;
  const excluded = new Set(state.staleClearedSelections.get(root));
  for (const repository of repositories) {
    const entry = state.directories.get(repository);
    if (entry?.isGitRepo === false || entry?.repoUnreadable != null) excluded.add(repository);
  }
  return excluded.size ? excluded : null;
};
