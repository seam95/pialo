import { describe, expect, test } from 'bun:test';

import { LOCALES } from '../runtime';
import { providersSettingsI18n } from './providers-settings.i18n';

describe('providersSettingsI18n', () => {
  test('defines every key across all supported locales', () => {
    const enKeys = Object.keys(providersSettingsI18n.en).sort();
    for (const locale of LOCALES) {
      const dict = providersSettingsI18n[locale];
      expect(Object.keys(dict).sort()).toEqual(enKeys);
      for (const value of Object.values(dict)) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
