import React from 'react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SETTINGS_SELECT_TRIGGER_CLASS,
  SettingsSection,
  SettingsStackedField,
  SettingsTwoColumn,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { updateDesktopSettings } from '@/lib/persistence';
import { applyAppearanceLocale } from '@/lib/settings/appearanceLocale';

export const LanguageSettings: React.FC = () => {
  const { locale, locales, label, t } = useI18n();

  const handleLocaleChange = React.useCallback((value: string) => {
    const next = locales.find((candidate) => candidate === value);
    if (!next) return;
    void applyAppearanceLocale(next).then((applied) => {
      if (applied) void updateDesktopSettings({ locale: next });
    });
  }, [locales]);

  return (
    <SettingsSection title={t('settings.pialo.visual.section.localization')}>
      <SettingsTwoColumn>
        <SettingsStackedField
          label={t('settings.appearance.language.label')}
          info={t('settings.appearance.language.description')}
          settingsItem="appearance.language"
        >
          <Select value={locale} onValueChange={handleLocaleChange}>
            <SelectTrigger aria-label={t('settings.appearance.language.select')} className={SETTINGS_SELECT_TRIGGER_CLASS}>
              <SelectValue>{label(locale)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {locales.map((availableLocale) => (
                <SelectItem key={availableLocale} value={availableLocale}>
                  {label(availableLocale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsStackedField>
      </SettingsTwoColumn>
    </SettingsSection>
  );
};
