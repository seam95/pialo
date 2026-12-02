import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useSidebarSectionsUiStore } from '../sections/sectionActions';

export const useSidebarReadsActivityTime = (): boolean => {
  const projectSortOrder = useSessionDisplayStore((state) => state.projectSortOrder);
  const readsSectionActivity = useSessionDisplayStore((state) => state.sections.some(
    (entry) => entry.kind === 'custom' && entry.filter.activity !== 'any',
  ));
  const readsDraftActivity = useSidebarSectionsUiStore(
    (state) => state.draft?.kind === 'custom' && state.draft.filter.activity !== 'any',
  );
  return projectSortOrder === 'recent' || readsSectionActivity || readsDraftActivity;
};
