import { describe, expect, test } from 'bun:test';

import { LOCALES } from '../runtime';
import { projectsSettingsI18n } from './projects-settings.i18n';

describe('projectsSettingsI18n', () => {
  test('defines every key across all supported locales', () => {
    const enKeys = Object.keys(projectsSettingsI18n.en).sort();
    for (const locale of LOCALES) {
      const dict = projectsSettingsI18n[locale];
      expect(Object.keys(dict).sort()).toEqual(enKeys);
      for (const value of Object.values(dict)) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
