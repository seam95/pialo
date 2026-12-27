export const sumGitDiffStats = (
  stats: {
    staged?: Record<string, { insertions?: number; deletions?: number } | undefined>;
    working?: Record<string, { insertions?: number; deletions?: number } | undefined>;
  } | null | undefined,
) => {
  let additions = 0;
  let deletions = 0;
  if (!stats) return { additions, deletions };
  for (const entry of [...Object.values(stats.staged ?? {}), ...Object.values(stats.working ?? {})]) {
    additions += entry?.insertions ?? 0;
    deletions += entry?.deletions ?? 0;
  }
  return { additions, deletions };
};
