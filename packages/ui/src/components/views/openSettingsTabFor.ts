import { themeVariantForSearchTarget, useThemeVariantTabStore } from '@/components/sections/pialo/themeVariantTab';
import type { SettingsPageSlug } from '@/lib/settings/metadata';
import { projectSettingsTabForSearchTarget, useProjectSettingsTabStore } from '@/components/sections/projects/projectSettingsTabs';
import { applySettingsTabForSearchTarget } from '@/stores/settingsTabsStore';

export const openSettingsTabFor = (itemId: string, page: SettingsPageSlug): void => {
  const themeVariant = themeVariantForSearchTarget(itemId);
  if (themeVariant) useThemeVariantTabStore.getState().setVariant(themeVariant);
  applySettingsTabForSearchTarget(itemId, page);
  const projectTab = projectSettingsTabForSearchTarget(itemId);
  if (projectTab) useProjectSettingsTabStore.getState().setTab(projectTab);
};
