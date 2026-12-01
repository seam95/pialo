import { describe, expect, test } from 'bun:test';

import { LOCALES } from '@/lib/i18n/runtime';
import { capabilitySettingsI18n } from './capability-settings.i18n';

const placeholderPattern = /\{[a-zA-Z]+\}/g;

const placeholdersOf = (value: string): string[] => [...value.matchAll(placeholderPattern)].map((match) => match[0]).sort();

describe('capability settings translations', () => {
  test('all 15 locales define the same keys, each with text', () => {
    const englishKeys = Object.keys(capabilitySettingsI18n.en).sort();
    expect(LOCALES).toHaveLength(15);

    for (const locale of LOCALES) {
      const dictionary: Record<string, string> = capabilitySettingsI18n[locale];
      expect(Object.keys(dictionary).sort()).toEqual(englishKeys);
      for (const key of englishKeys) {
        expect(dictionary[key]?.trim()).toBeTruthy();
      }
    }
  });

  test('placeholders stay intact across locales', () => {
    for (const [key, english] of Object.entries(capabilitySettingsI18n.en)) {
      const expected = placeholdersOf(english);
      for (const locale of LOCALES) {
        const dictionary: Record<string, string> = capabilitySettingsI18n[locale];
        expect(placeholdersOf(dictionary[key])).toEqual(expected);
      }
    }
  });

  test('non-English locales provide real translations for prose keys', () => {
    const proseKeys = [
      'settings.capability.trust.description',
      'settings.mcp.workbench.empty',
      'settings.mcp.workbench.log.description',
      'settings.mcp.workbench.editor.description',
      'settings.skills.workbench.trust.description',
      'settings.plugins.workbench.installDescription',
      'settings.projects.trust.pi.description',
      'settings.projects.trust.alias.description',
      'settings.projects.trust.banner.title',
      'settings.plugins.builtin.section',
      'settings.plugins.workbench.emptyInstalled',
    ] as const;

    for (const locale of LOCALES) {
      if (locale === 'en') continue;
      const dictionary: Record<string, string> = capabilitySettingsI18n[locale];
      for (const key of proseKeys) {
        expect(dictionary[key]).not.toBe(capabilitySettingsI18n.en[key]);
      }
    }
  });
});
