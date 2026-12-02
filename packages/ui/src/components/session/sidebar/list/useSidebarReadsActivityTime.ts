import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';

export const useSidebarReadsActivityTime = (): boolean => {
  const projectSortOrder = useSessionDisplayStore((state) => state.projectSortOrder);
  const readsSectionActivity = useSessionDisplayStore((state) => state.sections.some(
    (entry) => entry.kind === 'custom' && entry.filter.activity !== 'any',
  ));
  return projectSortOrder === 'recent' || readsSectionActivity;
};
