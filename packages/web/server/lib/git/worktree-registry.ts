export interface WorktreeListMemory<Entry> {
  resolve: (repositoryRoot: string, load: () => Promise<Entry[]>) => Promise<Entry[]>;
  read: (repositoryRoot: string) => Entry[] | null;
}

export const createWorktreeListMemory = <Entry>(): WorktreeListMemory<Entry> => {
  const remembered = new Map<string, Entry[]>();

  return {
    async resolve(repositoryRoot, load) {
      try {
        const entries = await load();
        remembered.set(repositoryRoot, entries);
        return entries;
      } catch (error) {
        const fallback = remembered.get(repositoryRoot);
        if (fallback) return fallback;
        throw error;
      }
    },
    read(repositoryRoot) {
      return remembered.get(repositoryRoot) ?? null;
    },
  };
};
