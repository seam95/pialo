import { describe, expect, test } from 'bun:test';

import { contextZoneTabsI18n } from './context-zone-tabs.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

describe('context zone tabs translations', () => {
  test('provides every key in every supported locale, translated', () => {
    const english = contextZoneTabsI18n.en;
    const keys = Object.keys(english) as Array<keyof typeof english>;
    expect(keys.length).toBeGreaterThan(0);
    for (const locale of locales) {
      for (const key of keys) {
        const value = contextZoneTabsI18n[locale][key];
        expect(value).toBeTruthy();
        if (locale !== 'en') expect(value).not.toBe(english[key]);
      }
    }
  });
});
