import React from 'react';

import { useUIStore } from '@/stores/useUIStore';
import {
  areAllWorkStatusSectionsHidden,
  sanitizeWorkStatusSectionOrder,
  type WorkStatusSectionId,
} from './sections';

export const useWorkStatusHiddenSections = () => {
  const isMobile = useUIStore((state) => state.isMobile);
  const hidden = useUIStore((state) => (isMobile ? state.mobileWorkStatusHiddenSections : state.workStatusHiddenSections));
  const setSectionVisible = useUIStore((state) => (isMobile ? state.setMobileWorkStatusSectionVisible : state.setWorkStatusSectionVisible));
  const setHiddenSections = useUIStore((state) => (isMobile ? state.setMobileWorkStatusHiddenSections : state.setWorkStatusHiddenSections));
  return { hidden, setSectionVisible, setHiddenSections };
};

export type WorkStatusSectionLayout = {
  sectionOrder: WorkStatusSectionId[];
  hiddenSections: readonly string[];
  allSectionsHidden: boolean;
};

export const useWorkStatusSectionLayout = (): WorkStatusSectionLayout => {
  const { hidden } = useWorkStatusHiddenSections();
  const storedOrder = useUIStore((state) => state.workStatusSectionOrder);
  const explicitOrder = useUIStore((state) => state.workStatusSectionOrderExplicit);
  const sectionOrder = React.useMemo(
    () => sanitizeWorkStatusSectionOrder(storedOrder, explicitOrder),
    [storedOrder, explicitOrder],
  );
  return {
    sectionOrder,
    hiddenSections: hidden,
    allSectionsHidden: areAllWorkStatusSectionsHidden(hidden),
  };
};
