import React from 'react';
import type { Locale } from '@/lib/i18n';
import { updateDesktopSettings } from '@/lib/persistence';
import { sessionEvents } from '@/lib/sessionEvents';
import { applyAppearanceLocale } from '@/lib/settings/appearanceLocale';
import { useEnterprisePolicyStore } from '@/stores/useEnterprisePolicyStore';
import { useUIStore } from '@/stores/useUIStore';
import { TourDialog } from './TourDialog';

export type ProductTourProps = {
  hidden: boolean;
  onClose: () => void;
};

export const ProductTour: React.FC<ProductTourProps> = ({ hidden, onClose }) => {
  const enterpriseMode = useEnterprisePolicyStore((state) => state.enterpriseMode);
  const remoteAccessRestricted = useEnterprisePolicyStore((state) => state.remoteAccessRestricted);

  const handleLocale = async (next: Locale) => {
    const applied = await applyAppearanceLocale(next);
    if (applied) {
      void updateDesktopSettings({ locale: next });
    }
  };

  const handleOpenProviders = () => {
    onClose();
    useUIStore.getState().openSettingsAt('providers');
  };

  return (
    <TourDialog
      hidden={hidden}
      enterpriseMode={enterpriseMode}
      remoteAccessRestricted={remoteAccessRestricted}
      onClose={onClose}
      onLocale={handleLocale}
      onOpenProviders={handleOpenProviders}
      onAddProject={() => sessionEvents.requestDirectoryDialog()}
    />
  );
};
